import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  DomainError,
  computeOrderPricing,
  normalizeQty,
  resolveOrderStatus,
  roundQty,
  validateCreditLimit,
  validateDeliveryLine,
  validatePaymentAmount,
  validateReturnLine,
} from "../domain/materialDomain.mjs";
import { hashPin, normalizeDigits } from "../domain/security.mjs";
import { buildSeedPayload } from "./seedData.mjs";

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS store_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  store_name TEXT NOT NULL,
  whatsapp_number TEXT NOT NULL,
  address_area TEXT NOT NULL,
  min_dp_percent INTEGER NOT NULL DEFAULT 30,
  session_epoch INTEGER NOT NULL DEFAULT 1,
  session_secret TEXT NOT NULL,
  staff_pin_salt TEXT NOT NULL,
  staff_pin_hash TEXT NOT NULL,
  admin_pin_salt TEXT NOT NULL,
  admin_pin_hash TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  allow_half_unit INTEGER NOT NULL DEFAULT 0,
  is_returnable INTEGER NOT NULL DEFAULT 1,
  coverage_m2_per_unit REAL,
  retail_price_idr INTEGER NOT NULL CHECK (retail_price_idr > 0),
  wholesale_min_qty INTEGER NOT NULL CHECK (wholesale_min_qty > 0),
  wholesale_price_idr INTEGER NOT NULL CHECK (wholesale_price_idr > 0),
  stock_physical REAL NOT NULL CHECK (stock_physical >= 0),
  stock_reserved REAL NOT NULL CHECK (stock_reserved >= 0),
  min_alert_stock REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contractors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  project_area TEXT NOT NULL,
  credit_limit_idr INTEGER NOT NULL CHECK (credit_limit_idr >= 0),
  outstanding_debt_idr INTEGER NOT NULL DEFAULT 0 CHECK (outstanding_debt_idr >= 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL UNIQUE,
  fulfillment_mode TEXT NOT NULL,
  payment_plan TEXT NOT NULL,
  contractor_id INTEGER REFERENCES contractors(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  delivery_address TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  total_idr INTEGER NOT NULL CHECK (total_idr >= 0),
  paid_idr INTEGER NOT NULL CHECK (paid_idr >= 0),
  remaining_idr INTEGER NOT NULL CHECK (remaining_idr >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  sku TEXT NOT NULL,
  material_name TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  is_returnable INTEGER NOT NULL DEFAULT 1,
  ordered_qty REAL NOT NULL CHECK (ordered_qty > 0),
  delivered_qty REAL NOT NULL DEFAULT 0 CHECK (delivered_qty >= 0),
  returned_qty REAL NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  unit_price_idr INTEGER NOT NULL CHECK (unit_price_idr > 0),
  applied_tier TEXT NOT NULL,
  subtotal_idr INTEGER NOT NULL CHECK (subtotal_idr >= 0)
);

CREATE TABLE IF NOT EXISTS delivery_trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_code TEXT NOT NULL UNIQUE,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  driver_name TEXT NOT NULL,
  vehicle_label TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  dispatched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_trip_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id INTEGER NOT NULL REFERENCES delivery_trips(id) ON DELETE CASCADE,
  order_item_id INTEGER NOT NULL REFERENCES order_items(id),
  material_id INTEGER NOT NULL REFERENCES materials(id),
  material_name TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  shipped_qty REAL NOT NULL CHECK (shipped_qty > 0)
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  contractor_id INTEGER REFERENCES contractors(id),
  amount_idr INTEGER NOT NULL CHECK (amount_idr > 0),
  method TEXT NOT NULL,
  kind TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS stock_ledgers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  order_id INTEGER REFERENCES orders(id),
  trip_id INTEGER REFERENCES delivery_trips(id),
  delta_physical REAL NOT NULL,
  delta_reserved REAL NOT NULL,
  reason TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`;

function mapMaterial(row) {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    category: row.category,
    baseUnit: row.base_unit,
    allowHalfUnit: Boolean(row.allow_half_unit),
    isReturnable: Boolean(row.is_returnable),
    coverageM2PerUnit: row.coverage_m2_per_unit,
    retailPriceIdr: row.retail_price_idr,
    wholesaleMinQty: row.wholesale_min_qty,
    wholesalePriceIdr: row.wholesale_price_idr,
    stockPhysical: Number(row.stock_physical),
    stockReserved: Number(row.stock_reserved),
    stockAvailable: roundQty(Number(row.stock_physical) - Number(row.stock_reserved)),
    minAlertStock: Number(row.min_alert_stock),
    isActive: Boolean(row.is_active),
    updatedAt: row.updated_at,
  };
}

function mapContractor(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    phone: row.phone,
    projectArea: row.project_area,
    creditLimitIdr: row.credit_limit_idr,
    outstandingDebtIdr: row.outstanding_debt_idr,
    availableCreditIdr: Math.max(0, row.credit_limit_idr - row.outstanding_debt_idr),
    isActive: Boolean(row.is_active),
    updatedAt: row.updated_at,
  };
}

function mapOrderItem(row) {
  return {
    id: row.id,
    orderId: row.order_id,
    materialId: row.material_id,
    sku: row.sku,
    materialName: row.material_name,
    baseUnit: row.base_unit,
    isReturnable: Boolean(row.is_returnable),
    orderedQty: Number(row.ordered_qty),
    deliveredQty: Number(row.delivered_qty),
    returnedQty: Number(row.returned_qty),
    remainingToDeliver: roundQty(
      Number(row.ordered_qty) - Number(row.delivered_qty) - Number(row.returned_qty)
    ),
    unitPriceIdr: row.unit_price_idr,
    appliedTier: row.applied_tier,
    subtotalIdr: row.subtotal_idr,
  };
}

function mapOrder(row) {
  return {
    id: row.id,
    orderCode: row.order_code,
    fulfillmentMode: row.fulfillment_mode,
    paymentPlan: row.payment_plan,
    contractorId: row.contractor_id,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    deliveryAddress: row.delivery_address,
    notes: row.notes,
    status: row.status,
    totalIdr: row.total_idr,
    paidIdr: row.paid_idr,
    remainingIdr: row.remaining_idr,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteStore {
  constructor(dbPath = "./data/notabangun.db") {
    this.driver = "sqlite";
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA_SQL);
    this.#seedIfEmpty();
  }

  close() {
    this.db.close();
  }

  #withTx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  #seedIfEmpty() {
    const existing = this.db.prepare("SELECT id FROM store_settings WHERE id = 1").get();
    if (existing) return;

    const seed = buildSeedPayload();
    this.#withTx(() => {
      const s = seed.settings;
      this.db
        .prepare(
          `INSERT INTO store_settings
          (id, store_name, whatsapp_number, address_area, min_dp_percent, session_epoch, session_secret,
           staff_pin_salt, staff_pin_hash, admin_pin_salt, admin_pin_hash, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          s.id,
          s.storeName,
          s.whatsappNumber,
          s.addressArea,
          s.minDpPercent,
          s.sessionEpoch,
          s.sessionSecret,
          s.staffPinSalt,
          s.staffPinHash,
          s.adminPinSalt,
          s.adminPinHash,
          s.updatedAt
        );

      const insMat = this.db.prepare(
        `INSERT INTO materials
        (id, sku, name, category, base_unit, allow_half_unit, is_returnable, coverage_m2_per_unit,
         retail_price_idr, wholesale_min_qty, wholesale_price_idr, stock_physical, stock_reserved,
         min_alert_stock, is_active, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const m of seed.materials) {
        insMat.run(
          m.id,
          m.sku,
          m.name,
          m.category,
          m.baseUnit,
          m.allowHalfUnit ? 1 : 0,
          m.isReturnable ? 1 : 0,
          m.coverageM2PerUnit,
          m.retailPriceIdr,
          m.wholesaleMinQty,
          m.wholesalePriceIdr,
          m.stockPhysical,
          m.stockReserved,
          m.minAlertStock,
          m.isActive ? 1 : 0,
          m.updatedAt
        );
      }

      const insCon = this.db.prepare(
        `INSERT INTO contractors
        (id, code, name, phone, project_area, credit_limit_idr, outstanding_debt_idr, is_active, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const c of seed.contractors) {
        insCon.run(
          c.id,
          c.code,
          c.name,
          c.phone,
          c.projectArea,
          c.creditLimitIdr,
          c.outstandingDebtIdr,
          c.isActive ? 1 : 0,
          c.updatedAt
        );
      }

      const insOrd = this.db.prepare(
        `INSERT INTO orders
        (id, order_code, fulfillment_mode, payment_plan, contractor_id, customer_name, customer_phone,
         delivery_address, notes, status, total_idr, paid_idr, remaining_idr, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const o of seed.orders) {
        insOrd.run(
          o.id,
          o.orderCode,
          o.fulfillmentMode,
          o.paymentPlan,
          o.contractorId,
          o.customerName,
          o.customerPhone,
          o.deliveryAddress,
          o.notes,
          o.status,
          o.totalIdr,
          o.paidIdr,
          o.remainingIdr,
          o.createdAt,
          o.updatedAt
        );
      }

      const insItem = this.db.prepare(
        `INSERT INTO order_items
        (id, order_id, material_id, sku, material_name, base_unit, is_returnable, ordered_qty,
         delivered_qty, returned_qty, unit_price_idr, applied_tier, subtotal_idr)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const it of seed.orderItems) {
        insItem.run(
          it.id,
          it.orderId,
          it.materialId,
          it.sku,
          it.materialName,
          it.baseUnit,
          it.isReturnable ? 1 : 0,
          it.orderedQty,
          it.deliveredQty,
          it.returnedQty,
          it.unitPriceIdr,
          it.appliedTier,
          it.subtotalIdr
        );
      }

      const insTrip = this.db.prepare(
        `INSERT INTO delivery_trips
        (id, trip_code, order_id, driver_name, vehicle_label, recipient_name, note, dispatched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const t of seed.deliveryTrips) {
        insTrip.run(
          t.id,
          t.tripCode,
          t.orderId,
          t.driverName,
          t.vehicleLabel,
          t.recipientName,
          t.note,
          t.dispatchedAt
        );
      }

      const insTripItem = this.db.prepare(
        `INSERT INTO delivery_trip_items
        (id, trip_id, order_item_id, material_id, material_name, base_unit, shipped_qty)
        VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ti of seed.deliveryTripItems) {
        insTripItem.run(
          ti.id,
          ti.tripId,
          ti.orderItemId,
          ti.materialId,
          ti.materialName,
          ti.baseUnit,
          ti.shippedQty
        );
      }

      const insPay = this.db.prepare(
        `INSERT INTO payments
        (id, order_id, contractor_id, amount_idr, method, kind, paid_at, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const p of seed.payments) {
        insPay.run(
          p.id,
          p.orderId,
          p.contractorId,
          p.amountIdr,
          p.method,
          p.kind,
          p.paidAt,
          p.note
        );
      }

      const insLedger = this.db.prepare(
        `INSERT INTO stock_ledgers
        (id, material_id, order_id, trip_id, delta_physical, delta_reserved, reason, actor_role, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const l of seed.stockLedgers) {
        insLedger.run(
          l.id,
          l.materialId,
          l.orderId,
          l.tripId,
          l.deltaPhysical,
          l.deltaReserved,
          l.reason,
          l.actorRole,
          l.note,
          l.createdAt
        );
      }
    });
  }

  async getSettings() {
    const row = this.db.prepare("SELECT * FROM store_settings WHERE id = 1").get();
    return {
      id: row.id,
      storeName: row.store_name,
      whatsappNumber: row.whatsapp_number,
      addressArea: row.address_area,
      minDpPercent: row.min_dp_percent,
      sessionEpoch: row.session_epoch,
      sessionSecret: row.session_secret,
      staffPinSalt: row.staff_pin_salt,
      staffPinHash: row.staff_pin_hash,
      adminPinSalt: row.admin_pin_salt,
      adminPinHash: row.admin_pin_hash,
      updatedAt: row.updated_at,
    };
  }

  async listMaterials({ activeOnly = true } = {}) {
    const sql = activeOnly
      ? "SELECT * FROM materials WHERE is_active = 1 ORDER BY id ASC"
      : "SELECT * FROM materials ORDER BY id ASC";
    return this.db.prepare(sql).all().map(mapMaterial);
  }

  async getMaterialById(id) {
    const row = this.db.prepare("SELECT * FROM materials WHERE id = ?").get(Number(id));
    return row ? mapMaterial(row) : null;
  }

  async listContractors() {
    return this.db.prepare("SELECT * FROM contractors ORDER BY id ASC").all().map(mapContractor);
  }

  #hydrateOrder(orderRow) {
    if (!orderRow) return null;
    const order = mapOrder(orderRow);
    order.items = this.db
      .prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC")
      .all(order.id)
      .map(mapOrderItem);
    const trips = this.db
      .prepare("SELECT * FROM delivery_trips WHERE order_id = ? ORDER BY id ASC")
      .all(order.id);
    order.trips = trips.map((t) => ({
      id: t.id,
      tripCode: t.trip_code,
      orderId: t.order_id,
      driverName: t.driver_name,
      vehicleLabel: t.vehicle_label,
      recipientName: t.recipient_name,
      note: t.note,
      dispatchedAt: t.dispatched_at,
      items: this.db
        .prepare("SELECT * FROM delivery_trip_items WHERE trip_id = ? ORDER BY id ASC")
        .all(t.id)
        .map((ti) => ({
          id: ti.id,
          orderItemId: ti.order_item_id,
          materialId: ti.material_id,
          materialName: ti.material_name,
          baseUnit: ti.base_unit,
          shippedQty: Number(ti.shipped_qty),
        })),
    }));
    order.payments = this.db
      .prepare("SELECT * FROM payments WHERE order_id = ? ORDER BY id ASC")
      .all(order.id)
      .map((p) => ({
        id: p.id,
        orderId: p.order_id,
        contractorId: p.contractor_id,
        amountIdr: p.amount_idr,
        method: p.method,
        kind: p.kind,
        paidAt: p.paid_at,
        note: p.note,
      }));
    return order;
  }

  async listOrders() {
    const rows = this.db.prepare("SELECT * FROM orders ORDER BY id DESC").all();
    return rows.map((r) => this.#hydrateOrder(r));
  }

  async getOrderById(id) {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(id));
    return this.#hydrateOrder(row);
  }

  async findOrderByCode(orderCode) {
    const clean = String(orderCode ?? "").trim().toUpperCase();
    if (!clean) return null;
    const row = this.db.prepare("SELECT * FROM orders WHERE UPPER(order_code) = ?").get(clean);
    return this.#hydrateOrder(row);
  }

  async listStockLedgers(limit = 50) {
    const rows = this.db
      .prepare(
        `SELECT l.*, m.sku, m.name AS material_name, m.base_unit
         FROM stock_ledgers l
         JOIN materials m ON m.id = l.material_id
         ORDER BY l.id DESC
         LIMIT ?`
      )
      .all(Number(limit));
    return rows.map((r) => ({
      id: r.id,
      materialId: r.material_id,
      sku: r.sku,
      materialName: r.material_name,
      baseUnit: r.base_unit,
      orderId: r.order_id,
      tripId: r.trip_id,
      deltaPhysical: Number(r.delta_physical),
      deltaReserved: Number(r.delta_reserved),
      reason: r.reason,
      actorRole: r.actor_role,
      note: r.note,
      createdAt: r.created_at,
    }));
  }

  async getCashSummary() {
    const payRows = this.db
      .prepare("SELECT method, COALESCE(SUM(amount_idr), 0) AS total FROM payments GROUP BY method")
      .all();
    const byMethod = { TUNAI: 0, QRIS: 0, TRANSFER: 0 };
    let totalCollectedIdr = 0;
    for (const r of payRows) {
      byMethod[r.method] = Number(r.total);
      totalCollectedIdr += Number(r.total);
    }
    const debtRow = this.db
      .prepare(
        "SELECT COALESCE(SUM(remaining_idr), 0) AS total_receivable FROM orders WHERE status != 'DIBATALKAN'"
      )
      .get();
    return {
      totalCollectedIdr,
      byMethod,
      totalReceivableIdr: Number(debtRow?.total_receivable || 0),
    };
  }

  #nextCode(table, col, prefix) {
    const row = this.db.prepare(`SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM ${table}`).get();
    return `${prefix}-${String(row.next_id).padStart(2, "0")}`;
  }

  async createOrder(payload, actorRole = "STAFF") {
    return this.#withTx(() => {
      const settings = this.db.prepare("SELECT * FROM store_settings WHERE id = 1").get();
      const materialsRows = this.db.prepare("SELECT * FROM materials").all().map(mapMaterial);
      const materialsById = new Map(materialsRows.map((m) => [m.id, m]));

      const fulfillmentMode = payload.fulfillmentMode || "KIRIM_PROYEK";
      const paymentPlan = payload.paymentPlan || "TUNAI_LUNAS";
      if (!["AMBIL_LANGSUNG", "KIRIM_PROYEK"].includes(fulfillmentMode)) {
        throw new DomainError("Mode pengambilan tidak valid.");
      }
      if (!["TUNAI_LUNAS", "DP_PROYEK", "BON_MANDOR"].includes(paymentPlan)) {
        throw new DomainError("Skema pembayaran tidak valid.");
      }
      if (fulfillmentMode === "AMBIL_LANGSUNG" && paymentPlan !== "TUNAI_LUNAS") {
        throw new DomainError("Pesanan ambil langsung harus lunas di kasir (TUNAI_LUNAS).");
      }

      const { items, totalIdr } = computeOrderPricing(payload.items, materialsById);

      let contractor = null;
      if (payload.contractorId) {
        const cRow = this.db
          .prepare("SELECT * FROM contractors WHERE id = ?")
          .get(Number(payload.contractorId));
        contractor = cRow ? mapContractor(cRow) : null;
        if (!contractor || !contractor.isActive) {
          throw new DomainError("Akun mandor tidak ditemukan atau nonaktif.");
        }
      }

      const customerName = String(payload.customerName || contractor?.name || "").trim();
      const customerPhone = String(payload.customerPhone || contractor?.phone || "").trim();
      const deliveryAddress = String(
        payload.deliveryAddress ||
          (fulfillmentMode === "AMBIL_LANGSUNG" ? "Ambil di Toko" : contractor?.projectArea || "")
      ).trim();

      if (!customerName || normalizeDigits(customerPhone).length < 6) {
        throw new DomainError("Nama pelanggan dan nomor HP valid (minimal 6 digit angka) wajib diisi.");
      }
      if (fulfillmentMode === "KIRIM_PROYEK" && !deliveryAddress) {
        throw new DomainError("Alamat kirim proyek wajib diisi.");
      }

      let initialPaidIdr =
        paymentPlan === "TUNAI_LUNAS"
          ? totalIdr
          : Math.round(Number(payload.initialPaidIdr || 0));

      if (!Number.isInteger(initialPaidIdr) || initialPaidIdr < 0 || initialPaidIdr > totalIdr) {
        throw new DomainError("Nominal pembayaran awal tidak valid.");
      }

      if (paymentPlan === "DP_PROYEK") {
        const minDp = Math.ceil((totalIdr * settings.min_dp_percent) / 100);
        if (initialPaidIdr < minDp) {
          throw new DomainError(
            `Skema DP Proyek mewajibkan DP minimal ${settings.min_dp_percent}% (Rp ${minDp.toLocaleString("id-ID")}).`
          );
        }
      }

      const remainingIdr = totalIdr - initialPaidIdr;
      if (paymentPlan === "BON_MANDOR" && remainingIdr > 0 && !contractor) {
        throw new DomainError(
          "Skema Bon Mandor dengan sisa tagihan wajib ditautkan ke akun Mandor berplafon."
        );
      }
      if (contractor && remainingIdr > 0) {
        validateCreditLimit({ contractor, unpaidIdr: remainingIdr });
      }

      const paymentMethod = payload.paymentMethod || "TUNAI";
      if (initialPaidIdr > 0 && !["TUNAI", "QRIS", "TRANSFER"].includes(paymentMethod)) {
        throw new DomainError("Metode pembayaran tidak valid.");
      }

      const now = new Date().toISOString();
      const orderCode = this.#nextCode("orders", "order_code", "TB-261201");
      const status = fulfillmentMode === "AMBIL_LANGSUNG" ? "SELESAI_LUNAS" : "MENUNGGU_KIRIM";

      const orderRes = this.db
        .prepare(
          `INSERT INTO orders
          (order_code, fulfillment_mode, payment_plan, contractor_id, customer_name, customer_phone,
           delivery_address, notes, status, total_idr, paid_idr, remaining_idr, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          orderCode,
          fulfillmentMode,
          paymentPlan,
          contractor ? contractor.id : null,
          customerName,
          customerPhone,
          deliveryAddress,
          String(payload.notes || "").trim(),
          status,
          totalIdr,
          initialPaidIdr,
          remainingIdr,
          now,
          now
        );
      const orderId = Number(orderRes.lastInsertRowid);

      const insItem = this.db.prepare(
        `INSERT INTO order_items
        (order_id, material_id, sku, material_name, base_unit, is_returnable, ordered_qty,
         delivered_qty, returned_qty, unit_price_idr, applied_tier, subtotal_idr)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      let walkInTripId = null;
      if (fulfillmentMode === "AMBIL_LANGSUNG") {
        const tripCode = this.#nextCode("delivery_trips", "trip_code", "SJ-261201");
        const tripRes = this.db
          .prepare(
            `INSERT INTO delivery_trips
            (trip_code, order_id, driver_name, vehicle_label, recipient_name, note, dispatched_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(tripCode, orderId, "Ambil Sendiri", "Walk-in Kasir", customerName, "Langsung dibawa", now);
        walkInTripId = Number(tripRes.lastInsertRowid);
      }

      for (const it of items) {
        const deliveredQty = fulfillmentMode === "AMBIL_LANGSUNG" ? it.orderedQty : 0;
        const itemRes = insItem.run(
          orderId,
          it.materialId,
          it.sku,
          it.materialName,
          it.baseUnit,
          it.isReturnable ? 1 : 0,
          it.orderedQty,
          deliveredQty,
          0,
          it.unitPriceIdr,
          it.appliedTier,
          it.subtotalIdr
        );
        const orderItemId = Number(itemRes.lastInsertRowid);

        if (fulfillmentMode === "AMBIL_LANGSUNG") {
          const upd = this.db
            .prepare(
              "UPDATE materials SET stock_physical = stock_physical - ?, updated_at = ? WHERE id = ? AND (stock_physical - stock_reserved) >= ?"
            )
            .run(it.orderedQty, now, it.materialId, it.orderedQty);
          if (upd.changes !== 1) {
            throw new DomainError(`Gagal memotong stok fisik ${it.materialName}.`);
          }
          this.db
            .prepare(
              `INSERT INTO delivery_trip_items
              (trip_id, order_item_id, material_id, material_name, base_unit, shipped_qty)
              VALUES (?, ?, ?, ?, ?, ?)`
            )
            .run(walkInTripId, orderItemId, it.materialId, it.materialName, it.baseUnit, it.orderedQty);
          this.db
            .prepare(
              `INSERT INTO stock_ledgers
              (material_id, order_id, trip_id, delta_physical, delta_reserved, reason, actor_role, note, created_at)
              VALUES (?, ?, ?, ?, 0, 'AMBIL_LANGSUNG', ?, ?, ?)`
            )
            .run(it.materialId, orderId, walkInTripId, -it.orderedQty, actorRole, `Walk-in ${orderCode}`, now);
        } else {
          const upd = this.db
            .prepare(
              "UPDATE materials SET stock_reserved = stock_reserved + ?, updated_at = ? WHERE id = ? AND (stock_physical - stock_reserved) >= ?"
            )
            .run(it.orderedQty, now, it.materialId, it.orderedQty);
          if (upd.changes !== 1) {
            throw new DomainError(`Gagal mengunci stok terpesan ${it.materialName}.`);
          }
          this.db
            .prepare(
              `INSERT INTO stock_ledgers
              (material_id, order_id, trip_id, delta_physical, delta_reserved, reason, actor_role, note, created_at)
              VALUES (?, ?, NULL, 0, ?, 'RESERVE_ORDER', ?, ?, ?)`
            )
            .run(it.materialId, orderId, it.orderedQty, actorRole, `Kunci stok ${orderCode}`, now);
        }
      }

      if (initialPaidIdr > 0) {
        const kind =
          paymentPlan === "TUNAI_LUNAS"
            ? "LUNAS_KASIR"
            : remainingIdr === 0
              ? "PELUNASAN"
              : "DP";
        this.db
          .prepare(
            `INSERT INTO payments (order_id, contractor_id, amount_idr, method, kind, paid_at, note)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            orderId,
            contractor ? contractor.id : null,
            initialPaidIdr,
            paymentMethod,
            kind,
            now,
            `Pembayaran awal ${orderCode}`
          );
      }

      if (contractor && remainingIdr > 0) {
        this.db
          .prepare(
            "UPDATE contractors SET outstanding_debt_idr = outstanding_debt_idr + ?, updated_at = ? WHERE id = ? AND (outstanding_debt_idr + ?) <= credit_limit_idr"
          )
          .run(remainingIdr, now, contractor.id, remainingIdr);
      }

      const saved = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
      return this.#hydrateOrder(saved);
    });
  }

  async createDeliveryTrip(payload, actorRole = "STAFF") {
    return this.#withTx(() => {
      const orderId = Number(payload.orderId);
      const order = this.#hydrateOrder(
        this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId)
      );
      if (!order) throw new DomainError("Nota tidak ditemukan.", 404);
      if (order.status === "DIBATALKAN" || order.status === "TERKIRIM_PENUH" || order.status === "SELESAI_LUNAS") {
        throw new DomainError(`Nota ${order.orderCode} berstatus ${order.status} dan tidak bisa dikirim lagi.`);
      }
      if (!Array.isArray(payload.items) || payload.items.length === 0) {
        throw new DomainError("Pilih minimal 1 item material untuk Surat Jalan.");
      }

      const driverName = String(payload.driverName || "").trim();
      const vehicleLabel = String(payload.vehicleLabel || "").trim();
      if (!driverName || !vehicleLabel) {
        throw new DomainError("Nama sopir dan kendaraan armada wajib diisi.");
      }

      const itemsById = new Map(order.items.map((i) => [i.id, i]));
      const validatedLines = [];
      const seenItemIds = new Set();

      for (const line of payload.items) {
        const orderItemId = Number(line.orderItemId);
        if (seenItemIds.has(orderItemId)) {
          throw new DomainError("Baris item duplikat pada Surat Jalan.");
        }
        seenItemIds.add(orderItemId);
        const orderItem = itemsById.get(orderItemId);
        if (!orderItem) throw new DomainError("Item nota tidak ditemukan.");
        const matRow = this.db
          .prepare("SELECT * FROM materials WHERE id = ?")
          .get(orderItem.materialId);
        const material = mapMaterial(matRow);
        const shipQty = validateDeliveryLine({ orderItem, material, shipQty: line.shipQty });
        validatedLines.push({ orderItem, material, shipQty });
      }

      const now = new Date().toISOString();
      const tripCode = this.#nextCode("delivery_trips", "trip_code", "SJ-261201");
      const recipientName = String(payload.recipientName || order.customerName).trim();

      const tripRes = this.db
        .prepare(
          `INSERT INTO delivery_trips
          (trip_code, order_id, driver_name, vehicle_label, recipient_name, note, dispatched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          tripCode,
          order.id,
          driverName,
          vehicleLabel,
          recipientName,
          String(payload.note || "").trim(),
          now
        );
      const tripId = Number(tripRes.lastInsertRowid);

      for (const { orderItem, material, shipQty } of validatedLines) {
        const updMat = this.db
          .prepare(
            `UPDATE materials
             SET stock_physical = stock_physical - ?,
                 stock_reserved = MAX(0, stock_reserved - ?),
                 updated_at = ?
             WHERE id = ? AND stock_physical >= ?`
          )
          .run(shipQty, shipQty, now, material.id, shipQty);
        if (updMat.changes !== 1) {
          throw new DomainError(`Stok fisik ${material.name} tidak mencukupi saat kirim.`);
        }

        this.db
          .prepare("UPDATE order_items SET delivered_qty = delivered_qty + ? WHERE id = ?")
          .run(shipQty, orderItem.id);

        this.db
          .prepare(
            `INSERT INTO delivery_trip_items
            (trip_id, order_item_id, material_id, material_name, base_unit, shipped_qty)
            VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(tripId, orderItem.id, material.id, orderItem.materialName, orderItem.baseUnit, shipQty);

        this.db
          .prepare(
            `INSERT INTO stock_ledgers
            (material_id, order_id, trip_id, delta_physical, delta_reserved, reason, actor_role, note, created_at)
            VALUES (?, ?, ?, ?, ?, 'KELUAR_KIRIM', ?, ?, ?)`
          )
          .run(
            material.id,
            order.id,
            tripId,
            -shipQty,
            -shipQty,
            actorRole,
            `Surat Jalan ${tripCode} (${driverName})`,
            now
          );
      }

      const refreshedItems = this.db
        .prepare("SELECT * FROM order_items WHERE order_id = ?")
        .all(order.id)
        .map(mapOrderItem);
      const nextStatus = resolveOrderStatus({
        items: refreshedItems,
        remainingIdr: order.remainingIdr,
        currentStatus: order.status,
      });

      this.db
        .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?")
        .run(nextStatus, now, order.id);

      const updatedOrder = this.#hydrateOrder(
        this.db.prepare("SELECT * FROM orders WHERE id = ?").get(order.id)
      );
      return {
        trip: updatedOrder.trips.find((t) => t.id === tripId),
        order: updatedOrder,
      };
    });
  }

  async recordReturn(payload, actorRole = "STAFF") {
    return this.#withTx(() => {
      const orderId = Number(payload.orderId);
      const orderItemId = Number(payload.orderItemId);
      const order = this.#hydrateOrder(
        this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId)
      );
      if (!order) throw new DomainError("Nota tidak ditemukan.", 404);
      if (order.status === "DIBATALKAN") {
        throw new DomainError("Nota yang sudah dibatalkan tidak bisa diretur.");
      }
      const orderItem = order.items.find((i) => i.id === orderItemId);
      if (!orderItem) throw new DomainError("Item nota tidak ditemukan.");

      const matRow = this.db
        .prepare("SELECT * FROM materials WHERE id = ?")
        .get(orderItem.materialId);
      const material = mapMaterial(matRow);

      const { returnQty, refundIdr } = validateReturnLine({
        orderItem,
        material,
        returnQty: payload.returnQty,
      });

      const now = new Date().toISOString();
      this.db
        .prepare("UPDATE order_items SET returned_qty = returned_qty + ? WHERE id = ?")
        .run(returnQty, orderItem.id);

      this.db
        .prepare("UPDATE materials SET stock_physical = stock_physical + ?, updated_at = ? WHERE id = ?")
        .run(returnQty, now, material.id);

      const newTotalIdr = Math.max(0, order.totalIdr - refundIdr);
      const debtReduction = Math.min(order.remainingIdr, refundIdr);
      const newRemainingIdr = Math.max(0, order.remainingIdr - refundIdr);
      const newPaidIdr = Math.min(order.paidIdr, newTotalIdr);

      const refreshedItems = this.db
        .prepare("SELECT * FROM order_items WHERE order_id = ?")
        .all(order.id)
        .map(mapOrderItem);
      const nextStatus = resolveOrderStatus({
        items: refreshedItems,
        remainingIdr: newRemainingIdr,
        currentStatus: order.status,
      });

      this.db
        .prepare(
          `UPDATE orders
           SET total_idr = ?, paid_idr = ?, remaining_idr = ?, status = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(newTotalIdr, newPaidIdr, newRemainingIdr, nextStatus, now, order.id);

      if (order.contractorId && debtReduction > 0) {
        this.db
          .prepare(
            "UPDATE contractors SET outstanding_debt_idr = MAX(0, outstanding_debt_idr - ?), updated_at = ? WHERE id = ?"
          )
          .run(debtReduction, now, order.contractorId);
      }

      const note = String(payload.note || "Retur sisa proyek layak jual").trim();
      this.db
        .prepare(
          `INSERT INTO stock_ledgers
          (material_id, order_id, trip_id, delta_physical, delta_reserved, reason, actor_role, note, created_at)
          VALUES (?, ?, NULL, ?, 0, 'RETUR_PROYEK', ?, ?, ?)`
        )
        .run(material.id, order.id, returnQty, actorRole, `${order.orderCode}: ${note}`, now);

      return {
        refundIdr,
        order: this.#hydrateOrder(
          this.db.prepare("SELECT * FROM orders WHERE id = ?").get(order.id)
        ),
      };
    });
  }

  async recordPayment(payload) {
    return this.#withTx(() => {
      const orderId = Number(payload.orderId);
      const order = this.#hydrateOrder(
        this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId)
      );
      if (!order) throw new DomainError("Nota tidak ditemukan.", 404);
      if (order.status === "DIBATALKAN") {
        throw new DomainError("Nota yang sudah dibatalkan tidak bisa dibayar.");
      }

      const amountIdr = validatePaymentAmount({
        amountIdr: Number(payload.amountIdr),
        remainingIdr: order.remainingIdr,
      });
      const method = payload.method || "TUNAI";
      if (!["TUNAI", "QRIS", "TRANSFER"].includes(method)) {
        throw new DomainError("Metode pembayaran harus TUNAI, QRIS, atau TRANSFER.");
      }

      const now = new Date().toISOString();
      const newPaidIdr = order.paidIdr + amountIdr;
      const newRemainingIdr = order.remainingIdr - amountIdr;
      const kind = newRemainingIdr === 0 ? "PELUNASAN" : "CICILAN_BON";

      this.db
        .prepare(
          `INSERT INTO payments (order_id, contractor_id, amount_idr, method, kind, paid_at, note)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          order.id,
          order.contractorId,
          amountIdr,
          method,
          kind,
          now,
          String(payload.note || "").trim()
        );

      const nextStatus = resolveOrderStatus({
        items: order.items,
        remainingIdr: newRemainingIdr,
        currentStatus: order.status,
      });

      this.db
        .prepare(
          "UPDATE orders SET paid_idr = ?, remaining_idr = ?, status = ?, updated_at = ? WHERE id = ?"
        )
        .run(newPaidIdr, newRemainingIdr, nextStatus, now, order.id);

      if (order.contractorId) {
        this.db
          .prepare(
            "UPDATE contractors SET outstanding_debt_idr = MAX(0, outstanding_debt_idr - ?), updated_at = ? WHERE id = ?"
          )
          .run(amountIdr, now, order.contractorId);
      }

      return {
        order: this.#hydrateOrder(
          this.db.prepare("SELECT * FROM orders WHERE id = ?").get(order.id)
        ),
      };
    });
  }

  async cancelOrder(orderId, reason, actorRole = "STAFF") {
    return this.#withTx(() => {
      const order = this.#hydrateOrder(
        this.db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(orderId))
      );
      if (!order) throw new DomainError("Nota tidak ditemukan.", 404);
      if (order.status !== "MENUNGGU_KIRIM") {
        throw new DomainError(
          "Pembatalan hanya diizinkan pada nota MENUNGGU_KIRIM yang belum pernah dikirim."
        );
      }
      const anyDelivered = order.items.some((i) => i.deliveredQty > 0);
      if (anyDelivered) {
        throw new DomainError("Nota dengan barang sudah dikirim tidak dapat dibatalkan.");
      }

      const now = new Date().toISOString();
      for (const it of order.items) {
        this.db
          .prepare(
            "UPDATE materials SET stock_reserved = MAX(0, stock_reserved - ?), updated_at = ? WHERE id = ?"
          )
          .run(it.orderedQty, now, it.materialId);
        this.db
          .prepare(
            `INSERT INTO stock_ledgers
            (material_id, order_id, trip_id, delta_physical, delta_reserved, reason, actor_role, note, created_at)
            VALUES (?, ?, NULL, 0, ?, 'BATAL_ORDER', ?, ?, ?)`
          )
          .run(
            it.materialId,
            order.id,
            -it.orderedQty,
            actorRole,
            `${order.orderCode}: ${String(reason || "Dibatalkan sebelum kirim")}`,
            now
          );
      }

      if (order.contractorId && order.remainingIdr > 0) {
        this.db
          .prepare(
            "UPDATE contractors SET outstanding_debt_idr = MAX(0, outstanding_debt_idr - ?), updated_at = ? WHERE id = ?"
          )
          .run(order.remainingIdr, now, order.contractorId);
      }

      this.db
        .prepare("UPDATE orders SET status = 'DIBATALKAN', remaining_idr = 0, updated_at = ? WHERE id = ?")
        .run(now, order.id);

      return this.#hydrateOrder(
        this.db.prepare("SELECT * FROM orders WHERE id = ?").get(order.id)
      );
    });
  }

  async adjustMaterialStock({ materialId, qty, mode = "RESTOCK_MASUK", note = "" }, actorRole = "ADMIN") {
    return this.#withTx(() => {
      const matRow = this.db
        .prepare("SELECT * FROM materials WHERE id = ?")
        .get(Number(materialId));
      if (!matRow) throw new DomainError("Material tidak ditemukan.", 404);
      const material = mapMaterial(matRow);
      const now = new Date().toISOString();

      let deltaPhysical = 0;
      if (mode === "RESTOCK_MASUK") {
        const addQty = normalizeQty(qty, material.allowHalfUnit, `Qty restock ${material.name}`);
        deltaPhysical = addQty;
      } else if (mode === "OPNAME") {
        const targetPhysical = Number(qty);
        if (!Number.isFinite(targetPhysical) || targetPhysical < material.stockReserved) {
          throw new DomainError(
            `Stok fisik opname tidak boleh kurang dari stok terpesan (${material.stockReserved} ${material.baseUnit}).`
          );
        }
        deltaPhysical = roundQty(targetPhysical - material.stockPhysical);
      } else {
        throw new DomainError("Mode mutasi stok tidak valid.");
      }

      this.db
        .prepare("UPDATE materials SET stock_physical = stock_physical + ?, updated_at = ? WHERE id = ?")
        .run(deltaPhysical, now, material.id);

      this.db
        .prepare(
          `INSERT INTO stock_ledgers
          (material_id, order_id, trip_id, delta_physical, delta_reserved, reason, actor_role, note, created_at)
          VALUES (?, NULL, NULL, ?, 0, ?, ?, ?, ?)`
        )
        .run(
          material.id,
          deltaPhysical,
          mode,
          actorRole,
          String(note || (mode === "RESTOCK_MASUK" ? "Barang masuk supplier" : "Penyesuaian opname")),
          now
        );

      return this.getMaterialById(material.id);
    });
  }

  async upsertContractor(payload) {
    return this.#withTx(() => {
      const name = String(payload.name || "").trim();
      const phone = String(payload.phone || "").trim();
      const projectArea = String(payload.projectArea || "").trim();
      const creditLimitIdr = Number(payload.creditLimitIdr);
      if (!name || normalizeDigits(phone).length < 6 || !projectArea) {
        throw new DomainError("Nama, nomor HP valid (min 6 digit), dan area proyek mandor wajib diisi.");
      }
      if (!Number.isInteger(creditLimitIdr) || creditLimitIdr < 0) {
        throw new DomainError("Plafon kredit harus berupa bilangan bulat >= Rp 0.");
      }

      const now = new Date().toISOString();
      if (payload.id) {
        const existing = this.db
          .prepare("SELECT * FROM contractors WHERE id = ?")
          .get(Number(payload.id));
        if (!existing) throw new DomainError("Mandor tidak ditemukan.", 404);
        this.db
          .prepare(
            "UPDATE contractors SET name = ?, phone = ?, project_area = ?, credit_limit_idr = ?, updated_at = ? WHERE id = ?"
          )
          .run(name, phone, projectArea, creditLimitIdr, now, existing.id);
        return mapContractor(
          this.db.prepare("SELECT * FROM contractors WHERE id = ?").get(existing.id)
        );
      }

      const code = this.#nextCode("contractors", "code", "MDR");
      const res = this.db
        .prepare(
          `INSERT INTO contractors
          (code, name, phone, project_area, credit_limit_idr, outstanding_debt_idr, is_active, updated_at)
          VALUES (?, ?, ?, ?, ?, 0, 1, ?)`
        )
        .run(code, name, phone, projectArea, creditLimitIdr, now);
      return mapContractor(
        this.db.prepare("SELECT * FROM contractors WHERE id = ?").get(Number(res.lastInsertRowid))
      );
    });
  }

  async updatePin({ role, newPin }) {
    if (role !== "STAFF" && role !== "ADMIN") {
      throw new DomainError("Role PIN harus STAFF atau ADMIN.");
    }
    const { salt, hash } = hashPin(newPin);
    const now = new Date().toISOString();
    return this.#withTx(() => {
      if (role === "STAFF") {
        this.db
          .prepare(
            "UPDATE store_settings SET staff_pin_salt = ?, staff_pin_hash = ?, session_epoch = session_epoch + 1, updated_at = ? WHERE id = 1"
          )
          .run(salt, hash, now);
      } else {
        this.db
          .prepare(
            "UPDATE store_settings SET admin_pin_salt = ?, admin_pin_hash = ?, session_epoch = session_epoch + 1, updated_at = ? WHERE id = 1"
          )
          .run(salt, hash, now);
      }
      return this.getSettings();
    });
  }
}
