"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { ChevronDown, Copy, History, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n/language-context";
import { roundMoney } from "@/lib/utils/currency";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { useDraftState } from "@/lib/storage/form-draft";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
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

/**
 * NumberInput displays `Number(value)`, so a legacy free-typed draft such as
 * "20.000" (id-ID thousands) would otherwise render as 20. Re-parse old drafts
 * with the same parser the math uses before handing them to the component.
 */
function normalizeNumericDraft(value: string): string {
  return value.trim() === "" ? "" : String(parseNumberInput(value));
}

/** Legacy drafts may lack the optional fields; fill their defaults. */
function normalizeProductRow(row: ProductRow): ProductRow {
  const rec = row as unknown as Record<string, unknown>;
  const unitRaw =
    typeof rec.unit === "string" &&
    (UNIT_OPTIONS as string[]).includes(rec.unit)
      ? (rec.unit as ContentUnit)
      : "g";
  const price =
    typeof rec.price === "string"
      ? rec.price
      : rec.price != null
        ? String(rec.price)
        : "";
  const contents =
    typeof rec.contents === "string"
      ? rec.contents
      : rec.contents != null
        ? String(rec.contents)
        : "";
  return {
    id: typeof rec.id === "number" ? rec.id : row.id,
    name: typeof rec.name === "string" ? rec.name : "",
    price: normalizeNumericDraft(price),
    contents: normalizeNumericDraft(contents),
    unit: unitRaw,
    packCount: normalizeNumericDraft(
      rec.packCount != null ? String(rec.packCount) : "1",
    ),
    discountPct: normalizeNumericDraft(
      rec.discountPct != null ? String(rec.discountPct) : "0",
    ),
    yieldPct: normalizeNumericDraft(
      rec.yieldPct != null ? String(rec.yieldPct) : "100",
    ),
  };
}

function normalizeNameKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Parse a numeric field, treating empty input as its documented default. */
function numberOr(value: string | undefined, fallback: number): number {
  if (value == null || value.trim() === "") return fallback;
  return parseNumberInput(value);
}

function hasNonDefaultAdvanced(row: ProductRow): boolean {
  return (
    numberOr(row.packCount, 1) !== 1 ||
    numberOr(row.discountPct, 0) !== 0 ||
    numberOr(row.yieldPct, 100) !== 100
  );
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
  const advancedInitRef = useRef(false);
  const [advancedOpenIds, setAdvancedOpenIds] = useState<number[]>([]);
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

  // The comparator is a pure calculator, so every ISO currency in the app
  // catalog is allowed here (the select searches once the list is long).
  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

  // Migrate a restored session draft once: older rows have no
  // packCount/discountPct/yieldPct yet.
  useEffect(() => {
    if (!productsRestored || normalizedRef.current) return;
    normalizedRef.current = true;
    setProducts((prev) => prev.map(normalizeProductRow));
  }, [productsRestored, setProducts]);

  // Rows restored with non-default advanced values start expanded, so a
  // hidden pack count / discount / yield can never silently change results.
  useEffect(() => {
    if (!productsRestored || advancedInitRef.current) return;
    advancedInitRef.current = true;
    setAdvancedOpenIds(products.filter(hasNonDefaultAdvanced).map((row) => row.id));
  }, [productsRestored, products]);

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

  const toggleAdvanced = (id: number) => {
    setAdvancedOpenIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  // Per-family comparable price: per 100 g / per 100 ml / per pcs by default,
  // or per 1000 g / per 1000 ml when the display basis is per-kg/L.
  // Effective price applies the discount; effective contents apply the pack
  // count and the usable yield. Zero/negative price, contents, pack count, or
  // out-of-range discount/yield never produce a value.
  const analysis = useMemo(() => {
    const rows = products.map((row) => {
      const price = Math.max(0, parseNumberInput(row.price));
      const contents = normalizedContents(row);
      const family = familyOf(row.unit);
      const packCount = numberOr(row.packCount, 1);
      const discountPct = numberOr(row.discountPct, 0);
      const yieldPct = numberOr(row.yieldPct, 100);
      const valid =
        price > 0 &&
        contents > 0 &&
        packCount >= 1 &&
        discountPct >= 0 &&
        discountPct <= 99 &&
        yieldPct > 0 &&
        yieldPct <= 100;
      const effectivePackPrice = price * (1 - discountPct / 100);
      const effectiveContents = packCount * contents * (yieldPct / 100);
      let comparable: number | null = null;
      let perBase: number | null = null;
      if (valid && effectiveContents > 0) {
        const base = effectivePackPrice / effectiveContents;
        const factor =
          family === "count"
            ? 1
            : effectiveBasis === "per1000"
              ? 1000
              : 100;
        const scaled = base * factor;
        if (Number.isFinite(base) && Number.isFinite(scaled)) {
          perBase = base;
          comparable = scaled;
        }
      }
      return { row, family, comparable, perBase, effectivePackPrice };
    });

    const validCountByFamily = new Map<UnitFamily, number>();
    rows.forEach((entry) => {
      if (entry.comparable == null) return;
      validCountByFamily.set(
        entry.family,
        (validCountByFamily.get(entry.family) ?? 0) + 1,
      );
    });

    // Cheapest is only meaningful with at least two valid products in the
    // family; a lone product gets no badge and no delta line.
    const cheapestByFamily = new Map<UnitFamily, number>();
    rows.forEach((entry) => {
      if (entry.comparable == null) return;
      if ((validCountByFamily.get(entry.family) ?? 0) < 2) return;
      const current = cheapestByFamily.get(entry.family);
      if (current == null || entry.comparable < current) {
        cheapestByFamily.set(entry.family, entry.comparable);
      }
    });

    return {
      rows: rows.map((entry) => {
        const min = cheapestByFamily.get(entry.family);
        const isCheapest =
          entry.comparable != null &&
          min != null &&
          Math.abs(entry.comparable - min) < 1e-9;
        return { ...entry, isCheapest };
      }),
      cheapestByFamily,
    };
  }, [products, effectiveBasis]);

  const computed = analysis.rows;
  const cheapestByFamily = analysis.cheapestByFamily;

  const perLabelFor = (family: UnitFamily): string => {
    if (family === "count") return t.utilities.unitPricePerPcs;
    if (effectiveBasis === "per1000") {
      return family === "weight"
        ? t.utilities.unitPricePer1kg
        : t.utilities.unitPricePer1L;
    }
    return family === "weight"
      ? t.utilities.unitPricePer100Weight
      : t.utilities.unitPricePer100Volume;
  };

  const needBaseAmount =
    Math.max(0, parseNumberInput(needAmount)) *
    (UNIT_TO_BASE[effectiveNeedUnit] ?? 1);
  const needFamily = familyOf(effectiveNeedUnit);
  const needLabel = `${needAmount.trim()} ${UNIT_LABELS[effectiveNeedUnit]}`;

  const verdicts = (["weight", "volume", "count"] as UnitFamily[])
    .map((family) => {
      const cheapestIndex = computed.findIndex(
        (row) => row.family === family && row.isCheapest,
      );
      if (cheapestIndex < 0) return null;
      const cheapest = computed[cheapestIndex];
      if (cheapest.comparable == null) return null;
      const productLabel = t.utilities.unitProductLabel.replace(
        "{n}",
        String(cheapestIndex + 1),
      );
      const displayName = cheapest.row.name.trim() || productLabel;
      const unitPrice = formatMoney(
        roundMoney(cheapest.comparable, currency),
        currency,
      );

      let needLine: string | null = null;
      if (family === needFamily && needBaseAmount > 0 && needAmount.trim()) {
        const inFamily = computed.filter(
          (row) => row.family === family && row.perBase != null,
        );
        if (inFamily.length >= 2 && cheapest.perBase != null) {
          const perBaseValues = inFamily.map((row) => row.perBase as number);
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

  const canCheckHistory = products.some((row) => row.name.trim().length > 0);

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
          ? `${verdict.line} (${verdict.needLine})`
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

  const summaryChipClassName =
    "inline-flex items-center rounded-full glass px-2 py-0.5 text-[10px] font-bold text-foreground-secondary";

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
            options={currencyOptions}
            className="w-full min-w-0 sm:max-w-[180px]"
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
        </div>

        <div className="flex flex-col gap-3 min-w-0">
          {computed.map(
            ({
              row,
              family,
              comparable,
              effectivePackPrice,
              isCheapest,
            }) => {
              const perLabel = perLabelFor(family);
              const priceValue = Math.max(0, parseNumberInput(row.price));
              const contentsValue = normalizedContents(row);
              const packCountValue = numberOr(row.packCount, 1);
              const discountValue = numberOr(row.discountPct, 0);
              const yieldValue = numberOr(row.yieldPct, 100);
              const advancedOpen = advancedOpenIds.includes(row.id);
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

              const invalidOptional =
                packCountValue < 1 ||
                discountValue < 0 ||
                discountValue > 99 ||
                yieldValue <= 0 ||
                yieldValue > 100;
              const invalidHint =
                priceValue <= 0
                  ? t.utilities.unitPriceCompletePriceHint
                  : contentsValue <= 0
                    ? t.utilities.unitPriceCompleteContentsHint
                    : invalidOptional
                      ? t.utilities.unitPriceInvalidOptionalHint
                      : null;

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
                  if (priceValue > 0 && match.unitPrice > 0 && packCountValue >= 1) {
                    // The ledger stores a per-item unit price, so compare it
                    // with this row's effective price per pack, not the pack
                    // total (a 2-pack would otherwise look 100% dearer).
                    const perPackPrice = effectivePackPrice / packCountValue;
                    const diffPct =
                      ((perPackPrice - match.unitPrice) / match.unitPrice) * 100;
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
                  className="glass-soft rounded-xl p-3.5 flex flex-col gap-3 min-w-0"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Input
                      aria-label={t.utilities.itemNameLabel}
                      type="text"
                      placeholder={t.utilities.unitPriceNamePlaceholder}
                      value={row.name}
                      onChange={(e) =>
                        updateProduct(row.id, { name: e.target.value })
                      }
                      className="font-semibold min-w-0 flex-1"
                    />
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
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 min-w-0 sm:grid-cols-[minmax(0,1fr)_6.5rem_6.5rem] sm:items-start">
                    <div className="col-span-2 sm:col-span-1 flex flex-col gap-1.5 min-w-0">
                      <FieldLabel info={t.utilities.unitPricePriceInfo}>
                        {t.utilities.unitPriceComparePrice}
                      </FieldLabel>
                      <Input
                        aria-label={t.utilities.unitPriceComparePrice}
                        id={`unit-price-input-${row.id}`}
                        type="number"
                        numberMode="currency"
                        currency={currency}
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
                        type="number"
                        numberMode="decimal"
                        numberDecimalScale={3}
                        placeholder="0"
                        value={row.contents}
                        onChange={(e) =>
                          updateProduct(row.id, { contents: e.target.value })
                        }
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

                  <div className="flex flex-col gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleAdvanced(row.id)}
                      aria-expanded={advancedOpen}
                      className="self-start inline-flex items-center gap-1.5 text-[11px] font-bold text-foreground-secondary hover:text-foreground cursor-pointer"
                    >
                      <ChevronDown
                        className={cn(
                          "w-3.5 h-3.5 shrink-0 transition-transform",
                          advancedOpen && "rotate-180",
                        )}
                      />
                      {t.utilities.unitPriceAdvancedToggle}
                    </button>

                    {!advancedOpen &&
                    (packCountValue !== 1 ||
                      discountValue !== 0 ||
                      yieldValue !== 100) ? (
                      <div className="flex flex-wrap gap-1.5 min-w-0">
                        {packCountValue !== 1 ? (
                          <span className={summaryChipClassName}>
                            {t.utilities.unitPricePackSummary.replace(
                              "{count}",
                              String(packCountValue),
                            )}
                          </span>
                        ) : null}
                        {discountValue !== 0 ? (
                          <span className={summaryChipClassName}>
                            {t.utilities.unitPriceDiscountSummary.replace(
                              "{pct}",
                              String(discountValue),
                            )}
                          </span>
                        ) : null}
                        {yieldValue !== 100 ? (
                          <span className={summaryChipClassName}>
                            {t.utilities.unitPriceYieldSummary.replace(
                              "{pct}",
                              String(yieldValue),
                            )}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {advancedOpen ? (
                      <div className="grid grid-cols-2 gap-2 min-w-0 sm:grid-cols-3">
                        <div className="flex flex-col gap-1.5 min-w-0">
                          <FieldLabel info={t.utilities.unitPricePackCountInfo}>
                            {t.utilities.unitPricePackCountLabel}
                          </FieldLabel>
                          <Input
                            aria-label={t.utilities.unitPricePackCountLabel}
                            type="number"
                            numberMode="decimal"
                            numberDecimalScale={0}
                            placeholder="1"
                            value={row.packCount ?? "1"}
                            onChange={(e) =>
                              updateProduct(row.id, {
                                packCount: e.target.value,
                              })
                            }
                            className="font-mono tnum min-w-0"
                          />
                        </div>
                        <div className="flex flex-col gap-1.5 min-w-0">
                          <FieldLabel info={t.utilities.unitPriceDiscountPctInfo}>
                            {t.utilities.unitPriceDiscountPctLabel}
                          </FieldLabel>
                          <Input
                            aria-label={t.utilities.unitPriceDiscountPctLabel}
                            type="number"
                            numberMode="decimal"
                            numberDecimalScale={2}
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
                        <div className="flex flex-col gap-1.5 min-w-0">
                          <FieldLabel info={t.utilities.unitPriceYieldPctInfo}>
                            {t.utilities.unitPriceYieldPctLabel}
                          </FieldLabel>
                          <Input
                            aria-label={t.utilities.unitPriceYieldPctLabel}
                            type="number"
                            numberMode="decimal"
                            numberDecimalScale={2}
                            placeholder="100"
                            value={row.yieldPct ?? "100"}
                            onChange={(e) =>
                              updateProduct(row.id, {
                                yieldPct: e.target.value,
                              })
                            }
                            className="font-mono tnum min-w-0"
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {comparable != null ? (
                    <div className="rounded-lg border border-border bg-surface px-3 py-2 flex flex-col gap-0.5 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary break-words">
                          {perLabel}
                        </span>
                        {isCheapest ? (
                          <span className="px-2 py-1 rounded-full bg-foreground text-foreground-inverse text-[10px] font-bold uppercase tracking-wider shrink-0">
                            {t.utilities.unitCheapestBadge}
                          </span>
                        ) : null}
                      </div>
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
                  ) : invalidHint ? (
                    <p className="text-[11px] font-semibold text-foreground-secondary break-words">
                      {invalidHint}
                    </p>
                  ) : null}

                  {historyLine ? (
                    <div className="flex items-start gap-1 min-w-0">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="text-[11px] font-semibold text-foreground-secondary break-words [overflow-wrap:anywhere]">
                          {historyLine}
                        </span>
                        {historyPackDiffLine ? (
                          <span className="text-[11px] font-semibold text-foreground-secondary break-words [overflow-wrap:anywhere]">
                            {historyPackDiffLine}
                          </span>
                        ) : null}
                      </div>
                      <InfoPopover
                        text={t.utilities.unitPriceLastRecordedInfo}
                      />
                    </div>
                  ) : null}
                </div>
              );
            },
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          onClick={() => addProduct()}
          className="w-full"
        >
          <Plus className="w-3.5 h-3.5" />
          {t.utilities.unitPriceCompareAdd}
        </Button>
      </ToolSection>

      <ToolSection>
        <div className="flex flex-col gap-2 min-w-0">
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2 items-end min-w-0 max-w-sm">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.unitPriceNeedInfo}>
                {t.utilities.unitPriceNeedLabel}
              </FieldLabel>
              <Input
                aria-label={t.utilities.unitPriceNeedLabel}
                type="number"
                numberMode="currency"
                currency={currency}
                placeholder="0"
                value={needAmount}
                onChange={(e) => setNeedAmount(e.target.value)}
                className="font-mono tnum min-w-0"
              />
            </div>
            <ToolSelect
              label={t.utilities.unitPriceCompareUnit}
              value={effectiveNeedUnit}
              onChange={(value) => setNeedUnit(value as ContentUnit)}
              options={unitSelectOptions}
            />
          </div>
        </div>

        <div className="flex flex-col gap-2 min-w-0" aria-live="polite">
          {verdicts.length > 0 ? (
            <>
              <h3 className="text-sm font-bold text-foreground">
                {t.utilities.unitPriceVerdictTitle}
              </h3>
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
            </>
          ) : null}

          {historyFailed ? (
            <p className="text-xs font-bold break-words text-destructive min-w-0">
              {t.utilities.toolLoadFailed}
            </p>
          ) : null}

          {historyReady && canCheckHistory && !anyHistoryMatch ? (
            <p className="text-[11px] font-semibold text-foreground-secondary break-words">
              {t.utilities.unitPriceHistoryNoMatchAll}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2 min-w-0">
            {canCheckHistory ? (
              <span className="inline-flex items-center gap-1">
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
                    ? t.utilities.unitPriceHistoryLoading
                    : t.utilities.unitPriceCheckHistory}
                </button>
                <InfoPopover text={t.utilities.unitPriceLastRecordedInfo} />
              </span>
            ) : null}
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
      </ToolSection>
    </ToolShell>
  );
}
