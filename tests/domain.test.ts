import { describe, expect, it } from "vitest";
import {
  calculateCoverageEstimate,
  computeOrderPricing,
  resolveOrderStatus,
  validateCreditLimit,
  validateDeliveryLine,
  validatePaymentAmount,
  validateReturnLine,
} from "../server/domain/materialDomain.mjs";

const ceramicMaterial = {
  id: 2,
  sku: "MAT-KRM-40",
  name: "Keramik Lantai Granit 40x40",
  baseUnit: "dus",
  allowHalfUnit: false,
  isReturnable: true,
  coverageM2PerUnit: 1.0,
  retailPriceIdr: 76000,
  wholesaleMinQty: 25,
  wholesalePriceIdr: 71000,
  stockPhysical: 85,
  stockReserved: 15,
};

const sandMaterial = {
  id: 3,
  sku: "MAT-PSR-MT",
  name: "Pasir Beton Lumajang",
  baseUnit: "m3",
  allowHalfUnit: true,
  isReturnable: false,
  coverageM2PerUnit: null,
  retailPriceIdr: 340000,
  wholesaleMinQty: 3,
  wholesalePriceIdr: 320000,
  stockPhysical: 14.5,
  stockReserved: 2.0,
};

describe("materialDomain pure rules", () => {
  it("rounds coverage area up to whole units and applies wholesale tier", () => {
    const est = calculateCoverageEstimate({
      material: ceramicMaterial,
      lengthM: 5,
      widthM: 5,
      addWaste10Percent: true,
    });
    // 25 m2 * 1.1 = 27.5 -> ceil = 28 dus (>= 25 wholesale tier)
    expect(est.rawAreaM2).toBe(25);
    expect(est.neededUnits).toBe(28);
    expect(est.appliedTier).toBe("GROSIR");
    expect(est.unitPriceIdr).toBe(71000);
    expect(est.estimatedTotalIdr).toBe(28 * 71000);
  });

  it("rejects fractional qty for non-bulk material and enforces available stock", () => {
    expect(() =>
      computeOrderPricing(
        [{ materialId: 2, qty: 1.5 }],
        new Map([[2, ceramicMaterial]])
      )
    ).toThrow(/satuan bulat/i);

    expect(() =>
      computeOrderPricing(
        [{ materialId: 2, qty: 71 }], // available = 85 - 15 = 70
        new Map([[2, ceramicMaterial]])
      )
    ).toThrow(/stok tersedia/i);

    const bulk = computeOrderPricing(
      [{ materialId: 3, qty: 3.5 }],
      new Map([[3, sandMaterial]])
    );
    expect(bulk.totalIdr).toBe(Math.round(3.5 * 320000));
    expect(bulk.items[0].appliedTier).toBe("GROSIR");
  });

  it("blocks contractor credit orders exceeding creditLimitIdr", () => {
    expect(() =>
      validateCreditLimit({
        contractor: { id: 2, name: "Bang Agus", creditLimitIdr: 6000000, outstandingDebtIdr: 4900000, isActive: true },
        unpaidIdr: 1440000,
      })
    ).toThrow(/plafon/i);

    expect(() =>
      validateCreditLimit({
        contractor: { id: 2, name: "Bang Agus", creditLimitIdr: 6000000, outstandingDebtIdr: 4900000, isActive: true },
        unpaidIdr: 1100000,
      })
    ).not.toThrow();
  });

  it("enforces partial delivery bounds and returnable rules", () => {
    expect(() =>
      validateDeliveryLine({
        orderItem: { orderedQty: 60, deliveredQty: 20, returnedQty: 0, materialName: "Semen" },
        material: { stockPhysical: 100, allowHalfUnit: false },
        shipQty: 41,
      })
    ).toThrow(/melebihi sisa/i);

    expect(() =>
      validateReturnLine({
        orderItem: { orderedQty: 2, deliveredQty: 2, returnedQty: 0, isReturnable: false, materialName: "Pasir" },
        material: sandMaterial,
        returnQty: 1,
      })
    ).toThrow(/tidak dapat diretur/i);

    const ret = validateReturnLine({
      orderItem: { orderedQty: 20, deliveredQty: 10, returnedQty: 2, isReturnable: true, unitPriceIdr: 76000, materialName: "Keramik" },
      material: ceramicMaterial,
      returnQty: 3,
    });
    expect(ret.refundIdr).toBe(3 * 76000);
  });

  it("rejects zero/negative/overpayments and computes order status transitions", () => {
    expect(() => validatePaymentAmount({ amountIdr: 0, remainingIdr: 500000 })).toThrow();
    expect(() => validatePaymentAmount({ amountIdr: 600000, remainingIdr: 500000 })).toThrow(/melebihi sisa/i);

    expect(
      resolveOrderStatus({
        items: [{ orderedQty: 60, deliveredQty: 20, returnedQty: 0 }],
        remainingIdr: 3550000,
      })
    ).toBe("SEBAGIAN_TERKIRIM");

    expect(
      resolveOrderStatus({
        items: [{ orderedQty: 60, deliveredQty: 55, returnedQty: 5 }],
        remainingIdr: 0,
      })
    ).toBe("SELESAI_LUNAS");
  });
});
