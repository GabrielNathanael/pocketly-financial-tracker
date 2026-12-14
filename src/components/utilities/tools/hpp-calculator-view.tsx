"use client";

import { useMemo, useRef, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Mascot } from "@/components/ui/mascot";
import { ScenarioBar } from "../scenario-bar";
import { useLanguage } from "@/lib/i18n/language-context";
import { clampPercent, parseNumberInput } from "@/lib/utilities/tool-math";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
import { roundMoney } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";

interface IngredientRow {
  id: number;
  name: string;
  costUsed: string;
}

export function HppCalculatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const nextIdRef = useRef(2);
  const [portionsInput, setPortionsInput] = useState("10");
  const [otherCostInput, setOtherCostInput] = useState("");
  const [fixedOverheadInput, setFixedOverheadInput] = useState("");
  const [marginInput, setMarginInput] = useState("30");
  const [ingredients, setIngredients] = useState<IngredientRow[]>([
    { id: 1, name: "", costUsed: "" },
  ]);

  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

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
    if (ingredients.length <= 1) return;
    const index = ingredients.findIndex((row) => row.id === id);
    if (index === -1) return;
    const removed = ingredients[index];

    setIngredients((prev) => prev.filter((row) => row.id !== id));

    toast.info(t.utilities.hppCalculatorRemoveIngredient, {
      action: {
        label: t.utilities.hppUndoRemove,
        onClick: () => {
          setIngredients((prev) => {
            if (prev.some((row) => row.id === removed.id)) return prev;
            const next = [...prev];
            next.splice(Math.min(index, next.length), 0, removed);
            return next;
          });
        },
      },
      classNames: {
        actionButton: "!bg-info !text-info-foreground !border-info",
      },
    });
  };

  const result = useMemo(() => {
    const ingredientSum = ingredients.reduce(
      (sum, row) => sum + Math.max(0, parseNumberInput(row.costUsed)),
      0,
    );
    const otherCost = Math.max(0, parseNumberInput(otherCostInput));
    const batchCost = roundMoney(ingredientSum + otherCost, currency);

    const portions = parseNumberInput(portionsInput);
    const hppPerPortion =
      portions > 0 && Number.isFinite(portions)
        ? roundMoney(batchCost / portions, currency)
        : null;

    const margin = clampPercent(parseNumberInput(marginInput));
    const marginValid =
      Number.isFinite(margin) && margin >= 0 && margin < 100;
    const suggestedPrice =
      hppPerPortion != null && marginValid
        ? roundMoney(hppPerPortion / (1 - margin / 100), currency)
        : null;

    const profitPerPortion =
      suggestedPrice != null && hppPerPortion != null
        ? roundMoney(suggestedPrice - hppPerPortion, currency)
        : null;

    const fixedOverhead = Math.max(0, parseNumberInput(fixedOverheadInput));
    const breakEvenPortions =
      profitPerPortion != null && profitPerPortion > 0
        ? Math.ceil(fixedOverhead / profitPerPortion)
        : null;

    const marginTooHigh =
      marginInput.trim() !== "" && Number.isFinite(margin) && margin >= 100;

    return {
      ingredientSum,
      otherCost,
      fixedOverhead,
      batchCost,
      hppPerPortion,
      suggestedPrice,
      profitPerPortion,
      breakEvenPortions,
      marginTooHigh,
    };
  }, [ingredients, otherCostInput, portionsInput, marginInput, fixedOverheadInput, currency]);

  const money = (value: number | null) =>
    value === null || !Number.isFinite(value) ? "-" : formatMoney(value, currency);

  const payload = useMemo<Record<string, unknown>>(
    () => ({
      currency,
      portions: Math.max(0, parseNumberInput(portionsInput) || 0),
      marginPct: Math.max(0, parseNumberInput(marginInput) || 0),
      otherCost: Math.max(0, parseNumberInput(otherCostInput) || 0),
      fixedOverhead: Math.max(0, parseNumberInput(fixedOverheadInput) || 0),
      ingredients: ingredients.map((row) => ({
        name: row.name,
        costUsed: Math.max(0, parseNumberInput(row.costUsed) || 0),
      })),
    }),
    [currency, portionsInput, marginInput, otherCostInput, fixedOverheadInput, ingredients],
  );

  const autoName = t.utilities.hppAutoName
    .replace("{count}", String(ingredients.length))
    .replace("{portions}", String(parseNumberInput(portionsInput) || 0));

  const handleApplyScenario = (scenarioPayload: Record<string, unknown>) => {
    if (
      typeof scenarioPayload.currency === "string" &&
      scenarioPayload.currency.trim() !== ""
    ) {
      setCurrency(scenarioPayload.currency);
    }
    setPortionsInput(String(Number(scenarioPayload.portions) || 0));
    setMarginInput(String(Number(scenarioPayload.marginPct) || 0));
    setOtherCostInput(String(Number(scenarioPayload.otherCost) || 0));
    setFixedOverheadInput(String(Number(scenarioPayload.fixedOverhead) || 0));

    const rawIngredients = Array.isArray(scenarioPayload.ingredients)
      ? scenarioPayload.ingredients
      : [];
    const rows = rawIngredients.map((item) => {
      const entry = (item ?? {}) as { name?: unknown; costUsed?: unknown };
      const id = nextIdRef.current;
      nextIdRef.current += 1;
      return {
        id,
        name: String(entry.name ?? ""),
        costUsed: String(Number(entry.costUsed) || 0),
      };
    });
    if (rows.length > 0) {
      setIngredients(rows);
    } else {
      const id = nextIdRef.current;
      nextIdRef.current += 1;
      setIngredients([{ id, name: "", costUsed: "" }]);
    }
  };

  const marginSliderValue = Math.min(
    200,
    Math.max(0, parseNumberInput(marginInput) || 0),
  );

  const profitSublabel =
    result.profitPerPortion != null
      ? `${t.utilities.hppCalculatorProfitPerPortion}: ${money(result.profitPerPortion)}`
      : undefined;

  const isEmpty = result.ingredientSum === 0 && result.otherCost === 0;

  return (
    <ToolShell
      title={t.utilities.hppCalculatorTitle}
      description={t.utilities.hppCalculatorDesc}
    >
      <ScenarioBar
        slug="hpp-calculator"
        payload={payload}
        autoName={autoName}
        onApply={handleApplyScenario}
      />

      <ToolSection
        title={t.utilities.hppCalculatorIngredients}
        description={`${t.utilities.hppIngredientsSubtotal}: ${money(result.ingredientSum)}`}
      >
        {isEmpty ? (
          <div className="flex items-center gap-2 min-w-0">
            <Mascot mood="shrug" interactive={false} showTip={false} className="w-9 h-9 shrink-0" />
            <p className="min-w-0 flex-1 text-xs font-semibold text-foreground-secondary break-words">
              {t.utilities.enterAmount}
            </p>
          </div>
        ) : null}
        <div className="flex flex-col gap-3">
          {ingredients.map((row) => (
            <div
              key={row.id}
              className="glass-soft rounded-xl p-3 flex items-start gap-2 min-w-0"
            >
              <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="flex flex-col gap-1.5 min-w-0">
                  <FieldLabel info={t.utilities.toolInfoHppIngredientName}>
                    {t.utilities.hppCalculatorIngredientName}
                  </FieldLabel>
                  <Input
                    id={`hpp-ingredient-name-${row.id}`}
                    type="text"
                    value={row.name}
                    onChange={(e) =>
                      updateIngredient(row.id, { name: e.target.value })
                    }
                    aria-label={t.utilities.hppCalculatorIngredientName}
                    className="font-semibold"
                  />
                </div>
                <div className="flex flex-col gap-1.5 min-w-0">
                  <FieldLabel info={t.utilities.toolInfoHppIngredientCost}>
                    {t.utilities.hppCalculatorIngredientCostUsed}
                  </FieldLabel>
                  <Input
                    type="number"
                    numberMode="decimal"
                    step="any"
                    placeholder="0"
                    value={row.costUsed}
                    onChange={(e) =>
                      updateIngredient(row.id, { costUsed: e.target.value })
                    }
                    currency={currency}
                    aria-label={t.utilities.hppCalculatorIngredientCostUsed}
                    className="font-mono tnum"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => removeIngredient(row.id)}
                disabled={ingredients.length <= 1}
                aria-label={t.utilities.hppCalculatorRemoveIngredient}
                title={t.utilities.hppCalculatorRemoveIngredient}
                className={cn(
                  "mt-6 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full glass text-foreground-secondary hover:text-foreground inline-flex items-center justify-center shrink-0",
                  ingredients.length <= 1
                    ? "opacity-40 cursor-not-allowed"
                    : "cursor-pointer",
                )}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        <Button type="button" variant="outline" onClick={addIngredient} className="w-full">
          <Plus className="w-3.5 h-3.5" />
          {t.utilities.hppCalculatorAddIngredient}
        </Button>
        <div className="border-t border-border/60 pt-4 flex flex-col gap-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.hppBatchSection}
          </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoHppPortions}>
              {t.utilities.hppCalculatorPortionsPerBatch}
            </FieldLabel>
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
            <FieldLabel info={t.utilities.toolInfoHppOtherCost}>
              {t.utilities.hppCalculatorOtherCostPerBatch}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="0"
              value={otherCostInput}
              onChange={(e) => setOtherCostInput(e.target.value)}
              currency={currency}
              aria-label={t.utilities.hppCalculatorOtherCostPerBatch}
              className="font-mono font-bold tnum"
            />
          </div>
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            info={t.utilities.toolInfoHppCurrency}
            value={currency}
            onChange={setCurrency}
            options={currencyOptions}
          />
        </div>
        </div>

      <details className="group border-t border-border/60 pt-4 flex flex-col min-w-0">
        <summary className="cursor-pointer flex items-center justify-between gap-2 text-sm font-bold text-foreground list-none [&::-webkit-details-marker]:hidden">
          <span>{t.utilities.hppOverheadBepOnly}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-foreground-secondary transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-3 flex flex-col gap-1.5 min-w-0">
          <FieldLabel info={t.utilities.toolInfoHppFixedOverhead}>
            {t.utilities.hppCalculatorFixedMonthlyOverhead}
          </FieldLabel>
          <Input
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={fixedOverheadInput}
            onChange={(e) => setFixedOverheadInput(e.target.value)}
            currency={currency}
            aria-label={t.utilities.hppCalculatorFixedMonthlyOverhead}
            className="font-mono tnum"
          />
        </div>
      </details>

      <div className="border-t border-border/60 pt-4 flex flex-col gap-1.5 min-w-0">
          <FieldLabel info={t.utilities.toolInfoHppMargin}>
            {t.utilities.hppCalculatorTargetMargin}
          </FieldLabel>
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex-1 min-w-0">
              <Slider
                min={0}
                max={200}
                step={1}
                value={[marginSliderValue]}
                onValueChange={([next]) => {
                  setMarginInput(
                    String(
                      Number.isFinite(next)
                        ? Math.min(200, Math.max(0, next))
                        : 0,
                    ),
                  );
                }}
                aria-label={t.utilities.hppCalculatorTargetMargin}
                className="w-full"
              />
              <div className="flex items-center justify-between text-[11px] text-foreground-secondary">
                <span>0%</span>
                <span>200%</span>
              </div>
            </div>
            <div className="w-20 sm:w-28 shrink-0 min-w-0">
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
          </div>
          {result.marginTooHigh ? (
            <p className="text-[11px] font-semibold text-destructive">
              {t.utilities.hppCalculatorMarginHint}
            </p>
          ) : null}
      </div>

      <div className="border-t border-border/60 pt-4 flex flex-col gap-4 min-w-0">
        <h3 className="text-sm font-bold text-foreground">
          {t.utilities.toolResultLabel}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <MetricTile
            size="hero"
            label={t.utilities.hppCalculatorHppPerPortion}
            value={money(result.hppPerPortion)}
            info={t.utilities.toolInfoHppPerPortion}
          />
          <MetricTile
            size="hero"
            label={t.utilities.hppCalculatorSuggestedPrice}
            value={money(result.suggestedPrice)}
            sublabel={profitSublabel}
            info={t.utilities.toolInfoHppSuggestedPrice}
          />
        </div>

        <div className="flex flex-col gap-2 rounded-xl glass-soft p-3.5 min-w-0">
          <div className="flex items-center justify-between gap-3 min-w-0">
            <span className="flex-1 min-w-0 break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.utilities.hppBreakdownIngredients}
            </span>
            <span className="min-w-0 break-words text-right font-mono tnum text-sm font-semibold text-foreground">
              {money(result.ingredientSum)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 min-w-0">
            <span className="flex-1 min-w-0 break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.utilities.hppBreakdownOther}
            </span>
            <span className="min-w-0 break-words text-right font-mono tnum text-sm font-semibold text-foreground">
              {money(result.otherCost)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 min-w-0 border-t border-border/60 pt-2">
            <span className="flex-1 min-w-0 break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.utilities.hppCalculatorBatchCost}
            </span>
            <span className="min-w-0 break-words text-right font-mono tnum text-sm font-bold text-foreground">
              {money(result.batchCost)}
            </span>
          </div>
        </div>

        {result.fixedOverhead > 0 &&
        result.profitPerPortion != null &&
        result.profitPerPortion > 0 &&
        result.breakEvenPortions != null ? (
          <p className="text-[11px] font-semibold text-foreground-secondary">
            {t.utilities.hppBepNote.replace(
              "{portions}",
              String(result.breakEvenPortions),
            )}
          </p>
        ) : null}
      </div>
      </ToolSection>

      <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(env(safe-area-inset-bottom,0px)+4.75rem)] md:bottom-6 z-40 w-[calc(100%-2rem)] max-w-md bg-surface border border-border rounded-2xl px-4 py-3 shadow-xl flex items-center justify-between gap-3">
        <div className="flex-1 flex flex-col gap-0.5 min-w-0">
          <span className="break-words text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.utilities.hppCalculatorHppPerPortion}
          </span>
          <span
            title={money(result.hppPerPortion)}
            className="font-mono tnum text-[13px] sm:text-sm leading-tight font-extrabold tracking-tight text-foreground break-words [overflow-wrap:anywhere]"
          >
            {money(result.hppPerPortion)}
          </span>
        </div>
        <div className="flex-1 flex flex-col gap-0.5 min-w-0 text-right">
          <span className="break-words text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.utilities.hppCalculatorSuggestedPrice}
          </span>
          <span
            title={money(result.suggestedPrice)}
            className="font-mono tnum text-[13px] sm:text-sm leading-tight font-extrabold tracking-tight text-foreground break-words [overflow-wrap:anywhere]"
          >
            {money(result.suggestedPrice)}
          </span>
        </div>
      </div>

      <div aria-hidden="true" className="h-20 md:h-16" />
    </ToolShell>
  );
}
