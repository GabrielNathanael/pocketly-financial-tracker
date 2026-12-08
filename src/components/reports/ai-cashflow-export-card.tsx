"use client";

import React, { useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { cn } from "@/lib/utils/cn";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { exportAiCashflowData, type AiExportPreset } from "@/actions/ai-export";
import { toast } from "sonner";
import { format } from "date-fns";
import { Bot, CalendarDays, Check, Loader2, X } from "lucide-react";

type DatePreset = "all" | "thisMonth" | "lastMonth" | "thisYear" | "custom";

function toDateStr(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function base64ToBlob(base64: string, mime: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function AiCashflowExportCard({
  open,
  onOpenChange,
  style,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Caps the panel height (e.g. measured available viewport space from the
   *  trigger). Only the middle section scrolls; header/footer stay pinned. */
  style?: CSSProperties;
}) {
  const { t, language } = useLanguage();
  const baseCurrency = usePreferredCurrency();
  const [isExporting, setIsExporting] = useState(false);
  const [preset, setPreset] = useState<DatePreset>("thisMonth");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  const [includeTransactionsCsv, setIncludeTransactionsCsv] = useState(false);
  const [includeTransfersCsv, setIncludeTransfersCsv] = useState(true);
  const [includeTradesCsv, setIncludeTradesCsv] = useState(true);
  const [includeContextJson, setIncludeContextJson] = useState(false);
  const [compactMode, setCompactMode] = useState(false);

  const [metrics, setMetrics] = useState({
    comparePrevious: true,
    averagesMedian: true,
    noSpendDays: true,
    volatility: true,
    trend: true,
    breakdowns: true,
    topTransactions: true,
    highlights: true,
  });

  const isCustomInvalid =
    preset === "custom" && (!customFrom || !customTo || customFrom > customTo);

  const presets: { key: DatePreset; label: string }[] = [
    { key: "all", label: t.reports.aiExportPresetAll ?? t.settings.exportPresetAll },
    { key: "thisMonth", label: t.reports.aiExportPresetThisMonth ?? t.settings.exportPresetThisMonth },
    { key: "lastMonth", label: t.reports.aiExportPresetLastMonth ?? t.settings.exportPresetLastMonth },
    { key: "thisYear", label: t.reports.aiExportPresetThisYear ?? t.settings.exportPresetThisYear },
    { key: "custom", label: t.reports.aiExportPresetCustom ?? t.settings.exportPresetCustom },
  ];

  const toggleMetric = (key: keyof typeof metrics) => {
    setMetrics((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const runExport = async () => {
    if (isCustomInvalid) return;
    setIsExporting(true);
    try {
      const result = await exportAiCashflowData({
        preset: preset as AiExportPreset,
        // Presets (all/thisMonth/lastMonth/thisYear) are resolved server-side in the user's timezone for calendar intent.
        // For custom, send local calendar YYYY-MM-DD dates so server computes user-TZ half-open bounds.
        customStartDate: preset === "custom" ? customFrom : undefined,
        customEndDate: preset === "custom" ? customTo : undefined,
        baseCurrency,
        language: language === "en" ? "en" : "id",
        includeTransactionsCsv,
        includeTransfersCsv,
        includeTradesCsv,
        includeContextJson,
        compactMode,
        metrics,
      });

      if (result.encoding === "utf-8") {
        downloadBlob(
          new Blob([result.content], { type: "text/markdown;charset=utf-8" }),
          result.filename || `wealth-ai-summary-${toDateStr(new Date())}.md`,
        );
      } else {
        downloadBlob(
          base64ToBlob(result.content, result.mime || "application/zip"),
          result.filename || `pocketly-ai-wealth-export-${toDateStr(new Date())}.zip`,
        );
      }

      toast.success(t.reports.aiExportSuccess || "Export ready");
      onOpenChange(false);
    } catch (error) {
      console.error("AI export failed:", error);
      toast.error(t.reports.aiExportError || "Export failed");
    } finally {
      setIsExporting(false);
    }
  };

  const metricItems: { key: keyof typeof metrics; label: string }[] = [
    { key: "comparePrevious", label: t.reports.aiExportMetricCompare || "Compare previous period" },
    { key: "averagesMedian", label: t.reports.aiExportMetricAverages || "Averages & median" },
    { key: "noSpendDays", label: t.reports.aiExportMetricNoSpend || "No-spend days" },
    { key: "volatility", label: t.reports.aiExportMetricVolatility || "Volatility" },
    { key: "trend", label: t.reports.aiExportMetricTrend || "Trend" },
    { key: "breakdowns", label: t.reports.aiExportMetricBreakdowns || "Breakdowns" },
    { key: "topTransactions", label: t.reports.aiExportMetricTop || "Top transactions & highlights" },
  ];

  if (!open) return null;

  return (
    // Definite max-height (measured inline style, or the viewport-relative
    // fallback below) + min-h-0 lets the middle section shrink and scroll
    // while the header and Generate button stay pinned. NOTE: underscores in
    // the arbitrary calc() become the spaces CSS requires around +/-;
    // without them the browser drops the max-height declaration entirely.
    <div
      className="glass p-3 sm:p-5 rounded-xl flex flex-col gap-3 sm:gap-4 overflow-hidden min-h-0 max-h-[calc(100dvh_-_9rem_-_env(safe-area-inset-bottom,0px))]"
      style={style}
    >
      <div className="flex shrink-0 items-start justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <div className="glass-soft w-7 h-7 sm:w-8 sm:h-8 shrink-0 rounded-lg text-foreground flex items-center justify-center">
            <Bot className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-foreground leading-tight">
              {t.reports.aiExportTitle || "AI Cashflow Export"}
            </h3>
            <p className="text-[11px] sm:text-xs text-foreground-secondary leading-snug sm:leading-relaxed mt-0.5">
              {t.reports.aiExportDesc ||
                "Generate a markdown summary and raw data files for AI analysis."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t.common.close}
            className="p-1.5 rounded-md glass-soft text-foreground-secondary hover:text-foreground cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {open && (
        <>
        {/* overflow-x-hidden + -mx-2/pl-2/pr-4: the checkbox rows below use
            -mx-2 (hover bleed), which must stay inside this scroll
            container's padding box — otherwise it creates a horizontal
            scrollable overflow. pr-4 keeps row text clear of the scrollbar. */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 sm:gap-4 overflow-y-auto overflow-x-hidden overscroll-contain -mx-2 pl-2 pr-4 pt-3 pb-3 border-t border-border">
          {/* Period */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-foreground-secondary">
              <CalendarDays className="w-3.5 h-3.5 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider">
                {t.reports.aiExportPresetLabel || "Period"}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {presets.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPreset(key)}
                  className={cn(
                    "px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                    preset === key
                      ? "bg-primary text-primary-foreground font-bold"
                      : "glass-soft text-foreground-secondary hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {preset === "custom" && (
              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                      {t.reports.aiExportFrom || t.settings.exportCustomFrom}
                    </label>
                    <DatePicker
                      value={customFrom}
                      onChange={setCustomFrom}
                      placeholder={t.reports.aiExportFrom || t.settings.exportCustomFrom}
                      clearable={false}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                      {t.reports.aiExportTo || t.settings.exportCustomTo}
                    </label>
                    <DatePicker
                      value={customTo}
                      onChange={setCustomTo}
                      placeholder={t.reports.aiExportTo || t.settings.exportCustomTo}
                      clearable={false}
                    />
                  </div>
                </div>
                {isCustomInvalid && (
                  <p className="text-[11px] text-destructive">
                    {t.reports.aiExportCustomError || t.settings.exportCustomError}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Files */}
          <div className="flex flex-col gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.reports.aiExportFiles || "Files"}
            </span>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 px-2 py-1 sm:py-1.5 -mx-2 text-[11px] sm:text-xs text-foreground opacity-70">
                <span className="w-4 h-4 shrink-0 rounded flex items-center justify-center border bg-primary border-primary text-primary-foreground">
                  <Check className="w-3 h-3" />
                </span>
                {t.reports.aiExportFileSummary || "summary.md (required)"}
              </div>

              <button
                type="button"
                role="checkbox"
                aria-checked={includeTransactionsCsv}
                onClick={() => setIncludeTransactionsCsv((v) => !v)}
                className="flex items-center gap-2 px-2 py-1 sm:py-1.5 -mx-2 rounded-md text-left text-[11px] sm:text-xs text-foreground hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                <span
                  className={cn(
                    "w-4 h-4 shrink-0 rounded flex items-center justify-center border transition-colors",
                    includeTransactionsCsv
                      ? "bg-primary border-primary text-primary-foreground"
                      : "border-border",
                  )}
                >
                  {includeTransactionsCsv && <Check className="w-3 h-3" />}
                </span>
                {t.reports.aiExportFileTransactions || "transactions.csv"}
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={includeTransfersCsv}
                onClick={() => setIncludeTransfersCsv((v) => !v)}
                className="flex items-center gap-2 px-2 py-1 sm:py-1.5 -mx-2 rounded-md text-left text-[11px] sm:text-xs text-foreground hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                <span
                  className={cn(
                    "w-4 h-4 shrink-0 rounded flex items-center justify-center border transition-colors",
                    includeTransfersCsv
                      ? "bg-primary border-primary text-primary-foreground"
                      : "border-border",
                  )}
                >
                  {includeTransfersCsv && <Check className="w-3 h-3" />}
                </span>
                {t.reports.aiExportFileTransfers || "transfers.csv"}
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={includeTradesCsv}
                onClick={() => setIncludeTradesCsv((v) => !v)}
                className="flex items-center gap-2 px-2 py-1 sm:py-1.5 -mx-2 rounded-md text-left text-[11px] sm:text-xs text-foreground hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                <span
                  className={cn(
                    "w-4 h-4 shrink-0 rounded flex items-center justify-center border transition-colors",
                    includeTradesCsv
                      ? "bg-primary border-primary text-primary-foreground"
                      : "border-border",
                  )}
                >
                  {includeTradesCsv && <Check className="w-3 h-3" />}
                </span>
                {t.reports.aiExportFileTrades || "trades.csv"}
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={includeContextJson}
                onClick={() => setIncludeContextJson((v) => !v)}
                className="flex items-center gap-2 px-2 py-1 sm:py-1.5 -mx-2 rounded-md text-left text-[11px] sm:text-xs text-foreground hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                <span
                  className={cn(
                    "w-4 h-4 shrink-0 rounded flex items-center justify-center border transition-colors",
                    includeContextJson
                      ? "bg-primary border-primary text-primary-foreground"
                      : "border-border",
                  )}
                >
                  {includeContextJson && <Check className="w-3 h-3" />}
                </span>
                {t.reports.aiExportFileContext || "context.json (structured snapshots/meta/rates)"}
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={compactMode}
                onClick={() => setCompactMode((v) => !v)}
                className="flex items-center gap-2 px-2 py-1 sm:py-1.5 -mx-2 rounded-md text-left text-[11px] sm:text-xs text-foreground hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                <span
                  className={cn(
                    "w-4 h-4 shrink-0 rounded flex items-center justify-center border transition-colors",
                    compactMode
                      ? "bg-primary border-primary text-primary-foreground"
                      : "border-border",
                  )}
                >
                  {compactMode && <Check className="w-3 h-3" />}
                </span>
                {t.reports.aiExportCompactMode || "Compact summary (token-efficient)"}
              </button>
            </div>
          </div>

          {/* Metrics */}
          <div className="flex flex-col gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.reports.aiExportMetrics || "Content & Metrics"}
            </span>
            <div className="flex flex-col gap-1">
              {metricItems.map(({ key, label }) => {
                const checked = key === "topTransactions" ? (metrics.topTransactions && metrics.highlights) : metrics[key];
                return (
                  <button
                    key={key}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => {
                      if (key === "topTransactions") {
                        const next = !(metrics.topTransactions && metrics.highlights);
                        setMetrics((prev) => ({ ...prev, topTransactions: next, highlights: next }));
                      } else {
                        toggleMetric(key);
                      }
                    }}
                    className="flex items-center gap-2 px-2 py-1 sm:py-1.5 -mx-2 rounded-md text-left text-[11px] sm:text-xs text-foreground hover:bg-surface-subtle transition-colors cursor-pointer"
                  >
                    <span
                      className={cn(
                        "w-4 h-4 shrink-0 rounded flex items-center justify-center border transition-colors",
                        checked ? "bg-primary border-primary text-primary-foreground" : "border-border",
                      )}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {t.reports.aiExportNote ? (
            <p className="text-[10px] sm:text-[11px] text-foreground-secondary leading-snug sm:leading-relaxed">
              {t.reports.aiExportNote}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-border pt-3">
          <Button
            size="sm"
            onClick={runExport}
            disabled={isCustomInvalid || isExporting}
            className="gap-1.5 flex-1 sm:flex-none justify-center h-9 sm:h-8 text-xs"
          >
            {isExporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Bot className="w-3.5 h-3.5" />
            )}
            <span>{t.reports.aiExportGenerate || "Generate & Download"}</span>
          </Button>
        </div>
        </>
      )}
    </div>
  );
}
