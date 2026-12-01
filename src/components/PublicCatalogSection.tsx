import { useMemo, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { CATEGORY_LABELS, formatIdr, formatQty } from "../lib/format";
import type { EstimateResult, Material, MaterialCategory, StorePublicInfo } from "../types";
import { CalculatorIcon, PackageIcon, SearchIcon, ShieldIcon, TruckIcon } from "./Icons";

interface PublicCatalogSectionProps {
  store: StorePublicInfo | null;
  materials: Material[];
  onNavigateTrack: () => void;
  onQuickOrderMaterial: (materialId: number, qty: number) => void;
}

type CategoryFilter = "SEMUA" | MaterialCategory;

export function PublicCatalogSection({
  store,
  materials,
  onNavigateTrack,
  onQuickOrderMaterial,
}: PublicCatalogSectionProps) {
  const calculableMaterials = useMemo(
    () => materials.filter((item) => item.coverageM2PerUnit !== null),
    [materials]
  );

  const [selectedMaterialId, setSelectedMaterialId] = useState<string>("");
  const [lengthInput, setLengthInput] = useState<string>("4");
  const [widthInput, setWidthInput] = useState<string>("5");
  const [addWaste10Percent, setAddWaste10Percent] = useState<boolean>(true);
  const [calcLoading, setCalcLoading] = useState<boolean>(false);
  const [calcError, setCalcError] = useState<string>("");
  const [estimateResult, setEstimateResult] = useState<EstimateResult | null>(null);

  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("SEMUA");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const effectiveMaterialId = useMemo(() => {
    if (
      selectedMaterialId &&
      calculableMaterials.some((item) => String(item.id) === selectedMaterialId)
    ) {
      return selectedMaterialId;
    }
    return calculableMaterials[0] ? String(calculableMaterials[0].id) : "";
  }, [selectedMaterialId, calculableMaterials]);

  const parsedLength = Number(lengthInput);
  const parsedWidth = Number(widthInput);
  const hasValidDimensions =
    Number.isFinite(parsedLength) &&
    Number.isFinite(parsedWidth) &&
    parsedLength > 0 &&
    parsedWidth > 0;

  const liveRawArea = hasValidDimensions ? parsedLength * parsedWidth : 0;
  const liveEffectiveArea = hasValidDimensions
    ? liveRawArea * (addWaste10Percent ? 1.1 : 1)
    : 0;

  const liveValidationMessage = useMemo(() => {
    if (lengthInput.trim() === "" || widthInput.trim() === "") {
      return "Panjang dan lebar area wajib diisi dengan angka lebih dari 0.";
    }
    if (!Number.isFinite(parsedLength) || parsedLength <= 0) {
      return "Panjang area harus lebih besar dari 0 meter.";
    }
    if (!Number.isFinite(parsedWidth) || parsedWidth <= 0) {
      return "Lebar area harus lebih besar dari 0 meter.";
    }
    return "";
  }, [lengthInput, widthInput, parsedLength, parsedWidth]);

  async function handleEstimateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCalcError("");

    if (!effectiveMaterialId) {
      setCalcError("Pilih material terlebih dahulu.");
      return;
    }

    if (liveValidationMessage) {
      setCalcError(liveValidationMessage);
      setEstimateResult(null);
      return;
    }

    setCalcLoading(true);
    try {
      const result = await api.estimateCoverage({
        materialId: Number(effectiveMaterialId),
        lengthM: parsedLength,
        widthM: parsedWidth,
        addWaste10Percent,
      });
      setEstimateResult(result);
    } catch (err) {
      setEstimateResult(null);
      setCalcError(
        err instanceof Error ? err.message : "Gagal menghitung estimasi kebutuhan material."
      );
    } finally {
      setCalcLoading(false);
    }
  }

  const filteredMaterials = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return materials.filter((item) => {
      const matchesCategory =
        activeCategory === "SEMUA" || item.category === activeCategory;
      const matchesSearch =
        query === "" ||
        item.name.toLowerCase().includes(query) ||
        item.sku.toLowerCase().includes(query);
      return matchesCategory && matchesSearch;
    });
  }, [materials, activeCategory, searchQuery]);

  function handleResetFilters() {
    setActiveCategory("SEMUA");
    setSearchQuery("");
  }

  const storeName = store?.storeName || "TB Sinar Karya";
  const categoryKeys = Object.keys(CATEGORY_LABELS) as MaterialCategory[];

  return (
    <div className="space-y-8 bg-[#F8FAFC] text-[#0F172A]">
      <section className="rounded-xl border border-[#E6E8EA] bg-white p-6 sm:p-8">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
          <div className="space-y-5 lg:col-span-7">
            <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl lg:text-4xl">
              Belanja Material Bangunan dan Pantau Kiriman Pikap Tanpa Selisih
            </h1>

            <p className="max-w-2xl text-base leading-relaxed text-[#334155]">
              {storeName} menyediakan harga eceran dan tier grosir otomatis untuk proyek maupun
              renovasi rumah, lengkap dengan Surat Jalan bertahap multi-trip agar setiap kiriman
              pikap tercatat jelas.
            </p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-[#E6E8EA] bg-[#F8FAFC] px-4 py-3 text-sm font-medium text-[#334155]">
              <span>{materials.length} SKU Aktif · Konversi Luas m² Otomatis · Surat Jalan Bertahap</span>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  document.getElementById("kalkulator")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#065F46]"
              >
                <CalculatorIcon className="h-4 w-4" />
                <span>Hitung Kebutuhan</span>
              </button>

              <button
                type="button"
                onClick={onNavigateTrack}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#E6E8EA] bg-white px-5 py-2.5 text-sm font-semibold text-[#334155] transition-colors hover:bg-[#F8FAFC]"
              >
                <TruckIcon className="h-4 w-4" />
                <span>Lacak Surat Jalan</span>
              </button>
            </div>
          </div>

          <div
            id="kalkulator"
            className="rounded-xl border border-[#E6E8EA] bg-[#F8FAFC] p-5 sm:p-6 lg:col-span-5"
          >
            <div className="mb-4 flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E6E8EA] bg-white text-[#334155]">
                <CalculatorIcon className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-bold text-[#0F172A]">
                Kalkulator Kebutuhan Material
              </h2>
            </div>

            <form onSubmit={handleEstimateSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="calc-material"
                  className="mb-1.5 block text-sm font-medium text-[#334155]"
                >
                  Pilih Material
                </label>
                <select
                  id="calc-material"
                  value={effectiveMaterialId}
                  onChange={(e) => {
                    setSelectedMaterialId(e.target.value);
                    setEstimateResult(null);
                  }}
                  disabled={calculableMaterials.length === 0}
                  className="min-h-[44px] w-full rounded-lg border border-[#E6E8EA] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#334155] focus:outline-none"
                >
                  {calculableMaterials.length === 0 ? (
                    <option value="">Tidak ada material berkonversi m²</option>
                  ) : (
                    calculableMaterials.map((item) => (
                      <option key={item.id} value={String(item.id)}>
                        {item.name} ({item.coverageM2PerUnit} m²/{item.baseUnit})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="calc-length"
                    className="mb-1.5 block text-sm font-medium text-[#334155]"
                  >
                    Panjang (m)
                  </label>
                  <input
                    id="calc-length"
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={lengthInput}
                    onChange={(e) => {
                      setLengthInput(e.target.value);
                      if (calcError) setCalcError("");
                    }}
                    className="min-h-[44px] w-full rounded-lg border border-[#E6E8EA] bg-white px-3 py-2 text-sm tabular-nums text-[#0F172A] focus:border-[#334155] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="calc-width"
                    className="mb-1.5 block text-sm font-medium text-[#334155]"
                  >
                    Lebar (m)
                  </label>
                  <input
                    id="calc-width"
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={widthInput}
                    onChange={(e) => {
                      setWidthInput(e.target.value);
                      if (calcError) setCalcError("");
                    }}
                    className="min-h-[44px] w-full rounded-lg border border-[#E6E8EA] bg-white px-3 py-2 text-sm tabular-nums text-[#0F172A] focus:border-[#334155] focus:outline-none"
                  />
                </div>
              </div>

              <label
                htmlFor="calc-waste"
                className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-[#E6E8EA] bg-white px-3 py-2 text-sm text-[#334155]"
              >
                <input
                  id="calc-waste"
                  type="checkbox"
                  checked={addWaste10Percent}
                  onChange={(e) => setAddWaste10Percent(e.target.checked)}
                  className="h-5 w-5 rounded border-[#E6E8EA] text-[#047857] focus:ring-[#047857]"
                />
                <span>Tambah cadangan potong 10%</span>
              </label>

              {hasValidDimensions ? (
                <div className="flex items-center justify-between rounded-lg border border-[#E6E8EA] bg-white px-3 py-2 text-xs text-[#334155] tabular-nums">
                  <span>Luas bersih: {liveRawArea.toFixed(1)} m²</span>
                  <span className="font-semibold text-[#0F172A]">
                    Target hitung: {liveEffectiveArea.toFixed(1)} m²
                  </span>
                </div>
              ) : null}

              {(liveValidationMessage || calcError) && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-300 bg-red-50 px-3 py-2.5 text-sm text-red-700"
                >
                  {calcError || liveValidationMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={calcLoading || calculableMaterials.length === 0}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#334155] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {calcLoading ? "Menghitung..." : "Hitung Estimasi"}
              </button>
            </form>

            {estimateResult ? (
              <div className="mt-4 space-y-3 rounded-lg border border-[#E6E8EA] bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-[#334155]">
                      {estimateResult.materialName}
                    </div>
                    <div className="mt-0.5 text-xl font-bold tabular-nums text-[#0F172A]">
                      {estimateResult.neededUnits} {estimateResult.baseUnit}
                    </div>
                  </div>
                  <span
                    className={
                      estimateResult.appliedTier === "GROSIR"
                        ? "rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800"
                        : "rounded-md border border-[#E6E8EA] bg-[#F8FAFC] px-2.5 py-1 text-xs font-semibold text-[#334155]"
                    }
                  >
                    {estimateResult.appliedTier}
                  </span>
                </div>

                <div className="flex items-center justify-between border-t border-[#E6E8EA] pt-2.5 text-sm">
                  <span className="text-[#334155]">Estimasi Total</span>
                  <span className="text-base font-bold tabular-nums text-[#0F172A]">
                    {formatIdr(estimateResult.estimatedTotalIdr)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onQuickOrderMaterial(estimateResult.materialId, estimateResult.neededUnits)
                  }
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#065F46]"
                >
                  Masukkan ke Kasir
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <div className="flex flex-col gap-4 rounded-xl border border-[#E6E8EA] bg-white p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-[#0F172A]">Katalog Material & Stok Toko</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setActiveCategory("SEMUA")}
                className={`min-h-[44px] rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors ${
                  activeCategory === "SEMUA"
                    ? "border-[#334155] bg-[#334155] text-white"
                    : "border-[#E6E8EA] bg-white text-[#334155] hover:bg-[#F8FAFC]"
                }`}
              >
                SEMUA
              </button>
              {categoryKeys.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategory(cat)}
                  className={`min-h-[44px] rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors ${
                    activeCategory === cat
                      ? "border-[#334155] bg-[#334155] text-white"
                      : "border-[#E6E8EA] bg-white text-[#334155] hover:bg-[#F8FAFC]"
                  }`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          <div className="w-full sm:max-w-xs">
            <label
              htmlFor="catalog-search"
              className="mb-1.5 block text-sm font-medium text-[#334155]"
            >
              Cari material atau SKU
            </label>
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#334155]" />
              <input
                id="catalog-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Contoh: semen atau SMN-01"
                className="min-h-[44px] w-full rounded-lg border border-[#E6E8EA] bg-white py-2 pr-3 pl-9 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#334155] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {filteredMaterials.length === 0 ? (
          <div className="rounded-xl border border-[#E6E8EA] bg-white p-8 text-center">
            <PackageIcon className="mx-auto mb-3 h-8 w-8 text-[#334155]" />
            <h3 className="text-base font-semibold text-[#0F172A]">
              Material tidak ditemukan
            </h3>
            <p className="mt-1 text-sm text-[#334155]">
              Ubah kata kunci pencarian atau pilih kategori lain.
            </p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#E6E8EA] bg-[#334155] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E293B]"
            >
              Reset Filter
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredMaterials.map((m) => {
              const stockBadgeClass =
                m.stockAvailable === 0
                  ? "border-red-300 bg-red-50 text-red-700"
                  : m.stockAvailable <= m.minAlertStock
                  ? "border-amber-300 bg-amber-50 text-amber-800"
                  : "border-emerald-300 bg-emerald-50 text-emerald-800";

              return (
                <article
                  key={m.id}
                  className="flex flex-col justify-between rounded-xl border border-[#E6E8EA] bg-white p-5"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="rounded-md border border-[#E6E8EA] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#334155]">
                        {CATEGORY_LABELS[m.category]}
                      </span>
                      <span className="text-xs font-medium tabular-nums text-[#334155]">
                        {m.sku}
                      </span>
                    </div>

                    <h3 className="text-base font-bold text-[#0F172A]">{m.name}</h3>

                    <div className="space-y-1.5">
                      <div
                        className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums ${stockBadgeClass}`}
                      >
                        {m.stockAvailable <= 0
                          ? "Habis"
                          : m.stockAvailable <= m.minAlertStock
                            ? `Menipis: ${formatQty(m.stockAvailable, m.baseUnit)}`
                            : `Tersedia: ${formatQty(m.stockAvailable, m.baseUnit)}`}
                      </div>
                      <div className="text-xs tabular-nums text-[#334155]">
                        Fisik: {m.stockPhysical} · Terpesan: {m.stockReserved}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs font-medium text-[#334155]">
                      <ShieldIcon className="h-4 w-4 shrink-0 text-[#334155]" />
                      <span>
                        {m.isReturnable ? "Bisa Retur Utuh" : "Curah / Non-Retur"}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 space-y-3 border-t border-[#E6E8EA] pt-4">
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div>
                        <div className="text-xs text-[#334155]">Eceran</div>
                        <div className="font-semibold tabular-nums text-[#0F172A]">
                          {formatIdr(m.retailPriceIdr)}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-[#334155]">
                          Grosir &gt;= {m.wholesaleMinQty}
                        </div>
                        <div className="font-semibold tabular-nums text-[#047857]">
                          {formatIdr(m.wholesalePriceIdr)}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={m.stockAvailable <= 0}
                      onClick={() => onQuickOrderMaterial(m.id, 1)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#065F46] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                    >
                      {m.stockAvailable <= 0 ? "Stok Habis" : "Pesan di Kasir"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
