import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import type { AuthState, StaffRole } from "../types";
import { ShieldIcon } from "./Icons";

interface PinLoginGateProps {
  requiredRole?: StaffRole;
  currentAuth: AuthState;
  onAuthenticated: (auth: AuthState) => void;
}

export function PinLoginGate({
  requiredRole = "STAFF",
  currentAuth,
  onAuthenticated,
}: PinLoginGateProps) {
  const [role, setRole] = useState<StaffRole>(requiredRole);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const needsElevation =
    currentAuth.authenticated &&
    requiredRole === "ADMIN" &&
    currentAuth.role !== "ADMIN";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d{4,8}$/.test(pin.trim())) {
      setError("Masukkan PIN 4 sampai 8 digit angka.");
      return;
    }
    setLoading(true);
    try {
      const next = await api.login(needsElevation ? "ADMIN" : role, pin.trim());
      setPin("");
      onAuthenticated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memverifikasi PIN.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="mx-auto max-w-md rounded-xl border border-[#E6E8EA] bg-white p-6 sm:p-8">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#334155] text-white">
          <ShieldIcon className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-[#0F172A]">
            {needsElevation ? "Diperlukan Akses PIN Admin" : "Masuk Konsol Operasional Toko"}
          </h1>
          <p className="text-sm text-[#475569]">
            {needsElevation
              ? "Pengaturan stok gudang, plafon mandor, dan PIN memerlukan sesi Admin."
              : "Akses kasir nota, surat jalan pikap, dan buku bon mandor."}
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {!needsElevation && (
          <div>
            <label htmlFor="auth-role" className="block text-sm font-semibold text-[#0F172A]">
              Peran Akses
            </label>
            <select
              id="auth-role"
              value={role}
              onChange={(e) => setRole(e.target.value as StaffRole)}
              className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
            >
              <option value="STAFF">Staf Kasir &amp; Gudang (STAFF)</option>
              <option value="ADMIN">Pemilik Toko (ADMIN)</option>
            </select>
          </div>
        )}

        <div>
          <label htmlFor="auth-pin" className="block text-sm font-semibold text-[#0F172A]">
            PIN Keamanan (4–8 digit)
          </label>
          <input
            id="auth-pin"
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="Masukkan PIN"
            className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-base tracking-widest text-[#0F172A]"
          />
          {error && (
            <p role="alert" className="mt-1.5 text-sm font-semibold text-[#DC2626]">
              {error}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={loading}
          className="min-h-[44px] w-full rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"
        >
          {loading ? "Memverifikasi..." : "Buka Konsol Toko"}
        </button>

        <div className="rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] p-3 text-xs text-[#475569]">
          <p className="font-semibold text-[#334155]">Info Uji Coba Sandbox Lokal:</p>
          <p className="mt-1">
            PIN default awal: <span className="font-bold text-[#0F172A]">1234</span> (Staf) atau{" "}
            <span className="font-bold text-[#0F172A]">2468</span> (Admin). Dapat diubah kapan saja oleh Admin.
          </p>
        </div>
      </form>
    </section>
  );
}
