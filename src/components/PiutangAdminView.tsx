import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { formatDateTimeId, formatIdr, formatQty } from "../lib/format";
import type { CashSummary, Contractor, Material, StaffRole, StockLedger } from "../types";
import { CopyIcon, ShieldIcon } from "./Icons";
import { PinLoginGate } from "./PinLoginGate";

interface PiutangAdminViewProps {
  mode: "PIUTANG" | "ADMIN";
  authRole: StaffRole;
  contractors: Contractor[];
  cashSummary: CashSummary;
  materials: Material[];
  ledgers: StockLedger[];
  onRefresh: () => Promise<void>;
  onAuthChanged: (auth: { authenticated: boolean; role: StaffRole | null }) => void;
}

export function PiutangAdminView({
  mode,
  authRole,
  contractors,
  cashSummary,
  materials,
  ledgers,
  onRefresh,
  onAuthChanged,
}: PiutangAdminViewProps) {
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [restockMatId, setRestockMatId] = useState<string>(
    materials[0] ? String(materials[0].id) : ""
  );
  const [restockMode, setRestockMode] = useState<"RESTOCK_MASUK" | "OPNAME">("RESTOCK_MASUK");
  const [restockQty, setRestockQty] = useState("20");
  const [restockNote, setRestockNote] = useState("Barang masuk distributor");

  const [editingMandorId, setEditingMandorId] = useState<number | null>(null);
  const [newMandorName, setNewMandorName] = useState("");
  const [newMandorPhone, setNewMandorPhone] = useState("");
  const [newMandorArea, setNewMandorArea] = useState("");
  const [newMandorLimit, setNewMandorLimit] = useState("7000000");

  const [pinRole, setPinRole] = useState<StaffRole>("STAFF");
  const [newPin, setNewPin] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!restockMatId && materials[0]) {
      setRestockMatId(String(materials[0].id));
    }
  }, [materials, restockMatId]);

  function startEditContractor(c: Contractor) {
    setEditingMandorId(c.id);
    setNewMandorName(c.name);
    setNewMandorPhone(c.phone);
    setNewMandorArea(c.projectArea);
    setNewMandorLimit(String(c.creditLimitIdr));
  }

  function resetContractorForm() {
    setEditingMandorId(null);
    setNewMandorName("");
    setNewMandorPhone("");
    setNewMandorArea("");
    setNewMandorLimit("7000000");
  }

  async function copyInvoice(contractor: Contractor) {
    if (!contractor.whatsappText) return;
    try {
      await navigator.clipboard.writeText(contractor.whatsappText);
      setCopiedId(contractor.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setMsg({ kind: "err", text: "Gagal menyalin otomatis. Salin dari riwayat tagihan." });
    }
  }

  async function handleRestock(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await api.restockMaterial({
        materialId: Number(restockMatId),
        qty: Number(restockQty),
        mode: restockMode,
        note: restockNote.trim(),
      });
      setMsg({
        kind: "ok",
        text: `Stok ${res.material.name} diperbarui: fisik ${formatQty(res.material.stockPhysical, res.material.baseUnit)}.`,
      });
      await onRefresh();
    } catch (err) {
      setMsg({ kind: "err", text: err instanceof Error ? err.message : "Gagal memperbarui stok." });
    }
  }

  async function handleAddContractor(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await api.upsertContractor({
        id: editingMandorId ?? undefined,
        name: newMandorName.trim(),
        phone: newMandorPhone.trim(),
        projectArea: newMandorArea.trim(),
        creditLimitIdr: Math.round(Number(newMandorLimit)),
      });
      resetContractorForm();
      setMsg({ kind: "ok", text: `Akun Mandor ${res.contractor.name} (${res.contractor.code}) disimpan.` });
      await onRefresh();
    } catch (err) {
      setMsg({ kind: "err", text: err instanceof Error ? err.message : "Gagal menyimpan data mandor." });
    }
  }

  async function handlePinUpdate(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await api.updatePin({ role: pinRole, newPin: newPin.trim() });
      setNewPin("");
      setMsg({ kind: "ok", text: res.message });
      onAuthChanged({ authenticated: false, role: null });
    } catch (err) {
      setMsg({ kind: "err", text: err instanceof Error ? err.message : "Gagal memperbarui PIN." });
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#0F172A]">
          {mode === "PIUTANG" ? "Buku Bon Mandor & Rekap Kas Harian" : "Konsol Admin Gudang & Keamanan"}
        </h1>
        <p className="text-sm text-[#475569]">
          Pantau plafon kredit proyek, rekap kas Tunai/QRIS/Transfer, mutasi stok gudang, dan pengaturan PIN.
        </p>
      </div>

      {msg && (
        <div
          role={msg.kind === "err" ? "alert" : "status"}
          className={`rounded-xl border p-3.5 text-sm font-semibold ${
            msg.kind === "err"
              ? "border-red-300 bg-red-50 text-[#DC2626]"
              : "border-emerald-300 bg-emerald-50 text-[#047857]"
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E6E8EA] bg-white p-4">
          <p className="text-xs font-semibold text-[#475569]">Total Kas Masuk</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#047857]">
            {formatIdr(cashSummary.totalCollectedIdr)}
          </p>
          <p className="mt-1 text-xs text-[#475569] tabular-nums">
            Tunai {formatIdr(cashSummary.byMethod.TUNAI)}
          </p>
        </div>
        <div className="rounded-xl border border-[#E6E8EA] bg-white p-4">
          <p className="text-xs font-semibold text-[#475569]">Kanal QRIS</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#0F172A]">
            {formatIdr(cashSummary.byMethod.QRIS)}
          </p>
        </div>
        <div className="rounded-xl border border-[#E6E8EA] bg-white p-4">
          <p className="text-xs font-semibold text-[#475569]">Kanal Transfer Bank</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#0F172A]">
            {formatIdr(cashSummary.byMethod.TRANSFER)}
          </p>
        </div>
        <div className="rounded-xl border border-[#E6E8EA] bg-white p-4">
          <p className="text-xs font-semibold text-[#475569]">Total Piutang Bon Aktif</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#DC2626]">
            {formatIdr(cashSummary.totalReceivableIdr)}
          </p>
        </div>
      </div>

      {mode === "PIUTANG" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {contractors.map((c) => {
            const pct =
              c.creditLimitIdr > 0
                ? Math.min(100, Math.round((c.outstandingDebtIdr / c.creditLimitIdr) * 100))
                : 0;
            return (
              <div key={c.id} className="flex flex-col justify-between rounded-xl border border-[#E6E8EA] bg-white p-5">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-[#0F172A]">{c.name}</h2>
                      <p className="text-xs text-[#475569]">
                        {c.code} · {c.projectArea}
                      </p>
                    </div>
                    <span className="rounded-full border border-[#E6E8EA] bg-[#F8FAFC] px-2.5 py-0.5 text-xs font-semibold text-[#334155]">
                      {pct}% Terpakai
                    </span>
                  </div>

                  <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-[#F2F3F4]">
                    <div
                      className={`h-full ${pct >= 80 ? "bg-[#DC2626]" : "bg-[#047857]"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <dl className="mt-4 space-y-1 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-[#475569]">Plafon Kredit</dt>
                      <dd className="font-semibold tabular-nums text-[#0F172A]">{formatIdr(c.creditLimitIdr)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-[#475569]">Bon Berjalan</dt>
                      <dd className="font-bold tabular-nums text-[#DC2626]">{formatIdr(c.outstandingDebtIdr)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-[#475569]">Sisa Plafon</dt>
                      <dd className="font-bold tabular-nums text-[#047857]">{formatIdr(c.availableCreditIdr)}</dd>
                    </div>
                  </dl>
                </div>

                {c.whatsappText && (
                  <button
                    type="button"
                    onClick={() => copyInvoice(c)}
                    className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#334155] bg-white px-3 text-xs font-semibold text-[#334155] hover:bg-[#F2F3F4]"
                  >
                    <CopyIcon />
                    {copiedId === c.id ? "Tagihan WhatsApp Tersalin" : "Salin Tagihan WhatsApp"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {mode === "ADMIN" && authRole !== "ADMIN" && (
        <PinLoginGate
          requiredRole="ADMIN"
          currentAuth={{ authenticated: true, role: authRole }}
          onAuthenticated={onAuthChanged}
        />
      )}

      {mode === "ADMIN" && authRole === "ADMIN" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <form onSubmit={handleRestock} className="space-y-3 rounded-xl border border-[#E6E8EA] bg-white p-5">
              <h2 className="text-base font-bold text-[#0F172A]">Restock &amp; Opname Gudang</h2>
              <div>
                <label htmlFor="adm-mat" className="block text-xs font-semibold text-[#334155]">
                  Material
                </label>
                <select
                  id="adm-mat"
                  value={restockMatId}
                  onChange={(e) => setRestockMatId(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                >
                  {materials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} (Fisik {m.stockPhysical}, Terpesan {m.stockReserved})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="adm-mode" className="block text-xs font-semibold text-[#334155]">
                  Jenis Mutasi
                </label>
                <select
                  id="adm-mode"
                  value={restockMode}
                  onChange={(e) => setRestockMode(e.target.value as "RESTOCK_MASUK" | "OPNAME")}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                >
                  <option value="RESTOCK_MASUK">Tambah Barang Masuk</option>
                  <option value="OPNAME">Set Stok Fisik Opname</option>
                </select>
              </div>
              <div>
                <label htmlFor="adm-qty" className="block text-xs font-semibold text-[#334155]">
                  {restockMode === "RESTOCK_MASUK" ? "Jumlah Tambah" : "Stok Fisik Baru"}
                </label>
                <input
                  id="adm-qty"
                  type="number"
                  step="0.5"
                  min="0"
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="adm-note" className="block text-xs font-semibold text-[#334155]">
                  Keterangan
                </label>
                <input
                  id="adm-note"
                  type="text"
                  value={restockNote}
                  onChange={(e) => setRestockNote(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                />
              </div>
              <button
                type="submit"
                className="min-h-[44px] w-full rounded-lg bg-[#047857] px-4 text-sm font-semibold text-white hover:bg-[#065F46]"
              >
                Simpan Mutasi Stok
              </button>
            </form>

            <form onSubmit={handleAddContractor} className="space-y-3 rounded-xl border border-[#E6E8EA] bg-white p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[#0F172A]">
                  {editingMandorId ? "Ubah Plafon & Data Mandor" : "Tambah / Ubah Akun Mandor"}
                </h2>
                {editingMandorId && (
                  <button
                    type="button"
                    onClick={resetContractorForm}
                    className="text-xs font-semibold text-[#334155] underline"
                  >
                    Batal Ubah
                  </button>
                )}
              </div>
              <div>
                <label htmlFor="adm-pick-mdr" className="block text-xs font-semibold text-[#334155]">
                  Pilih Mandor untuk Diedit (Opsional)
                </label>
                <select
                  id="adm-pick-mdr"
                  value={editingMandorId ?? ""}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    const found = contractors.find((c) => c.id === id);
                    if (found) startEditContractor(found);
                    else resetContractorForm();
                  }}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                >
                  <option value="">+ Tambah Mandor Baru</option>
                  {contractors.map((c) => (
                    <option key={c.id} value={c.id}>
                      Edit: {c.name} (Plafon {formatIdr(c.creditLimitIdr)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="mdr-name" className="block text-xs font-semibold text-[#334155]">
                  Nama Mandor
                </label>
                <input
                  id="mdr-name"
                  type="text"
                  value={newMandorName}
                  onChange={(e) => setNewMandorName(e.target.value)}
                  placeholder="Mis. Pak Slamet"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="mdr-phone" className="block text-xs font-semibold text-[#334155]">
                  Nomor HP
                </label>
                <input
                  id="mdr-phone"
                  type="tel"
                  value={newMandorPhone}
                  onChange={(e) => setNewMandorPhone(e.target.value)}
                  placeholder="0812xxxxxxxx"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="mdr-area" className="block text-xs font-semibold text-[#334155]">
                  Area Proyek
                </label>
                <input
                  id="mdr-area"
                  type="text"
                  value={newMandorArea}
                  onChange={(e) => setNewMandorArea(e.target.value)}
                  placeholder="Komplek Griya Indah"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="mdr-limit" className="block text-xs font-semibold text-[#334155]">
                  Plafon Kredit (Rp)
                </label>
                <input
                  id="mdr-limit"
                  type="number"
                  min="0"
                  value={newMandorLimit}
                  onChange={(e) => setNewMandorLimit(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="min-h-[44px] w-full rounded-lg bg-[#334155] px-4 text-sm font-semibold text-white hover:bg-[#1E293B]"
              >
                Simpan Akun Mandor
              </button>
            </form>

            <form onSubmit={handlePinUpdate} className="space-y-3 rounded-xl border border-[#E6E8EA] bg-white p-5">
              <h2 className="flex items-center gap-2 text-base font-bold text-[#0F172A]">
                <ShieldIcon />
                Ubah PIN &amp; Cabut Sesi Aktif
              </h2>
              <p className="text-xs text-[#475569]">
                Mengubah PIN akan menaikkan epoch sesi sehingga seluruh perangkat yang sedang login harus masuk ulang.
              </p>
              <div>
                <label htmlFor="pin-role" className="block text-xs font-semibold text-[#334155]">
                  Target Peran
                </label>
                <select
                  id="pin-role"
                  value={pinRole}
                  onChange={(e) => setPinRole(e.target.value as StaffRole)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm"
                >
                  <option value="STAFF">STAFF (Kasir &amp; Gudang)</option>
                  <option value="ADMIN">ADMIN (Pemilik Toko)</option>
                </select>
              </div>
              <div>
                <label htmlFor="pin-new" className="block text-xs font-semibold text-[#334155]">
                  PIN Baru (4–8 digit)
                </label>
                <input
                  id="pin-new"
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder="PIN baru"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] px-3 text-sm tracking-widest"
                />
              </div>
              <button
                type="submit"
                className="min-h-[44px] w-full rounded-lg border border-red-300 bg-red-50 px-4 text-sm font-semibold text-[#DC2626] hover:bg-red-100"
              >
                Perbarui PIN &amp; Cabut Sesi
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-[#E6E8EA] bg-white p-5">
            <h2 className="text-base font-bold text-[#0F172A]">Buku Mutasi Stok Gudang (Terbaru)</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-[#E6E8EA] text-xs font-semibold text-[#475569]">
                    <th className="py-2 pr-3">Waktu</th>
                    <th className="py-2 px-2">Material</th>
                    <th className="py-2 px-2">Alasan</th>
                    <th className="py-2 px-2 text-right">Fisik</th>
                    <th className="py-2 px-2 text-right">Terpesan</th>
                    <th className="py-2 pl-2">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6E8EA]">
                  {ledgers.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 pr-3 whitespace-nowrap text-[#475569]">{formatDateTimeId(l.createdAt)}</td>
                      <td className="py-2 px-2 font-semibold text-[#0F172A]">{l.materialName}</td>
                      <td className="py-2 px-2 font-semibold text-[#334155]">{l.reason}</td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {l.deltaPhysical > 0 ? `+${l.deltaPhysical}` : l.deltaPhysical} {l.baseUnit}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {l.deltaReserved > 0 ? `+${l.deltaReserved}` : l.deltaReserved} {l.baseUnit}
                      </td>
                      <td className="py-2 pl-2 text-[#475569]">{l.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
