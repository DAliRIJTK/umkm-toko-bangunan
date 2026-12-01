import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createStore } from "./db/storeFactory.mjs";
import { DomainError, calculateCoverageEstimate } from "./domain/materialDomain.mjs";
import {
  RateLimiter,
  createSessionToken,
  formatContractorInvoiceWhatsapp,
  formatDeliveryTripWhatsapp,
  maskPhone,
  verifyPhoneLast4,
  verifyPin,
  verifySessionToken,
} from "./domain/security.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "../dist");
const COOKIE_NAME = "nb_session";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function parseCookies(header) {
  const map = {};
  if (!header) return map;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      map[k] = decodeURIComponent(rawVal);
    } catch {
      // Ignore malformed percent-encoding instead of crashing request
    }
  }
  return map;
}

async function readJsonBody(req, maxBytes = 256 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new DomainError("Ukuran request melebihi batas.", 413);
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new DomainError("Format JSON request tidak valid.", 400);
  }
}

/**
 * @param {{ store?: any; limiter?: RateLimiter }} [options]
 */
export function createApiServer(options = {}) {
  const store = options.store;
  const limiter = options.limiter ?? new RateLimiter();
  const trackLimiter = new RateLimiter(15, 15 * 60 * 1000);
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = url.pathname;
      const method = (req.method || "GET").toUpperCase();

      const getAuthSession = async () => {
        const settings = await store.getSettings();
        const cookies = parseCookies(req.headers.cookie);
        const token = cookies[COOKIE_NAME];
        const session = verifySessionToken(token, {
          secret: settings.sessionSecret,
          currentEpoch: settings.sessionEpoch,
        });
        return { settings, session };
      };

      if (pathname === "/api/health" && method === "GET") {
        return sendJson(res, 200, { ok: true, driver: store.driver });
      }

      if (pathname === "/api/materials" && method === "GET") {
        const [materials, settings] = await Promise.all([
          store.listMaterials({ activeOnly: true }),
          store.getSettings(),
        ]);
        return sendJson(res, 200, {
          store: {
            storeName: settings.storeName,
            addressArea: settings.addressArea,
            minDpPercent: settings.minDpPercent,
          },
          materials,
        });
      }

      if (pathname === "/api/estimate" && method === "POST") {
        const body = await readJsonBody(req);
        const material = await store.getMaterialById(body.materialId);
        if (!material) return sendJson(res, 404, { error: "Material tidak ditemukan." });
        const result = calculateCoverageEstimate({
          material,
          lengthM: body.lengthM,
          widthM: body.widthM,
          addWaste10Percent: body.addWaste10Percent !== false,
        });
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/track" && method === "GET") {
        const ip = req.socket.remoteAddress || "local";
        const trackGate = trackLimiter.check(`track:${ip}`);
        if (!trackGate.allowed) {
          return sendJson(res, 429, {
            error: `Terlalu banyak percobaan pelacakan. Coba lagi dalam ${trackGate.retryAfterSec} detik.`,
          });
        }
        const code = url.searchParams.get("code") || "";
        const phoneLast4 = url.searchParams.get("phoneLast4") || "";
        if (!code.trim() || !/^\d{4}$/.test(phoneLast4.trim())) {
          return sendJson(res, 400, {
            error: "Masukkan Kode Nota dan 4 digit terakhir nomor HP pemesan.",
          });
        }
        const order = await store.findOrderByCode(code);
        if (!order || !verifyPhoneLast4(order.customerPhone, phoneLast4)) {
          trackLimiter.recordFailure(`track:${ip}`);
          return sendJson(res, 404, {
            error: "Nota tidak ditemukan atau 4 digit terakhir nomor HP tidak cocok.",
          });
        }
        trackLimiter.reset(`track:${ip}`);
        return sendJson(res, 200, {
          order: {
            orderCode: order.orderCode,
            customerName: order.customerName,
            maskedPhone: maskPhone(order.customerPhone),
            deliveryAddress: order.deliveryAddress,
            fulfillmentMode: order.fulfillmentMode,
            paymentPlan: order.paymentPlan,
            status: order.status,
            totalIdr: order.totalIdr,
            paidIdr: order.paidIdr,
            remainingIdr: order.remainingIdr,
            createdAt: order.createdAt,
          },
          items: order.items.map((it) => ({
            sku: it.sku,
            materialName: it.materialName,
            baseUnit: it.baseUnit,
            orderedQty: it.orderedQty,
            deliveredQty: it.deliveredQty,
            returnedQty: it.returnedQty,
            remainingToDeliver: it.remainingToDeliver,
          })),
          trips: order.trips.map((t) => ({
            tripCode: t.tripCode,
            driverName: t.driverName,
            vehicleLabel: t.vehicleLabel,
            recipientName: t.recipientName,
            dispatchedAt: t.dispatchedAt,
            items: t.items,
          })),
        });
      }

      if (pathname === "/api/auth/me" && method === "GET") {
        const { session } = await getAuthSession();
        return sendJson(res, 200, {
          authenticated: Boolean(session),
          role: session ? session.role : null,
        });
      }

      if (pathname === "/api/auth/login" && method === "POST") {
        const body = await readJsonBody(req);
        const role = body.role === "ADMIN" ? "ADMIN" : "STAFF";
        const ip = req.socket.remoteAddress || "local";
        const limitKey = `${ip}:${role}`;
        const gate = limiter.check(limitKey);
        if (!gate.allowed) {
          return sendJson(res, 429, {
            error: `Terlalu banyak percobaan PIN ${role}. Coba lagi dalam ${gate.retryAfterSec} detik.`,
          });
        }
        const settings = await store.getSettings();
        const valid =
          role === "ADMIN"
            ? verifyPin(String(body.pin || ""), settings.adminPinSalt, settings.adminPinHash)
            : verifyPin(String(body.pin || ""), settings.staffPinSalt, settings.staffPinHash);
        if (!valid) {
          limiter.recordFailure(limitKey);
          return sendJson(res, 401, { error: `PIN ${role} tidak valid.` });
        }
        limiter.reset(limitKey);
        const token = createSessionToken({
          role,
          epoch: settings.sessionEpoch,
          secret: settings.sessionSecret,
        });
        return sendJson(
          res,
          200,
          { authenticated: true, role },
          {
            "Set-Cookie": `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800`,
          }
        );
      }

      if (pathname === "/api/auth/logout" && method === "POST") {
        return sendJson(
          res,
          200,
          { authenticated: false, role: null },
          { "Set-Cookie": `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` }
        );
      }

      // Protected operational endpoints (STAFF or ADMIN)
      if (pathname.startsWith("/api/")) {
        const { settings, session } = await getAuthSession();
        if (!session) {
          return sendJson(res, 401, { error: "Silakan masuk dengan PIN Staf atau Admin terlebih dahulu." });
        }

        if (pathname === "/api/orders" && method === "GET") {
          const [orders, contractors, cashSummary, materials] = await Promise.all([
            store.listOrders(),
            store.listContractors(),
            store.getCashSummary(),
            store.listMaterials({ activeOnly: false }),
          ]);
          return sendJson(res, 200, { orders, contractors, cashSummary, materials });
        }

        if (pathname === "/api/orders" && method === "POST") {
          const body = await readJsonBody(req);
          const order = await store.createOrder(body, session.role);
          return sendJson(res, 201, { order });
        }

        const cancelMatch = pathname.match(/^\/api\/orders\/(\d+)\/cancel$/);
        if (cancelMatch && method === "POST") {
          const body = await readJsonBody(req);
          const order = await store.cancelOrder(Number(cancelMatch[1]), body.reason, session.role);
          return sendJson(res, 200, { order });
        }

        if (pathname === "/api/deliveries" && method === "POST") {
          const body = await readJsonBody(req);
          const result = await store.createDeliveryTrip(body, session.role);
          const whatsappText = formatDeliveryTripWhatsapp({
            storeName: settings.storeName,
            tripCode: result.trip.tripCode,
            orderCode: result.order.orderCode,
            customerName: result.order.customerName,
            driverName: result.trip.driverName,
            vehicleLabel: result.trip.vehicleLabel,
            items: result.trip.items,
          });
          return sendJson(res, 201, { ...result, whatsappText });
        }

        if (pathname === "/api/returns" && method === "POST") {
          const body = await readJsonBody(req);
          const result = await store.recordReturn(body, session.role);
          return sendJson(res, 201, result);
        }

        if (pathname === "/api/payments" && method === "POST") {
          const body = await readJsonBody(req);
          const result = await store.recordPayment(body);
          return sendJson(res, 201, result);
        }

        if (pathname === "/api/contractors" && method === "GET") {
          const [contractors, orders] = await Promise.all([
            store.listContractors(),
            store.listOrders(),
          ]);
          const enriched = contractors.map((c) => {
            const activeOrders = orders.filter(
              (o) => o.contractorId === c.id && o.status !== "DIBATALKAN" && o.remainingIdr > 0
            );
            const sumTotal = activeOrders.reduce((acc, o) => acc + Number(o.totalIdr || 0), 0);
            const sumPaid = activeOrders.reduce((acc, o) => acc + Number(o.paidIdr || 0), 0);
            const whatsappText = activeOrders.length
              ? formatContractorInvoiceWhatsapp({
                  storeName: settings.storeName,
                  contractorName: c.name,
                  orderCode: activeOrders.map((o) => o.orderCode).join(", "),
                  totalIdr: sumTotal,
                  paidIdr: sumPaid,
                  remainingIdr: c.outstandingDebtIdr,
                })
              : "";
            return { ...c, activeOrderCount: activeOrders.length, whatsappText };
          });
          return sendJson(res, 200, { contractors: enriched });
        }

        if (pathname === "/api/ledgers" && method === "GET") {
          const ledgers = await store.listStockLedgers(60);
          return sendJson(res, 200, { ledgers });
        }

        // ADMIN-only endpoints
        if (pathname.startsWith("/api/admin/")) {
          if (session.role !== "ADMIN") {
            return sendJson(res, 403, { error: "Akses ditolak. Diperlukan sesi PIN ADMIN." });
          }
          if (pathname === "/api/admin/restock" && method === "POST") {
            const body = await readJsonBody(req);
            const material = await store.adjustMaterialStock(body, session.role);
            return sendJson(res, 200, { material });
          }
          if (pathname === "/api/admin/contractors" && method === "POST") {
            const body = await readJsonBody(req);
            const contractor = await store.upsertContractor(body);
            return sendJson(res, 200, { contractor });
          }
          if (pathname === "/api/admin/pin" && method === "POST") {
            const body = await readJsonBody(req);
            await store.updatePin({ role: body.role, newPin: body.newPin });
            return sendJson(
              res,
              200,
              { ok: true, message: "PIN diperbarui dan seluruh sesi lama telah dicabut." },
              { "Set-Cookie": `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` }
            );
          }
        }

        return sendJson(res, 404, { error: "Endpoint API tidak ditemukan." });
      }

      // Static frontend fallback when built (dist/)
      if (fs.existsSync(DIST_DIR)) {
        const cleanRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
        const resolved = path.resolve(DIST_DIR, cleanRel);
        const filePath =
          resolved.startsWith(DIST_DIR) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()
            ? resolved
            : path.join(DIST_DIR, "index.html");
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "SAMEORIGIN",
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof DomainError) {
        return sendJson(res, err.status, { error: err.message });
      }
      if (err?.message?.includes("PIN harus")) {
        return sendJson(res, 422, { error: err.message });
      }
      return sendJson(res, 500, { error: "Terjadi kesalahan internal server." });
    }
  });
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  const PORT = Number(process.env.PORT || 3001);
  const store = await createStore();
  const server = createApiServer({ store });
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`NotaBangun API (${store.driver}) listening on http://127.0.0.1:${PORT}`);
  });
}
