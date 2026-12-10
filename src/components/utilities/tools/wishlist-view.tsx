"use client";

import { useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";

type Importance = "low" | "medium" | "high";

interface WishlistRow {
  id: number;
  name: string;
  price: string;
  importance: Importance;
}

const IMPORTANCE_WEIGHT: Record<Importance, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

export function WishlistView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const [monthlySavingInput, setMonthlySavingInput] = useState("1000000");
  const nextIdRef = useRef(3);
  const [items, setItems] = useState<WishlistRow[]>([
    { id: 1, name: "", price: "2500000", importance: "high" },
    { id: 2, name: "", price: "750000", importance: "medium" },
  ]);

  const updateItem = (id: number, patch: Partial<WishlistRow>) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const addItem = () => {
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    setItems((prev) => [...prev, { id, name: "", price: "", importance: "medium" }]);
  };

  const removeItem = (id: number) => {
    setItems((prev) => (prev.length <= 1 ? prev : prev.filter((item) => item.id !== id)));
  };

  const importanceOptions: Array<{ value: Importance; label: string }> = [
    { value: "high", label: t.utilities.wishlistImportanceHigh },
    { value: "medium", label: t.utilities.wishlistImportanceMedium },
    { value: "low", label: t.utilities.wishlistImportanceLow },
  ];

  const importanceLabel = (importance: Importance): string =>
    importanceOptions.find((option) => option.value === importance)?.label ?? importance;

  const result = useMemo(() => {
    const monthlySaving = roundMoney(
      Math.max(0, parseNumberInput(monthlySavingInput)),
      currency,
    );
    const parsed = items.map((item, sourceIndex) => ({
      item,
      sourceIndex,
      price: roundMoney(Math.max(0, parseNumberInput(item.price)), currency),
    }));
    const ranked = [...parsed].sort((a, b) => {
      const byImportance =
        IMPORTANCE_WEIGHT[b.item.importance] - IMPORTANCE_WEIGHT[a.item.importance];
      if (byImportance !== 0) return byImportance;
      return a.price - b.price;
    });
    let cumulative = 0;
    const rows: Array<
      (typeof ranked)[number] & { cumulative: number; monthsToAfford: number | null }
    > = [];
    for (const entry of ranked) {
      cumulative = roundMoney(cumulative + entry.price, currency);
      const monthsToAfford =
        cumulative <= 0 ? 0 : monthlySaving > 0 ? Math.ceil(cumulative / monthlySaving) : null;
      rows.push({ ...entry, cumulative, monthsToAfford });
    }
    const totalCost = roundMoney(
      parsed.reduce((sum, entry) => sum + entry.price, 0),
      currency,
    );
    const totalMonths =
      totalCost <= 0 ? 0 : monthlySaving > 0 ? Math.ceil(totalCost / monthlySaving) : null;
    return { rows, totalCost, totalMonths };
  }, [items, monthlySavingInput, currency]);

  const money = (value: number) => formatMoney(value, currency);

  return (
    <ToolShell title={t.utilities.wishlistTitle} description={t.utilities.wishlistDesc}>
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input
            label={t.utilities.wishlistMonthlySaving}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={monthlySavingInput}
            onChange={(e) => setMonthlySavingInput(e.target.value)}
            className="font-mono tnum"
          />
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
          />
        </div>
      </ToolSection>

      <ToolSection>
        <div className="flex flex-col gap-3">
          {items.map((item, index) => (
            <div
              key={item.id}
              className="glass-soft rounded-xl p-3.5 flex flex-col gap-3 min-w-0"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="truncate text-sm font-bold text-foreground">
                  {item.name.trim() || `${t.utilities.itemNameLabel} ${index + 1}`}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeItem(item.id)}
                  disabled={items.length <= 1}
                  aria-label={t.utilities.wishlistRemoveItem}
                  title={t.utilities.wishlistRemoveItem}
                  className="shrink-0 rounded-full glass text-foreground-secondary hover:text-foreground"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>

              <Input
                label={t.utilities.itemNameLabel}
                id={`wishlist-name-${item.id}`}
                type="text"
                value={item.name}
                onChange={(e) => updateItem(item.id, { name: e.target.value })}
                className="font-semibold"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Input
                  label={t.utilities.wishlistPrice}
                  type="number"
                  currency={currency}
                  step="any"
                  placeholder="0"
                  value={item.price}
                  onChange={(e) => updateItem(item.id, { price: e.target.value })}
                  className="font-mono tnum"
                />
                <ToolSelect
                  label={t.utilities.wishlistImportance}
                  value={item.importance}
                  onChange={(value) =>
                    updateItem(item.id, { importance: value as Importance })
                  }
                  options={importanceOptions}
                />
              </div>
            </div>
          ))}
        </div>

        <Button type="button" variant="outline" onClick={addItem} className="w-full">
          <Plus className="w-3.5 h-3.5" />
          {t.utilities.wishlistAddItem}
        </Button>
      </ToolSection>

      <ToolSection title={t.utilities.wishlistRankedTitle}>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <MetricTile label={t.utilities.wishlistTotalCost} value={money(result.totalCost)} />
          <MetricTile
            label={t.utilities.wishlistTotalMonths}
            value={result.totalMonths != null ? String(result.totalMonths) : "—"}
          />
          <MetricTile
            label={t.utilities.wishlistItemCount}
            value={String(result.rows.length)}
          />
        </div>

        <div className="overflow-auto rounded-xl glass-soft">
          <table className="w-full min-w-[620px] text-left text-xs">
            <caption className="sr-only">{t.utilities.wishlistRankedTitle}</caption>
            <thead>
              <tr className="text-foreground-secondary">
                <th
                  scope="col"
                  className="sticky top-0 bg-surface px-3 py-2 text-[10px] font-bold uppercase tracking-wider"
                >
                  {t.utilities.wishlistRank}
                </th>
                <th
                  scope="col"
                  className="sticky top-0 bg-surface px-3 py-2 text-[10px] font-bold uppercase tracking-wider"
                >
                  {t.utilities.itemNameLabel}
                </th>
                <th
                  scope="col"
                  className="sticky top-0 bg-surface px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider"
                >
                  {t.utilities.wishlistPrice}
                </th>
                <th
                  scope="col"
                  className="sticky top-0 bg-surface px-3 py-2 text-[10px] font-bold uppercase tracking-wider"
                >
                  {t.utilities.wishlistImportance}
                </th>
                <th
                  scope="col"
                  className="sticky top-0 bg-surface px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider"
                >
                  {t.utilities.wishlistCumulative}
                </th>
                <th
                  scope="col"
                  className="sticky top-0 bg-surface px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider"
                >
                  {t.utilities.wishlistMonthsToAfford}
                </th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, index) => (
                <tr key={row.item.id} className="border-t border-border">
                  <td className="px-3 py-2 font-mono tnum text-foreground-secondary">
                    {index + 1}
                  </td>
                  <td className="px-3 py-2 font-bold text-foreground">
                    {row.item.name.trim() ||
                      `${t.utilities.itemNameLabel} ${row.sourceIndex + 1}`}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tnum text-foreground">
                    {money(row.price)}
                  </td>
                  <td className="px-3 py-2 text-foreground-secondary">
                    {importanceLabel(row.item.importance)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tnum font-bold text-foreground">
                    {money(row.cumulative)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tnum text-foreground">
                    {row.monthsToAfford != null ? String(row.monthsToAfford) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
