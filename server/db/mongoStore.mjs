import { MongoClient } from "mongodb";
import {
  DomainError,
  normalizeOpnameTarget,
  normalizeQty,
  resolveOrderStatus,
  roundQty,
  validateDeliveryLine,
  validateOrderCreationInputs,
  validatePaymentAmount,
  validateReturnLine,
} from "../domain/materialDomain.mjs";
import { hashPin, normalizeDigits } from "../domain/security.mjs";
import { buildSeedPayload } from "./seedData.mjs";

const EPS = 1e-6;

export function getMongoSchemaValidators() {
  return {
    store_settings: {
      $jsonSchema: {
        bsonType: "object",
        required: ["id", "storeName", "sessionEpoch", "sessionSecret", "staffPinHash", "adminPinHash"],
        properties: {
          id: { bsonType: "int" },
          storeName: { bsonType: "string" },
          minDpPercent: { bsonType: "int", minimum: 0, maximum: 100 },
          sessionEpoch: { bsonType: "int", minimum: 1 },
        },
      },
    },
    materials: {
      $jsonSchema: {
        bsonType: "object",
        required: ["id", "sku", "name", "baseUnit", "retailPriceIdr", "stockPhysical", "stockReserved"],
        properties: {
          sku: { bsonType: "string" },
          retailPriceIdr: { bsonType: ["int", "long"], minimum: 1 },
          stockPhysical: { bsonType: ["int", "long", "double"], minimum: 0 },
          stockReserved: { bsonType: ["int", "long", "double"], minimum: 0 },
        },
      },
    },
    contractors: {
      $jsonSchema: {
        bsonType: "object",
        required: ["id", "code", "name", "creditLimitIdr", "outstandingDebtIdr"],
        properties: {
          creditLimitIdr: { bsonType: ["int", "long"], minimum: 0 },
          outstandingDebtIdr: { bsonType: ["int", "long"], minimum: 0 },
        },
      },
    },
    orders: {
      $jsonSchema: {
        bsonType: "object",
        required: ["id", "orderCode", "status", "totalIdr", "paidIdr", "remainingIdr"],
        properties: {
          orderCode: { bsonType: "string" },
          totalIdr: { bsonType: ["int", "long"], minimum: 0 },
          paidIdr: { bsonType: ["int", "long"], minimum: 0 },
          remainingIdr: { bsonType: ["int", "long"], minimum: 0 },
        },
      },
    },
    delivery_trips: {
      $jsonSchema: {
        bsonType: "object",
        required: ["id", "tripCode", "orderId", "driverName", "items"],
      },
    },
    payments: {
      $jsonSchema: {
        bsonType: "object",
        required: ["id", "orderId", "amountIdr", "method"],
        properties: {
          amountIdr: { bsonType: ["int", "long"], minimum: 1 },
        },
      },
    },
    stock_ledgers: {
      $jsonSchema: {
        bsonType: "object",
        required: ["id", "materialId", "deltaPhysical", "deltaReserved", "reason"],
      },
    },
  };
}

export class MongoStore {
  constructor(uri) {
    this.driver = "mongodb";
    this.uri = uri;
    this.client = new MongoClient(uri);
    this.db = null;
  }

  async init() {
    await this.client.connect();
    this.db = this.client.db();
    const validators = getMongoSchemaValidators();
    const existingNames = new Set(
      (await this.db.listCollections().toArray()).map((c) => c.name)
    );
    for (const [name, validator] of Object.entries(validators)) {
      if (!existingNames.has(name)) {
        await this.db.createCollection(name, { validator });
      }
    }
    await this.db.collection("materials").createIndex({ sku: 1 }, { unique: true });
    await this.db.collection("contractors").createIndex({ code: 1 }, { unique: true });
    await this.db.collection("orders").createIndex({ orderCode: 1 }, { unique: true });
    await this.db.collection("delivery_trips").createIndex({ tripCode: 1 }, { unique: true });
    await this.db.collection("delivery_trips").createIndex({ orderId: 1, dispatchedAt: -1 });
    await this.db.collection("stock_ledgers").createIndex({ materialId: 1, createdAt: -1 });

    const existingSettings = await this.db.collection("store_settings").findOne({ id: 1 });
    if (!existingSettings) {
      const seed = buildSeedPayload();
      await this.db.collection("store_settings").insertOne(seed.settings);
      await this.db.collection("materials").insertMany(seed.materials);
      await this.db.collection("contractors").insertMany(seed.contractors);
      const itemsByOrder = new Map();
      for (const it of seed.orderItems) {
        const arr = itemsByOrder.get(it.orderId) || [];
        arr.push(it);
        itemsByOrder.set(it.orderId, arr);
      }
      await this.db.collection("orders").insertMany(
        seed.orders.map((o) => ({ ...o, items: itemsByOrder.get(o.id) || [] }))
      );
      const tripItemsByTrip = new Map();
      for (const ti of seed.deliveryTripItems) {
        const arr = tripItemsByTrip.get(ti.tripId) || [];
        arr.push(ti);
        tripItemsByTrip.set(ti.tripId, arr);
      }
      await this.db.collection("delivery_trips").insertMany(
        seed.deliveryTrips.map((t) => ({ ...t, items: tripItemsByTrip.get(t.id) || [] }))
      );
      await this.db.collection("payments").insertMany(seed.payments);
      await this.db.collection("stock_ledgers").insertMany(seed.stockLedgers);
    }
    return this;
  }

  async close() {
    await this.client.close();
  }

  async #withSessionTx(fn) {
    const session = this.client.startSession();
    try {
      let out;
      await session.withTransaction(async () => {
        out = await fn(session);
      });
      return out;
    } finally {
      await session.endSession();
    }
  }

  async #nextId(collection, session) {
    const last = await this.db
      .collection(collection)
      .find({}, { projection: { id: 1 }, session })
      .sort({ id: -1 })
      .limit(1)
      .toArray();
    return (last[0]?.id || 0) + 1;
  }

  #decorateMaterial(m) {
    const stockPhysical = roundQty(m.stockPhysical);
    const stockReserved = roundQty(m.stockReserved);
    return {
      ...m,
      stockPhysical,
      stockReserved,
      stockAvailable: roundQty(Math.max(0, stockPhysical - stockReserved)),
    };
  }

  #decorateContractor(c) {
    return {
      ...c,
      availableCreditIdr: Math.max(0, c.creditLimitIdr - c.outstandingDebtIdr),
    };
  }

  async #hydrateOrder(order, session = null) {
    if (!order) return null;
    const opts = session ? { session } : {};
    const [trips, payments] = await Promise.all([
      this.db.collection("delivery_trips").find({ orderId: order.id }, opts).sort({ id: 1 }).toArray(),
      this.db.collection("payments").find({ orderId: order.id }, opts).sort({ id: 1 }).toArray(),
    ]);
    return {
      ...order,
      items: (order.items || []).map((it) => ({
        ...it,
        remainingToDeliver: roundQty(Math.max(0, it.orderedQty - it.deliveredQty)),
      })),
      trips,
      payments,
    };
  }

  async getSettings() {
    return this.db.collection("store_settings").findOne({ id: 1 });
  }

  async listMaterials({ activeOnly = true } = {}) {
    const filter = activeOnly ? { isActive: true } : {};
    const rows = await this.db.collection("materials").find(filter).sort({ id: 1 }).toArray();
    return rows.map((m) => this.#decorateMaterial(m));
  }

  async getMaterialById(id) {
    const row = await this.db.collection("materials").findOne({ id: Number(id) });
    return row ? this.#decorateMaterial(row) : null;
  }

  async listContractors() {
    const rows = await this.db.collection("contractors").find({}).sort({ id: 1 }).toArray();
    return rows.map((c) => this.#decorateContractor(c));
  }

  async listOrders() {
    const rows = await this.db.collection("orders").find({}).sort({ id: -1 }).toArray();
    return Promise.all(rows.map((r) => this.#hydrateOrder(r)));
  }

  async getOrderById(id) {
    const row = await this.db.collection("orders").findOne({ id: Number(id) });
    return this.#hydrateOrder(row);
  }

  async findOrderByCode(orderCode) {
    const clean = String(orderCode ?? "").trim().toUpperCase();
    if (!clean) return null;
    const row = await this.db.collection("orders").findOne({ orderCode: clean });
    return this.#hydrateOrder(row);
  }

  async listStockLedgers(limit = 50) {
    const [ledgers, mats] = await Promise.all([
      this.db.collection("stock_ledgers").find({}).sort({ id: -1 }).limit(Number(limit)).toArray(),
      this.db.collection("materials").find({}).toArray(),
    ]);
    const matMap = new Map(mats.map((m) => [m.id, m]));
    return ledgers.map((l) => ({
      ...l,
      sku: matMap.get(l.materialId)?.sku || "",
      materialName: matMap.get(l.materialId)?.name || "",
      baseUnit: matMap.get(l.materialId)?.baseUnit || "",
    }));
  }

  async getCashSummary() {
    const pays = await this.db.collection("payments").find({}).toArray();
    const byMethod = { TUNAI: 0, QRIS: 0, TRANSFER: 0 };
    let totalCollectedIdr = 0;
    for (const p of pays) {
      const signed = p.kind === "RETUR_REFUND" ? -Number(p.amountIdr) : Number(p.amountIdr);
      byMethod[p.method] = (byMethod[p.method] || 0) + signed;
      totalCollectedIdr += signed;
    }
    const orders = await this.db
      .collection("orders")
      .find({ status: { $ne: "DIBATALKAN" } }, { projection: { remainingIdr: 1 } })
      .toArray();
    const totalReceivableIdr = orders.reduce((acc, o) => acc + Number(o.remainingIdr || 0), 0);
    return { totalCollectedIdr, byMethod, totalReceivableIdr };
  }

  async createOrder(payload, actorRole = "STAFF") {
    return this.#withSessionTx(async (session) => {
      const settings = await this.db.collection("store_settings").findOne({ id: 1 }, { session });
      const materials = await this.db.collection("materials").find({}, { session }).toArray();
      const materialsById = new Map(materials.map((m) => [m.id, m]));

      let contractor = null;
      if (payload.contractorId) {
        contractor = await this.db
          .collection("contractors")
          .findOne({ id: Number(payload.contractorId) }, { session });
        if (!contractor || !contractor.isActive) {
          throw new DomainError("Akun mandor tidak ditemukan atau nonaktif.");
        }
      }

      const validated = validateOrderCreationInputs({
        payload,
        materialsById,
        contractor,
        minDpPercent: settings.minDpPercent,
        digitsOnly: normalizeDigits,
      });

      const now = new Date().toISOString();
      const orderId = await this.#nextId("orders", session);
      const orderCode = `TB-261201-${String(orderId).padStart(2, "0")}`;
      const status =
        validated.fulfillmentMode === "AMBIL_LANGSUNG" ? "SELESAI_LUNAS" : "MENUNGGU_KIRIM";

      const orderItems = [];
      let nextItemId = orderId * 100;
      for (const it of validated.items) {
        nextItemId += 1;
        orderItems.push({
          id: nextItemId,
          orderId,
          ...it,
          deliveredQty: validated.fulfillmentMode === "AMBIL_LANGSUNG" ? it.orderedQty : 0,
          returnedQty: 0,
        });
        const mat = materialsById.get(it.materialId);
        const nextPhys =
          validated.fulfillmentMode === "AMBIL_LANGSUNG"
            ? Math.max(0, roundQty(mat.stockPhysical - it.orderedQty))
            : mat.stockPhysical;
        const nextRes =
          validated.fulfillmentMode === "AMBIL_LANGSUNG"
            ? mat.stockReserved
            : roundQty(mat.stockReserved + it.orderedQty);

        const res = await this.db.collection("materials").updateOne(
          {
            id: it.materialId,
            $expr: { $gte: [{ $subtract: ["$stockPhysical", "$stockReserved"] }, it.orderedQty - EPS] },
          },
          { $set: { stockPhysical: nextPhys, stockReserved: nextRes, updatedAt: now } },
          { session }
        );
        if (res.modifiedCount !== 1) {
          throw new DomainError(`Stok ${it.materialName} tidak mencukupi.`);
        }
      }

      const orderDoc = {
        id: orderId,
        orderCode,
        fulfillmentMode: validated.fulfillmentMode,
        paymentPlan: validated.paymentPlan,
        contractorId: contractor ? contractor.id : null,
        customerName: validated.customerName,
        customerPhone: validated.customerPhone,
        deliveryAddress: validated.deliveryAddress,
        notes: String(payload.notes || "").trim(),
        status,
        totalIdr: validated.totalIdr,
        paidIdr: validated.initialPaidIdr,
        remainingIdr: validated.remainingIdr,
        items: orderItems,
        createdAt: now,
        updatedAt: now,
      };
      await this.db.collection("orders").insertOne(orderDoc, { session });

      if (contractor && validated.remainingIdr > 0) {
        await this.db.collection("contractors").updateOne(
          { id: contractor.id },
          { $inc: { outstandingDebtIdr: validated.remainingIdr }, $set: { updatedAt: now } },
          { session }
        );
      }

      let tripId = null;
      if (validated.fulfillmentMode === "AMBIL_LANGSUNG") {
        tripId = await this.#nextId("delivery_trips", session);
        await this.db.collection("delivery_trips").insertOne(
          {
            id: tripId,
            tripCode: `SJ-261201-${String(tripId).padStart(2, "0")}`,
            orderId,
            driverName: "Ambil Sendiri",
            vehicleLabel: "Walk-in Kasir",
            recipientName: validated.customerName,
            note: "Langsung dibawa",
            dispatchedAt: now,
            items: orderItems.map((it) => ({
              orderItemId: it.id,
              materialId: it.materialId,
              materialName: it.materialName,
              baseUnit: it.baseUnit,
              shippedQty: it.orderedQty,
            })),
          },
          { session }
        );
      }

      if (validated.initialPaidIdr > 0) {
        const payId = await this.#nextId("payments", session);
        await this.db.collection("payments").insertOne(
          {
            id: payId,
            orderId,
            contractorId: contractor ? contractor.id : null,
            amountIdr: validated.initialPaidIdr,
            method: validated.paymentMethod,
            kind:
              validated.paymentPlan === "TUNAI_LUNAS"
                ? "LUNAS_KASIR"
                : validated.remainingIdr === 0
                  ? "PELUNASAN"
                  : "DP",
            paidAt: now,
            note: `Pembayaran awal ${orderCode}`,
          },
          { session }
        );
      }

      let ledgerId = await this.#nextId("stock_ledgers", session);
      for (const it of orderItems) {
        await this.db.collection("stock_ledgers").insertOne(
          {
            id: ledgerId++,
            materialId: it.materialId,
            orderId,
            tripId,
            deltaPhysical: validated.fulfillmentMode === "AMBIL_LANGSUNG" ? -it.orderedQty : 0,
            deltaReserved: validated.fulfillmentMode === "AMBIL_LANGSUNG" ? 0 : it.orderedQty,
            reason: validated.fulfillmentMode === "AMBIL_LANGSUNG" ? "AMBIL_LANGSUNG" : "RESERVE_ORDER",
            actorRole,
            note: `${orderCode}`,
            createdAt: now,
          },
          { session }
        );
      }

      return this.#hydrateOrder(orderDoc, session);
    });
  }

  async createDeliveryTrip(payload, actorRole = "STAFF") {
    return this.#withSessionTx(async (session) => {
      const order = await this.db
        .collection("orders")
        .findOne({ id: Number(payload.orderId) }, { session });
      if (!order) throw new DomainError("Nota tidak ditemukan.", 404);
      if (["DIBATALKAN", "TERKIRIM_PENUH", "SELESAI_LUNAS"].includes(order.status)) {
        throw new DomainError(`Nota ${order.orderCode} tidak menerima kiriman baru.`);
      }
      if (!Array.isArray(payload.items) || payload.items.length === 0) {
        throw new DomainError("Pilih minimal 1 item material untuk Surat Jalan.");
      }
      const driverName = String(payload.driverName || "").trim();
      const vehicleLabel = String(payload.vehicleLabel || "").trim();
      if (!driverName || !vehicleLabel) {
        throw new DomainError("Nama sopir dan kendaraan armada wajib diisi.");
      }

      const itemMap = new Map(order.items.map((i) => [i.id, i]));
      const seenIds = new Set();
      const now = new Date().toISOString();
      const tripId = await this.#nextId("delivery_trips", session);
      const tripCode = `SJ-261201-${String(tripId).padStart(2, "0")}`;
      const tripItems = [];
      let ledgerId = await this.#nextId("stock_ledgers", session);

      for (const line of payload.items) {
        const orderItemId = Number(line.orderItemId);
        if (seenIds.has(orderItemId)) {
          throw new DomainError("Baris item duplikat pada Surat Jalan.");
        }
        seenIds.add(orderItemId);
        const orderItem = itemMap.get(orderItemId);
        if (!orderItem) throw new DomainError("Item nota tidak ditemukan.");
        const material = await this.db
          .collection("materials")
          .findOne({ id: orderItem.materialId }, { session });
        const shipQty = validateDeliveryLine({ orderItem, material, shipQty: line.shipQty });
        orderItem.deliveredQty = roundQty(orderItem.deliveredQty + shipQty);

        const nextPhys = Math.max(0, roundQty(material.stockPhysical - shipQty));
        const nextRes = Math.max(0, roundQty(material.stockReserved - shipQty));
        const upd = await this.db.collection("materials").updateOne(
          { id: material.id, stockPhysical: { $gte: shipQty - EPS } },
          { $set: { stockPhysical: nextPhys, stockReserved: nextRes, updatedAt: now } },
          { session }
        );
        if (upd.modifiedCount !== 1) throw new DomainError(`Stok fisik ${material.name} kurang.`);

        tripItems.push({
          orderItemId: orderItem.id,
          materialId: material.id,
          materialName: orderItem.materialName,
          baseUnit: orderItem.baseUnit,
          shippedQty: shipQty,
        });
        await this.db.collection("stock_ledgers").insertOne(
          {
            id: ledgerId++,
            materialId: material.id,
            orderId: order.id,
            tripId,
            deltaPhysical: -shipQty,
            deltaReserved: -shipQty,
            reason: "KELUAR_KIRIM",
            actorRole,
            note: `Surat Jalan ${tripCode}`,
            createdAt: now,
          },
          { session }
        );
      }

      const tripDoc = {
        id: tripId,
        tripCode,
        orderId: order.id,
        driverName,
        vehicleLabel,
        recipientName: String(payload.recipientName || order.customerName).trim(),
        note: String(payload.note || "").trim(),
        dispatchedAt: now,
        items: tripItems,
      };
      await this.db.collection("delivery_trips").insertOne(tripDoc, { session });

      order.status = resolveOrderStatus({
        items: order.items,
        remainingIdr: order.remainingIdr,
        currentStatus: order.status,
      });
      order.updatedAt = now;
      await this.db
        .collection("orders")
        .updateOne({ id: order.id }, { $set: { items: order.items, status: order.status, updatedAt: now } }, { session });

      return { trip: tripDoc, order: await this.#hydrateOrder(order, session) };
    });
  }

  async recordReturn(payload, actorRole = "STAFF") {
    return this.#withSessionTx(async (session) => {
      const order = await this.db
        .collection("orders")
        .findOne({ id: Number(payload.orderId) }, { session });
      if (!order) throw new DomainError("Nota tidak ditemukan.", 404);
      if (order.status === "DIBATALKAN") {
        throw new DomainError("Nota yang sudah dibatalkan tidak bisa diretur.");
      }
      const orderItem = order.items.find((i) => i.id === Number(payload.orderItemId));
      if (!orderItem) throw new DomainError("Item nota tidak ditemukan.");
      const material = await this.db
        .collection("materials")
        .findOne({ id: orderItem.materialId }, { session });
      const { returnQty, refundIdr } = validateReturnLine({
        orderItem,
        material,
        returnQty: payload.returnQty,
      });

      const now = new Date().toISOString();
      orderItem.returnedQty = roundQty(orderItem.returnedQty + returnQty);
      const newTotal = Math.max(0, order.totalIdr - refundIdr);
      const debtReduction = Math.min(order.remainingIdr, refundIdr);
      const overpaidRefundIdr = Math.max(0, refundIdr - order.remainingIdr);
      const newRemaining = Math.max(0, order.remainingIdr - refundIdr);
      const newPaid = Math.min(order.paidIdr, newTotal);
      order.totalIdr = newTotal;
      order.paidIdr = newPaid;
      order.remainingIdr = newRemaining;
      order.status = resolveOrderStatus({
        items: order.items,
        remainingIdr: newRemaining,
        currentStatus: order.status,
      });
      order.updatedAt = now;

      await this.db.collection("materials").updateOne(
        { id: material.id },
        { $set: { stockPhysical: roundQty(material.stockPhysical + returnQty), updatedAt: now } },
        { session }
      );
      if (order.contractorId && debtReduction > 0) {
        await this.db.collection("contractors").updateOne(
          { id: order.contractorId },
          { $inc: { outstandingDebtIdr: -debtReduction }, $set: { updatedAt: now } },
          { session }
        );
      }
      if (overpaidRefundIdr > 0) {
        const payId = await this.#nextId("payments", session);
        await this.db.collection("payments").insertOne(
          {
            id: payId,
            orderId: order.id,
            contractorId: order.contractorId,
            amountIdr: overpaidRefundIdr,
            method: "TUNAI",
            kind: "RETUR_REFUND",
            paidAt: now,
            note: `Pengembalian dana retur ${order.orderCode}`,
          },
          { session }
        );
      }
      await this.db.collection("orders").updateOne({ id: order.id }, { $set: order }, { session });
      const ledgerId = await this.#nextId("stock_ledgers", session);
      await this.db.collection("stock_ledgers").insertOne(
        {
          id: ledgerId,
          materialId: material.id,
          orderId: order.id,
          tripId: null,
          deltaPhysical: returnQty,
          deltaReserved: 0,
          reason: "RETUR_PROYEK",
          actorRole,
          note: String(payload.note || "Retur sisa proyek"),
          createdAt: now,
        },
        { session }
      );
      return { refundIdr, order: await this.#hydrateOrder(order, session) };
    });
  }

  async recordPayment(payload) {
    return this.#withSessionTx(async (session) => {
      const order = await this.db
        .collection("orders")
        .findOne({ id: Number(payload.orderId) }, { session });
      if (!order) throw new DomainError("Nota tidak ditemukan.", 404);
      if (order.status === "DIBATALKAN") {
        throw new DomainError("Nota yang sudah dibatalkan tidak bisa dibayar.");
      }
      const method = payload.method || "TUNAI";
      if (!["TUNAI", "QRIS", "TRANSFER"].includes(method)) {
        throw new DomainError("Metode pembayaran harus TUNAI, QRIS, atau TRANSFER.");
      }
      const amountIdr = validatePaymentAmount({
        amountIdr: Number(payload.amountIdr),
        remainingIdr: order.remainingIdr,
      });
      const now = new Date().toISOString();
      order.paidIdr += amountIdr;
      order.remainingIdr -= amountIdr;
      order.status = resolveOrderStatus({
        items: order.items,
        remainingIdr: order.remainingIdr,
        currentStatus: order.status,
      });
      order.updatedAt = now;

      const payId = await this.#nextId("payments", session);
      await this.db.collection("payments").insertOne(
        {
          id: payId,
          orderId: order.id,
          contractorId: order.contractorId,
          amountIdr,
          method,
          kind: order.remainingIdr === 0 ? "PELUNASAN" : "CICILAN_BON",
          paidAt: now,
          note: String(payload.note || ""),
        },
        { session }
      );
      await this.db.collection("orders").updateOne({ id: order.id }, { $set: order }, { session });
      if (order.contractorId) {
        await this.db.collection("contractors").updateOne(
          { id: order.contractorId },
          { $inc: { outstandingDebtIdr: -amountIdr }, $set: { updatedAt: now } },
          { session }
        );
      }
      return { order: await this.#hydrateOrder(order, session) };
    });
  }

  async cancelOrder(orderId, reason, actorRole = "STAFF") {
    return this.#withSessionTx(async (session) => {
      const order = await this.db.collection("orders").findOne({ id: Number(orderId) }, { session });
      if (!order) throw new DomainError("Nota tidak ditemukan.", 404);
      if (order.status !== "MENUNGGU_KIRIM" || order.items.some((i) => i.deliveredQty > 0)) {
        throw new DomainError("Pembatalan hanya diizinkan sebelum ada pengiriman.");
      }
      const now = new Date().toISOString();
      let ledgerId = await this.#nextId("stock_ledgers", session);
      for (const it of order.items) {
        const mat = await this.db.collection("materials").findOne({ id: it.materialId }, { session });
        await this.db.collection("materials").updateOne(
          { id: it.materialId },
          { $set: { stockReserved: Math.max(0, roundQty(mat.stockReserved - it.orderedQty)), updatedAt: now } },
          { session }
        );
        await this.db.collection("stock_ledgers").insertOne(
          {
            id: ledgerId++,
            materialId: it.materialId,
            orderId: order.id,
            tripId: null,
            deltaPhysical: 0,
            deltaReserved: -it.orderedQty,
            reason: "BATAL_ORDER",
            actorRole,
            note: String(reason || "Dibatalkan"),
            createdAt: now,
          },
          { session }
        );
      }
      if (order.contractorId && order.remainingIdr > 0) {
        await this.db.collection("contractors").updateOne(
          { id: order.contractorId },
          { $inc: { outstandingDebtIdr: -order.remainingIdr }, $set: { updatedAt: now } },
          { session }
        );
      }
      if (order.paidIdr > 0) {
        const payId = await this.#nextId("payments", session);
        await this.db.collection("payments").insertOne(
          {
            id: payId,
            orderId: order.id,
            contractorId: order.contractorId,
            amountIdr: order.paidIdr,
            method: "TUNAI",
            kind: "RETUR_REFUND",
            paidAt: now,
            note: `Pengembalian DP nota batal ${order.orderCode}`,
          },
          { session }
        );
      }
      order.status = "DIBATALKAN";
      order.paidIdr = 0;
      order.remainingIdr = 0;
      order.updatedAt = now;
      await this.db.collection("orders").updateOne({ id: order.id }, { $set: order }, { session });
      return this.#hydrateOrder(order, session);
    });
  }

  async adjustMaterialStock({ materialId, qty, mode = "RESTOCK_MASUK", note = "" }, actorRole = "ADMIN") {
    return this.#withSessionTx(async (session) => {
      const material = await this.db
        .collection("materials")
        .findOne({ id: Number(materialId) }, { session });
      if (!material) throw new DomainError("Material tidak ditemukan.", 404);
      let deltaPhysical = 0;
      if (mode === "RESTOCK_MASUK") {
        deltaPhysical = normalizeQty(qty, material.allowHalfUnit, `Qty ${material.name}`);
      } else if (mode === "OPNAME") {
        const target = normalizeOpnameTarget(qty, material.allowHalfUnit, `Stok opname ${material.name}`);
        if (target < material.stockReserved - EPS) {
          throw new DomainError("Stok fisik tidak boleh kurang dari stok terpesan.");
        }
        deltaPhysical = roundQty(target - material.stockPhysical);
      } else {
        throw new DomainError("Mode mutasi stok tidak valid.");
      }

      const now = new Date().toISOString();
      const nextPhys = Math.max(0, roundQty(material.stockPhysical + deltaPhysical));
      await this.db.collection("materials").updateOne(
        { id: material.id },
        { $set: { stockPhysical: nextPhys, updatedAt: now } },
        { session }
      );
      const ledgerId = await this.#nextId("stock_ledgers", session);
      await this.db.collection("stock_ledgers").insertOne(
        {
          id: ledgerId,
          materialId: material.id,
          orderId: null,
          tripId: null,
          deltaPhysical,
          deltaReserved: 0,
          reason: mode,
          actorRole,
          note: String(note || mode),
          createdAt: now,
        },
        { session }
      );
      const updated = await this.db.collection("materials").findOne({ id: material.id }, { session });
      return this.#decorateMaterial(updated);
    });
  }

  async upsertContractor(payload) {
    return this.#withSessionTx(async (session) => {
      const now = new Date().toISOString();
      const name = String(payload.name || "").trim();
      const phone = String(payload.phone || "").trim();
      const projectArea = String(payload.projectArea || "").trim();
      const creditLimitIdr = Number(payload.creditLimitIdr);
      if (!name || normalizeDigits(phone).length < 6 || !projectArea || !Number.isInteger(creditLimitIdr) || creditLimitIdr < 0) {
        throw new DomainError("Data mandor tidak valid (nama, HP min 6 digit, area proyek, plafon wajib benar).");
      }
      if (payload.id) {
        await this.db.collection("contractors").updateOne(
          { id: Number(payload.id) },
          { $set: { name, phone, projectArea, creditLimitIdr, updatedAt: now } },
          { session }
        );
        return this.#decorateContractor(
          await this.db.collection("contractors").findOne({ id: Number(payload.id) }, { session })
        );
      }
      const id = await this.#nextId("contractors", session);
      const doc = {
        id,
        code: `MDR-${String(id).padStart(3, "0")}`,
        name,
        phone,
        projectArea,
        creditLimitIdr,
        outstandingDebtIdr: 0,
        isActive: true,
        updatedAt: now,
      };
      await this.db.collection("contractors").insertOne(doc, { session });
      return this.#decorateContractor(doc);
    });
  }

  async updatePin({ role, newPin }) {
    if (role !== "STAFF" && role !== "ADMIN") {
      throw new DomainError("Role PIN harus STAFF atau ADMIN.");
    }
    const { salt, hash } = hashPin(newPin);
    const now = new Date().toISOString();
    const fields =
      role === "STAFF"
        ? { staffPinSalt: salt, staffPinHash: hash }
        : { adminPinSalt: salt, adminPinHash: hash };
    await this.db
      .collection("store_settings")
      .updateOne({ id: 1 }, { $set: { ...fields, updatedAt: now }, $inc: { sessionEpoch: 1 } });
    return this.getSettings();
  }
}
