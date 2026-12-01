import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createStore } from "../server/db/storeFactory.mjs";
import { getMongoSchemaValidators } from "../server/db/mongoStore.mjs";
import { createApiServer } from "../server/index.mjs";

async function startTestServer() {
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
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, json, setCookie };
}

describe("NotaBangun store & HTTP API end-to-end", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("exposes valid MongoDB 7 $jsonSchema blueprint definitions", () => {
    const schemas = getMongoSchemaValidators();
    expect(Object.keys(schemas)).toEqual(
      expect.arrayContaining([
        "materials",
        "contractors",
        "orders",
        "delivery_trips",
        "payments",
        "stock_ledgers",
        "store_settings",
      ])
    );
    expect(schemas.materials.$jsonSchema.required).toContain("stockPhysical");
  });

  it("serves public catalog, calculator, and privacy-protected /api/track", async () => {
    const srv = await startTestServer();
    cleanups.push(srv.close);

    const health = await req(srv.baseUrl, "/api/health");
    expect(health.status).toBe(200);
    expect(health.json.driver).toBe("sqlite");

    const mats = await req(srv.baseUrl, "/api/materials");
    expect(mats.status).toBe(200);
    expect(mats.json.materials.length).toBe(6);

    const est = await req(srv.baseUrl, "/api/estimate", {
      method: "POST",
      body: { materialId: 2, lengthM: 4.5, widthM: 4.0, addWaste10Percent: true },
    });
    expect(est.status).toBe(200);
    expect(est.json.neededUnits).toBe(20);

    const unauth = await req(srv.baseUrl, "/api/orders");
    expect(unauth.status).toBe(401);

    const badTrack = await req(srv.baseUrl, "/api/track?code=TB-261201-01&phoneLast4=0000");
    expect(badTrack.status).toBe(404);

    const okTrack = await req(srv.baseUrl, "/api/track?code=TB-261201-01&phoneLast4=7890");
    expect(okTrack.status).toBe(200);
    expect(okTrack.json.order.maskedPhone).toBe("0812-****-7890");
    expect(okTrack.json.order.status).toBe("SEBAGIAN_TERKIRIM");
    expect(okTrack.json.trips.length).toBe(1);
  });

  it("enforces tiered PIN auth, rate limit, and sessionEpoch revocation", async () => {
    const srv = await startTestServer();
    cleanups.push(srv.close);

    for (let i = 0; i < 5; i++) {
      const fail = await req(srv.baseUrl, "/api/auth/login", {
        method: "POST",
        body: { role: "STAFF", pin: "9999" },
      });
      expect(fail.status).toBe(401);
    }
    const locked = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "STAFF", pin: "1234" },
    });
    expect(locked.status).toBe(429);

    const adminLogin = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "ADMIN", pin: "2468" },
    });
    expect(adminLogin.status).toBe(200);
    const adminCookie = String(adminLogin.setCookie).split(";")[0];

    const changePin = await req(srv.baseUrl, "/api/admin/pin", {
      method: "POST",
      cookie: adminCookie,
      body: { role: "ADMIN", newPin: "5678" },
    });
    expect(changePin.status).toBe(200);

    const staleSession = await req(srv.baseUrl, "/api/orders", { cookie: adminCookie });
    expect(staleSession.status).toBe(401);

    const newLogin = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "ADMIN", pin: "5678" },
    });
    expect(newLogin.status).toBe(200);
  });

  it("runs atomic order reservation, credit limit gate, partial SJ, return, payment & cancel", async () => {
    const srv = await startTestServer();
    cleanups.push(srv.close);

    const login = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "STAFF", pin: "1234" },
    });
    const staffCookie = String(login.setCookie).split(";")[0];

    const forbidden = await req(srv.baseUrl, "/api/admin/restock", {
      method: "POST",
      cookie: staffCookie,
      body: { materialId: 1, qty: 10, note: "Test" },
    });
    expect(forbidden.status).toBe(403);

    // Bang Agus (contractorId=2) limit 6_000_000, debt 4_160_000 (sisa plafon 1_840_000)
    const overCredit = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie: staffCookie,
      body: {
        fulfillmentMode: "KIRIM_PROYEK",
        paymentPlan: "BON_MANDOR",
        contractorId: 2,
        initialPaidIdr: 200000,
        paymentMethod: "TUNAI",
        items: [{ materialId: 5, qty: 30 }], // 30 * 78_000 = 2_340_000 -> unpaid 2_140_000 > 1_840_000
      },
    });
    expect(overCredit.status).toBe(422);

    const created = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie: staffCookie,
      body: {
        fulfillmentMode: "KIRIM_PROYEK",
        paymentPlan: "BON_MANDOR",
        contractorId: 3,
        initialPaidIdr: 500000,
        paymentMethod: "TRANSFER",
        deliveryAddress: "Jl. Kenanga Blok C",
        items: [
          { materialId: 1, qty: 20 },
          { materialId: 3, qty: 1.5 },
        ],
      },
    });
    expect(created.status).toBe(201);
    const orderId = created.json.order.id as number;
    expect(created.json.order.totalIdr).toBe(1810000);
    expect(created.json.order.remainingIdr).toBe(1310000);

    const semenItem = created.json.order.items.find((i: { materialId: number }) => i.materialId === 1);
    const pasirItem = created.json.order.items.find((i: { materialId: number }) => i.materialId === 3);

    const trip1 = await req(srv.baseUrl, "/api/deliveries", {
      method: "POST",
      cookie: staffCookie,
      body: {
        orderId,
        driverName: "Pak Tono",
        vehicleLabel: "Pikap L300",
        items: [
          { orderItemId: semenItem.id, shipQty: 10 },
          { orderItemId: pasirItem.id, shipQty: 1.5 },
        ],
      },
    });
    expect(trip1.status).toBe(201);
    expect(trip1.json.order.status).toBe("SEBAGIAN_TERKIRIM");

    const cancelAfterShip = await req(srv.baseUrl, `/api/orders/${orderId}/cancel`, {
      method: "POST",
      cookie: staffCookie,
      body: { reason: "Batal" },
    });
    expect(cancelAfterShip.status).toBe(422);

    const badRet = await req(srv.baseUrl, "/api/returns", {
      method: "POST",
      cookie: staffCookie,
      body: { orderId, orderItemId: pasirItem.id, returnQty: 0.5, note: "Sisa" },
    });
    expect(badRet.status).toBe(422);

    const okRet = await req(srv.baseUrl, "/api/returns", {
      method: "POST",
      cookie: staffCookie,
      body: { orderId, orderItemId: semenItem.id, returnQty: 2, note: "Kelebihan proyek" },
    });
    expect(okRet.status).toBe(201);
    expect(okRet.json.order.remainingIdr).toBe(1180000);

    const trip2 = await req(srv.baseUrl, "/api/deliveries", {
      method: "POST",
      cookie: staffCookie,
      body: {
        orderId,
        driverName: "Pak Tono",
        vehicleLabel: "Pikap L300",
        items: [{ orderItemId: semenItem.id, shipQty: 10 }],
      },
    });
    expect(trip2.status).toBe(201);
    expect(trip2.json.order.status).toBe("TERKIRIM_PENUH");

    const settle = await req(srv.baseUrl, "/api/payments", {
      method: "POST",
      cookie: staffCookie,
      body: { orderId, amountIdr: 1180000, method: "QRIS", note: "Pelunasan mingguan" },
    });
    expect(settle.status).toBe(201);
    expect(settle.json.order.status).toBe("SELESAI_LUNAS");
    expect(settle.json.order.remainingIdr).toBe(0);

    const adminLogin = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "ADMIN", pin: "2468" },
    });
    const adminCookie = String(adminLogin.setCookie).split(";")[0];
    const updContractor = await req(srv.baseUrl, "/api/admin/contractors", {
      method: "POST",
      cookie: adminCookie,
      body: {
        id: 2,
        name: "Bang Agus",
        phone: "081398765432",
        projectArea: "Renovasi Ruko Melati",
        creditLimitIdr: 8500000,
      },
    });
    expect(updContractor.status).toBe(200);
    expect(updContractor.json.contractor.creditLimitIdr).toBe(8500000);
  });
});
