"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { Copy, History, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n/language-context";
import { roundMoney } from "@/lib/utils/currency";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { useDraftState } from "@/lib/storage/form-draft";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  FieldLabel,
  InfoPopover,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { cn } from "@/lib/utils/cn";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import {
  normalizeStoredItems,
  parseItemsFromDescription,
} from "@/lib/utils/transaction-items";
import { zonedTodayLocalNoon, instantToDateStringInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

type ContentUnit =
  | "g"
  | "kg"
  | "oz"
  | "lb"
  | "ml"
  | "l"
  | "floz"
  | "gal"
  | "pcs";
type UnitFamily = "weight" | "volume" | "count";
type DisplayBasis = "per100" | "per1000";

interface ProductRow {
  id: number;
  name: string;
  price: string;
  contents: string;
  unit: ContentUnit;
  /** Number of identical packs bought (default 1). */
  packCount: string;
  /** Pack discount percent (default 0, clamped 0-99 in math). */
  discountPct: string;
  /** Usable share of the contents in percent (default 100). */
  yieldPct: string;
}

interface HistoryMatch {
  unitPrice: number;
  dateKey: string;
}

const UNIT_OPTIONS: ContentUnit[] = [
  "g",
  "kg",
  "oz",
  "lb",
  "ml",
  "l",
  "floz",
  "gal",
  "pcs",
];

const UNIT_LABELS: Record<ContentUnit, string> = {
  g: "g",
  kg: "kg",
  oz: "oz",
  lb: "lb",
  ml: "ml",
  l: "l",
  floz: "fl oz",
  gal: "gal",
  pcs: "pcs",
};

/** Multiplier to the family base unit (g / ml / pcs). */
const UNIT_TO_BASE: Record<ContentUnit, number> = {
  g: 1,
  kg: 1000,
  oz: 28.349523125,
  lb: 453.59237,
  ml: 1,
  l: 1000,
  floz: 29.5735295625,
  gal: 3785.411784,
  pcs: 1,
};

const INITIAL_PRODUCTS: ProductRow[] = [
  {
    id: 1,
    name: "",
    price: "",
    contents: "",
    unit: "g",
    packCount: "1",
    discountPct: "0",
    yieldPct: "100",
  },
  {
    id: 2,
    name: "",
    price: "",
    contents: "",
    unit: "g",
    packCount: "1",
    discountPct: "0",
    yieldPct: "100",
  },
];

function familyOf(unit: ContentUnit): UnitFamily {
  if (unit === "g" || unit === "kg" || unit === "oz" || unit === "lb")
    return "weight";
  if (unit === "ml" || unit === "l" || unit === "floz" || unit === "gal")
    return "volume";
  return "count";
}

/** Contents normalized to the family base unit (g / ml / pcs). */
function normalizedContents(row: ProductRow): number {
  const amount = Math.max(0, parseNumberInput(row.contents));
  return amount * (UNIT_TO_BASE[row.unit] ?? 1);
}

/** Legacy drafts may lack the optional fields; fill their defaults. */
function normalizeProductRow(row: ProductRow): ProductRow {
  const rec = row as unknown as Record<string, unknown>;
  const unitRaw =
    typeof rec.unit === "string" &&
    (UNIT_OPTIONS as string[]).includes(rec.unit)
      ? (rec.unit as ContentUnit)
      : "g";
  return {
    id: typeof rec.id === "number" ? rec.id : row.id,
    name: typeof rec.name === "string" ? rec.name : "",
    price:
      typeof rec.price === "string"
        ? rec.price
        : rec.price != null
          ? String(rec.price)
          : "",
    contents:
      typeof rec.contents === "string"
        ? rec.contents
        : rec.contents != null
          ? String(rec.contents)
          : "",
    unit: unitRaw,
    packCount: rec.packCount != null ? String(rec.packCount) : "1",
    discountPct: rec.discountPct != null ? String(rec.discountPct) : "0",
    yieldPct: rec.yieldPct != null ? String(rec.yieldPct) : "100",
  };
}

function normalizeNameKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

export function UnitPriceCompareView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const dateLocale = language === "id" ? idLocale : enUS;
  const [currency, setCurrency, currencyRestored] = useDraftState<string>(
    "utilities-unit-price",
    "currency",
    "IDR",
  );
  const [products, setProducts, productsRestored] =
    useDraftState<ProductRow[]>(
      "utilities-unit-price",
      "items",
      INITIAL_PRODUCTS,
    );
  const [displayBasis, setDisplayBasis] = useDraftState<DisplayBasis>(
    "utilities-unit-price",
    "displayBasis",
    "per100",
  );
  const [needAmount, setNeedAmount] = useDraftState<string>(
    "utilities-unit-price",
    "needAmount",
    "",
  );
  const [needUnit, setNeedUnit] = useDraftState<ContentUnit>(
    "utilities-unit-price",
    "needUnit",
    "g",
  );
  const nextIdRef = useRef(3);
  const autoFocusRef = useRef(false);
  const normalizedRef = useRef(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyRows, setHistoryRows] =
    useState<UtilityAnalysisTransaction[] | null>(null);

  const effectiveBasis: DisplayBasis =
    displayBasis === "per1000" ? "per1000" : "per100";
  const effectiveNeedUnit: ContentUnit = (UNIT_OPTIONS as string[]).includes(
    needUnit,
  )
    ? needUnit
    : "g";

  // Migrate a restored session draft once: older rows have no
  // packCount/discountPct/yieldPct yet.
  useEffect(() => {
    if (!productsRestored || normalizedRef.current) return;
    normalizedRef.current = true;
    setProducts((prev) => prev.map(normalizeProductRow));
  }, [productsRestored, setProducts]);

  // Keep future ids unique when a session draft with higher ids is restored.
  useEffect(() => {
    const maxId = products.reduce((max, row) => Math.max(max, row.id), 0);
    if (maxId >= nextIdRef.current) nextIdRef.current = maxId + 1;
  }, [products]);

  // Focus the first price field once, only for a fresh all-empty state after
  // draft restore, so a restored draft with data does not steal focus.
  useEffect(() => {
    if (autoFocusRef.current || !productsRestored || !currencyRestored) return;
    autoFocusRef.current = true;
    const isFreshEmpty =
      products.length > 0 &&
      products.every(
        (row) =>
          !row.name.trim() && !row.price.trim() && !row.contents.trim(),
      );
    if (!isFreshEmpty) return;
    document
      .getElementById(`unit-price-input-${products[0].id}`)
      ?.focus();
  }, [currencyRestored, products, productsRestored]);

  const updateProduct = (id: number, patch: Partial<ProductRow>) => {
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addProduct = (focusNewPrice = false) => {
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    setProducts((prev) => [
      ...prev,
      {
        id,
        name: "",
        price: "",
        contents: "",
        unit: "g",
        packCount: "1",
        discountPct: "0",
        yieldPct: "100",
      },
    ]);
    if (focusNewPrice) {
      window.requestAnimationFrame(() => {
        document.getElementById(`unit-price-input-${id}`)?.focus();
      });
    }
    return id;
  };

  const removeProduct = (id: number) => {
    setProducts((prev) => (prev.length <= 2 ? prev : prev.filter((p) => p.id !== id)));
  };

  // Per-family comparable price: per 100 g / per 100 ml / per pcs by default,
  // or per 1000 g / per 1000 ml when the display basis is per-kg/L.
  // Effective price applies the discount; effective contents apply the pack
  // count and the usable yield. Zero/negative price, contents, pack count,
  // or out-of-range yield never produce a value.
  const computed = useMemo(() => {
    const rows = products.map((row) => {
      const price = Math.max(0, parseNumberInput(row.price));
      const contents = normalizedContents(row);
      const family = familyOf(row.unit);
      const packCount = parseNumberInput(row.packCount ?? "1");
      const discountPct = Math.min(
        99,
        Math.max(0, parseNumberInput(row.discountPct ?? "0")),
      );
      const yieldPct = parseNumberInput(row.yieldPct ?? "100");
      const valid =
        price > 0 &&
        contents > 0 &&
        packCount >= 1 &&
        yieldPct > 0 &&
        yieldPct <= 100;
      const effectivePackPrice = price * (1 - discountPct / 100);
      const effectiveContents =
        packCount * contents * (yieldPct / 100);
      let comparable: number | null = null;
      let perBase: number | null = null;
      if (valid && effectiveContents > 0) {
        perBase = effectivePackPrice / effectiveContents;
        const factor =
          family === "count"
            ? 1
            : effectiveBasis === "per1000"
              ? 1000
              : 100;
        const raw = perBase * factor;
        // Keep unrounded for cheapest comparison; rounding is display-only.
        comparable = Number.isFinite(raw) ? raw : null;
        if (comparable == null || !Number.isFinite(perBase)) perBase = null;
      }
      return { row, family, comparable, perBase, effectivePackPrice };
    });

    const cheapestIds = new Set<number>();
    (["weight", "volume", "count"] as UnitFamily[]).forEach((family) => {
      const inFamily = rows.filter(
        (r) => r.family === family && r.comparable != null,
      );
      if (inFamily.length < 2) return;
      const min = Math.min(...inFamily.map((r) => r.comparable as number));
      inFamily.forEach((r) => {
        if (r.comparable === min) cheapestIds.add(r.row.id);
      });
    });

    return rows.map((r) => ({ ...r, isCheapest: cheapestIds.has(r.row.id) }));
  }, [products, effectiveBasis]);

  const cheapestByFamily = new Map<UnitFamily, number>();
  computed.forEach(({ family, comparable, isCheapest }) => {
    if (isCheapest && comparable != null && !cheapestByFamily.has(family)) {
      cheapestByFamily.set(family, comparable);
    }
  });

  const needBaseAmount =
    Math.max(0, parseNumberInput(needAmount)) *
    (UNIT_TO_BASE[effectiveNeedUnit] ?? 1);
  const needFamily = familyOf(effectiveNeedUnit);
  const needLabel = `${needAmount.trim()} ${UNIT_LABELS[effectiveNeedUnit]}`;

  const verdicts = (["weight", "volume", "count"] as UnitFamily[])
    .map((family) => {
      const cheapestIndex = computed.findIndex(
        (r) => r.family === family && r.isCheapest && r.comparable != null,
      );
      if (cheapestIndex < 0) return null;
      const cheapest = computed[cheapestIndex];
      const productLabel = t.utilities.unitProductLabel.replace(
        "{n}",
        String(cheapestIndex + 1),
      );
      const displayName = cheapest.row.name.trim() || productLabel;
      const unitPrice = formatMoney(
        roundMoney(cheapest.comparable as number, currency),
        currency,
      );

      let needLine: string | null = null;
      if (family === needFamily && needBaseAmount > 0 && needAmount.trim()) {
        const inFamily = computed.filter(
          (r) =>
            r.family === family && r.perBase != null && r.comparable != null,
        );
        if (inFamily.length >= 2 && cheapest.perBase != null) {
          const perBaseValues = inFamily.map((r) => r.perBase as number);
          const minPerBase = Math.min(...perBaseValues);
          const maxPerBase = Math.max(...perBaseValues);
          const cost = minPerBase * needBaseAmount;
          const saving = (maxPerBase - minPerBase) * needBaseAmount;
          needLine = t.utilities.unitPriceNeedCostLine
            .replace("{need}", needLabel)
            .replace("{product}", displayName)
            .replace(
              "{amount}",
              formatMoney(roundMoney(cost, currency), currency),
            )
            .replace(
              "{saving}",
              formatMoney(roundMoney(saving, currency), currency),
            );
        }
      }

      return {
        family,
        line: t.utilities.unitCheapestLine
          .replace("{product}", displayName)
          .replace("{unitPrice}", unitPrice),
        needLine,
      };
    })
    .filter(
      (
        verdict,
      ): verdict is {
        family: UnitFamily;
        line: string;
        needLine: string | null;
      } => verdict != null,
    );

  // --- Own-ledger history ("dulu vs sekarang"), fetched only on click. ---
  const handleCheckHistory = async () => {
    if (historyLoading || historyRows) return;
    setHistoryLoading(true);
    setHistoryFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const rows = await getUtilityAnalysisTransactions({
        startDate: format(subDays(today, 365), "yyyy-MM-dd"),
        endDate: format(today, "yyyy-MM-dd"),
        limit: 5000,
        includeItems: true,
      });
      setHistoryRows(rows);
      setHistoryLoaded(true);
    } catch {
      setHistoryFailed(true);
      setHistoryLoaded(true);
    } finally {
      setHistoryLoading(false);
    }
  };

  const historyByKey = useMemo(() => {
    const map = new Map<string, HistoryMatch>();
    if (!historyRows) return map;
    for (const tx of historyRows) {
      const parsedDate = parseISO(tx.transaction_date);
      if (Number.isNaN(parsedDate.getTime())) continue;
      const dateKey = instantToDateStringInTimeZone(
        tx.transaction_date,
        timeZone,
      );
      const txCurrency = tx.currency || "IDR";
      const storedItems = normalizeStoredItems(tx.items);
      const items =
        storedItems.length > 0
          ? storedItems
          : parseItemsFromDescription(tx.description);
      for (const item of items) {
        const unitPrice = parseFloat(item.price);
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) continue;
        const normalized = normalizeNameKey(item.name);
        if (!normalized) continue;
        const key = `${txCurrency}::${normalized}`;
        const existing = map.get(key);
        if (!existing || dateKey > existing.dateKey) {
          map.set(key, { unitPrice, dateKey });
        }
      }
    }
    return map;
  }, [historyRows, timeZone]);

  const historyReady = historyLoaded && historyRows != null && !historyFailed;
  const anyHistoryMatch =
    historyReady &&
    products.some((row) => {
      const normalized = normalizeNameKey(row.name);
      return (
        normalized !== "" &&
        historyByKey.has(`${currency}::${normalized}`)
      );
    });

  const formatPurchaseDate = (dateKey: string): string => {
    const parsed = parseISO(dateKey);
    return Number.isNaN(parsed.getTime())
      ? dateKey
      : format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  const handleCopySummary = async () => {
    if (verdicts.length === 0) return;
    const text = verdicts
      .map((verdict) =>
        verdict.needLine
          ? `${verdict.line} — ${verdict.needLine}`
          : verdict.line,
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t.utilities.unitPriceCopied);
    } catch {
      toast.error(t.utilities.toolLoadFailed);
    }
  };

  const unitSelectOptions = UNIT_OPTIONS.map((unit) => ({
    value: unit,
    label: UNIT_LABELS[unit],
  }));

  const basisButtonClassName = (active: boolean) =>
    cn(
      "inline-flex min-h-11 cursor-pointer items-center justify-center whitespace-normal break-words rounded-full border px-3 py-2 text-[11px] font-bold transition-colors",
      active
        ? "border-border-strong bg-surface text-foreground"
        : "glass-soft border-transparent text-foreground-secondary hover:text-foreground",
    );

  return (
    <ToolShell
      title={t.utilities.unitPriceCompareTitle}
      description={t.utilities.unitPriceCompareDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3 min-w-0 sm:flex-row sm:flex-wrap sm:items-end">
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            info={t.utilities.unitPriceCurrencyInfo}
            value={currency}
            onChange={setCurrency}
            className="w-full max-w-[180px] min-w-0"
          />
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.unitPriceDisplayBasisInfo}>
              {t.utilities.unitPriceDisplayBasisLabel}
            </FieldLabel>
            <div
              className="flex flex-wrap gap-1.5 min-w-0"
              role="group"
              aria-label={t.utilities.unitPriceDisplayBasisLabel}
            >
              <button
                type="button"
                aria-pressed={effectiveBasis === "per100"}
                onClick={() => setDisplayBasis("per100")}
                className={basisButtonClassName(effectiveBasis === "per100")}
              >
                {t.utilities.unitPriceBasisPer100}
              </button>
              <button
                type="button"
                aria-pressed={effectiveBasis === "per1000"}
                onClick={() => setDisplayBasis("per1000")}
                className={basisButtonClassName(effectiveBasis === "per1000")}
              >
                {t.utilities.unitPriceBasisPer1000}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2 min-w-0 w-full sm:w-auto sm:flex-1 sm:max-w-[320px]">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.unitPriceNeedInfo}>
                {t.utilities.unitPriceNeedLabel}
              </FieldLabel>
              <Input
                aria-label={t.utilities.unitPriceNeedLabel}
                type="text"
                inputMode="decimal"
                placeholder="0"
                value={needAmount}
                onChange={(e) => setNeedAmount(e.target.value)}
                className="font-mono tnum min-w-0"
              />
            </div>
            <div className="min-w-0">
              <ToolSelect
                label={t.utilities.unitPriceCompareUnit}
                info={t.utilities.unitPriceNeedInfo}
                className="[&>span]:flex-wrap [&>span]:min-w-0"
                value={effectiveNeedUnit}
                onChange={(value) =>
                  setNeedUnit(value as ContentUnit)
                }
                options={unitSelectOptions}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col min-w-0">
          {computed.map(
            (
              {
                row,
                family,
                comparable,
                effectivePackPrice,
                isCheapest,
              },
              index,
            ) => {
              const productLabel = t.utilities.unitProductLabel.replace(
                "{n}",
                String(index + 1),
              );
              const perLabel =
                family === "count"
                  ? t.utilities.unitPriceComparePerPcs
                  : effectiveBasis === "per1000"
                    ? `${t.utilities.unitPriceComparePer1000} (${family === "weight" ? "kg" : "l"})`
                    : `${t.utilities.unitPriceComparePer100} (${family === "weight" ? "g" : "ml"})`;
              const priceValue = Math.max(0, parseNumberInput(row.price));
              const cheapestComparable = cheapestByFamily.get(family);
              let deltaLine: string | null = null;
              if (
                comparable != null &&
                !isCheapest &&
                cheapestComparable != null &&
                cheapestComparable > 0
              ) {
                const deltaAmount = comparable - cheapestComparable;
                const deltaPct = (deltaAmount / cheapestComparable) * 100;
                deltaLine = t.utilities.unitDeltaVsCheapest
                  .replace(
                    "{amount}",
                    formatMoney(roundMoney(deltaAmount, currency), currency),
                  )
                  .replace("{pct}", deltaPct.toFixed(1));
              }

              const packCountValue = parseNumberInput(row.packCount ?? "1");
              const yieldValue = parseNumberInput(row.yieldPct ?? "100");
              const optionalInvalid =
                packCountValue < 1 ||
                yieldValue <= 0 ||
                yieldValue > 100;
              const invalidHint =
                priceValue <= 0
                  ? t.utilities.unitPriceCompletePriceHint
                  : normalizedContents(row) <= 0
                    ? t.utilities.unitPriceCompleteContentsHint
                    : optionalInvalid
                      ? t.utilities.unitPriceInvalidOptionalHint
                      : t.utilities.unitPriceCompleteContentsHint;

              let historyLine: string | null = null;
              let historyPackDiffLine: string | null = null;
              if (historyReady) {
                const normalized = normalizeNameKey(row.name);
                const match = normalized
                  ? historyByKey.get(`${currency}::${normalized}`)
                  : undefined;
                if (match) {
                  historyLine = t.utilities.unitPriceLastRecorded
                    .replace(
                      "{price}",
                      formatMoney(roundMoney(match.unitPrice, currency), currency),
                    )
                    .replace("{date}", formatPurchaseDate(match.dateKey));
                  if (priceValue > 0 && match.unitPrice > 0) {
                    const diffPct =
                      ((effectivePackPrice - match.unitPrice) /
                        match.unitPrice) *
                      100;
                    const signedPct = `${diffPct > 0 ? "+" : ""}${diffPct.toFixed(1)}%`;
                    historyPackDiffLine = t.utilities.unitPriceHistoryPackDiff.replace(
                      "{pct}",
                      signedPct,
                    );
                  }
                }
              }

              return (
                <div
                  key={row.id}
                  className={cn(
                    "flex flex-col gap-3 min-w-0 py-4 first:pt-0",
                    index > 0 && "border-t border-border",
                  )}
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 flex-1 min-w-0">
                      <span className="text-sm font-bold text-foreground break-words">
                        {productLabel}
                      </span>
                      {isCheapest && comparable != null ? (
                        <span className="px-2 py-1 rounded-full bg-foreground text-foreground-inverse text-[10px] font-bold uppercase tracking-wider shrink-0">
                          {t.utilities.unitCheapestBadge}
                        </span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeProduct(row.id)}
                      disabled={products.length <= 2}
                      aria-label={t.utilities.unitPriceCompareRemove}
                      title={t.utilities.unitPriceCompareRemove}
                      className={cn(
                        "w-11 h-11 min-w-11 min-h-11 rounded-full glass text-foreground-secondary hover:text-foreground inline-flex items-center justify-center shrink-0",
                        products.length <= 2
                          ? "opacity-40 cursor-not-allowed"
                          : "cursor-pointer",
                      )}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 min-w-0 sm:grid-cols-[minmax(0,1fr)_6rem_6rem] sm:items-start">
                    <div className="col-span-2 sm:col-span-1 flex flex-col gap-1.5 min-w-0">
                      <FieldLabel info={t.utilities.unitPricePriceInfo}>
                        {t.utilities.unitPriceComparePrice}
                      </FieldLabel>
                      <Input
                        aria-label={t.utilities.unitPriceComparePrice}
                        id={`unit-price-input-${row.id}`}
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={row.price}
                        onChange={(e) =>
                          updateProduct(row.id, { price: e.target.value })
                        }
                        className="font-mono tnum"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <FieldLabel info={t.utilities.unitPriceContentsInfo}>
                        {t.utilities.unitPriceCompareContents}
                      </FieldLabel>
                      <Input
                        aria-label={t.utilities.unitPriceCompareContents}
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={row.contents}
                        onChange={(e) =>
                          updateProduct(row.id, { contents: e.target.value })
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addProduct(true);
                          }
                        }}
                        className="font-mono tnum"
                      />
                    </div>
                    <div className="min-w-0">
                      <ToolSelect
                        label={t.utilities.unitPriceCompareUnit}
                        info={t.utilities.unitPriceUnitInfo}
                        value={row.unit}
                        onChange={(value) =>
                          updateProduct(row.id, { unit: value as ContentUnit })
                        }
                        options={unitSelectOptions}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 min-w-0 sm:grid-cols-3">
                    <div className="flex flex-col gap-1.5 min-w-0 [&>span]:flex-wrap [&>span]:min-w-0">
                      <FieldLabel info={t.utilities.unitPricePackCountInfo}>
                        {t.utilities.unitPricePackCountLabel}
                      </FieldLabel>
                      <Input
                        aria-label={t.utilities.unitPricePackCountLabel}
                        type="text"
                        inputMode="numeric"
                        placeholder="1"
                        value={row.packCount ?? "1"}
                        onChange={(e) =>
                          updateProduct(row.id, { packCount: e.target.value })
                        }
                        className="font-mono tnum min-w-0"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0 [&>span]:flex-wrap [&>span]:min-w-0">
                      <FieldLabel info={t.utilities.unitPriceDiscountPctInfo}>
                        {t.utilities.unitPriceDiscountPctLabel}
                      </FieldLabel>
                      <Input
                        aria-label={t.utilities.unitPriceDiscountPctLabel}
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={row.discountPct ?? "0"}
                        onChange={(e) =>
                          updateProduct(row.id, {
                            discountPct: e.target.value,
                          })
                        }
                        className="font-mono tnum min-w-0"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0 [&>span]:flex-wrap [&>span]:min-w-0">
                      <FieldLabel info={t.utilities.unitPriceYieldPctInfo}>
                        {t.utilities.unitPriceYieldPctLabel}
                      </FieldLabel>
                      <Input
                        aria-label={t.utilities.unitPriceYieldPctLabel}
                        type="text"
                        inputMode="decimal"
                        placeholder="100"
                        value={row.yieldPct ?? "100"}
                        onChange={(e) =>
                          updateProduct(row.id, { yieldPct: e.target.value })
                        }
                        className="font-mono tnum min-w-0"
                      />
                    </div>
                  </div>

                  {comparable != null ? (
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary break-words">
                        {perLabel}
                      </span>
                      <span
                        className={cn(
                          "font-mono tnum text-foreground break-words [overflow-wrap:anywhere] min-w-0",
                          isCheapest
                            ? "text-lg font-extrabold"
                            : "text-base font-bold",
                        )}
                      >
                        {formatMoney(roundMoney(comparable, currency), currency)}
                      </span>
                      {deltaLine ? (
                        <span className="text-[11px] font-semibold text-foreground-secondary break-words [overflow-wrap:anywhere]">
                          {deltaLine}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-[11px] font-semibold text-foreground-secondary break-words">
                      {invalidHint}
                    </p>
                  )}

                  {historyLine ? (
                    <div className="flex items-start gap-1 min-w-0">
                      <span className="text-[11px] font-semibold text-foreground-secondary break-words [overflow-wrap:anywhere] min-w-0">
                        {historyLine}
                        {historyPackDiffLine
                          ? ` — ${historyPackDiffLine}`
                          : ""}
                      </span>
                      <InfoPopover
                        text={t.utilities.unitPriceLastRecordedInfo}
                      />
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-1.5 min-w-0">
                    <FieldLabel info={t.utilities.unitPriceNameInfo}>
                      {t.utilities.itemNameLabel}
                    </FieldLabel>
                    <Input
                      aria-label={t.utilities.itemNameLabel}
                      id={`unit-price-name-${row.id}`}
                      type="text"
                      placeholder={productLabel}
                      value={row.name}
                      onChange={(e) => updateProduct(row.id, { name: e.target.value })}
                      className="font-semibold"
                    />
                  </div>
                </div>
              );
            },
          )}
        </div>

        <div
          className="flex flex-col gap-2 border-t border-border pt-4 min-w-0"
          aria-live="polite"
        >
          {verdicts.length > 0 ? (
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.unitPriceVerdictInfo}>
                {t.utilities.unitPriceVerdictTitle}
              </FieldLabel>
              {verdicts.map((verdict) => (
                <div key={verdict.family} className="flex flex-col gap-0.5 min-w-0">
                  <p className="text-sm font-bold text-foreground break-words [overflow-wrap:anywhere]">
                    {verdict.line}
                  </p>
                  {verdict.needLine ? (
                    <p className="text-xs font-semibold text-foreground-secondary break-words [overflow-wrap:anywhere]">
                      {verdict.needLine}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {historyFailed ? (
            <p className="text-xs font-bold break-words text-destructive min-w-0">
              {t.utilities.toolLoadFailed}
            </p>
          ) : null}

          {historyReady && !anyHistoryMatch ? (
            <p className="text-[11px] font-semibold text-foreground-secondary break-words">
              {t.utilities.unitPriceHistoryNoMatchAll}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2 min-w-0">
            <button
              type="button"
              onClick={handleCheckHistory}
              disabled={
                historyLoading || (historyLoaded && historyRows != null)
              }
              className={cn(
                "min-h-11 px-3.5 py-2 rounded-full glass text-foreground text-xs font-bold inline-flex items-center gap-1.5",
                historyLoading || (historyLoaded && historyRows != null)
                  ? "opacity-50 cursor-not-allowed"
                  : "cursor-pointer hover:text-foreground",
              )}
            >
              <History className="w-3.5 h-3.5 shrink-0" />
              {historyLoading
                ? t.utilities.analyzing
                : t.utilities.unitPriceCheckHistory}
            </button>
            {verdicts.length > 0 ? (
              <button
                type="button"
                onClick={handleCopySummary}
                className="min-h-11 px-3.5 py-2 rounded-full glass text-foreground text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 hover:text-foreground"
              >
                <Copy className="w-3.5 h-3.5 shrink-0" />
                {t.utilities.unitPriceCopySummary}
              </button>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          onClick={() => addProduct()}
          className="self-start min-h-11 px-3.5 py-2 rounded-full glass text-foreground text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 hover:text-foreground"
        >
          <Plus className="w-3.5 h-3.5" />
          {t.utilities.unitPriceCompareAdd}
        </button>
      </ToolSection>
    </ToolShell>
  );
}
