import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createStore } from "../server/db/storeFactory.mjs";
import { createApiServer } from "../server/index.mjs";

async function startServer() {
  const store = await createStore({ dbPath: ":memory:" });
  const app = createApiServer({ store });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", () => resolve()));
  const addr = app.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    store,
    baseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        app.close(() => {
          void store.close();
          resolve();
        });
      }),
  };
}

async function req(
  baseUrl: string,
  path: string,
  options: { method?: string; body?: unknown; cookie?: string } = {}
) {
  const { method = "GET", body, cookie } = options;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, setCookie: res.headers.get("set-cookie") };
}

describe("Round 1 UMKM edge cases & dirty input gates", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("rejects dirty calculator, duplicate order items, invalid phone, and malformed JSON", async () => {
    const srv = await startServer();
    cleanups.push(srv.close);

    const badCalc = await req(srv.baseUrl, "/api/estimate", {
      method: "POST",
      body: { materialId: 2, lengthM: -3, widthM: 0, addWaste10Percent: true },
    });
    expect(badCalc.status).toBe(422);

    const rawMalformed = await fetch(`${srv.baseUrl}/api/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    expect(rawMalformed.status).toBe(400);

    const login = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "STAFF", pin: "1234" },
    });
    const cookie = String(login.setCookie).split(";")[0];

    // Duplicate materialId in single order
    const dupOrder = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "AMBIL_LANGSUNG",
        paymentPlan: "TUNAI_LUNAS",
        customerName: "Pak Budi",
        customerPhone: "081234561234",
        items: [
          { materialId: 1, qty: 2 },
          { materialId: 1, qty: 3 },
        ],
      },
    });
    expect(dupOrder.status).toBe(422);

    // Phone without >= 6 digits rejected
    const badPhone = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "AMBIL_LANGSUNG",
        paymentPlan: "TUNAI_LUNAS",
        customerName: "Pak Budi",
        customerPhone: "abc-12",
        items: [{ materialId: 5, qty: 1 }],
      },
    });
    expect(badPhone.status).toBe(422);

    // Bulk material rejects dirty 0.3 step (only 0.5 allowed)
    const badHalf = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "AMBIL_LANGSUNG",
        paymentPlan: "TUNAI_LUNAS",
        customerName: "Pak Budi",
        customerPhone: "081234561234",
        items: [{ materialId: 3, qty: 1.3 }],
      },
    });
    expect(badHalf.status).toBe(422);
  });

  it("allows homeowner DP_PROYEK without contractorId when DP >= 30% and handles cancel + overpaid return cleanly", async () => {
    const srv = await startServer();
    cleanups.push(srv.close);

    const login = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "STAFF", pin: "1234" },
    });
    const cookie = String(login.setCookie).split(";")[0];

    // 10 batang Besi @82_000 = 820_000 -> min 30% DP = 246_000
    const underDp = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "KIRIM_PROYEK",
        paymentPlan: "DP_PROYEK",
        contractorId: null,
        customerName: "Ibu Maya",
        customerPhone: "081288997766",
        deliveryAddress: "Jl. Mawar No. 5",
        initialPaidIdr: 245000,
        paymentMethod: "TRANSFER",
        items: [{ materialId: 5, qty: 10 }],
      },
    });
    expect(underDp.status).toBe(422);

    const validDp = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "KIRIM_PROYEK",
        paymentPlan: "DP_PROYEK",
        contractorId: null,
        customerName: "Ibu Maya",
        customerPhone: "081288997766",
        deliveryAddress: "Jl. Mawar No. 5",
        initialPaidIdr: 246000,
        paymentMethod: "TRANSFER",
        items: [{ materialId: 5, qty: 10 }],
      },
    });
    expect(validDp.status).toBe(201);
    const dpOrderId = validDp.json.order.id as number;

    // Verify stockReserved increased by 10 then released cleanly upon cancel
    const matsBeforeCancel = await req(srv.baseUrl, "/api/materials");
    const besiBefore = matsBeforeCancel.json.materials.find((m: { id: number }) => m.id === 5);
    expect(besiBefore.stockReserved).toBe(10);

    const cancelled = await req(srv.baseUrl, `/api/orders/${dpOrderId}/cancel`, {
      method: "POST",
      cookie,
      body: { reason: "Salah alamat" },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json.order.status).toBe("DIBATALKAN");

    const matsAfterCancel = await req(srv.baseUrl, "/api/materials");
    const besiAfter = matsAfterCancel.json.materials.find((m: { id: number }) => m.id === 5);
    expect(besiAfter.stockReserved).toBe(0);

    // Overpaid return edge case: walk-in AMBIL_LANGSUNG (paid 100%) returns 1 kaleng Cat
    const walkIn = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "AMBIL_LANGSUNG",
        paymentPlan: "TUNAI_LUNAS",
        customerName: "Pak Joko",
        customerPhone: "081900112233",
        items: [{ materialId: 6, qty: 3 }], // 3 * 155_000 = 465_000
      },
    });
    expect(walkIn.status).toBe(201);
    const catItemId = walkIn.json.order.items[0].id as number;

    const walkInRet = await req(srv.baseUrl, "/api/returns", {
      method: "POST",
      cookie,
      body: {
        orderId: walkIn.json.order.id,
        orderItemId: catItemId,
        returnQty: 1,
        note: "1 kaleng segel utuh dikembalikan",
      },
    });
    expect(walkInRet.status).toBe(201);
    expect(walkInRet.json.order.totalIdr).toBe(310000);
    expect(walkInRet.json.order.paidIdr).toBe(310000);
    expect(walkInRet.json.order.remainingIdr).toBe(0);
    expect(walkInRet.json.order.status).toBe("SELESAI_LUNAS");
  });

  it("blocks walk-in purchase from consuming stock already reserved for projects", async () => {
    const srv = await startServer();
    cleanups.push(srv.close);

    const login = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "STAFF", pin: "1234" },
    });
    const cookie = String(login.setCookie).split(";")[0];

    // Semen physical=120, reserved=64 -> available=56. Attempting 57 walk-in must fail!
    const overAvail = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "AMBIL_LANGSUNG",
        paymentPlan: "TUNAI_LUNAS",
        customerName: "Proyek Lain",
        customerPhone: "081277778888",
        items: [{ materialId: 1, qty: 57 }],
      },
    });
    expect(overAvail.status).toBe(422);

    // Exact boundary 56 passes
    const exactAvail = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "AMBIL_LANGSUNG",
        paymentPlan: "TUNAI_LUNAS",
        customerName: "Proyek Pas",
        customerPhone: "081277778888",
        items: [{ materialId: 1, qty: 56 }],
      },
    });
    expect(exactAvail.status).toBe(201);
  });
});
