"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import {
  exportAllFinancialData,
  type ExportFormat,
  type ExportSection,
} from "@/actions/export";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  Download,
  FileSpreadsheet,
  FileCode,
  Check,
  CalendarDays,
  Loader2,
} from "lucide-react";
import {
  startOfMonth,
  endOfMonth,
  startOfYear,
  endOfYear,
  subMonths,
  format,
} from "date-fns";
import { getLocalDateRangeBoundsUTC, getTodayDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { toast } from "sonner";
import JSZip from "jszip";

type DatePreset = "all" | "thisMonth" | "lastMonth" | "thisYear" | "custom";

interface DateRange {
  rangeStart?: string;
  rangeEnd?: string;
}

/** Data yang bisa dipilih untuk tiap format. */
const SECTIONS_BY_FORMAT: Record<ExportFormat, ExportSection[]> = {
  csv: [
    "transactions",
    "accounts",
    "debts",
    "transfers",
    "stockHoldings",
    "stockTrades",
    "cryptoHoldings",
    "cryptoTrades",
    "etfHoldings",
    "etfTrades",
  ],
  json: [
    "transactions",
    "accounts",
    "categories",
    "budgets",
    "transfers",
    "debts",
    "goals",
    "recurring",
    "investments",
    "splitBills",
    "planning",
    "utilities",
    "wishlist",
    "history",
  ],
};

/**
 * Rentang tanggal (inklusif) -> [awal hari `from`, awal hari setelah `to`)
 * di zona waktu efektif pengguna. Server memakai .gte() dan .lt(), jadi
 * transaksi di hari terakhir (mis. 30 September) tidak lagi terpotong.
 */
function toRange(from: string, to: string, timeZone: string): DateRange {
  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(from, to, timeZone);
  return {
    rangeStart: startUtc,
    rangeEnd: endUtcExclusive,
  };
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

function allSelected(format: ExportFormat): ExportSection[] {
  return [...SECTIONS_BY_FORMAT[format]];
}

export function ExportDataCard() {
  const { t } = useLanguage();
  const timeZone = useTimeZone();
  const [isExporting, setIsExporting] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [preset, setPreset] = useState<DatePreset>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  // Format yang panel pilihannya sedang terbuka (null = tertutup).
  const [openFormat, setOpenFormat] = useState<ExportFormat | null>(null);
  const [selection, setSelection] = useState<
    Record<ExportFormat, ExportSection[]>
  >({
    csv: allSelected("csv"),
    json: allSelected("json"),
  });

  const now = zonedTodayLocalNoon(timeZone);

  const getDateRange = (): DateRange => {
    switch (preset) {
      case "all":
        return {};
      case "thisMonth":
        return toRange(
          format(startOfMonth(now), "yyyy-MM-dd"),
          format(endOfMonth(now), "yyyy-MM-dd"),
          timeZone,
        );
      case "lastMonth": {
        const last = subMonths(now, 1);
        return toRange(
          format(startOfMonth(last), "yyyy-MM-dd"),
          format(endOfMonth(last), "yyyy-MM-dd"),
          timeZone,
        );
      }
      case "thisYear":
        return toRange(
          format(startOfYear(now), "yyyy-MM-dd"),
          format(endOfYear(now), "yyyy-MM-dd"),
          timeZone,
        );
      case "custom":
        return toRange(customFrom, customTo, timeZone);
    }
  };

  const sectionLabels: Record<ExportSection, string> = {
    transactions: t.settings.exportSectionTransactions,
    accounts: t.settings.exportSectionAccounts,
    debts: t.settings.exportSectionDebts,
    budgets: t.settings.exportSectionBudgets,
    categories: t.settings.exportSectionCategories,
    transfers: t.settings.exportSectionTransfers,
    stockHoldings: t.settings.exportSectionStockHoldings,
    stockTrades: t.settings.exportSectionStockTrades,
    cryptoHoldings: t.settings.exportSectionCryptoHoldings,
    cryptoTrades: t.settings.exportSectionCryptoTrades,
    etfHoldings: t.settings.exportSectionEtfHoldings,
    etfTrades: t.settings.exportSectionEtfTrades,
    goals: t.settings.exportSectionGoals,
    recurring: t.settings.exportSectionRecurring,
    investments: t.settings.exportSectionInvestments,
    splitBills: t.settings.exportSectionSplitBills,
    planning: t.settings.exportSectionPlanning,
    utilities: t.settings.exportSectionUtilities,
    wishlist: t.settings.exportSectionWishlist,
    history: t.settings.exportSectionHistory,
  };

  const toggleSection = (fmt: ExportFormat, key: ExportSection) =>
    setSelection((prev) => ({
      ...prev,
      [fmt]: prev[fmt].includes(key)
        ? prev[fmt].filter((s) => s !== key)
        : [...prev[fmt], key],
    }));

  const toggleFormat = (fmt: ExportFormat) =>
    setOpenFormat((current) => (current === fmt ? null : fmt));

  const runExport = async (exportFormat: ExportFormat) => {
    setIsExporting(true);
    setDownloadSuccess(false);
    try {
      const data = await exportAllFinancialData({
        format: exportFormat,
        sections: selection[exportFormat],
        ...getDateRange(),
      });
      const timestamp = getTodayDateStringInTimeZone(timeZone);

      if (exportFormat === "json") {
        downloadBlob(
          new Blob([data.jsonData ?? ""], { type: "application/json" }),
          `pocketly-backup-${timestamp}.json`,
        );
      } else {
        const files: { name: string; content: string }[] = [];
        if (data.csvManifest !== null) {
          files.push({
            name: `pocketly-manifest-${timestamp}.csv`,
            content: data.csvManifest,
          });
        }
        if (data.csvTransactions !== null) {
          files.push({
            name: `pocketly-transactions-${timestamp}.csv`,
            content: data.csvTransactions,
          });
        }
        if (data.csvTransactionSplits !== null) {
          files.push({
            name: `pocketly-transaction-splits-${timestamp}.csv`,
            content: data.csvTransactionSplits,
          });
        }
        if (data.csvAccounts !== null) {
          files.push({
            name: `pocketly-accounts-${timestamp}.csv`,
            content: data.csvAccounts,
          });
        }
        if (data.csvDebts !== null) {
          files.push({
            name: `pocketly-debts-${timestamp}.csv`,
            content: data.csvDebts,
          });
        }
        const csvFiles = [
          ["transfers", data.csvTransfers],
          ["stock-holdings", data.csvStockHoldings],
          ["stock-trades", data.csvStockTrades],
          ["crypto-holdings", data.csvCryptoHoldings],
          ["crypto-trades", data.csvCryptoTrades],
          ["etf-holdings", data.csvEtfHoldings],
          ["etf-trades", data.csvEtfTrades],
        ] as const;
        for (const [name, content] of csvFiles) {
          if (content !== null) {
            files.push({
              name: `pocketly-${name}-${timestamp}.csv`,
              content,
            });
          }
        }

        if (files.length === 1) {
          // Satu file saja: unduh langsung sebagai CSV, tanpa ZIP.
          downloadBlob(
            new Blob([files[0].content], { type: "text/csv;charset=utf-8" }),
            files[0].name,
          );
        } else {
          const zip = new JSZip();
          for (const f of files) zip.file(f.name, f.content);
          const blob = await zip.generateAsync({ type: "blob" });
          downloadBlob(blob, `pocketly-export-${timestamp}.zip`);
        }
      }

      setDownloadSuccess(true);
      setOpenFormat(null);
      setTimeout(() => setDownloadSuccess(false), 3000);
      if (data.warnings && data.warnings.length > 0) {
        toast.warning(data.warnings.join(" "));
      }
    } catch (error) {
      console.error("Export failed:", error);
      toast.error(t.settings.exportFailed);
    } finally {
      setIsExporting(false);
    }
  };

  const presets: { key: DatePreset; label: string }[] = [
    { key: "all", label: t.settings.exportPresetAll },
    { key: "thisMonth", label: t.settings.exportPresetThisMonth },
    { key: "lastMonth", label: t.settings.exportPresetLastMonth },
    { key: "thisYear", label: t.settings.exportPresetThisYear },
    { key: "custom", label: t.settings.exportPresetCustom },
  ];

  const isCustomInvalid =
    preset === "custom" && (!customFrom || !customTo || customFrom > customTo);

  const openSelection = openFormat ? selection[openFormat] : [];
  const noSectionSelected = openFormat !== null && openSelection.length === 0;

  const openButtonClass = (fmt: ExportFormat) =>
    `gap-1.5 flex-1 sm:flex-none justify-center ${
      openFormat === fmt ? "border-border-strong" : ""
    }`;

  return (
    <div className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 shrink-0 rounded-lg bg-surface-subtle border border-border text-foreground flex items-center justify-center">
          <Download className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t.settings.exportTitle}
          </h3>
          <p className="text-xs text-foreground-secondary leading-relaxed">
            {t.settings.exportDesc}
          </p>
        </div>
      </div>

      {/* Date Filter + Export Buttons */}
      <div className="flex flex-col gap-3 pt-3.5 border-t border-border">
        {/* Section label */}
        <div className="flex items-center gap-1.5 text-foreground-secondary">
          <CalendarDays className="w-3.5 h-3.5 shrink-0" />
          <span className="text-[10px] font-bold uppercase tracking-wider">
            {t.settings.exportFilterLabel}
          </span>
        </div>

        {/* Preset pills */}
        <div className="flex flex-wrap gap-1.5">
          {presets.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setPreset(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                preset === key
                  ? "gloss-strong font-bold"
                  : "glass text-foreground-secondary hover:text-foreground hover:glass-strong"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Custom date pickers — only mounted when needed, no leftover space */}
        {preset === "custom" && (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.settings.exportCustomFrom}
                </label>
                <DatePicker
                  value={customFrom}
                  onChange={setCustomFrom}
                  placeholder={t.settings.exportCustomFrom}
                  clearable={false}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.settings.exportCustomTo}
                </label>
                <DatePicker
                  value={customTo}
                  onChange={setCustomTo}
                  placeholder={t.settings.exportCustomTo}
                  clearable={false}
                />
              </div>
            </div>
            {isCustomInvalid && (
              <p className="text-[11px] text-destructive">
                {t.settings.exportCustomError}
              </p>
            )}
          </div>
        )}

        {/* Format buttons: klik untuk memilih data yang mau diexport */}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => toggleFormat("csv")}
            disabled={isCustomInvalid || isExporting}
            aria-expanded={openFormat === "csv"}
            className={openButtonClass("csv")}
          >
            {downloadSuccess && openFormat === null ? (
              <Check className="w-3.5 h-3.5 text-success" />
            ) : (
              <FileSpreadsheet className="w-3.5 h-3.5" />
            )}
            <span className="min-w-0 truncate">{t.settings.exportCSV}</span>
            <span className="shrink-0 rounded bg-surface-subtle px-1 text-[10px] font-bold tabular-nums">
              {selection.csv.length}
            </span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => toggleFormat("json")}
            disabled={isCustomInvalid || isExporting}
            aria-expanded={openFormat === "json"}
            className={openButtonClass("json")}
          >
            {downloadSuccess && openFormat === null ? (
              <Check className="w-3.5 h-3.5 text-success" />
            ) : (
              <FileCode className="w-3.5 h-3.5" />
            )}
            <span className="min-w-0 truncate">{t.settings.exportJSON}</span>
            <span className="shrink-0 rounded bg-surface-subtle px-1 text-[10px] font-bold tabular-nums">
              {selection.json.length}
            </span>
          </Button>
        </div>

        {/* Panel pilihan data — hanya muncul setelah CSV/JSON diklik */}
        {openFormat && (
          <div className="flex min-w-0 flex-col gap-3 p-3 rounded-lg glass">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-foreground">
                {openFormat === "csv"
                  ? t.settings.exportChooseCSV
                  : t.settings.exportChooseJSON}
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSelection((prev) => ({
                      ...prev,
                      [openFormat]: allSelected(openFormat),
                    }))
                  }
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
                >
                  {t.settings.exportSelectAll}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelection((prev) => ({ ...prev, [openFormat]: [] }))
                  }
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
                >
                  {t.settings.exportClearAll}
                </button>
              </div>
            </div>

            {/* Batasi tinggi daftar: tetap nyaman di layar kecil, halaman
                tidak memanjang tanpa batas saat 14 bagian dipilih. */}
            <div
              className="flex max-h-64 flex-col gap-1 overflow-y-auto overflow-x-hidden overscroll-contain pr-1"
              role="group"
            >
              {SECTIONS_BY_FORMAT[openFormat].map((key) => {
                const checked = openSelection.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => toggleSection(openFormat, key)}
                    className="flex min-w-0 items-start gap-2.5 px-2 py-1.5 rounded-md text-left text-xs text-foreground hover:glass-soft transition-colors cursor-pointer"
                  >
                    <span
                      className={`mt-px w-4 h-4 shrink-0 rounded flex items-center justify-center border transition-colors ${
                        checked
                          ? "gloss-strong"
                          : "border-border"
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                    <span className="min-w-0 leading-snug">{sectionLabels[key]}</span>
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] text-foreground-secondary leading-relaxed">
              {t.settings.exportDateHint}
            </p>

            {noSectionSelected && (
              <p className="text-[11px] text-destructive">
                {t.settings.exportSectionsError}
              </p>
            )}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setOpenFormat(null)}
                disabled={isExporting}
                className="justify-center sm:flex-none"
              >
                {t.settings.exportCancel}
              </Button>
              <Button
                size="sm"
                onClick={() => runExport(openFormat)}
                disabled={noSectionSelected || isExporting}
                className="gap-1.5 justify-center sm:flex-none"
              >
                {isExporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>{t.settings.exportConfirm}</span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
