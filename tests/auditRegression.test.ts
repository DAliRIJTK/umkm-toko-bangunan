import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createStore } from "../server/db/storeFactory.mjs";
import { getMongoSchemaValidators } from "../server/db/mongoStore.mjs";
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

describe("Round 2 audit regression gates", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("conserves stockReserved with zero leak across partial delivery, return, and completion", async () => {
    const srv = await startServer();
    cleanups.push(srv.close);

    const login = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "STAFF", pin: "1234" },
    });
    const cookie = String(login.setCookie).split(";")[0];

    const initialMats = await req(srv.baseUrl, "/api/materials");
    const initialSemen = initialMats.json.materials.find((m: { id: number }) => m.id === 1);
    const baselineReserved = initialSemen.stockReserved as number;

    const orderRes = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie,
      body: {
        fulfillmentMode: "KIRIM_PROYEK",
        paymentPlan: "BON_MANDOR",
        contractorId: 3,
        initialPaidIdr: 0,
        paymentMethod: "TUNAI",
        items: [{ materialId: 1, qty: 20 }],
      },
    });
    expect(orderRes.status).toBe(201);
    const order = orderRes.json.order;
    const itemId = order.items[0].id as number;

    // Deliver 10
    const t1 = await req(srv.baseUrl, "/api/deliveries", {
      method: "POST",
      cookie,
      body: {
        orderId: order.id,
        driverName: "Pak Tono",
        vehicleLabel: "Pikap L300",
        items: [{ orderItemId: itemId, shipQty: 10 }],
      },
    });
    expect(t1.status).toBe(201);

    // Return 2 from the 10 already delivered
    const ret = await req(srv.baseUrl, "/api/returns", {
      method: "POST",
      cookie,
      body: { orderId: order.id, orderItemId: itemId, returnQty: 2, note: "Sisa trip 1" },
    });
    expect(ret.status).toBe(201);

    // Remaining undelivered is still 10 (20 - 10), so Trip 2 delivers 10 and releases ALL reserved stock
    const t2 = await req(srv.baseUrl, "/api/deliveries", {
      method: "POST",
      cookie,
      body: {
        orderId: order.id,
        driverName: "Pak Tono",
        vehicleLabel: "Pikap L300",
        items: [{ orderItemId: itemId, shipQty: 10 }],
      },
    });
    expect(t2.status).toBe(201);

    const afterMats = await req(srv.baseUrl, "/api/materials");
    const afterSemen = afterMats.json.materials.find((m: { id: number }) => m.id === 1);
    expect(afterSemen.stockReserved).toBe(baselineReserved);
  });

  it("offsets cashSummary on walk-in return refund and validates OPNAME precision", async () => {
    const srv = await startServer();
    cleanups.push(srv.close);

    const staffLogin = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "STAFF", pin: "1234" },
    });
    const staffCookie = String(staffLogin.setCookie).split(";")[0];

    const beforeOps = await req(srv.baseUrl, "/api/orders", { cookie: staffCookie });
    const cashBefore = beforeOps.json.cashSummary.totalCollectedIdr as number;

    const walkIn = await req(srv.baseUrl, "/api/orders", {
      method: "POST",
      cookie: staffCookie,
      body: {
        fulfillmentMode: "AMBIL_LANGSUNG",
        paymentPlan: "TUNAI_LUNAS",
        customerName: "Pak Dedi",
        customerPhone: "081234001122",
        items: [{ materialId: 6, qty: 2 }], // 2 * 155_000 = 310_000
      },
    });
    expect(walkIn.status).toBe(201);

    const ret = await req(srv.baseUrl, "/api/returns", {
      method: "POST",
      cookie: staffCookie,
      body: {
        orderId: walkIn.json.order.id,
        orderItemId: walkIn.json.order.items[0].id,
        returnQty: 1,
        note: "Retur 1 kaleng segel",
      },
    });
    expect(ret.status).toBe(201);

    const afterOps = await req(srv.baseUrl, "/api/orders", { cookie: staffCookie });
    expect(afterOps.json.cashSummary.totalCollectedIdr).toBe(cashBefore + 155000);

    // Admin OPNAME must reject fractional qty on integer SKU (Cat kaleng)
    const adminLogin = await req(srv.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { role: "ADMIN", pin: "2468" },
    });
    const adminCookie = String(adminLogin.setCookie).split(";")[0];

    const badOpname = await req(srv.baseUrl, "/api/admin/restock", {
      method: "POST",
      cookie: adminCookie,
      body: { materialId: 6, mode: "OPNAME", qty: 10.3, note: "Salah ketik" },
    });
    expect(badOpname.status).toBe(422);
  });

  it("rate-limits /api/track brute force, handles malformed Cookie safely, and supports 64-bit Mongo schemas", async () => {
    const srv = await startServer();
    cleanups.push(srv.close);

    // Malformed percent-encoding in Cookie must return 401 cleanly, not 500
    const badCookieRes = await req(srv.baseUrl, "/api/orders", {
      cookie: "nb_session=%E0%A4%A",
    });
    expect(badCookieRes.status).toBe(401);

    // Repeated invalid /api/track lookups lock at 429
    for (let i = 0; i < 15; i++) {
      const r = await req(srv.baseUrl, `/api/track?code=TB-261201-01&phoneLast4=${String(i).padStart(4, "0")}`);
      expect(r.status).toBe(404);
    }
    const throttled = await req(srv.baseUrl, "/api/track?code=TB-261201-01&phoneLast4=7890");
    expect(throttled.status).toBe(429);

    const schemas = getMongoSchemaValidators();
    expect(schemas.orders.$jsonSchema.properties.totalIdr.bsonType).toEqual(["int", "long"]);
  });
});
