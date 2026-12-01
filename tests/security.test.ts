import { describe, expect, it } from "vitest";
import {
  createSessionToken,
  formatContractorInvoiceWhatsapp,
  hashPin,
  maskPhone,
  verifyPin,
  verifyPhoneLast4,
  verifySessionToken,
} from "../server/domain/security.mjs";

describe("security & privacy helpers", () => {
  it("hashes and verifies PIN using PBKDF2-HMAC-SHA256", () => {
    const { salt, hash } = hashPin("2468");
    expect(salt).toHaveLength(32);
    expect(hash).toHaveLength(64);
    expect(verifyPin("2468", salt, hash)).toBe(true);
    expect(verifyPin("1234", salt, hash)).toBe(false);
  });

  it("signs session tokens and invalidates on epoch bump or tampering", () => {
    const secret = "a".repeat(64);
    const token = createSessionToken({ role: "ADMIN", epoch: 1, secret, ttlMs: 60_000 });
    expect(verifySessionToken(token, { secret, currentEpoch: 1 })?.role).toBe("ADMIN");
    expect(verifySessionToken(token, { secret, currentEpoch: 2 })).toBeNull();
    expect(verifySessionToken(`${token}x`, { secret, currentEpoch: 1 })).toBeNull();
  });

  it("masks phone numbers and verifies last 4 digits safely", () => {
    expect(maskPhone("081234567890")).toBe("0812-****-7890");
    expect(verifyPhoneLast4("0812-3456-7890", "7890")).toBe(true);
    expect(verifyPhoneLast4("081234567890", "1111")).toBe(false);
  });

  it("formats WhatsApp invoice summary without leaking secrets", () => {
    const msg = formatContractorInvoiceWhatsapp({
      storeName: "TB Sinar Karya",
      contractorName: "Pak Hendri",
      orderCode: "TB-261201-01",
      totalIdr: 5320000,
      paidIdr: 1770000,
      remainingIdr: 3550000,
    });
    expect(msg).toContain("TB Sinar Karya");
    expect(msg).toContain("TB-261201-01");
    expect(msg).toContain("3.550.000");
  });
});
