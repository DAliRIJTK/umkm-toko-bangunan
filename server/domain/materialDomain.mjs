const EPS = 1e-6;

export class DomainError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.name = "DomainError";
    this.status = status;
  }
}

export function roundQty(value) {
  return Math.round(Number(value) * 10000) / 10000;
}

export function normalizeQty(rawQty, allowHalfUnit = false, label = "Jumlah") {
  const qty = Number(rawQty);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new DomainError(`${label} harus lebih besar dari 0.`);
  }
  if (!allowHalfUnit) {
    if (Math.abs(qty - Math.round(qty)) > EPS) {
      throw new DomainError(`${label} untuk material ini harus satuan bulat.`);
    }
    return Math.round(qty);
  }
  const doubled = qty * 2;
  if (Math.abs(doubled - Math.round(doubled)) > EPS) {
    throw new DomainError(`${label} material curah harus kelipatan 0.5.`);
  }
  return Math.round(doubled) / 2;
}

export function normalizeOpnameTarget(rawQty, allowHalfUnit = false, label = "Stok opname") {
  const qty = Number(rawQty);
  if (!Number.isFinite(qty) || qty < 0) {
    throw new DomainError(`${label} harus berupa angka >= 0.`);
  }
  if (qty === 0) return 0;
  return normalizeQty(qty, allowHalfUnit, label);
}

export function calculateCoverageEstimate({
  material,
  lengthM,
  widthM,
  addWaste10Percent = true,
}) {
  if (!material || !material.coverageM2PerUnit || material.coverageM2PerUnit <= 0) {
    throw new DomainError("Material ini tidak mendukung kalkulator luas m2.");
  }
  const len = Number(lengthM);
  const wid = Number(widthM);
  if (!Number.isFinite(len) || len <= 0 || !Number.isFinite(wid) || wid <= 0) {
    throw new DomainError("Panjang dan lebar area harus lebih dari 0 meter.");
  }
  const rawAreaM2 = Math.round(len * wid * 10000) / 10000;
  const effectiveAreaM2 = addWaste10Percent
    ? Math.round(rawAreaM2 * 1.1 * 10000) / 10000
    : rawAreaM2;
  const ratio = Number((effectiveAreaM2 / material.coverageM2PerUnit).toFixed(6));
  const neededUnits = Math.max(1, Math.ceil(ratio));
  const appliedTier = neededUnits >= material.wholesaleMinQty ? "GROSIR" : "ECERAN";
  const unitPriceIdr =
    appliedTier === "GROSIR" ? material.wholesalePriceIdr : material.retailPriceIdr;

  return {
    materialId: material.id,
    sku: material.sku,
    materialName: material.name,
    baseUnit: material.baseUnit,
    rawAreaM2,
    effectiveAreaM2,
    neededUnits,
    appliedTier,
    unitPriceIdr,
    estimatedTotalIdr: Math.round(neededUnits * unitPriceIdr),
  };
}

export function computeOrderPricing(requestedItems, materialsById) {
  if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
    throw new DomainError("Nota harus berisi minimal 1 item material.");
  }
  const seenIds = new Set();
  const items = [];
  let totalIdr = 0;

  for (const row of requestedItems) {
    const materialId = Number(row?.materialId);
    if (!Number.isInteger(materialId) || materialId <= 0) {
      throw new DomainError("Material item tidak valid.");
    }
    if (seenIds.has(materialId)) {
      throw new DomainError("Material yang sama tidak boleh muncul ganda dalam satu nota.");
    }
    seenIds.add(materialId);

    const material = materialsById.get(materialId);
    if (!material || material.isActive === false) {
      throw new DomainError(`Material ID ${materialId} tidak ditemukan atau nonaktif.`);
    }

    const qty = normalizeQty(row.qty, Boolean(material.allowHalfUnit), `Qty ${material.name}`);
    const available = roundQty(material.stockPhysical - material.stockReserved);
    if (qty > available + EPS) {
      throw new DomainError(
        `Stok tersedia ${material.name} tidak mencukupi (tersedia ${available} ${material.baseUnit}).`
      );
    }

    const appliedTier = qty >= material.wholesaleMinQty ? "GROSIR" : "ECERAN";
    const unitPriceIdr =
      appliedTier === "GROSIR" ? material.wholesalePriceIdr : material.retailPriceIdr;
    const subtotalIdr = Math.round(qty * unitPriceIdr);
    totalIdr += subtotalIdr;

    items.push({
      materialId: material.id,
      sku: material.sku,
      materialName: material.name,
      baseUnit: material.baseUnit,
      isReturnable: Boolean(material.isReturnable),
      orderedQty: qty,
      unitPriceIdr,
      appliedTier,
      subtotalIdr,
    });
  }

  return { items, totalIdr };
}

export function validateCreditLimit({ contractor, unpaidIdr }) {
  if (!contractor || !contractor.isActive) {
    throw new DomainError("Akun mandor tidak ditemukan atau sudah dinonaktifkan.");
  }
  const unpaid = Math.round(Number(unpaidIdr));
  if (!Number.isFinite(unpaid) || unpaid < 0) {
    throw new DomainError("Nominal bon tidak valid.");
  }
  const remainingLimit = Math.max(0, contractor.creditLimitIdr - contractor.outstandingDebtIdr);
  if (contractor.outstandingDebtIdr + unpaid > contractor.creditLimitIdr) {
    throw new DomainError(
      `Plafon bon ${contractor.name} terlampaui (sisa plafon Rp ${remainingLimit.toLocaleString("id-ID")}, tambahan bon Rp ${unpaid.toLocaleString("id-ID")}).`
    );
  }
}

export function validateOrderCreationInputs({
  payload,
  materialsById,
  contractor,
  minDpPercent,
  digitsOnly,
}) {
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

  const customerName = String(payload.customerName || contractor?.name || "").trim();
  const customerPhone = String(payload.customerPhone || contractor?.phone || "").trim();
  const deliveryAddress = String(
    payload.deliveryAddress ||
      (fulfillmentMode === "AMBIL_LANGSUNG" ? "Ambil di Toko" : contractor?.projectArea || "")
  ).trim();

  if (!customerName || digitsOnly(customerPhone).length < 6) {
    throw new DomainError("Nama pelanggan dan nomor HP valid (minimal 6 digit angka) wajib diisi.");
  }
  if (fulfillmentMode === "KIRIM_PROYEK" && !deliveryAddress) {
    throw new DomainError("Alamat kirim proyek wajib diisi.");
  }

  const initialPaidIdr =
    paymentPlan === "TUNAI_LUNAS"
      ? totalIdr
      : Math.round(Number(payload.initialPaidIdr || 0));

  if (!Number.isInteger(initialPaidIdr) || initialPaidIdr < 0 || initialPaidIdr > totalIdr) {
    throw new DomainError("Nominal pembayaran awal tidak valid.");
  }

  if (paymentPlan === "DP_PROYEK") {
    const minDp = Math.ceil((totalIdr * minDpPercent) / 100);
    if (initialPaidIdr < minDp) {
      throw new DomainError(
        `Skema DP Proyek mewajibkan DP minimal ${minDpPercent}% (Rp ${minDp.toLocaleString("id-ID")}).`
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

  return {
    fulfillmentMode,
    paymentPlan,
    paymentMethod,
    customerName,
    customerPhone,
    deliveryAddress,
    items,
    totalIdr,
    initialPaidIdr,
    remainingIdr,
  };
}

export function validateDeliveryLine({ orderItem, material, shipQty }) {
  const normalizedQty = normalizeQty(
    shipQty,
    Boolean(material?.allowHalfUnit),
    `Qty kirim ${orderItem.materialName}`
  );
  const remainingToDeliver = roundQty(
    Math.max(0, Number(orderItem.orderedQty) - Number(orderItem.deliveredQty))
  );
  if (normalizedQty > remainingToDeliver + EPS) {
    throw new DomainError(
      `Jumlah kirim ${orderItem.materialName} melebihi sisa belum terkirim (${remainingToDeliver}).`
    );
  }
  if (normalizedQty > Number(material.stockPhysical) + EPS) {
    throw new DomainError(
      `Stok fisik gudang ${orderItem.materialName} tidak mencukupi (${material.stockPhysical}).`
    );
  }
  return normalizedQty;
}

export function validateReturnLine({ orderItem, material, returnQty }) {
  if (!orderItem.isReturnable || !material?.isReturnable) {
    throw new DomainError(
      `Material ${orderItem.materialName} bersifat curah/habis pakai dan tidak dapat diretur.`
    );
  }
  const normalizedQty = normalizeQty(
    returnQty,
    Boolean(material.allowHalfUnit),
    `Qty retur ${orderItem.materialName}`
  );
  const maxReturnable = roundQty(orderItem.deliveredQty - orderItem.returnedQty);
  if (normalizedQty > maxReturnable + EPS) {
    throw new DomainError(
      `Qty retur ${orderItem.materialName} melebihi jumlah yang sudah terkirim (${maxReturnable}).`
    );
  }
  const refundIdr = Math.round(normalizedQty * orderItem.unitPriceIdr);
  return { returnQty: normalizedQty, refundIdr };
}

export function validatePaymentAmount({ amountIdr, remainingIdr }) {
  const amount = Number(amountIdr);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new DomainError("Nominal pembayaran harus bilangan bulat lebih dari Rp 0.");
  }
  if (amount > remainingIdr) {
    throw new DomainError(
      `Nominal pembayaran Rp ${amount.toLocaleString("id-ID")} melebihi sisa tagihan Rp ${remainingIdr.toLocaleString("id-ID")}.`
    );
  }
  return amount;
}

export function resolveOrderStatus({ items, remainingIdr, currentStatus = "MENUNGGU_KIRIM" }) {
  if (currentStatus === "DIBATALKAN") {
    return "DIBATALKAN";
  }
  let totalDelivered = 0;
  let totalRemaining = 0;

  for (const item of items) {
    const delivered = Number(item.deliveredQty || 0);
    const ordered = Number(item.orderedQty || 0);
    totalDelivered += delivered;
    totalRemaining += Math.max(0, ordered - delivered);
  }

  if (totalRemaining <= EPS) {
    return remainingIdr <= 0 ? "SELESAI_LUNAS" : "TERKIRIM_PENUH";
  }
  if (totalDelivered > EPS) {
    return "SEBAGIAN_TERKIRIM";
  }
  return "MENUNGGU_KIRIM";
}
