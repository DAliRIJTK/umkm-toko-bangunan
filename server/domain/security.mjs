import crypto from "node:crypto";

const PBKDF2_ITERATIONS = 120_000;
const KEY_LEN = 32;
const DIGEST = "sha256";

export function validatePinFormat(pin) {
  const clean = String(pin ?? "").trim();
  if (!/^\d{4,8}$/.test(clean)) {
    throw new Error("PIN harus terdiri dari 4 sampai 8 digit angka.");
  }
  return clean;
}

export function hashPin(pin, existingSalt = null) {
  const clean = validatePinFormat(pin);
  const salt = existingSalt || crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .pbkdf2Sync(clean, salt, PBKDF2_ITERATIONS, KEY_LEN, DIGEST)
    .toString("hex");
  return { salt, hash };
}

export function verifyPin(pin, salt, expectedHash) {
  if (!salt || !expectedHash || typeof pin !== "string") {
    return false;
  }
  const clean = pin.trim();
  if (!/^\d{4,8}$/.test(clean)) {
    return false;
  }
  const derived = crypto.pbkdf2Sync(clean, salt, PBKDF2_ITERATIONS, KEY_LEN, DIGEST);
  const expectedBuf = Buffer.from(expectedHash, "hex");
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function createSessionToken({ role, epoch, secret, ttlMs = 8 * 60 * 60 * 1000 }) {
  if (!secret || secret.length < 32) {
    throw new Error("Session secret minimal 32 karakter.");
  }
  const payload = {
    role,
    epoch: Number(epoch),
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token, { secret, currentEpoch }) {
  if (!token || typeof token !== "string" || !secret) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (
      !payload ||
      (payload.role !== "STAFF" && payload.role !== "ADMIN") ||
      Number(payload.epoch) !== Number(currentEpoch) ||
      Number(payload.exp) <= Date.now()
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export class RateLimiter {
  constructor(maxAttempts = 5, windowMs = 15 * 60 * 1000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.records = new Map();
  }

  check(key, now = Date.now()) {
    const rec = this.records.get(key);
    if (!rec) return { allowed: true, retryAfterSec: 0 };
    if (rec.lockedUntil > now) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000),
      };
    }
    if (rec.lockedUntil && rec.lockedUntil <= now) {
      this.records.delete(key);
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(key, now = Date.now()) {
    const current = this.records.get(key) || { count: 0, lockedUntil: 0 };
    const nextCount = current.count + 1;
    const lockedUntil = nextCount >= this.maxAttempts ? now + this.windowMs : 0;
    this.records.set(key, { count: nextCount, lockedUntil });
    return { count: nextCount, lockedUntil };
  }

  reset(key) {
    this.records.delete(key);
  }
}

export function normalizeDigits(raw) {
  return String(raw ?? "").replace(/\D/g, "");
}

export function maskPhone(phone) {
  const digits = normalizeDigits(phone);
  if (digits.length < 7) {
    return digits ? `****-${digits.slice(-2)}` : "-";
  }
  return `${digits.slice(0, 4)}-****-${digits.slice(-4)}`;
}

export function verifyPhoneLast4(storedPhone, inputLast4) {
  const digits = normalizeDigits(storedPhone);
  const candidate = normalizeDigits(inputLast4);
  if (digits.length < 4 || candidate.length !== 4) {
    return false;
  }
  const actualBuf = Buffer.from(digits.slice(-4), "utf8");
  const candBuf = Buffer.from(candidate, "utf8");
  return crypto.timingSafeEqual(actualBuf, candBuf);
}

export function formatIdr(amount) {
  return `Rp ${Math.round(Number(amount || 0)).toLocaleString("id-ID")}`;
}

export function formatContractorInvoiceWhatsapp({
  storeName,
  contractorName,
  orderCode,
  totalIdr,
  paidIdr,
  remainingIdr,
}) {
  return [
    `*${storeName} — Ringkasan Nota & Bon Material*`,
    `Kepada: ${contractorName}`,
    `Kode Nota: ${orderCode}`,
    `Total Tagihan: ${formatIdr(totalIdr)}`,
    `Sudah Terbayar: ${formatIdr(paidIdr)}`,
    `Sisa Tagihan: ${formatIdr(remainingIdr)}`,
    `Pantau kiriman & rincian item di portal Lacak Kiriman toko.`,
  ].join("\n");
}

export function formatDeliveryTripWhatsapp({
  storeName,
  tripCode,
  orderCode,
  customerName,
  driverName,
  vehicleLabel,
  items,
}) {
  const lines = items.map(
    (it) => `- ${it.materialName}: ${it.shippedQty} ${it.baseUnit}`
  );
  return [
    `*${storeName} — Surat Jalan ${tripCode}*`,
    `Nota: ${orderCode} (${customerName})`,
    `Armada: ${vehicleLabel} • Sopir: ${driverName}`,
    `Muatan Trip Ini:`,
    ...lines,
  ].join("\n");
}
