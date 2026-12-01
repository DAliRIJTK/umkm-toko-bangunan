import { describe, expect, it } from "vitest";
import { MongoClient } from "mongodb";
import { CATEGORY_LABELS, STATUS_META, formatIdr, formatQty } from "../src/lib/format";

describe("frontend formatting & offline dependencies", () => {
  it("loads mongodb driver offline and formats IDR & quantities cleanly", () => {
    expect(typeof MongoClient).toBe("function");
    expect(formatIdr(5420000)).toBe("Rp 5.420.000");
    expect(formatQty(14.5, "m3")).toBe("14.5 m3");
    expect(formatQty(20, "sak")).toBe("20 sak");
    expect(STATUS_META.SEBAGIAN_TERKIRIM.label).toBe("SEBAGIAN TERKIRIM");
    expect(CATEGORY_LABELS.KERAMIK_LANTAI).toBe("Keramik & Granit");
  });
});
