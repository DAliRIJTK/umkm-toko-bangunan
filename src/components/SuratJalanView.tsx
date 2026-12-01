import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { formatDateTimeId, formatIdr, formatQty, STATUS_META } from "../lib/format";
import type { Order, PaymentMethod } from "../types";
import { CopyIcon, TruckIcon } from "./Icons";

interface SuratJalanViewProps {
  orders: Order[];
  initialOrderId?: number | null;
  onRefresh: () => Promise<void>;
}

export function SuratJalanView({ orders, initialOrderId, onRefresh }: SuratJalanViewProps) {
  const [filter, setFilter] = useState<"ALL" | "PENDING" | "DONE">("ALL");
  const [selectedOrderId, setSelectedOrderId] = useState<number>(
    initialOrderId || orders[0]?.id || 0
  );

  const [driverName, setDriverName] = useState("Pak Tono");
  const [vehicleLabel, setVehicleLabel] = useState("Pikap L300 (B 9124 K)");
  const [recipientName, setRecipientName] = useState("");
  const [tripNote, setTripNote] = useState("");
  const [shipQtys, setShipQtys] = useState<Record<number, string>>({});
  const [whatsappPreview, setWhatsappPreview] = useState("");
  const [copiedMsg, setCopiedMsg] = useState(false);

  const [returnItemId, setReturnItemId] = useState<string>("");
  const [returnQtyStr, setReturnQtyStr] = useState("1");
  const [returnNote, setReturnNote] = useState("Sisa proyek layak jual");

  const [payAmountStr, setPayAmountStr] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("TUNAI");
  const [payNote, setPayNote] = useState("Cicilan / pelunasan bon");

  const [cancelReason, setCancelReason] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (filter === "PENDING") {
        return o.status === "MENUNGGU_KIRIM" || o.status === "SEBAGIAN_TERKIRIM" || o.status === "TERKIRIM_PENUH";
      }
      if (filter === "DONE") {
        return o.status === "SELESAI_LUNAS" || o.status === "DIBATALKAN";
      }
      return true;
    });
  }, [orders, filter]);

  const activeOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) || filteredOrders[0] || null,
    [orders, filteredOrders, selectedOrderId]
  );

  useEffect(() => {
    if (initialOrderId) {
      setSelectedOrderId(initialOrderId);
    }
  }, [initialOrderId]);

  useEffect(() => {
    if (!activeOrder) return;
    setWhatsappPreview("");
    const defaults: Record<number, string> = {};
    for (const it of activeOrder.items) {
      if (it.remainingToDeliver > 0) {
        defaults[it.id] = String(it.remainingToDeliver);
      }
    }
    setShipQtys(defaults);
    setRecipientName(activeOrder.customerName);
    const firstReturnable = activeOrder.items.find(
      (i) => i.isReturnable && i.deliveredQty - i.returnedQty > 0
    );
    setReturnItemId(firstReturnable ? String(firstReturnable.id) : "");
    setPayAmountStr(activeOrder.remainingIdr > 0 ? String(activeOrder.remainingIdr) : "");
  }, [activeOrder?.id, activeOrder?.updatedAt]);

  async function handleDispatchTrip(e: FormEvent) {
    e.preventDefault();
    if (!activeOrder) return;
    setFeedback(null);
    const items = activeOrder.items
      .map((it) => ({
        orderItemId: it.id,
        shipQty: Number(shipQtys[it.id] || 0),
      }))
      .filter((line) => line.shipQty > 0);

    if (items.length === 0) {
      setFeedback({ kind: "err", text: "Isi jumlah kirim minimal 1 material > 0." });
      return;
    }

    setBusyAction("trip");
    try {
      const res = await api.createDeliveryTrip({
        orderId: activeOrder.id,
        driverName: driverName.trim(),
        vehicleLabel: vehicleLabel.trim(),
        recipientName: recipientName.trim() || activeOrder.customerName,
        note: tripNote.trim(),
        items,
      });
      setWhatsappPreview(res.whatsappText);
      setTripNote("");
      setFeedback({ kind: "ok", text: `Surat Jalan ${res.trip.tripCode} berhasil diterbitkan.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: "err", text: err instanceof Error ? err.message : "Gagal menerbitkan Surat Jalan." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReturnSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeOrder || !returnItemId) return;
    setFeedback(null);
    setBusyAction("return");
    try {
      const res = await api.recordReturn({
        orderId: activeOrder.id,
        orderItemId: Number(returnItemId),
        returnQty: Number(returnQtyStr),
        note: returnNote.trim(),
      });
      setFeedback({
        kind: "ok",
        text: `Retur dicatat. Nilai potong nota ${formatIdr(res.refundIdr)}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: "err", text: err instanceof Error ? err.message : "Gagal mencatat retur." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePaymentSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeOrder) return;
    setFeedback(null);
    setBusyAction("payment");
    try {
      const res = await api.recordPayment({
        orderId: activeOrder.id,
        amountIdr: Math.round(Number(payAmountStr)),
        method: payMethod,
        note: payNote.trim(),
      });
      setFeedback({
        kind: "ok",
        text: `Pembayaran dicatat. Status nota kini ${res.order.status}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: "err", text: err instanceof Error ? err.message : "Gagal mencatat pembayaran." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCancelOrder() {
    if (!activeOrder) return;
    setFeedback(null);
    setBusyAction("cancel");
    try {
      const res = await api.cancelOrder(activeOrder.id, cancelReason.trim() || "Dibatalkan sebelum kirim");
      setCancelReason("");
      setFeedback({ kind: "ok", text: `Nota ${res.order.orderCode} dibatalkan dan stok terpesan dilepas.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: "err", text: err instanceof Error ? err.message : "Gagal membatalkan nota." });
    } finally {
      setBusyAction(null);
    }
  }

  async function copyWhatsapp() {
    if (!whatsappPreview) return;
    try {
      await navigator.clipboard.writeText(whatsappPreview);
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 2000);
    } catch {
      setFeedback({ kind: "err", text: "Salin manual teks Surat Jalan di kotak pratinjau." });
    }
  }

  const canShip =
    activeOrder &&
    (activeOrder.status === "MENUNGGU_KIRIM" || activeOrder.status === "SEBAGIAN_TERKIRIM") &&
    activeOrder.items.some((i) => i.remainingToDeliver > 0);

  const canCancel =
    activeOrder &&
    activeOrder.status === "MENUNGGU_KIRIM" &&
    activeOrder.items.every((i) => i.deliveredQty === 0);

  const returnableOptions = activeOrder
    ? activeOrder.items.filter((i) => i.isReturnable && i.deliveredQty - i.returnedQty > 0)
    : [];

  const showPaymentForm =
    activeOrder && activeOrder.remainingIdr > 0 && activeOrder.status !== "DIBATALKAN";
  const showReturnForm =
    activeOrder && returnableOptions.length > 0 && activeOrder.status !== "DIBATALKAN";

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Antrean Surat Jalan, Retur &amp; Pelunasan</h1>
          <p className="text-sm text-[#475569]">
            Terbitkan pengiriman bertahap per trip pikap, catat retur sisa proyek, dan terima pelunasan bon.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["ALL", "Semua Nota"],
              ["PENDING", "Perlu Kirim / Tagih"],
              ["DONE", "Selesai / Batal"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[44px] rounded-lg border px-3.5 text-sm font-semibold ${
                filter === key
                  ? "border-[#334155] bg-[#334155] text-white"
                  : "border-[#E6E8EA] bg-white text-[#334155] hover:bg-[#F2F3F4]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.kind === "err" ? "alert" : "status"}
          className={`rounded-xl border p-3.5 text-sm font-semibold ${
            feedback.kind === "err"
              ? "border-red-300 bg-red-50 text-[#DC2626]"
              : "border-emerald-300 bg-emerald-50 text-[#047857]"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          {filteredOrders.length === 0 ? (
            <div className="rounded-xl border border-[#E6E8EA] bg-white p-6 text-center text-sm text-[#475569]">
              Tidak ada nota pada filter ini.
            </div>
          ) : (
            filteredOrders.map((ord) => {
              const badge = STATUS_META[ord.status];
              const isSelected = activeOrder?.id === ord.id;
              const showPaymentForm =
    activeOrder && activeOrder.remainingIdr > 0 && activeOrder.status !== "DIBATALKAN";
  const showReturnForm =
    activeOrder && returnableOptions.length > 0 && activeOrder.status !== "DIBATALKAN";

  return (
                <button
                  key={ord.id}
                  type="button"
                  onClick={() => setSelectedOrderId(ord.id)}
                  className={`w-full rounded-xl border p-4 text-left ${
                    isSelected
                      ? "border-[#334155] bg-white ring-2 ring-[#334155]/15"
                      : "border-[#E6E8EA] bg-white hover:border-[#94A3B8]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#0F172A]">{ord.orderCode}</span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.bg} ${badge.text} ${badge.border}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-[#334155]">
                    {ord.customerName} · {ord.deliveryAddress}
                  </p>
                  <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-[#475569] tabular-nums">
                    <span>Total: {formatIdr(ord.totalIdr)}</span>
                    <span className={ord.remainingIdr > 0 ? "font-bold text-[#DC2626]" : "font-bold text-[#047857]"}>
                      Sisa: {formatIdr(ord.remainingIdr)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="space-y-5 lg:col-span-7">
          {activeOrder ? (
            <>
              <div className="rounded-xl border border-[#E6E8EA] bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-[#0F172A]">
                      {activeOrder.orderCode} — {activeOrder.customerName}
                    </h2>
                    <p className="text-xs text-[#475569]">
                      {activeOrder.deliveryAddress} · Dibuat {formatDateTimeId(activeOrder.createdAt)}
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-3 py-1 text-xs font-bold ${STATUS_META[activeOrder.status].bg} ${STATUS_META[activeOrder.status].text} ${STATUS_META[activeOrder.status].border}`}
                  >
                    {STATUS_META[activeOrder.status].label}
                  </span>
                </div>

                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E6E8EA] text-xs font-semibold text-[#475569]">
                        <th className="py-2 pr-3">Material</th>
                        <th className="py-2 px-2 text-right">Pesan</th>
                        <th className="py-2 px-2 text-right">Terkirim</th>
                        <th className="py-2 px-2 text-right">Retur</th>
                        <th className="py-2 pl-2 text-right">Sisa Kirim</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6E8EA]">
                      {activeOrder.items.map((it) => (
                        <tr key={it.id}>
                          <td className="py-2 pr-3">
                            <span className="font-semibold text-[#0F172A]">{it.materialName}</span>
                            <span className="ml-2 text-xs text-[#475569]">
                              ({formatIdr(it.unitPriceIdr)}/{it.baseUnit})
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums">
                            {formatQty(it.orderedQty, it.baseUnit)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-[#047857]">
                            {formatQty(it.deliveredQty, it.baseUnit)}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-[#475569]">
                            {formatQty(it.returnedQty, it.baseUnit)}
                          </td>
                          <td className="py-2 pl-2 text-right font-bold tabular-nums text-[#0F172A]">
                            {formatQty(it.remainingToDeliver, it.baseUnit)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3 rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-3 text-xs sm:text-sm">
                  <div>
                    <span className="text-[#475569]">Total Nota</span>
                    <p className="font-bold tabular-nums text-[#0F172A]">{formatIdr(activeOrder.totalIdr)}</p>
                  </div>
                  <div>
                    <span className="text-[#475569]">Sudah Bayar</span>
                    <p className="font-bold tabular-nums text-[#047857]">{formatIdr(activeOrder.paidIdr)}</p>
                  </div>
                  <div>
                    <span className="text-[#475569]">Sisa Tagihan</span>
                    <p className="font-bold tabular-nums text-[#DC2626]">{formatIdr(activeOrder.remainingIdr)}</p>
                  </div>
                </div>
              </div>

              {canShip && (
                <form onSubmit={handleDispatchTrip} className="space-y-4 rounded-xl border border-[#CBD5E1] bg-white p-5">
                  <h3 className="flex items-center gap-2 text-base font-bold text-[#0F172A]">
                    <TruckIcon />
                    Terbitkan Surat Jalan Trip Berikutnya
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="sj-driver" className="block text-xs font-semibold text-[#334155]">
                        Nama Sopir
                      </label>
                      <input
                        id="sj-driver"
                        type="text"
                        value={driverName}
                        onChange={(e) => setDriverName(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="sj-vehicle" className="block text-xs font-semibold text-[#334155]">
                        Kendaraan / Plat
                      </label>
                      <input
                        id="sj-vehicle"
                        type="text"
                        value={vehicleLabel}
                        onChange={(e) => setVehicleLabel(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="sj-recipient" className="block text-xs font-semibold text-[#334155]">
                        Penerima di Proyek
                      </label>
                      <input
                        id="sj-recipient"
                        type="text"
                        value={recipientName}
                        onChange={(e) => setRecipientName(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#334155]">Muatan Trip Ini (isi 0 jika belum diangkut):</p>
                    {activeOrder.items
                      .filter((i) => i.remainingToDeliver > 0)
                      .map((it) => (
                        <div key={it.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-2.5">
                          <label htmlFor={`ship-${it.id}`} className="text-sm font-semibold text-[#0F172A]">
                            {it.materialName}{" "}
                            <span className="text-xs font-normal text-[#475569]">
                              (Sisa {formatQty(it.remainingToDeliver, it.baseUnit)})
                            </span>
                          </label>
                          <input
                            id={`ship-${it.id}`}
                            type="number"
                            min="0"
                            step="0.5"
                            max={it.remainingToDeliver}
                            value={shipQtys[it.id] ?? "0"}
                            onChange={(e) =>
                              setShipQtys((prev) => ({ ...prev, [it.id]: e.target.value }))
                            }
                            className="min-h-[44px] w-28 rounded-lg border border-[#CBD5E1] bg-white px-3 text-right text-sm tabular-nums"
                          />
                        </div>
                      ))}
                  </div>

                  <div>
                    <label htmlFor="sj-note" className="block text-xs font-semibold text-[#334155]">
                      Catatan Surat Jalan
                    </label>
                    <input
                      id="sj-note"
                      type="text"
                      value={tripNote}
                      onChange={(e) => setTripNote(e.target.value)}
                      placeholder="Mis. Trip 2 lanjut keramik"
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction === "trip"}
                    className="min-h-[44px] w-full rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"
                  >
                    {busyAction === "trip" ? "Menerbitkan Surat Jalan..." : "Terbitkan Surat Jalan & Potong Stok"}
                  </button>
                </form>
              )}

              {whatsappPreview && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-emerald-900">Ringkasan Surat Jalan WhatsApp</span>
                    <button
                      type="button"
                      onClick={copyWhatsapp}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#047857] px-3 text-xs font-semibold text-white hover:bg-[#065F46]"
                    >
                      <CopyIcon />
                      {copiedMsg ? "Tersalin" : "Salin Teks"}
                    </button>
                  </div>
                  <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-emerald-950">
                    {whatsappPreview}
                  </pre>
                </div>
              )}

              {(showPaymentForm || showReturnForm) && (
                <div className={`grid grid-cols-1 gap-4 ${showPaymentForm && showReturnForm ? "md:grid-cols-2" : ""}`}>
                  {showPaymentForm && (
                  <form onSubmit={handlePaymentSubmit} className="space-y-3 rounded-xl border border-[#E6E8EA] bg-white p-4">
                    <h3 className="text-sm font-bold text-[#0F172A]">Catat Cicilan / Pelunasan</h3>
                    <div>
                      <label htmlFor="pay-amt" className="block text-xs font-semibold text-[#334155]">
                        Nominal Bayar (Rp)
                      </label>
                      <input
                        id="pay-amt"
                        type="number"
                        min="1"
                        max={activeOrder.remainingIdr}
                        value={payAmountStr}
                        onChange={(e) => setPayAmountStr(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="pay-meth" className="block text-xs font-semibold text-[#334155]">
                        Metode
                      </label>
                      <select
                        id="pay-meth"
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                      >
                        <option value="TUNAI">TUNAI</option>
                        <option value="QRIS">QRIS</option>
                        <option value="TRANSFER">TRANSFER</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="pay-note" className="block text-xs font-semibold text-[#334155]">
                        Catatan Pembayaran
                      </label>
                      <input
                        id="pay-note"
                        type="text"
                        value={payNote}
                        onChange={(e) => setPayNote(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction === "payment"}
                      className="min-h-[44px] w-full rounded-lg bg-[#334155] px-4 text-sm font-semibold text-white hover:bg-[#1E293B]"
                    >
                      {busyAction === "payment" ? "Menyimpan..." : "Simpan Pembayaran"}
                    </button>
                  </form>
                )}

                {showReturnForm && (
                  <form onSubmit={handleReturnSubmit} className="space-y-3 rounded-xl border border-[#E6E8EA] bg-white p-4">
                    <h3 className="text-sm font-bold text-[#0F172A]">Retur Sisa Material Proyek</h3>
                    <div>
                      <label htmlFor="ret-item" className="block text-xs font-semibold text-[#334155]">
                        Material Layak Jual
                      </label>
                      <select
                        id="ret-item"
                        value={returnItemId}
                        onChange={(e) => setReturnItemId(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 pr-8 text-base sm:text-sm"
                      >
                        {returnableOptions.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.materialName} (Maks {it.deliveredQty - it.returnedQty} {it.baseUnit})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ret-qty" className="block text-xs font-semibold text-[#334155]">
                        Jumlah Retur
                      </label>
                      <input
                        id="ret-qty"
                        type="number"
                        step="0.5"
                        min="0.5"
                        value={returnQtyStr}
                        onChange={(e) => setReturnQtyStr(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-base tabular-nums sm:text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="ret-note" className="block text-xs font-semibold text-[#334155]">
                        Alasan Retur
                      </label>
                      <input
                        id="ret-note"
                        type="text"
                        value={returnNote}
                        onChange={(e) => setReturnNote(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-base sm:text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction === "return"}
                      className="min-h-[44px] w-full rounded-lg border border-[#334155] bg-white px-4 text-sm font-semibold text-[#334155] hover:bg-[#F2F3F4]"
                    >
                      {busyAction === "return" ? "Memproses..." : "Catat Retur & Tambah Stok"}
                    </button>
                  </form>
                )}
                </div>
              )}

              {activeOrder.trips.length > 0 && (
                <div className="rounded-xl border border-[#E6E8EA] bg-white p-4">
                  <h3 className="text-sm font-bold text-[#0F172A]">Riwayat Trip Surat Jalan ({activeOrder.trips.length})</h3>
                  <div className="mt-3 space-y-2.5">
                    {activeOrder.trips.map((t) => (
                      <div key={t.id} className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-3 text-xs">
                        <div className="flex flex-wrap justify-between gap-2 font-bold text-[#0F172A]">
                          <span>{t.tripCode} · {t.vehicleLabel}</span>
                          <span className="font-normal text-[#475569]">{formatDateTimeId(t.dispatchedAt)}</span>
                        </div>
                        <p className="mt-0.5 text-[#475569]">
                          Sopir: {t.driverName} · Penerima: {t.recipientName}
                        </p>
                        <p className="mt-1 font-semibold text-[#334155]">
                          {t.items.map((ti) => `${ti.materialName}: ${formatQty(ti.shippedQty, ti.baseUnit)}`).join(" | ")}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {canCancel && (
                <div className="rounded-xl border border-red-200 bg-red-50/70 p-4">
                  <h3 className="text-sm font-bold text-[#DC2626]">Batalkan Nota (Pra-Kirim)</h3>
                  <p className="mt-1 text-xs text-[#7F1D1D]">
                    Hanya tersedia karena belum ada material yang dikirim. Membatalkan nota melepas stok terpesan dan mengurangi saldo bon mandor.
                  </p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <label htmlFor="cancel-reason" className="sr-only">Alasan pembatalan</label>
                    <input
                      id="cancel-reason"
                      type="text"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Alasan pembatalan nota"
                      className="min-h-[44px] flex-1 rounded-lg border border-red-300 bg-white px-3 text-sm"
                    />
                    <button
                      type="button"
                      disabled={busyAction === "cancel"}
                      onClick={handleCancelOrder}
                      className="min-h-[44px] rounded-lg bg-[#DC2626] px-4 text-sm font-semibold text-white hover:bg-red-700"
                    >
                      Batalkan Nota
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-[#E6E8EA] bg-white p-8 text-center text-sm text-[#475569]">
              Pilih salah satu nota di sebelah kiri untuk melihat detail Surat Jalan dan tagihan.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
