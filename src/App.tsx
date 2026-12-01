import { useCallback, useEffect, useState } from "react";
import { CloseIcon, MenuIcon, ShieldIcon } from "./components/Icons";
import { KasirView } from "./components/KasirView";
import { PinLoginGate } from "./components/PinLoginGate";
import { PiutangAdminView } from "./components/PiutangAdminView";
import { PublicCatalogSection } from "./components/PublicCatalogSection";
import { SuratJalanView } from "./components/SuratJalanView";
import { TrackingView } from "./components/TrackingView";
import { api } from "./lib/api";
import type {
  AuthState,
  CashSummary,
  Contractor,
  Material,
  Order,
  StockLedger,
  StorePublicInfo,
} from "./types";

type RouteKey = "CATALOG" | "TRACK" | "KASIR" | "SURAT_JALAN" | "PIUTANG" | "ADMIN";

const ROUTE_PATHS: Record<RouteKey, string> = {
  CATALOG: "/",
  TRACK: "/lacak",
  KASIR: "/kasir",
  SURAT_JALAN: "/surat-jalan",
  PIUTANG: "/piutang",
  ADMIN: "/admin",
};

function pathToRoute(pathname: string): RouteKey {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/lacak") return "TRACK";
  if (clean === "/kasir") return "KASIR";
  if (clean === "/surat-jalan") return "SURAT_JALAN";
  if (clean === "/piutang") return "PIUTANG";
  if (clean === "/admin") return "ADMIN";
  return "CATALOG";
}

const NAV_ITEMS: Array<{ key: RouteKey; label: string }> = [
  { key: "CATALOG", label: "Katalog & Kalkulator" },
  { key: "TRACK", label: "Lacak Kiriman" },
  { key: "KASIR", label: "Kasir Nota" },
  { key: "SURAT_JALAN", label: "Surat Jalan" },
  { key: "PIUTANG", label: "Bon Mandor" },
  { key: "ADMIN", label: "Admin" },
];

export function App() {
  const [route, setRoute] = useState<RouteKey>(() => pathToRoute(window.location.pathname));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [store, setStore] = useState<StorePublicInfo | null>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [auth, setAuth] = useState<AuthState>({ authenticated: false, role: null });

  const [orders, setOrders] = useState<Order[]>([]);
  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [cashSummary, setCashSummary] = useState<CashSummary>({
    totalCollectedIdr: 0,
    byMethod: { TUNAI: 0, QRIS: 0, TRANSFER: 0 },
    totalReceivableIdr: 0,
  });
  const [ledgers, setLedgers] = useState<StockLedger[]>([]);

  const [kasirSeedCart, setKasirSeedCart] = useState<Array<{ materialId: number; qty: number }>>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [loadingPublic, setLoadingPublic] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const navigate = useCallback((nextRoute: RouteKey) => {
    setRoute(nextRoute);
    setMobileMenuOpen(false);
    const targetPath = ROUTE_PATHS[nextRoute];
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, "", targetPath);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const loadPublic = useCallback(async () => {
    try {
      const [matRes, meRes] = await Promise.all([api.getMaterials(), api.getMe()]);
      setStore(matRes.store);
      setMaterials(matRes.materials);
      setAuth(meRes);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Gagal memuat data toko.");
    } finally {
      setLoadingPublic(false);
    }
  }, []);

  const loadOperations = useCallback(async () => {
    if (!auth.authenticated) return;
    try {
      const [ops, conRes, ledRes] = await Promise.all([
        api.getOperationsSnapshot(),
        api.getContractors(),
        api.getLedgers(),
      ]);
      setOrders(ops.orders);
      setMaterials(ops.materials);
      setCashSummary(ops.cashSummary);
      setContractors(conRes.contractors);
      setLedgers(ledRes.ledgers);
    } catch (err) {
      if (err instanceof Error && err.message.includes("masuk")) {
        setAuth({ authenticated: false, role: null });
      }
    }
  }, [auth.authenticated]);

  useEffect(() => {
    void loadPublic();
    const onPop = () => setRoute(pathToRoute(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [loadPublic]);

  useEffect(() => {
    if (auth.authenticated) {
      void loadOperations();
    }
  }, [auth.authenticated, auth.role, loadOperations]);

  async function handleLogout() {
    await api.logout();
    setAuth({ authenticated: false, role: null });
    setOrders([]);
    setContractors([]);
    setLedgers([]);
  }

  function handleQuickOrderMaterial(materialId: number, qty: number) {
    setKasirSeedCart((prev) => {
      const existing = prev.find((i) => i.materialId === materialId);
      if (existing) {
        return prev.map((i) => (i.materialId === materialId ? { ...i, qty } : i));
      }
      return [...prev, { materialId, qty }];
    });
    navigate("KASIR");
  }

  const needsAuth = route === "KASIR" || route === "SURAT_JALAN" || route === "PIUTANG" || route === "ADMIN";

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#047857] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Lewati ke konten utama
      </a>

      <header className="sticky top-0 z-40 border-b border-[#334155] bg-[#334155] text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={() => navigate("CATALOG")}
            className="flex min-h-[44px] items-center gap-2.5 text-left"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#059669] text-sm font-bold text-white">
              NB
            </span>
            <span>
              <span className="block text-base font-bold leading-tight">NotaBangun</span>
              <span className="block text-xs text-slate-300">
                {store?.storeName || "TB Sinar Karya"}
              </span>
            </span>
          </button>

          <nav aria-label="Navigasi utama" className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => {
              const active = route === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigate(item.key)}
                  aria-current={active ? "page" : undefined}
                  className={`min-h-[44px] rounded-lg px-3 text-sm font-semibold ${
                    active
                      ? "bg-[#047857] text-white"
                      : "text-slate-100 hover:bg-slate-600/70"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            {auth.authenticated && auth.role && (
              <div className="hidden items-center gap-2 sm:flex">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-900/60 px-2.5 py-1 text-xs font-semibold text-emerald-200">
                  <ShieldIcon className="h-3.5 w-3.5" />
                  {auth.role}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="min-h-[40px] rounded-lg border border-slate-400/50 px-2.5 text-xs font-semibold text-white hover:bg-slate-600"
                >
                  Keluar
                </button>
              </div>
            )}

            <button
              type="button"
              aria-label={mobileMenuOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-400/40 text-white md:hidden"
            >
              {mobileMenuOpen ? <CloseIcon /> : <MenuIcon />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            aria-label="Menu navigasi seluler"
            className="border-t border-slate-600 bg-[#334155] px-4 py-3 md:hidden"
          >
            <div className="flex flex-col gap-1.5">
              {NAV_ITEMS.map((item) => {
                const active = route === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => navigate(item.key)}
                    className={`min-h-[44px] w-full rounded-lg px-3 text-left text-sm font-semibold ${
                      active ? "bg-[#047857] text-white" : "text-slate-100 hover:bg-slate-600"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
              {auth.authenticated && (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-400/40 px-3 text-left text-sm font-semibold text-slate-100"
                >
                  Keluar Sesi ({auth.role})
                </button>
              )}
            </div>
          </nav>
        )}
      </header>

      <main id="main-content" className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {loadError && (
          <div role="alert" className="mb-6 rounded-xl border border-red-300 bg-red-50 p-4 text-sm font-semibold text-[#DC2626]">
            {loadError}
          </div>
        )}

        {loadingPublic ? (
          <div className="space-y-4">
            <div className="h-48 animate-pulse rounded-xl border border-[#E6E8EA] bg-white" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="h-36 animate-pulse rounded-xl border border-[#E6E8EA] bg-white" />
              <div className="h-36 animate-pulse rounded-xl border border-[#E6E8EA] bg-white" />
              <div className="h-36 animate-pulse rounded-xl border border-[#E6E8EA] bg-white" />
            </div>
          </div>
        ) : (
          <>
            {route === "CATALOG" && (
              <PublicCatalogSection
                store={store}
                materials={materials}
                onNavigateTrack={() => navigate("TRACK")}
                onQuickOrderMaterial={handleQuickOrderMaterial}
              />
            )}

            {route === "TRACK" && <TrackingView />}

            {needsAuth && !auth.authenticated && (
              <PinLoginGate
                key={route}
                requiredRole={route === "ADMIN" ? "ADMIN" : "STAFF"}
                currentAuth={auth}
                onAuthenticated={(nextAuth) => setAuth(nextAuth)}
              />
            )}

            {route === "KASIR" && auth.authenticated && (
              <KasirView
                materials={materials}
                contractors={contractors}
                minDpPercent={store?.minDpPercent ?? 30}
                initialCart={kasirSeedCart}
                onClearInitialCart={() => setKasirSeedCart([])}
                onOrderCreated={async (order) => {
                  setSelectedOrderId(order.id);
                  await loadOperations();
                }}
                onGoToSuratJalan={(orderId) => {
                  setSelectedOrderId(orderId);
                  navigate("SURAT_JALAN");
                }}
              />
            )}

            {route === "SURAT_JALAN" && auth.authenticated && (
              <SuratJalanView
                orders={orders}
                initialOrderId={selectedOrderId}
                onRefresh={loadOperations}
              />
            )}

            {(route === "PIUTANG" || route === "ADMIN") &&
              auth.authenticated &&
              auth.role && (
                <PiutangAdminView
                  mode={route}
                  authRole={auth.role}
                  contractors={contractors}
                  cashSummary={cashSummary}
                  materials={materials}
                  ledgers={ledgers}
                  onRefresh={loadOperations}
                  onAuthChanged={setAuth}
                />
              )}
          </>
        )}
      </main>

      <footer className="mt-12 border-t border-[#E6E8EA] bg-white py-6 text-xs text-[#475569]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 sm:px-6">
          <p className="font-semibold text-[#334155]">
            NotaBangun · {store?.storeName || "TB Sinar Karya"} ({store?.addressArea || "Kec. Sukamaju"})
          </p>
          <p>Kasir Material, Surat Jalan Bertahap &amp; Buku Bon Mandor UMKM</p>
        </div>
      </footer>
    </div>
  );
}
