"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { getCurrencyConfig } from "@/lib/constants/currencies";
import {
  analyzeMutationCsv,
  isMappingComplete,
  parseMutationRows,
  type MutationColumnMapping,
  type MutationCsvAnalysis,
  type ParsedMutationRow,
} from "@/lib/import/mutation-csv";
import {
  getMutationImportHints,
  importMutationRows,
  type MutationImportRowResult,
  type MutationImportSummary,
} from "@/actions/bank-mutation-import";
import { MoneyValue } from "@/components/ui/money-display";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils/cn";
import type { Account, Category } from "@/types/database";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAPPING_STORAGE_PREFIX = "pocketly:mutation-mapping:";

type PreviewKind = "expense" | "income" | "transfer";

interface PreviewRow extends ParsedMutationRow {
  included: boolean;
  kind: PreviewKind;
  categoryId: string;
  counterpartyId: string;
  descriptionEdited: string;
  flags: string[];
}

function CheckToggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-start gap-2 px-1 py-1 text-left text-xs text-foreground cursor-pointer"
    >
      <span
        className={cn(
          "mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
          checked ? "glass-soft border-primary/20" : "border-border",
        )}
      >
        {checked && <Check className="w-3 h-3" />}
      </span>
      <span>
        <span className="font-semibold">{label}</span>
        {hint && <span className="block text-[11px] text-foreground-secondary">{hint}</span>}
      </span>
    </button>
  );
}

function guessCategoryId(kind: PreviewKind, description: string, categories: Category[]): string {
  if (kind === "transfer") return "";
  const desc = description.toLowerCase();
  const match = categories.find(
    (c) => c.type === kind && desc.includes(c.name.toLowerCase()),
  );
  return match?.id ?? "";
}

export function MutationImportView({
  accounts,
  categories,
}: {
  accounts: Account[];
  categories: Category[];
}) {
  const { t, language } = useLanguage();
  const s = t.settings;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<"setup" | "mapping" | "preview" | "done">("setup");
  const [accountId, setAccountId] = useState<string>(accounts[0]?.id ?? "");
  const [flip, setFlip] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<MutationCsvAnalysis | null>(null);
  const [mapping, setMapping] = useState<MutationColumnMapping | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [skippedCount, setSkippedCount] = useState(0);
  const [brokenBalanceCount, setBrokenBalanceCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hintsLoading, setHintsLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [resultSummary, setResultSummary] = useState<MutationImportSummary | null>(null);
  const [resultRows, setResultRows] = useState<MutationImportRowResult[]>([]);

  const account = useMemo(
    () => accounts.find((a) => a.id === accountId) ?? null,
    [accounts, accountId],
  );
  const currency = account?.currency ?? "IDR";

  const counterpartyAccounts = useMemo(
    () => accounts.filter((a) => a.id !== accountId && a.currency === currency),
    [accounts, accountId, currency],
  );

  const effectiveKind = (row: ParsedMutationRow): PreviewKind => {
    const out = flip ? row.rawDirection === "in" : row.rawDirection === "out";
    return out ? "expense" : "income";
  };

  const resetAll = (keepAccount = true) => {
    setStep("setup");
    setFileName(null);
    setAnalysis(null);
    setMapping(null);
    setRows([]);
    setErrorMsg(null);
    setResultSummary(null);
    setResultRows([]);
    setBulkCategoryId("");
    if (!keepAccount) setAccountId(accounts[0]?.id ?? "");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleAccountChange = (id: string) => {
    setAccountId(id);
    const acc = accounts.find((a) => a.id === id);
    setFlip(acc?.type === "credit_card");
    resetAll(true);
    setAccountId(id);
  };

  const loadSavedMapping = (accId: string, headers: string[]): MutationColumnMapping | null => {
    try {
      const key = `${MAPPING_STORAGE_PREFIX}${accId}:${headers.map((h) => h.toLowerCase()).join("|")}`;
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as MutationColumnMapping;
      const fields: (keyof MutationColumnMapping)[] = [
        "date", "description", "amount", "debit", "credit", "typeIndicator", "balance", "reference",
      ];
      for (const field of fields) {
        const v = parsed[field];
        if (v != null && (typeof v !== "number" || v < 0 || v >= headers.length)) return null;
      }
      return isMappingComplete(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };

  const saveMapping = (accId: string, headers: string[], value: MutationColumnMapping) => {
    try {
      const key = `${MAPPING_STORAGE_PREFIX}${accId}:${headers.map((h) => h.toLowerCase()).join("|")}`;
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage unavailable (private mode): mapping simply is not remembered.
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file || !account) return;
    setErrorMsg(null);
    setResultSummary(null);
    setResultRows([]);
    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg(s.mutationInvalidHeader);
      return;
    }
    setFileName(file.name);
    try {
      const text = await file.text();
      const result = analyzeMutationCsv(text);
      if (result.headerRowIndex < 0 || result.headers.length === 0) {
        setAnalysis(null);
        setMapping(null);
        setErrorMsg(s.mutationInvalidHeader);
        setStep("setup");
        return;
      }
      setAnalysis(result);
      setMapping(loadSavedMapping(accountId, result.headers) ?? result.suggestedMapping);
      setStep("mapping");
    } catch {
      setErrorMsg(s.mutationInvalidHeader);
      setStep("setup");
    }
  };

  const updateMapping = (field: keyof MutationColumnMapping, value: number | null) => {
    setMapping((prev) => {
      if (!prev) return prev;
      const next: MutationColumnMapping = { ...prev, [field]: value };
      if (value != null) {
        (Object.keys(next) as (keyof MutationColumnMapping)[]).forEach((key) => {
          if (key !== field && next[key] === value) next[key] = null;
        });
      }
      return next;
    });
  };

  const goPreview = async () => {
    if (!analysis || !mapping || !account) return;
    setErrorMsg(null);
    saveMapping(accountId, analysis.headers, mapping);

    const decimals = getCurrencyConfig(currency).decimals;
    let outcome;
    try {
      outcome = parseMutationRows(analysis.tokenRows, analysis.headerRowIndex, mapping, { decimals });
    } catch {
      setErrorMsg(s.mutationInvalidHeader);
      return;
    }
    if (outcome.rows.length === 0) {
      setErrorMsg(s.mutationNoRows);
      return;
    }

    const built: PreviewRow[] = outcome.rows.map((row) => {
      let kind = effectiveKind(row);
      let counterpartyId = "";
      if (row.transferHint) {
        const named = counterpartyAccounts.find((a) =>
          row.description.toLowerCase().includes(a.name.toLowerCase()),
        );
        if (named) {
          kind = "transfer";
          counterpartyId = named.id;
        }
      }
      return {
        ...row,
        included: true,
        kind,
        categoryId: guessCategoryId(kind, row.description, categories),
        counterpartyId,
        descriptionEdited: row.description,
        flags: [],
      };
    });

    setRows(built);
    setSkippedCount(outcome.skipped.length);
    setBrokenBalanceCount(outcome.brokenBalanceRowIndexes.length);
    setStep("preview");

    setHintsLoading(true);
    try {
      const hints = await getMutationImportHints({
        accountId,
        rows: built.map((r) => ({
          date: r.date,
          description: r.descriptionEdited,
          amount: r.amount,
          kind: r.kind,
          counterpartyAccountId: r.kind === "transfer" ? r.counterpartyId || null : null,
          reference: r.reference ?? null,
        })),
      });
      const flagsByIndex = new Map(hints.map((h) => [h.index, h.flags]));
      setRows((prev) =>
        prev.map((r, i) => {
          const flags = flagsByIndex.get(i) ?? [];
          const autoExclude =
            flags.includes("already_imported") ||
            flags.includes("duplicate_transfer") ||
            flags.includes("duplicate_transaction");
          return { ...r, flags, included: autoExclude ? false : r.included };
        }),
      );
    } catch {
      // Hints are advisory; the import re-checks duplicates server-side.
    } finally {
      setHintsLoading(false);
    }
  };

  const updateRow = (rowIndex: number, patch: Partial<PreviewRow>) => {
    setRows((prev) => prev.map((r) => (r.rowIndex === rowIndex ? { ...r, ...patch } : r)));
  };

  const selectedRows = useMemo(() => rows.filter((r) => r.included), [rows]);
  const allIncluded = rows.length > 0 && rows.every((r) => r.included);
  const toggleAllRows = () =>
    setRows((prev) => prev.map((r) => ({ ...r, included: !allIncluded })));
  const totals = useMemo(() => {
    let expense = 0;
    let income = 0;
    for (const r of selectedRows) {
      if (r.kind === "expense") expense += r.amount;
      else if (r.kind === "income") income += r.amount;
    }
    return { expense, income };
  }, [selectedRows]);

  const hasInvalidSelected = selectedRows.some(
    (r) =>
      (r.kind === "transfer" && !r.counterpartyId) ||
      (r.kind !== "transfer" && !r.categoryId),
  );

  const applyBulkCategory = () => {
    const cat = categories.find((c) => c.id === bulkCategoryId);
    if (!cat) return;
    setRows((prev) =>
      prev.map((r) =>
        r.included && !r.categoryId && r.kind === cat.type ? { ...r, categoryId: cat.id } : r,
      ),
    );
  };

  const runImport = async () => {
    if (!account || selectedRows.length === 0 || hasInvalidSelected || importing) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      const payloadRows = selectedRows.map((r) => {
        if (r.kind === "transfer") {
          const out = flip ? r.rawDirection === "in" : r.rawDirection === "out";
          return {
            date: r.date,
            description: r.descriptionEdited.trim(),
            amount: r.amount,
            kind: (out ? "transfer_out" : "transfer_in") as "transfer_out" | "transfer_in",
            counterpartyAccountId: r.counterpartyId,
            reference: r.reference ?? null,
          };
        }
        return {
          date: r.date,
          description: r.descriptionEdited.trim(),
          amount: r.amount,
          kind: r.kind,
          categoryId: r.categoryId,
          reference: r.reference ?? null,
        };
      });

      const CHUNK_SIZE = 200;
      const allResults: MutationImportRowResult[] = [];
      const summary: MutationImportSummary = { created: 0, skipped: 0, errored: 0 };
      setImportProgress({ done: 0, total: payloadRows.length });
      for (let i = 0; i < payloadRows.length; i += CHUNK_SIZE) {
        const chunk = payloadRows.slice(i, i + CHUNK_SIZE);
        const res = await importMutationRows({ accountId, rows: chunk });
        if ("error" in res && res.error && res.results.length === 0) {
          setErrorMsg(res.error);
          toast.error(res.error);
          if (allResults.length === 0) return;
          break;
        }
        for (const r of res.results) {
          allResults.push({ ...r, index: r.index + i });
        }
        summary.created += res.summary.created;
        summary.skipped += res.summary.skipped;
        summary.errored += res.summary.errored;
        setImportProgress({ done: Math.min(i + chunk.length, payloadRows.length), total: payloadRows.length });
      }

      setResultRows(allResults);
      setResultSummary(summary);
      setStep("done");
      if (summary.created > 0) {
        toast.success(`${s.mutationCreated}: ${summary.created}`);
      } else if (summary.errored > 0) {
        toast.error(`${language === "id" ? "Gagal impor" : "Import failed"}: ${summary.errored}`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message);
      toast.error(message);
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const reasonText = (reason?: MutationImportRowResult["reason"]) => {
    if (reason === "already_imported") return s.mutationReasonAlready;
    if (reason === "duplicate_transaction") return s.mutationReasonDupTx;
    if (reason === "duplicate_transfer") return s.mutationReasonDupTransfer;
    return "";
  };

  const mappingCompleteOk = mapping ? isMappingComplete(mapping) : false;

  const fieldOptions = () => (
    <>
      <SelectItem value="-1">{s.mutationColNone}</SelectItem>
      {(analysis?.headers ?? []).map((h, i) => (
        <SelectItem key={i} value={String(i)}>
          {i + 1}. {h}
        </SelectItem>
      ))}
    </>
  );

  const mappingFields: { key: keyof MutationColumnMapping; label: string }[] = [
    { key: "date", label: s.mutationColDate },
    { key: "description", label: s.mutationColDescription },
    { key: "amount", label: s.mutationColAmount },
    { key: "debit", label: s.mutationColDebit },
    { key: "credit", label: s.mutationColCredit },
    { key: "typeIndicator", label: s.mutationColIndicator },
    { key: "balance", label: s.mutationColBalance },
    { key: "reference", label: s.mutationColReference },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-extrabold text-foreground sm:text-3xl">{s.mutationTitle}</h1>
        <p className="mt-1 text-sm text-foreground-secondary">{s.mutationDesc}</p>
      </div>

      <Link
        href="/settings"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground"
      >
        ← {s.mutationBack}
      </Link>

      <div className="grid grid-cols-4 gap-1.5">
        {([
          { id: "setup", label: language === "id" ? "Akun & file" : "Account & file" },
          { id: "mapping", label: language === "id" ? "Pemetaan" : "Mapping" },
          { id: "preview", label: language === "id" ? "Pratinjau" : "Preview" },
          { id: "done", label: language === "id" ? "Selesai" : "Done" },
        ] as const).map((item, i, arr) => {
          const current = arr.findIndex((x) => x.id === step);
          return (
            <div key={item.id} className="flex flex-col gap-1 min-w-0">
              <div className={cn("h-1 rounded-full", i <= current ? "bg-foreground/70" : "bg-foreground/15")} />
              <span className={cn("text-[10px] font-semibold truncate", i === current ? "text-foreground" : "text-foreground-secondary")}>
                {item.label}
              </span>
            </div>
          );
        })}
      </div>

      {errorMsg && (
        <p className="flex items-start gap-1.5 text-xs font-semibold text-destructive">
          <TriangleAlert className="mt-px h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </p>
      )}

      {step === "setup" && (
        <div className="flex flex-col gap-4 rounded-xl glass p-4 sm:p-5">
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {s.mutationAccountLabel}
            </label>
            <Select value={accountId} onValueChange={handleAccountChange} disabled={accounts.length === 0}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder={s.mutationAccountLabel} />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <CheckToggle
            checked={flip}
            onChange={setFlip}
            label={s.mutationFlipLabel}
            hint={s.mutationFlipHint}
          />

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {s.mutationFileLabel}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/plain"
              className="hidden"
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!account}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-[11px] font-bold text-foreground-secondary transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="h-4 w-4 shrink-0" />
              <span className="truncate">{fileName ?? s.mutationChooseFile}</span>
            </button>
            <p className="text-[11px] text-foreground-secondary">{s.mutationFileHint}</p>
          </div>
        </div>
      )}

      {step === "mapping" && analysis && mapping && (
        <div className="flex flex-col gap-3 rounded-xl glass p-4 sm:p-5">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
              {s.mutationMapTitle}
            </h3>
            <p className="mt-1 text-[11px] text-foreground-secondary">
              {s.mutationMapDesc} <span className="font-mono">{fileName}</span>
            </p>
          </div>
          {!mappingCompleteOk && (
            <p className="text-[11px] font-semibold text-warning">
              {language === "id"
                ? "Pemetaan belum lengkap. Isi kolom wajib (Tanggal, Keterangan, dan Nominal atau Debit/Kredit)."
                : "Mapping is incomplete. Fill required columns (Date, Description, and Amount or Debit/Credit)."}
            </p>
          )}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {mappingFields.map(({ key, label }) => {
              const selectedCol = mapping[key];
              let sample = "";
              if (selectedCol !== null && selectedCol !== undefined && analysis) {
                for (let i = analysis.headerRowIndex + 1; i < Math.min(analysis.tokenRows.length, analysis.headerRowIndex + 8); i++) {
                  const v = String(analysis.tokenRows[i]?.[selectedCol] ?? "").trim();
                  if (v) { sample = v; break; }
                }
              }
              return (
                <label key={key} className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-foreground-secondary">{label}</span>
                  <Select
                    value={String(mapping[key] ?? -1)}
                    onValueChange={(v) => {
                      const n = Number(v);
                      updateMapping(key, n < 0 ? null : n);
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>{fieldOptions()}</SelectContent>
                  </Select>
                  {sample && (
                    <span className="text-[10px] text-foreground-secondary truncate">
                      {language === "id" ? "Contoh: " : "Example: "}{sample}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center">
            <Button size="sm" variant="outline" onClick={() => resetAll(true)} className="justify-center sm:flex-none">
              {s.mutationNewImport}
            </Button>
            <Button
              size="sm"
              onClick={() => void goPreview()}
              disabled={!mappingCompleteOk || hintsLoading}
              className="gap-1.5 justify-center sm:flex-none"
            >
              {hintsLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
              <span>{s.mutationContinue}</span>
            </Button>
          </div>
        </div>
      )}

      {step === "preview" && (
        <div className="flex flex-col gap-3">
          <div className="rounded-xl glass p-4 sm:p-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
              {s.mutationPreviewTitle}
            </h3>
            <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-foreground-secondary">
              <span className="font-medium text-foreground">{account?.name}</span>
              <span>{currency}</span>
              <span className="min-w-0 truncate font-mono">{fileName}</span>
            </p>
            {brokenBalanceCount > 0 && (
              <p className="mt-2 flex items-start gap-1.5 text-[11px] font-semibold text-warning">
                <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
                <span>{s.mutationBalanceWarning}</span>
              </p>
            )}
            {skippedCount > 0 && (
              <p className="mt-1 text-[11px] text-foreground-secondary">
                {skippedCount} {s.mutationSkippedRows}
              </p>
            )}
            {hintsLoading && (
              <p className="mt-2 flex items-center gap-1.5 text-[11px] text-foreground-secondary">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              </p>
            )}

            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[11px] font-semibold text-foreground-secondary">
                  {s.mutationBulkCategory}
                </span>
                <Select value={bulkCategoryId || "__none__"} onValueChange={(v) => setBulkCategoryId(v === "__none__" ? "" : v)}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={s.mutationSelectCategory} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">{s.mutationSelectCategory}</SelectItem>
                    {categories.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name} ({c.type === "income" ? s.mutationKindIncome : s.mutationKindExpense})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <Button
                size="sm"
                variant="outline"
                onClick={applyBulkCategory}
                disabled={!bulkCategoryId}
                className="justify-center sm:flex-none"
              >
                {s.mutationApplyBulk}
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-foreground-secondary">
              <label className="inline-flex items-center gap-2 font-semibold text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={allIncluded}
                  onChange={toggleAllRows}
                  className="h-4 w-4 rounded border-border accent-foreground"
                />
                <span>{language === "id" ? "Pilih semua" : "Select all"}</span>
              </label>
              <span>
                {selectedRows.length}/{rows.length}
              </span>
              <span>
                {s.mutationKindExpense}:{" "}
                <MoneyValue amount={-totals.expense} currency={currency} className="font-semibold text-destructive" />
              </span>
              <span>
                {s.mutationKindIncome}:{" "}
                <MoneyValue amount={totals.income} currency={currency} className="font-semibold text-success" />
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {rows.map((row) => {
              const kindCategories = categories.filter((c) => c.type === row.kind);
              const signedAmount = row.kind === "expense" ? -row.amount : row.amount;
              return (
                <div
                  key={row.rowIndex}
                  className={cn(
                    "flex flex-col gap-2 rounded-xl glass-soft p-3",
                    !row.included && "opacity-55",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={row.included}
                      aria-label={row.descriptionEdited}
                      onClick={() => updateRow(row.rowIndex, { included: !row.included })}
                      className={cn(
                        "mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors cursor-pointer",
                        row.included ? "glass-soft border-primary/20" : "border-border",
                      )}
                    >
                      {row.included && <Check className="w-3 h-3" />}
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-mono text-[11px] text-foreground-secondary">{row.date}</span>
                        <MoneyValue
                          amount={signedAmount}
                          currency={currency}
                          showSign
                          className={cn(
                            "text-xs font-semibold text-right",
                            row.kind === "expense" ? "text-destructive" : "text-success",
                          )}
                        />
                      </div>
                      {(row.flags.includes("already_imported") ||
                        row.flags.includes("duplicate_transaction") ||
                        row.flags.includes("duplicate_transfer") ||
                        row.duplicateInFile ||
                        (row.transferHint && row.kind !== "transfer")) && (
                        <span className="flex flex-wrap gap-1">
                          {row.flags.includes("already_imported") && (
                            <span className="rounded-md celestial-warning-chip px-1.5 py-0.5 text-[10px] font-semibold">
                              {s.mutationFlagAlready}
                            </span>
                          )}
                          {row.flags.includes("duplicate_transaction") && (
                            <span className="rounded-md celestial-warning-chip px-1.5 py-0.5 text-[10px] font-semibold">
                              {s.mutationFlagDuplicateTx}
                            </span>
                          )}
                          {row.flags.includes("duplicate_transfer") && (
                            <span className="rounded-md celestial-warning-chip px-1.5 py-0.5 text-[10px] font-semibold">
                              {s.mutationFlagDuplicateTransfer}
                            </span>
                          )}
                          {row.duplicateInFile && (
                            <span className="rounded-md celestial-warning-chip px-1.5 py-0.5 text-[10px] font-semibold">
                              {s.mutationDuplicateInFile}
                            </span>
                          )}
                          {row.transferHint && row.kind !== "transfer" && (
                            <button
                              type="button"
                              onClick={() => updateRow(row.rowIndex, { kind: "transfer" })}
                              className="inline-flex items-center gap-1 rounded-md celestial-primary-chip px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer"
                            >
                              <ArrowLeftRight className="h-3 w-3" />
                              {s.mutationTransferHint}
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  <textarea
                    className="glass-soft w-full rounded-lg px-2.5 py-2 text-xs text-foreground resize-none"
                    value={row.descriptionEdited}
                    maxLength={500}
                    rows={2}
                    onChange={(e) => updateRow(row.rowIndex, { descriptionEdited: e.target.value })}
                  />

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Select
                      value={row.kind}
                      onValueChange={(v) => {
                        const kind = v as PreviewKind;
                        updateRow(row.rowIndex, {
                          kind,
                          categoryId:
                            kind === "transfer"
                              ? ""
                              : guessCategoryId(kind, row.descriptionEdited, categories) || row.categoryId,
                        });
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="expense">{s.mutationKindExpense}</SelectItem>
                        <SelectItem value="income">{s.mutationKindIncome}</SelectItem>
                        <SelectItem value="transfer">{s.mutationKindTransfer}</SelectItem>
                      </SelectContent>
                    </Select>

                    {row.kind === "transfer" ? (
                      counterpartyAccounts.length > 0 ? (
                        <Select
                          value={row.counterpartyId || "__none__"}
                          onValueChange={(v) =>
                            updateRow(row.rowIndex, { counterpartyId: v === "__none__" ? "" : v })
                          }
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder={s.mutationCounterpartyLabel} />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">{s.mutationCounterpartyLabel}</SelectItem>
                            {counterpartyAccounts.map((a) => (
                              <SelectItem key={a.id} value={a.id}>
                                {a.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="flex items-center text-[11px] text-warning">
                          {s.mutationNoCounterparty}
                        </span>
                      )
                    ) : (
                      <Select
                        value={row.categoryId || "__none__"}
                        onValueChange={(v) =>
                          updateRow(row.rowIndex, { categoryId: v === "__none__" ? "" : v })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder={s.mutationSelectCategory} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">{s.mutationSelectCategory}</SelectItem>
                          {kindCategories.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="sticky bottom-0 z-10 -mx-1 flex flex-col-reverse gap-2 border-t border-border/60 bg-background/95 px-1 py-3 backdrop-blur sm:flex-row sm:items-center">
            <Button size="sm" variant="outline" onClick={() => setStep("mapping")} disabled={importing} className="justify-center sm:flex-none">
              {s.mutationMapTitle}
            </Button>
            <div className="flex flex-col gap-1 sm:ml-auto sm:items-end">
              <Button
                size="sm"
                onClick={() => void runImport()}
                disabled={importing || hintsLoading || selectedRows.length === 0 || hasInvalidSelected}
                className="gap-1.5 justify-center sm:flex-none"
              >
                {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>{importing ? s.mutationImporting : s.mutationImportBtn} ({selectedRows.length})</span>
              </Button>
              {importing && importProgress ? (
                <p className="text-[10px] text-foreground-secondary font-mono">
                  {importProgress.done}/{importProgress.total}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {step === "done" && resultSummary && (
        <div className="flex flex-col gap-3 rounded-xl glass p-4 sm:p-5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {s.mutationDoneTitle}
          </h3>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg glass-soft p-3">
              <p className="text-lg font-extrabold text-success">{resultSummary.created}</p>
              <p className="text-[10px] font-semibold text-foreground-secondary">{s.mutationCreated}</p>
            </div>
            <div className="rounded-lg glass-soft p-3">
              <p className="text-lg font-extrabold text-warning">{resultSummary.skipped}</p>
              <p className="text-[10px] font-semibold text-foreground-secondary">{s.mutationSkipped}</p>
            </div>
            <div className="rounded-lg glass-soft p-3">
              <p className="text-lg font-extrabold text-destructive">{resultSummary.errored}</p>
              <p className="text-[10px] font-semibold text-foreground-secondary">{s.mutationErrors}</p>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            {resultRows
              .filter((r) => r.status !== "created")
              .map((r) => {
                const source = selectedRows[r.index];
                const reason = reasonText(r.reason) || r.message || "";
                const isError = r.status === "error";
                return (
                  <div
                    key={r.index}
                    className={cn(
                      "flex items-start gap-2 rounded-lg border px-2.5 py-2",
                      isError
                        ? "border-destructive/25 bg-destructive/5"
                        : "border-border bg-secondary/30",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-black",
                        isError
                          ? "bg-destructive/15 text-destructive"
                          : "bg-foreground/10 text-foreground-secondary",
                      )}
                    >
                      {isError ? "!" : "â€“"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] font-semibold text-foreground">
                        {source?.date && (
                          <span className="font-mono text-[10px] font-bold text-foreground-secondary">
                            {source.date}
                          </span>
                        )}
                        <span className="min-w-0 break-words">
                          {source?.descriptionEdited ?? `#${r.index + 1}`}
                        </span>
                      </p>
                      {reason && (
                        <p
                          className={cn(
                            "mt-0.5 text-[10.5px] leading-snug",
                            isError ? "font-semibold text-destructive" : "text-foreground-secondary",
                          )}
                        >
                          {reason}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            <Link
              href="/settings"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border px-4 py-2.5 text-xs font-bold text-foreground"
            >
              {s.mutationBack}
            </Link>
            <Button size="sm" onClick={() => resetAll(true)} className="gap-1.5 justify-center sm:flex-none">
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{s.mutationNewImport}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
