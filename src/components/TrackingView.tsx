import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { STATUS_META, formatDateTimeId, formatIdr, formatQty } from "../lib/format";
import type { TrackResponse } from "../types";
import { PackageIcon, SearchIcon, TruckIcon } from "./Icons";

interface TrackingViewProps {
  initialCode?: string;
}

export function TrackingView({ initialCode }: TrackingViewProps) {
  const [code, setCode] = useState<string>(initialCode ?? "");
  const [phoneLast4, setPhoneLast4] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [result, setResult] = useState<TrackResponse | null>(null);

  useEffect(() => {
    if (initialCode !== undefined) {
      setCode(initialCode);
    }
  }, [initialCode]);

  async function runLookup(targetCode: string, targetPhone4: string) {
    const cleanCode = targetCode.trim();
    const cleanPhone4 = targetPhone4.trim();

    if (!cleanCode) {
      setError("Masukkan kode nota terlebih dahulu.");
      setResult(null);
      return;
    }

    if (!/^\d{4}$/.test(cleanPhone4)) {
      setError("Masukkan tepat 4 digit terakhir nomor HP pemesan.");
      setResult(null);
      return;
    }

    setError("");
    setLoading(true);
    try {
      const data = await api.trackOrder(cleanCode, cleanPhone4);
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(
        err instanceof Error
          ? err.message
          : "Pesanan tidak ditemukan atau 4 digit akhir HP tidak cocok."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runLookup(code, phoneLast4);
  }

  function handleDemoClick(demoCode: string, demoPhone4: string) {
    setCode(demoCode);
    setPhoneLast4(demoPhone4);
    void runLookup(demoCode, demoPhone4);
  }

  const statusMeta = result ? STATUS_META[result.order.status] : null;

  return (
    <div className="space-y-6 bg-[#F8FAFC] text-[#0F172A]">
      <section className="rounded-xl border border-[#E6E8EA] bg-white p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] text-[#334155]">
            <TruckIcon className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[#0F172A]">
              Lacak Status Pengiriman &amp; Surat Jalan
            </h1>
            <p className="text-sm text-[#334155]">
              Cek progres kirim pikap bertahap, sisa muatan, dan status tagihan nota Anda.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label
                htmlFor="track-code"
                className="mb-1.5 block text-sm font-medium text-[#334155]"
              >
                Kode Nota
              </label>
              <input
                id="track-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="Contoh: TB-261201-01"
                className="min-h-[44px] w-full rounded-lg border border-[#E6E8EA] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#334155] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="track-phone4"
                className="mb-1.5 block text-sm font-medium text-[#334155]"
              >
                4 Digit Akhir HP
              </label>
              <input
                id="track-phone4"
                type="text"
                maxLength={4}
                inputMode="numeric"
                value={phoneLast4}
                onChange={(e) => setPhoneLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="Contoh: 7890"
                className="min-h-[44px] w-full rounded-lg border border-[#E6E8EA] bg-white px-3 py-2 text-sm tabular-nums text-[#0F172A] placeholder:text-slate-400 focus:border-[#334155] focus:outline-none"
              />
            </div>

            <div className="flex items-end sm:col-span-3">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#065F46] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <SearchIcon className="h-4 w-4" />
                <span>{loading ? "Mencari..." : "Cek Status"}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleDemoClick("TB-261201-01", "7890")}
              className="min-h-[44px] rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] px-3.5 py-2 text-xs font-medium text-[#334155] transition-colors hover:bg-slate-100"
            >
              Contoh: TB-261201-01 (7890)
            </button>
            <button
              type="button"
              onClick={() => handleDemoClick("TB-261201-02", "5432")}
              className="min-h-[44px] rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] px-3.5 py-2 text-xs font-medium text-[#334155] transition-colors hover:bg-slate-100"
            >
              Contoh: TB-261201-02 (5432)
            </button>
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {error}
            </div>
          ) : null}
        </form>
      </section>

      {result && statusMeta ? (
        <div className="space-y-6">
          <section className="rounded-xl border border-[#E6E8EA] bg-white p-6">
            <div className="flex flex-col gap-4 border-b border-[#E6E8EA] pb-5 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1">
                <h2 className="text-xl font-bold tabular-nums text-[#0F172A]">
                  {result.order.orderCode}
                </h2>
                <p className="text-sm font-medium text-[#334155]">
                  {result.order.customerName} · {result.order.maskedPhone}
                </p>
                <p className="text-sm text-[#334155]">{result.order.deliveryAddress}</p>
              </div>

              <span
                className={`inline-flex shrink-0 items-center rounded-md border px-3 py-1.5 text-xs font-semibold ${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`}
              >
                {statusMeta.label}
              </span>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-4">
                <div className="text-xs font-medium text-[#334155]">Total Tagihan</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#0F172A]">
                  {formatIdr(result.order.totalIdr)}
                </div>
              </div>
              <div className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-4">
                <div className="text-xs font-medium text-[#334155]">Sudah Terbayar</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#047857]">
                  {formatIdr(result.order.paidIdr)}
                </div>
              </div>
              <div className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-4">
                <div className="text-xs font-medium text-[#334155]">Sisa Tagihan</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#0F172A]">
                  {formatIdr(result.order.remainingIdr)}
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-[#E6E8EA] bg-white p-6">
            <div className="mb-4 flex items-center gap-2">
              <PackageIcon className="h-5 w-5 text-[#334155]" />
              <h3 className="text-lg font-bold text-[#0F172A]">Progres Pengiriman Material</h3>
            </div>

            <div className="space-y-4">
              {result.items.map((item) => {
                const progressPct =
                  item.orderedQty > 0
                    ? Math.min(100, Math.round((item.deliveredQty / item.orderedQty) * 100))
                    : 0;

                return (
                  <div
                    key={item.sku}
                    className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#0F172A]">{item.materialName}</div>
                        <div className="text-xs tabular-nums text-[#334155]">{item.sku}</div>
                      </div>
                      <div className="text-right text-sm font-semibold tabular-nums text-[#0F172A]">
                        {formatQty(item.deliveredQty, item.baseUnit)} /{" "}
                        {formatQty(item.orderedQty, item.baseUnit)}
                      </div>
                    </div>

                    <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-[#047857] transition-all"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-[#334155]">
                      <span>
                        Sisa kirim: {formatQty(item.remainingToDeliver, item.baseUnit)}
                      </span>
                      {item.returnedQty > 0 ? (
                        <span className="font-medium text-amber-800">
                          Retur: {formatQty(item.returnedQty, item.baseUnit)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-xl border border-[#E6E8EA] bg-white p-6">
            <div className="mb-4 flex items-center gap-2">
              <TruckIcon className="h-5 w-5 text-[#334155]" />
              <h3 className="text-lg font-bold text-[#0F172A]">Riwayat Surat Jalan</h3>
            </div>

            {result.order.status === "DIBATALKAN" ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-700">
                Nota ini telah dibatalkan sebelum pengiriman armada dilakukan.
              </div>
            ) : result.order.status === "MENUNGGU_KIRIM" || result.trips.length === 0 ? (
              <div className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-5 text-sm text-[#334155]">
                Pesanan sedang disiapkan di gudang. Surat Jalan akan muncul di sini segera setelah
                armada pikap berangkat.
              </div>
            ) : (
              <div className="space-y-4">
                {result.trips.map((trip) => (
                  <article
                    key={trip.tripCode}
                    className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E8EA] pb-3">
                      <div className="font-bold tabular-nums text-[#0F172A]">{trip.tripCode}</div>
                      <div className="text-xs font-medium tabular-nums text-[#334155]">
                        {formatDateTimeId(trip.dispatchedAt)}
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-2 text-sm text-[#334155] sm:grid-cols-3">
                      <div>
                        <span className="text-xs text-slate-500">Sopir: </span>
                        <span className="font-medium text-[#0F172A]">{trip.driverName}</span>
                      </div>
                      <div>
                        <span className="text-xs text-slate-500">Armada: </span>
                        <span className="font-medium text-[#0F172A]">{trip.vehicleLabel}</span>
                      </div>
                      <div>
                        <span className="text-xs text-slate-500">Penerima: </span>
                        <span className="font-medium text-[#0F172A]">{trip.recipientName}</span>
                      </div>
                    </div>

                    <ul className="mt-3 space-y-1.5 border-t border-[#E6E8EA] pt-3 text-sm">
                      {trip.items.map((shippedItem) => (
                        <li
                          key={`${trip.tripCode}-${shippedItem.orderItemId}-${shippedItem.materialId}`}
                          className="flex items-center justify-between gap-2 text-[#0F172A]"
                        >
                          <span>{shippedItem.materialName}</span>
                          <span className="font-semibold tabular-nums">
                            {formatQty(shippedItem.shippedQty, shippedItem.baseUnit)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
