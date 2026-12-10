"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";
import { roundMoney } from "@/lib/utils/currency";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { cn } from "@/lib/utils/cn";

type ContentUnit = "g" | "kg" | "ml" | "l" | "pcs";
type UnitFamily = "weight" | "volume" | "count";

interface ProductRow {
  id: number;
  name: string;
  price: string;
  contents: string;
  unit: ContentUnit;
}

const UNIT_OPTIONS: ContentUnit[] = ["g", "kg", "ml", "l", "pcs"];

function familyOf(unit: ContentUnit): UnitFamily {
  if (unit === "g" || unit === "kg") return "weight";
  if (unit === "ml" || unit === "l") return "volume";
  return "count";
}

/** Contents normalized to the family base unit (g / ml / pcs). */
function normalizedContents(row: ProductRow): number {
  const amount = Math.max(0, parseNumberInput(row.contents));
  if (row.unit === "kg" || row.unit === "l") return amount * 1000;
  return amount;
}

export function UnitPriceCompareView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const nextIdRef = useRef(3);
  const [products, setProducts] = useState<ProductRow[]>([
    { id: 1, name: "", price: "25000", contents: "500", unit: "g" },
    { id: 2, name: "", price: "42000", contents: "1", unit: "kg" },
  ]);
  const [screen, setScreen] = useState<"form" | "result">("form");

  const updateProduct = (id: number, patch: Partial<ProductRow>) => {
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addProduct = () => {
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    setProducts((prev) => [
      ...prev,
      { id, name: "", price: "", contents: "", unit: "g" },
    ]);
  };

  const removeProduct = (id: number) => {
    setProducts((prev) => (prev.length <= 2 ? prev : prev.filter((p) => p.id !== id)));
  };

  // Per-family comparable price: per 100 g / per 100 ml / per pcs.
  // Zero or negative price/contents never produce a value.
  const computed = useMemo(() => {
    const rows = products.map((row) => {
      const price = Math.max(0, parseNumberInput(row.price));
      const contents = normalizedContents(row);
      const family = familyOf(row.unit);
      const valid = price > 0 && contents > 0;
      let comparable: number | null = null;
      if (valid) {
        const raw =
          family === "count" ? price / contents : (price / contents) * 100;
        // Keep unrounded for cheapest comparison; rounding is display-only.
        comparable = Number.isFinite(raw) ? raw : null;
      }
      return { row, family, comparable };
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
  }, [products]);

  const unitSelectOptions = UNIT_OPTIONS.map((unit) => ({
    value: unit,
    label: unit,
  }));

  if (screen === "result") {
    return (
      <ToolShell
        title={t.utilities.unitPriceCompareTitle}
        description={t.utilities.unitPriceCompareDesc}
      >
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setScreen("form");
            window.scrollTo({ top: 0 });
          }}
          className="self-start gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" />
          {t.utilities.backToForm}
        </Button>
        <ToolSection title={t.utilities.toolResultLabel}>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {computed.map(({ row, family, comparable, isCheapest }, index) => {
              const displayName =
                row.name.trim() || `${t.utilities.itemNameLabel} ${index + 1}`;
              const perLabel =
                family === "count"
                  ? t.utilities.unitPriceComparePerPcs
                  : `${t.utilities.unitPriceComparePer100} (${family === "weight" ? "g" : "ml"})`;
              const price = Math.max(0, parseNumberInput(row.price));
              return (
                <div
                  key={row.id}
                  className="glass-soft rounded-xl p-4 flex flex-col gap-1.5 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="truncate text-sm font-bold text-foreground">
                      {displayName}
                    </span>
                    {isCheapest && comparable != null ? (
                      <span className="px-2 py-1 rounded-full bg-foreground text-foreground-inverse text-[10px] font-bold uppercase tracking-wider shrink-0">
                        {t.utilities.unitPriceCompareCheapest}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary truncate">
                    {perLabel}
                  </p>
                  <p className="text-xl font-extrabold font-mono tnum text-foreground truncate">
                    {comparable != null
                      ? formatMoney(roundMoney(comparable, currency), currency)
                      : "—"}
                  </p>
                  <p className="text-[11px] text-foreground-secondary truncate">
                    {`${formatMoney(roundMoney(price, currency), currency)} / ${row.contents} ${row.unit}`}
                  </p>
                </div>
              );
            })}
          </div>
        </ToolSection>
      </ToolShell>
    );
  }

  return (
    <ToolShell
      title={t.utilities.unitPriceCompareTitle}
      description={t.utilities.unitPriceCompareDesc}
    >
      <ToolSection>
        <CurrencySelect
          label={t.utilities.toolCurrencyLabel}
          value={currency}
          onChange={setCurrency}
          className="max-w-[180px]"
        />

        <div className="flex flex-col gap-3">
          {computed.map(({ row }, index) => {
            const displayName =
              row.name.trim() || `${t.utilities.itemNameLabel} ${index + 1}`;

            return (
              <div
                key={row.id}
                className="glass-soft rounded-xl p-3.5 flex flex-col gap-3 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="truncate text-sm font-bold text-foreground">
                    {displayName}
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => removeProduct(row.id)}
                      disabled={products.length <= 2}
                      aria-label={t.utilities.unitPriceCompareRemove}
                      title={t.utilities.unitPriceCompareRemove}
                      className={cn(
                        "w-8 h-8 rounded-full glass text-foreground-secondary hover:text-foreground inline-flex items-center justify-center shrink-0",
                        products.length <= 2
                          ? "opacity-40 cursor-not-allowed"
                          : "cursor-pointer",
                      )}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </span>
                </div>

                <Input
                  label={t.utilities.itemNameLabel}
                  id={`unit-price-name-${row.id}`}
                  type="text"
                  value={row.name}
                  onChange={(e) => updateProduct(row.id, { name: e.target.value })}
                  className="font-semibold"
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    label={t.utilities.toolAmountLabel}
                    type="number"
                    currency={currency}
                    step="any"
                    placeholder="0"
                    value={row.price}
                    onChange={(e) => updateProduct(row.id, { price: e.target.value })}
                    className="font-mono tnum"
                  />
                  <Input
                    label={t.utilities.unitPriceCompareContents}
                    type="number"
                    numberMode="decimal"
                    step="any"
                    placeholder="0"
                    value={row.contents}
                    onChange={(e) =>
                      updateProduct(row.id, { contents: e.target.value })
                    }
                    className="font-mono tnum"
                  />
                </div>

                <ToolSelect
                  label={t.utilities.unitPriceCompareUnit}
                  value={row.unit}
                  onChange={(value) =>
                    updateProduct(row.id, { unit: value as ContentUnit })
                  }
                  options={unitSelectOptions}
                />

              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={addProduct}
          className="self-start px-3.5 py-2 rounded-full glass text-foreground text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 hover:text-foreground"
        >
          <Plus className="w-3.5 h-3.5" />
          {t.utilities.unitPriceCompareAdd}
        </button>

        <Button
          type="button"
          onClick={() => {
            setScreen("result");
            window.scrollTo({ top: 0 });
          }}
          className="w-full"
        >
          {t.utilities.calculateAction}
        </Button>
      </ToolSection>
    </ToolShell>
  );
}
