"use client";

import React, { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  importBackupData,
  type ImportBackupResult,
} from "@/actions/import-backup";
import {
  validateBackupShape,
  type BackupShape,
} from "@/lib/import/backup-mapping";
import { useLanguage } from "@/lib/i18n/language-context";
import { toast } from "sonner";
import { Check, Loader2, Upload, TriangleAlert, FileJson } from "lucide-react";
import { cn } from "@/lib/utils/cn";

/**
 * Restores a JSON backup produced by the Settings export. v1 policy: only
 * into an empty account, and the user must confirm before anything is
 * written. CSV exports are reports, not restorable backups.
 */
export function ImportDataCard() {
  const { language } = useLanguage();
  const en = language === "en";
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [payload, setPayload] = useState<unknown>(null);
  const [shape, setShape] = useState<BackupShape | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [result, setResult] = useState<ImportBackupResult | null>(null);

  const reset = () => {
    setFileName(null);
    setPayload(null);
    setShape(null);
    setParseError(null);
    setConfirmed(false);
    setResult(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setResult(null);
    setConfirmed(false);
    setFileName(file.name);
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      setPayload(parsed);
      setShape(validateBackupShape(parsed));
      setParseError(null);
    } catch {
      setPayload(null);
      setShape(null);
      setParseError(
        en
          ? "Could not read the file. Pick a JSON backup from Settings → Export."
          : "File tidak bisa dibaca. Pilih backup JSON hasil Ekspor di Settings.",
      );
    }
  };

  const sectionRows = useMemo(() => {
    if (!shape) return [];
    return Object.entries(shape.tables)
      .map(([key, rows]) => ({ key, count: rows?.length ?? 0 }))
      .filter((entry) => entry.count > 0)
      .sort((a, b) => a.key.localeCompare(b.key));
  }, [shape]);

  const canImport =
    !!payload && !!shape?.ok && confirmed && !isImporting && !result?.success;

  const runImport = async () => {
    if (!canImport) return;
    setIsImporting(true);
    try {
      const res = await importBackupData(payload);
      setResult(res);
      if (res.success) {
        toast.success(en ? "Backup imported" : "Backup berhasil diimpor");
      } else if (res.error) {
        toast.error(res.error);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setResult({ error: message });
      toast.error(message);
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-4">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 shrink-0 rounded-lg bg-surface-subtle border border-border text-foreground flex items-center justify-center">
          <Upload className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {en ? "Import Backup Data" : "Impor Data Cadangan"}
          </h3>
          <p className="text-xs text-foreground-secondary leading-relaxed">
            {en
              ? "Restore a JSON backup exported from Settings into an EMPTY account. CSV exports are reports and cannot be imported."
              : "Pulihkan backup JSON hasil ekspor Settings ke akun KOSONG. Export CSV adalah laporan dan tidak bisa diimpor."}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 pt-3.5 border-t border-border">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isImporting}
          className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-[11px] font-bold text-foreground-secondary transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50 cursor-pointer"
        >
          <FileJson className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {fileName ?? (en ? "Choose backup JSON" : "Pilih backup JSON")}
          </span>
        </button>

        {parseError && (
          <p className="flex items-start gap-1.5 text-[11px] text-destructive">
            <TriangleAlert className="w-3.5 h-3.5 shrink-0 mt-px" />
            <span>{parseError}</span>
          </p>
        )}

        {shape && (
          <div className="flex flex-col gap-2 rounded-lg glass-soft p-3 text-[11px]">
            <div className="flex items-center justify-between gap-2 font-bold text-foreground">
              <span>
                {en ? "Backup" : "Backup"} v{shape.formatVersion ?? "?"}
              </span>
              {shape.exportedAt && (
                <span className="font-mono font-normal text-foreground-secondary">
                  {shape.exportedAt.slice(0, 10)}
                </span>
              )}
            </div>
            {sectionRows.length > 0 && (
              <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto overflow-x-hidden overscroll-contain pr-1">
                {sectionRows.map((entry) => (
                  <span
                    key={entry.key}
                    className="rounded-md glass px-1.5 py-0.5 font-mono text-[10px] text-foreground-secondary"
                  >
                    {entry.key} {entry.count}
                  </span>
                ))}
              </div>
            )}
            {shape.errors.map((error) => (
              <p
                key={error}
                className="flex items-start gap-1.5 font-semibold text-destructive"
              >
                <TriangleAlert className="w-3.5 h-3.5 shrink-0 mt-px" />
                <span>{error}</span>
              </p>
            ))}
            {shape.warnings.map((warning) => (
              <p
                key={warning}
                className="flex items-start gap-1.5 text-foreground-secondary"
              >
                <TriangleAlert className="w-3.5 h-3.5 shrink-0 mt-px text-warning" />
                <span>{warning}</span>
              </p>
            ))}
          </div>
        )}

        {shape?.ok && !result?.success && (
          <button
            type="button"
            role="checkbox"
            aria-checked={confirmed}
            onClick={() => setConfirmed((v) => !v)}
            disabled={isImporting}
            className="flex items-start gap-2 px-1 py-1 text-left text-[11px] text-foreground cursor-pointer"
          >
            <span
              className={cn(
                "mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                confirmed
                  ? "gloss-strong border-primary/20"
                  : "border-border",
              )}
            >
              {confirmed && <Check className="w-3 h-3" />}
            </span>
            <span>
              {en
                ? "I understand this writes into the current account and can only run once on an empty account."
                : "Saya paham ini menulis ke akun saat ini dan hanya bisa dijalankan sekali di akun kosong."}
            </span>
          </button>
        )}

        {payload !== null && !result?.success && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            <Button
              size="sm"
              variant="outline"
              onClick={reset}
              disabled={isImporting}
              className="justify-center sm:flex-none"
            >
              {en ? "Cancel" : "Batal"}
            </Button>
            <Button
              size="sm"
              onClick={() => void runImport()}
              disabled={!canImport}
              className="gap-1.5 justify-center sm:flex-none"
            >
              {isImporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{en ? "Import" : "Impor"}</span>
            </Button>
          </div>
        )}

        {result?.error && (
          <p className="flex items-start gap-1.5 text-[11px] font-semibold text-destructive">
            <TriangleAlert className="w-3.5 h-3.5 shrink-0 mt-px" />
            <span>{result.error}</span>
          </p>
        )}

        {result?.success && (
          <div className="flex flex-col gap-1.5 rounded-lg glass-soft p-3 text-[11px]">
            <p className="flex items-center gap-1.5 font-bold text-success">
              <Check className="w-3.5 h-3.5" />
              {en ? "Backup imported" : "Backup berhasil diimpor"}
            </p>
            <div className="flex flex-wrap gap-1">
              {Object.entries(result.imported ?? {})
                .filter(([, count]) => count > 0)
                .map(([table, count]) => (
                  <span
                    key={table}
                    className="rounded-md glass px-1.5 py-0.5 font-mono text-[10px] text-foreground-secondary"
                  >
                    {table} {count}
                  </span>
                ))}
            </div>
            {(result.warnings ?? []).map((warning) => (
              <p key={warning} className="text-foreground-secondary">
                {warning}
              </p>
            ))}
            <Button
              size="sm"
              variant="outline"
              onClick={reset}
              className="mt-1 self-start"
            >
              {en ? "Done" : "Selesai"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
