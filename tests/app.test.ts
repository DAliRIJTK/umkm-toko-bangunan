import { describe, expect, it } from "vitest";
import { MongoClient } from "mongodb";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { CATEGORY_LABELS, STATUS_META, formatIdr, formatQty } from "../src/lib/format";
import { PublicCatalogSection } from "../src/components/PublicCatalogSection";
import { TrackingView } from "../src/components/TrackingView";
import { PinLoginGate } from "../src/components/PinLoginGate";

describe("frontend formatting, React SSR render & offline dependencies", () => {
  it("loads mongodb driver offline and formats IDR & quantities cleanly", () => {
    expect(typeof MongoClient).toBe("function");
    expect(formatIdr(5420000)).toBe("Rp 5.420.000");
    expect(formatQty(14.5, "m3")).toBe("14.5 m3");
    expect(formatQty(20, "sak")).toBe("20 sak");
    expect(STATUS_META.SEBAGIAN_TERKIRIM.label).toBe("SEBAGIAN TERKIRIM");
    expect(CATEGORY_LABELS.KERAMIK_LANTAI).toBe("Keramik & Granit");
  });

  it("renders PublicCatalogSection with dynamic SKU count, stock badges, and zero leaked PINs", () => {
    const html = renderToStaticMarkup(
      createElement(PublicCatalogSection, {
        store: { storeName: "TB Sinar Karya", addressArea: "Sukamaju", minDpPercent: 30 },
        materials: [
          {
            id: 1,
            sku: "MAT-SMN-50",
            name: "Semen Tiga Roda 50 kg",
            category: "SEMEN_PEREKAT",
            baseUnit: "sak",
            allowHalfUnit: false,
            isReturnable: true,
            coverageM2PerUnit: 8,
            retailPriceIdr: 68000,
            wholesaleMinQty: 20,
            wholesalePriceIdr: 65000,
            stockPhysical: 20,
            stockReserved: 20,
            stockAvailable: 0,
            minAlertStock: 10,
            isActive: true,
            updatedAt: "2026-12-01T08:00:00.000Z",
          },
        ],
        onNavigateTrack: () => {},
        onQuickOrderMaterial: () => {},
      })
    );
    expect(html).toContain("1 SKU Aktif");
    expect(html).toContain("Habis");
    expect(html).toContain("Stok Habis");

    const trackHtml = renderToStaticMarkup(createElement(TrackingView, {}));
    expect(trackHtml).toContain("Lacak Status Pengiriman");

    const loginHtml = renderToStaticMarkup(
      createElement(PinLoginGate, {
        requiredRole: "ADMIN",
        currentAuth: { authenticated: false, role: null },
        onAuthenticated: () => {},
      })
    );
    expect(loginHtml).not.toContain("1234");
    expect(loginHtml).not.toContain("2468");
  });
});
