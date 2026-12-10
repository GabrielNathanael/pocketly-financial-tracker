"use client";

import { useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";

interface IngredientRow {
  id: number;
  name: string;
  costUsed: string;
}

const CURRENCY = "IDR";

export function HppCalculatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const nextIdRef = useRef(2);
  const [portionsInput, setPortionsInput] = useState("10");
  const [otherCostInput, setOtherCostInput] = useState("");
  const [fixedOverheadInput, setFixedOverheadInput] = useState("");
  const [marginInput, setMarginInput] = useState("30");
  const [ingredients, setIngredients] = useState<IngredientRow[]>([
    { id: 1, name: "", costUsed: "" },
  ]);

  const updateIngredient = (id: number, patch: Partial<IngredientRow>) => {
    setIngredients((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const addIngredient = () => {
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    setIngredients((prev) => [...prev, { id, name: "", costUsed: "" }]);
  };

  const removeIngredient = (id: number) => {
    setIngredients((prev) =>
      prev.length <= 1 ? prev : prev.filter((row) => row.id !== id),
    );
  };

  const result = useMemo(() => {
    const ingredientSum = ingredients.reduce(
      (sum, row) => sum + Math.max(0, parseNumberInput(row.costUsed)),
      0,
    );
    const otherCost = Math.max(0, parseNumberInput(otherCostInput));
    const batchCost = roundMoney(ingredientSum + otherCost, CURRENCY);

    const portions = parseNumberInput(portionsInput);
    const hppPerPortion =
      portions > 0 && Number.isFinite(portions)
        ? roundMoney(batchCost / portions, CURRENCY)
        : null;

    const margin = parseNumberInput(marginInput);
    const marginValid =
      Number.isFinite(margin) && margin >= 0 && margin < 100;
    const suggestedPrice =
      hppPerPortion != null && marginValid
        ? roundMoney(hppPerPortion / (1 - margin / 100), CURRENCY)
        : null;

    const profitPerPortion =
      suggestedPrice != null && hppPerPortion != null
        ? roundMoney(suggestedPrice - hppPerPortion, CURRENCY)
        : null;

    const fixedOverhead = Math.max(0, parseNumberInput(fixedOverheadInput));
    const breakEvenPortions =
      profitPerPortion != null && profitPerPortion > 0
        ? Math.ceil(fixedOverhead / profitPerPortion)
        : null;

    const marginTooHigh =
      marginInput.trim() !== "" && Number.isFinite(margin) && margin >= 100;

    return {
      batchCost,
      hppPerPortion,
      suggestedPrice,
      profitPerPortion,
      breakEvenPortions,
      marginTooHigh,
    };
  }, [ingredients, otherCostInput, portionsInput, marginInput, fixedOverheadInput]);

  const money = (value: number | null) =>
    value === null || !Number.isFinite(value) ? "-" : formatMoney(value, CURRENCY);

  const displayName = (name: string, index: number) =>
    name.trim() || `${t.utilities.itemNameLabel} ${index + 1}`;

  return (
    <ToolShell
      title={t.utilities.hppCalculatorTitle}
      description={t.utilities.hppCalculatorDesc}
    >
      <ToolSection>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel>{t.utilities.hppCalculatorPortionsPerBatch}</FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="0"
              value={portionsInput}
              onChange={(e) => setPortionsInput(e.target.value)}
              aria-label={t.utilities.hppCalculatorPortionsPerBatch}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel>{t.utilities.hppCalculatorTargetMargin}</FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="0"
              value={marginInput}
              onChange={(e) => setMarginInput(e.target.value)}
              aria-label={t.utilities.hppCalculatorTargetMargin}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel>{t.utilities.hppCalculatorOtherCostPerBatch}</FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="0"
              value={otherCostInput}
              onChange={(e) => setOtherCostInput(e.target.value)}
              currency={CURRENCY}
              aria-label={t.utilities.hppCalculatorOtherCostPerBatch}
              className="font-mono font-bold tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel>{t.utilities.hppCalculatorFixedMonthlyOverhead}</FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="0"
              value={fixedOverheadInput}
              onChange={(e) => setFixedOverheadInput(e.target.value)}
              currency={CURRENCY}
              aria-label={t.utilities.hppCalculatorFixedMonthlyOverhead}
              className="font-mono tnum"
            />
          </div>
        </div>

        {result.marginTooHigh ? (
          <p className="text-[11px] font-semibold text-destructive">
            {t.utilities.hppCalculatorMarginHint}
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <FieldLabel>{t.utilities.hppCalculatorIngredients}</FieldLabel>
          <div className="flex flex-col gap-3">
            {ingredients.map((row, index) => (
              <div
                key={row.id}
                className="glass-soft rounded-xl p-3.5 flex flex-col gap-3 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="truncate text-sm font-bold text-foreground">
                    {displayName(row.name, index)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeIngredient(row.id)}
                    disabled={ingredients.length <= 1}
                    aria-label={t.utilities.hppCalculatorRemoveIngredient}
                    title={t.utilities.hppCalculatorRemoveIngredient}
                    className={cn(
                      "w-8 h-8 rounded-full glass text-foreground-secondary hover:text-foreground inline-flex items-center justify-center shrink-0",
                      ingredients.length <= 1
                        ? "opacity-40 cursor-not-allowed"
                        : "cursor-pointer",
                    )}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    label={t.utilities.hppCalculatorIngredientName}
                    id={`hpp-ingredient-name-${row.id}`}
                    type="text"
                    value={row.name}
                    onChange={(e) =>
                      updateIngredient(row.id, { name: e.target.value })
                    }
                    className="font-semibold"
                  />
                  <Input
                    label={t.utilities.hppCalculatorIngredientCostUsed}
                    type="number"
                    numberMode="decimal"
                    step="any"
                    placeholder="0"
                    value={row.costUsed}
                    onChange={(e) =>
                      updateIngredient(row.id, { costUsed: e.target.value })
                    }
                    currency={CURRENCY}
                    aria-label={t.utilities.hppCalculatorIngredientCostUsed}
                    className="font-mono tnum"
                  />
                </div>
              </div>
            ))}
          </div>

          <Button type="button" variant="outline" onClick={addIngredient} className="w-full">
            <Plus className="w-3.5 h-3.5" />
            {t.utilities.hppCalculatorAddIngredient}
          </Button>
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <MetricTile
            label={t.utilities.hppCalculatorBatchCost}
            value={money(result.batchCost)}
          />
          <MetricTile
            label={t.utilities.hppCalculatorHppPerPortion}
            value={money(result.hppPerPortion)}
          />
          <MetricTile
            label={t.utilities.hppCalculatorSuggestedPrice}
            value={money(result.suggestedPrice)}
          />
          <MetricTile
            label={t.utilities.hppCalculatorProfitPerPortion}
            value={money(result.profitPerPortion)}
          />
          <MetricTile
            label={t.utilities.hppCalculatorBreakEvenPortions}
            value={
              result.breakEvenPortions != null
                ? String(result.breakEvenPortions)
                : "-"
            }
          />
        </div>
      </ToolSection>
    </ToolShell>
  );
}
