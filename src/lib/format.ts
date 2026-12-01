import type { MaterialCategory, OrderStatus } from "../types";

export function formatIdr(amount: number): string {
  return `Rp ${Math.round(Number(amount || 0)).toLocaleString("id-ID")}`;
}

export function formatQty(qty: number, unit: string): string {
  const clean = Number.isInteger(qty) ? String(qty) : qty.toFixed(1).replace(/\.0$/, "");
  return `${clean} ${unit}`;
}

export function formatDateTimeId(iso: string): string {
  try {
    return new Date(iso).toLocaleString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export const CATEGORY_LABELS: Record<MaterialCategory, string> = {
  SEMEN_PEREKAT: "Semen & Perekat",
  KERAMIK_LANTAI: "Keramik & Granit",
  PASIR_BATU: "Pasir, Split & Hebel",
  BESI_PIPA: "Besi & Pipa",
  CAT_PELAPIS: "Cat & Pelapis",
};

export const STATUS_META: Record<
  OrderStatus,
  { label: string; bg: string; text: string; border: string }
> = {
  MENUNGGU_KIRIM: {
    label: "MENUNGGU KIRIM",
    bg: "bg-slate-100",
    text: "text-slate-800",
    border: "border-slate-300",
  },
  SEBAGIAN_TERKIRIM: {
    label: "SEBAGIAN TERKIRIM",
    bg: "bg-amber-50",
    text: "text-amber-800",
    border: "border-amber-300",
  },
  TERKIRIM_PENUH: {
    label: "TERKIRIM PENUH",
    bg: "bg-blue-50",
    text: "text-blue-800",
    border: "border-blue-300",
  },
  SELESAI_LUNAS: {
    label: "SELESAI LUNAS",
    bg: "bg-emerald-50",
    text: "text-emerald-800",
    border: "border-emerald-300",
  },
  DIBATALKAN: {
    label: "DIBATALKAN",
    bg: "bg-red-50",
    text: "text-red-700",
    border: "border-red-300",
  },
};
