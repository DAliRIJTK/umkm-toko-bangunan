import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { formatIdr, formatQty } from "../lib/format";
import type {
  Contractor,
  FulfillmentMode,
  Material,
  Order,
  PaymentMethod,
  PaymentPlan,
} from "../types";
import { PackageIcon, PlusIcon } from "./Icons";

interface KasirViewProps {
  materials: Material[];
  contractors: Contractor[];
  minDpPercent: number;
  initialCart: Array<{ materialId: number; qty: number }>;
  onClearInitialCart: () => void;
  onOrderCreated: (order: Order) => Promise<void>;
  onGoToSuratJalan: (orderId: number) => void;
}

export function KasirView({
  materials,
  contractors,
  minDpPercent,
  initialCart,
  onClearInitialCart,
  onOrderCreated,
  onGoToSuratJalan,
}: KasirViewProps) {
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>("KIRIM_PROYEK");
  const [paymentPlan, setPaymentPlan] = useState<PaymentPlan>("BON_MANDOR");
  const [contractorId, setContractorId] = useState<string>(
    contractors[0] ? String(contractors[0].id) : ""
  );
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [initialPaidStr, setInitialPaidStr] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("TUNAI");

  const [selectedMaterialId, setSelectedMaterialId] = useState<string>(
    materials[0] ? String(materials[0].id) : ""
  );
  const [addQtyStr, setAddQtyStr] = useState("1");
  const [cart, setCart] = useState<Array<{ materialId: number; qty: number }>>(() => initialCart);
  const [cartError, setCartError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastCreated, setLastCreated] = useState<Order | null>(null);

  useEffect(() => {
    if (!selectedMaterialId && materials[0]) {
      setSelectedMaterialId(String(materials[0].id));
    }
  }, [materials, selectedMaterialId]);

  useEffect(() => {
    if (paymentPlan === "BON_MANDOR" && !contractorId && contractors[0]) {
      setContractorId(String(contractors[0].id));
    } else if (paymentPlan !== "BON_MANDOR" && fulfillmentMode === "AMBIL_LANGSUNG") {
      setContractorId("");
    }
  }, [contractors, contractorId, paymentPlan, fulfillmentMode]);

  useEffect(() => {
    if (initialCart.length > 0) {
      setCart(initialCart);
    }
  }, [initialCart]);

  const materialMap = useMemo(
    () => new Map(materials.map((m) => [m.id, m])),
    [materials]
  );

  const selectedContractor = useMemo(
    () => contractors.find((c) => String(c.id) === contractorId) || null,
    [contractors, contractorId]
  );

  const pricedCart = useMemo(() => {
    let totalIdr = 0;
    const rows = cart
      .map((line) => {
        const mat = materialMap.get(line.materialId);
        if (!mat) return null;
        const appliedTier = line.qty >= mat.wholesaleMinQty ? "GROSIR" : "ECERAN";
        const unitPriceIdr =
          appliedTier === "GROSIR" ? mat.wholesalePriceIdr : mat.retailPriceIdr;
        const subtotalIdr = Math.round(line.qty * unitPriceIdr);
        totalIdr += subtotalIdr;
        return { ...line, material: mat, appliedTier, unitPriceIdr, subtotalIdr };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
    return { rows, totalIdr };
  }, [cart, materialMap]);

  const effectivePaidIdr =
    paymentPlan === "TUNAI_LUNAS"
      ? pricedCart.totalIdr
      : Math.max(0, Math.round(Number(initialPaidStr || 0)));
  const remainingBillIdr = Math.max(0, pricedCart.totalIdr - effectivePaidIdr);
  const minDpIdr = Math.ceil((pricedCart.totalIdr * minDpPercent) / 100);
  const creditExceeds =
    remainingBillIdr > 0 &&
    selectedContractor !== null &&
    remainingBillIdr > selectedContractor.availableCreditIdr;

  function handleModeChange(nextMode: FulfillmentMode) {
    setFulfillmentMode(nextMode);
    if (nextMode === "AMBIL_LANGSUNG") {
      setPaymentPlan("TUNAI_LUNAS");
      setContractorId("");
    }
  }

  function handlePlanChange(nextPlan: PaymentPlan) {
    setPaymentPlan(nextPlan);
    if (nextPlan !== "BON_MANDOR") {
      setContractorId("");
    } else if (!contractorId && contractors[0]) {
      setContractorId(String(contractors[0].id));
    }
  }

  function handleAddToCart() {
    setError(null);
    setCartError(null);
    const matId = Number(selectedMaterialId);
    const qty = Number(addQtyStr);
    const mat = materialMap.get(matId);
    if (!mat) return;
    if (!Number.isFinite(qty) || qty <= 0) {
      setCartError("Jumlah material harus lebih dari 0.");
      return;
    }
    if (!mat.allowHalfUnit && !Number.isInteger(qty)) {
      setCartError(`Material ${mat.name} wajib kelipatan bulat (${mat.baseUnit}).`);
      return;
    }
    if (mat.allowHalfUnit && Math.abs(qty * 2 - Math.round(qty * 2)) > 1e-6) {
      setCartError(`Material curah ${mat.name} wajib kelipatan 0.5 (${mat.baseUnit}).`);
      return;
    }
    const existingQty = cart.find((i) => i.materialId === matId)?.qty ?? 0;
    const totalRequested = Number((existingQty + qty).toFixed(2));
    if (totalRequested > mat.stockAvailable + 1e-6) {
      setCartError(
        `Stok tersedia ${mat.name} hanya ${formatQty(mat.stockAvailable, mat.baseUnit)}.`
      );
      return;
    }
    setCart((prev) => {
      const existing = prev.find((i) => i.materialId === matId);
      if (existing) {
        return prev.map((i) =>
          i.materialId === matId ? { ...i, qty: totalRequested } : i
        );
      }
      return [...prev, { materialId: matId, qty }];
    });
    setAddQtyStr("1");
  }

  function handleRemoveCart(matId: number) {
    setCart((prev) => prev.filter((i) => i.materialId !== matId));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLastCreated(null);
    if (cart.length === 0) {
      setError("Tambahkan minimal 1 item material ke nota.");
      return;
    }
    setSubmitting(true);
    try {
      const useContractor =
        (paymentPlan === "BON_MANDOR" || (fulfillmentMode === "KIRIM_PROYEK" && contractorId !== "")) &&
        selectedContractor !== null;
      const res = await api.createOrder({
        fulfillmentMode,
        paymentPlan,
        contractorId: useContractor && selectedContractor ? selectedContractor.id : null,
        customerName:
          customerName.trim() || (useContractor && selectedContractor ? selectedContractor.name : ""),
        customerPhone:
          customerPhone.trim() || (useContractor && selectedContractor ? selectedContractor.phone : ""),
        deliveryAddress:
          fulfillmentMode === "AMBIL_LANGSUNG"
            ? "Ambil di Toko"
            : deliveryAddress.trim() ||
              (useContractor && selectedContractor ? selectedContractor.projectArea : ""),
        notes: notes.trim(),
        initialPaidIdr: effectivePaidIdr,
        paymentMethod,
        items: cart,
      });
      setLastCreated(res.order);
      setCart([]);
      setInitialPaidStr("0");
      setNotes("");
      onClearInitialCart();
      await onOrderCreated(res.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan nota.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Kasir Material &amp; Pembuatan Nota</h1>
          <p className="text-sm text-[#475569]">
            Otomatis menerapkan harga grosir proyek, mengunci stok terpesan, dan menjaga plafon bon mandor.
          </p>
        </div>
      </div>

      {lastCreated && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4">
          <div>
            <p className="text-sm font-bold text-emerald-900">
              Nota {lastCreated.orderCode} berhasil disimpan ({lastCreated.status}).
            </p>
            <p className="text-xs text-emerald-800">
              Total {formatIdr(lastCreated.totalIdr)} · Sisa tagihan {formatIdr(lastCreated.remainingIdr)}
            </p>
          </div>
          {lastCreated.fulfillmentMode === "KIRIM_PROYEK" && (
            <button
              type="button"
              onClick={() => onGoToSuratJalan(lastCreated.id)}
              className="min-h-[44px] rounded-lg bg-[#047857] px-4 py-2 text-sm font-semibold text-white hover:bg-[#065F46]"
            >
              Buat Surat Jalan Sekarang
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <div className="rounded-xl border border-[#E6E8EA] bg-white p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-[#0F172A]">
              <PackageIcon />
              Tambah Material ke Nota
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-7">
                <label htmlFor="kasir-material" className="block text-xs font-semibold text-[#334155]">
                  Pilih Material
                </label>
                <select
                  id="kasir-material"
                  value={selectedMaterialId}
                  onChange={(e) => setSelectedMaterialId(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 pr-8 text-base text-[#0F172A] sm:text-sm"
                >
                  {materials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.stockAvailable} {m.baseUnit} ({formatIdr(m.retailPriceIdr)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="kasir-qty" className="block text-xs font-semibold text-[#334155]">
                  Jumlah
                </label>
                <input
                  id="kasir-qty"
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={addQtyStr}
                  onChange={(e) => setAddQtyStr(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm tabular-nums text-[#0F172A]"
                />
              </div>
              <div className="flex items-end sm:col-span-2">
                <button
                  type="button"
                  onClick={handleAddToCart}
                  className="flex min-h-[44px] w-full items-center justify-center gap-1 rounded-lg bg-[#334155] px-3 text-sm font-semibold text-white hover:bg-[#1E293B]"
                >
                  <PlusIcon />
                  Tambah
                </button>
              </div>
            </div>
            {cartError && (
              <p role="alert" className="mt-2 text-xs font-semibold text-[#DC2626]">
                {cartError}
              </p>
            )}

            <div className="mt-5">
              {pricedCart.rows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-sm text-[#475569]">
                  Belum ada material di nota. Pilih material di atas atau kirim dari Kalkulator halaman utama.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E6E8EA] text-xs font-semibold text-[#475569]">
                        <th className="py-2 pr-3">Material</th>
                        <th className="py-2 px-2 text-right">Qty</th>
                        <th className="py-2 px-2 text-right">Harga/Unit</th>
                        <th className="py-2 px-2 text-right">Subtotal</th>
                        <th className="py-2 pl-2 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6E8EA]">
                      {pricedCart.rows.map((row) => (
                        <tr key={row.materialId}>
                          <td className="py-2.5 pr-3">
                            <div className="font-semibold text-[#0F172A]">{row.material.name}</div>
                            <div className="text-xs text-[#475569]">
                              Stok tersedia: {formatQty(row.material.stockAvailable, row.material.baseUnit)}
                              {row.appliedTier === "GROSIR" && (
                                <span className="ml-2 inline-block rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
                                  GROSIR
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums">
                            {formatQty(row.qty, row.material.baseUnit)}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums">
                            {formatIdr(row.unitPriceIdr)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-semibold tabular-nums">
                            {formatIdr(row.subtotalIdr)}
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemoveCart(row.materialId)}
                              className="min-h-[36px] rounded border border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-[#DC2626] hover:bg-red-100"
                            >
                              Hapus
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-[#E6E8EA] bg-white p-5 lg:col-span-5">
          <h2 className="text-base font-bold text-[#0F172A]">Rincian Nota &amp; Pembayaran</h2>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="kasir-mode" className="block text-xs font-semibold text-[#334155]">
                Mode Pengambilan
              </label>
              <select
                id="kasir-mode"
                value={fulfillmentMode}
                onChange={(e) => handleModeChange(e.target.value as FulfillmentMode)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
              >
                <option value="KIRIM_PROYEK">Kirim Armada / Bertahap</option>
                <option value="AMBIL_LANGSUNG">Ambil Langsung (Walk-in)</option>
              </select>
            </div>
            <div>
              <label htmlFor="kasir-plan" className="block text-xs font-semibold text-[#334155]">
                Skema Bayar
              </label>
              <select
                id="kasir-plan"
                value={paymentPlan}
                disabled={fulfillmentMode === "AMBIL_LANGSUNG"}
                onChange={(e) => handlePlanChange(e.target.value as PaymentPlan)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] disabled:bg-[#F2F3F4]"
              >
                <option value="BON_MANDOR">Bon Mandor (Berplafon)</option>
                <option value="DP_PROYEK">DP Proyek (Min {minDpPercent}%)</option>
                <option value="TUNAI_LUNAS">Lunas Penuh</option>
              </select>
            </div>
          </div>

          {fulfillmentMode === "KIRIM_PROYEK" && (
            <div>
              <label htmlFor="kasir-contractor" className="block text-xs font-semibold text-[#334155]">
                Akun Mandor / Proyek {paymentPlan === "BON_MANDOR" ? "(Wajib)" : "(Opsional)"}
              </label>
              <select
                id="kasir-contractor"
                value={contractorId}
                onChange={(e) => setContractorId(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
              >
                {paymentPlan !== "BON_MANDOR" && <option value="">Pelanggan Non-Mandor</option>}
                {contractors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code}) · Sisa Plafon {formatIdr(c.availableCreditIdr)}
                  </option>
                ))}
              </select>
              {selectedContractor && paymentPlan === "BON_MANDOR" && (
                <p className="mt-1 text-xs text-[#475569]">
                  Plafon {formatIdr(selectedContractor.creditLimitIdr)} · Utang aktif{" "}
                  <span className="font-semibold text-[#0F172A]">
                    {formatIdr(selectedContractor.outstandingDebtIdr)}
                  </span>{" "}
                  · Sisa{" "}
                  <span className="font-semibold text-[#047857]">
                    {formatIdr(selectedContractor.availableCreditIdr)}
                  </span>
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="kasir-cust-name" className="block text-xs font-semibold text-[#334155]">
                Nama Pelanggan / Penerima
              </label>
              <input
                id="kasir-cust-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder={selectedContractor ? selectedContractor.name : "Mis. Ibu Maya"}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
              />
            </div>
            <div>
              <label htmlFor="kasir-cust-phone" className="block text-xs font-semibold text-[#334155]">
                No. HP (Untuk /lacak)
              </label>
              <input
                id="kasir-cust-phone"
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder={selectedContractor ? selectedContractor.phone : "0812xxxx"}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
              />
            </div>
          </div>

          {fulfillmentMode === "KIRIM_PROYEK" && (
            <div>
              <label htmlFor="kasir-address" className="block text-xs font-semibold text-[#334155]">
                Alamat Kirim Proyek
              </label>
              <input
                id="kasir-address"
                type="text"
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder={selectedContractor ? selectedContractor.projectArea : "Lokasi proyek"}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="kasir-paid" className="block text-xs font-semibold text-[#334155]">
                Bayar Awal / DP (Rp)
              </label>
              <input
                id="kasir-paid"
                type="number"
                min="0"
                disabled={paymentPlan === "TUNAI_LUNAS"}
                value={paymentPlan === "TUNAI_LUNAS" ? String(pricedCart.totalIdr) : initialPaidStr}
                onChange={(e) => setInitialPaidStr(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm tabular-nums text-[#0F172A] disabled:bg-[#F2F3F4]"
              />
              {paymentPlan === "DP_PROYEK" && pricedCart.totalIdr > 0 && (
                <p className="mt-1 text-xs text-[#475569]">Minimal DP: {formatIdr(minDpIdr)}</p>
              )}
            </div>
            <div>
              <label htmlFor="kasir-method" className="block text-xs font-semibold text-[#334155]">
                Kanal Bayar
              </label>
              <select
                id="kasir-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
              >
                <option value="TUNAI">TUNAI</option>
                <option value="QRIS">QRIS</option>
                <option value="TRANSFER">TRANSFER</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="kasir-notes" className="block text-xs font-semibold text-[#334155]">
              Catatan Gudang / Sopir
            </label>
            <input
              id="kasir-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Mis. Kirim pagi, turunkan di garasi"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
            />
          </div>

          <div className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-3.5 text-sm">
            <div className="flex justify-between">
              <span className="text-[#475569]">Total Tagihan</span>
              <span className="font-bold tabular-nums text-[#0F172A]">
                {formatIdr(pricedCart.totalIdr)}
              </span>
            </div>
            <div className="mt-1 flex justify-between">
              <span className="text-[#475569]">Masuk Bon / Sisa Tagihan</span>
              <span
                className={`font-bold tabular-nums ${
                  creditExceeds ? "text-[#DC2626]" : "text-[#047857]"
                }`}
              >
                {formatIdr(remainingBillIdr)}
              </span>
            </div>
          </div>

          {creditExceeds && selectedContractor && (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs font-semibold text-[#DC2626]">
              Peringatan Plafon: Sisa bon {formatIdr(remainingBillIdr)} melebihi sisa plafon{" "}
              {selectedContractor.name} ({formatIdr(selectedContractor.availableCreditIdr)}). Naikkan DP awal minimal{" "}
              {formatIdr(remainingBillIdr - selectedContractor.availableCreditIdr)}.
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-semibold text-[#DC2626]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || cart.length === 0}
            className="min-h-[44px] w-full rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"
          >
            {submitting
              ? "Menyimpan Nota..."
              : fulfillmentMode === "AMBIL_LANGSUNG"
                ? "Simpan Nota Walk-In Lunas"
                : "Simpan Nota & Kunci Stok Reserved"}
          </button>
        </form>
      </div>
    </section>
  );
}
