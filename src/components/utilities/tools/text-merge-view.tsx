"use client";

import { useState } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  Replace,
  Search,
} from "lucide-react";
import {
  applyTextMerge,
  previewTextMerge,
  type TextMergeCandidate,
  type TextMergeSelectionInput,
} from "@/actions/text-merge";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Mascot } from "@/components/ui/mascot";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { FieldLabel, useUtilityMoney } from "@/components/utilities/tool-ui";
import { cn } from "@/lib/utils/cn";
import { instantToDateStringInTimeZone } from "@/lib/utils/date";
import { normalizeMergePhrase, type TextMergeHit } from "@/lib/utils/text-merge";

/**
 * "Satukan Nama Item" — unify one old name form into the canonical name the
 * user uses now.
 *
 * Preview model is group-per-transaction (VS Code search style): the
 * transaction header is a plain label with no action of its own, and each
 * change line under it carries its own checkbox — checked means the change
 * applies, unchecked excludes exactly that line (dimmed in place, freely
 * re-checkable). There are no other per-row actions and no scope picker —
 * description and item hits are always both considered, labeled by the line
 * they appear on.
 */

interface AppliedMapping {
  oldText: string;
  newText: string;
  mode: "exact" | "fuzzy";
  threshold: number;
}

interface PreviewState {
  candidates: TextMergeCandidate[];
  scanned: number;
  truncated: boolean;
}

function hitKey(hit: TextMergeHit): string {
  return hit.kind === "description" ? "description" : `item:${hit.itemIndex ?? -1}`;
}

/** Bulk-select checkbox, mirroring the transaction card pattern. */
function MergeCheckbox({
  checked,
  onToggle,
  ariaLabel,
}: {
  checked: boolean;
  onToggle: () => void;
  ariaLabel: string;
}) {
  return (
    <span
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      tabIndex={0}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onToggle();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          onToggle();
        }
      }}
      className={cn(
        "flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center -ml-2.5 -my-2 rounded-lg border transition-colors",
        checked ? "gloss-strong border-primary/20" : "border-border glass-soft text-transparent",
      )}
    >
      <Check className="h-5 w-5" strokeWidth={3.5} />
    </span>
  );
}

export function TextMergeView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const dateLocale = language === "id" ? idLocale : enUS;

  const [oldText, setOldText] = useState("");
  const [newText, setNewText] = useState("");
  const [mode, setMode] = useState<"exact" | "fuzzy">("exact");
  const [thresholdPct, setThresholdPct] = useState(80);

  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [appliedMapping, setAppliedMapping] = useState<AppliedMapping | null>(null);
  const [excludedHitKeys, setExcludedHitKeys] = useState<Record<string, string[]>>({});
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ updated: number; skipped: number } | null>(null);

  const mappingIsValid =
    oldText.trim().length >= 2 &&
    newText.trim().length > 0 &&
    normalizeMergePhrase(oldText) !== normalizeMergePhrase(newText);

  const formatTxDate = (iso: string): string => {
    const dateKey = instantToDateStringInTimeZone(iso, timeZone);
    const parsed = parseISO(dateKey);
    return Number.isNaN(parsed.getTime())
      ? dateKey
      : format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  const candidates = preview?.candidates ?? [];
  const isHitExcluded = (id: string, key: string) =>
    (excludedHitKeys[id] ?? []).includes(key);

  // Checkbox model: every change line starts checked. Unchecking a line
  // excludes exactly that hit — it stays visible, dimmed, in place, and can
  // be re-checked. `includedRows` (used for apply + counts) keeps only
  // transactions that still have at least one checked hit.
  const includedRows = candidates
    .map((candidate) => ({
      candidate,
      checkedHits: candidate.hits.filter((hit) => !isHitExcluded(candidate.id, hitKey(hit))),
    }))
    .filter((row) => row.checkedHits.length > 0);

  const toggleHit = (txId: string, key: string) => {
    setExcludedHitKeys((current) => {
      const keys = current[txId] ?? [];
      return {
        ...current,
        [txId]: keys.includes(key)
          ? keys.filter((k) => k !== key)
          : [...keys, key],
      };
    });
  };

  const handlePreview = async () => {
    if (loading) return;
    if (!mappingIsValid) {
      setError(t.utilities.textMergeErrorInvalid);
      return;
    }
    const mapping: AppliedMapping = {
      oldText: oldText.trim(),
      newText: newText.trim(),
      mode,
      threshold: thresholdPct / 100,
    };
    setError(null);
    setDone(null);
    setConfirming(false);
    setExcludedHitKeys({});
    // A new preview resets the exclusions, so the previous preview and its
    // Apply button must go too: applying them now would apply the old
    // mapping with the reset exclusions.
    setPreview(null);
    setAppliedMapping(null);
    setLoading(true);
    try {
      const result = await previewTextMerge(
        mapping.oldText,
        mapping.newText,
        {
          description: true,
          items: true,
        },
        { mode: mapping.mode, threshold: mapping.threshold },
      );
      if ("error" in result) {
        setError(result.error);
        setPreview(null);
        setAppliedMapping(null);
        return;
      }
      setPreview(result);
      setAppliedMapping(mapping);
      if (mapping.mode === "fuzzy") {
        // Uncertain fuzzy hits (<90% similarity) start excluded; the user
        // can re-check individual lines after reviewing the score badge.
        const initialExcluded: Record<string, string[]> = {};
        for (const candidate of result.candidates) {
          const keys = candidate.hits
            .filter((hit) => hit.score != null && hit.score < 0.9)
            .map(hitKey);
          if (keys.length > 0) initialExcluded[candidate.id] = keys;
        }
        setExcludedHitKeys(initialExcluded);
      }
    } catch {
      setError(t.utilities.toolLoadFailed);
      setPreview(null);
      setAppliedMapping(null);
    } finally {
      setLoading(false);
    }
  };

  const buildSelections = (): TextMergeSelectionInput[] =>
    includedRows.map((row) => ({
      id: row.candidate.id,
      description: row.checkedHits.some((hit) => hit.kind === "description"),
      itemIndexes: row.checkedHits
        .filter((hit) => hit.kind === "item" && hit.itemIndex != null)
        .map((hit) => hit.itemIndex as number),
    }));

  const handleApply = async () => {
    if (applying || loading || !appliedMapping) return;
    setApplying(true);
    setError(null);
    try {
      const result = await applyTextMerge(
        appliedMapping.oldText,
        appliedMapping.newText,
        buildSelections(),
        {
          mode: appliedMapping.mode,
          threshold: appliedMapping.threshold,
        },
      );
      if ("error" in result) {
        setError(result.error);
        setConfirming(false);
        return;
      }
      setDone({ updated: result.updated, skipped: result.skipped });
      setPreview(null);
      setAppliedMapping(null);
      setExcludedHitKeys({});
      setConfirming(false);
    } catch {
      setError(t.utilities.toolLoadFailed);
      setConfirming(false);
    } finally {
      setApplying(false);
    }
  };

  const rowTitle = (candidate: TextMergeCandidate): string =>
    candidate.hits.find((hit) => hit.kind === "description")?.before ||
    candidate.hits[0]?.before ||
    candidate.categoryName ||
    "—";

  const renderHitLine = (candidate: TextMergeCandidate, hit: TextMergeHit) => {
    const excluded = isHitExcluded(candidate.id, hitKey(hit));
    return (
      <div
        key={hitKey(hit)}
        className={cn("flex items-start gap-2.5 py-1", excluded && "opacity-50")}
      >
        <MergeCheckbox
          checked={!excluded}
          onToggle={() => toggleHit(candidate.id, hitKey(hit))}
          ariaLabel={hit.before}
        />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-[11px] leading-relaxed">
          <span className="shrink-0 font-bold uppercase tracking-wider text-foreground-secondary">
            {hit.kind === "description"
              ? t.utilities.textMergeHitDescription
              : t.utilities.textMergeHitItem}
          </span>
          {hit.score != null ? (
            <span
              className={cn(
                "shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-bold tnum",
                hit.score >= 0.9
                  ? "border-success/20 bg-success-muted text-success"
                  : "border-warning/20 bg-warning-muted text-warning",
              )}
            >
              {Math.round(hit.score * 100)}%
            </span>
          ) : null}
          <span className="min-w-0 break-words text-foreground-secondary">{hit.before}</span>
          <ArrowRight className="h-3 w-3 shrink-0 text-primary" />
          <span
            className={cn(
              "min-w-0 break-words font-bold text-foreground",
              excluded && "line-through",
            )}
          >
            {hit.after}
          </span>
        </span>
      </div>
    );
  };

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col">
      <div className="rounded-2xl bg-surface border border-border flex flex-col overflow-hidden">
        <div className="px-4 py-4 flex items-center gap-3 min-w-0">
          <Link
            href="/utilities"
            aria-label={t.utilities.backToUtilities}
            title={t.utilities.backToUtilities}
            className="w-9 h-9 rounded-full bg-surface-subtle text-foreground-secondary hover:text-foreground cursor-pointer shrink-0 inline-flex items-center justify-center"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="flex-1 min-w-0">
            <h1 className="text-base font-bold tracking-tight text-foreground break-words">
              {t.utilities.textMergeTitle}
            </h1>
            <p className="text-[11px] text-foreground-secondary break-words">
              {appliedMapping
                ? `${appliedMapping.oldText} → ${appliedMapping.newText}`
                : t.utilities.textMergeDesc}
            </p>
          </div>
        </div>

        <div className="px-4 py-4 flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label={t.utilities.textMergeOldLabel}
              value={oldText}
              onChange={(event) => setOldText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") handlePreview();
              }}
              placeholder={t.utilities.textMergeOldPlaceholder}
              leftIcon={<Search className="h-4 w-4" />}
              disabled={loading}
            />
            <Input
              label={t.utilities.textMergeNewLabel}
              value={newText}
              onChange={(event) => setNewText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") handlePreview();
              }}
              placeholder={t.utilities.textMergeNewPlaceholder}
              leftIcon={<Replace className="h-4 w-4" />}
              disabled={loading}
            />
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5 min-w-0 sm:max-w-xs">
              <FieldLabel info={t.utilities.textMergeModeInfo}>
                {t.utilities.textMergeModeLabel}
              </FieldLabel>
              <SegmentedSwitch
                ariaLabel={t.utilities.textMergeModeLabel}
                layout="grid"
                gridColumnsClassName="grid-cols-2"
                containerClassName="glass-soft rounded-xl w-full"
                buttonClassName="px-2 py-2 min-h-11 whitespace-normal break-words text-center text-[11px] leading-tight"
                value={mode}
                onChange={(value) => setMode(value as "exact" | "fuzzy")}
                options={[
                  { label: t.utilities.textMergeModeExact, value: "exact" },
                  { label: t.utilities.textMergeModeFuzzy, value: "fuzzy" },
                ]}
              />
            </div>
            {mode === "fuzzy" ? (
              <div className="flex flex-col gap-1.5 min-w-0 sm:max-w-xs">
                <FieldLabel info={t.utilities.textMergeFuzzyThresholdInfo}>
                  {t.utilities.textMergeFuzzyThresholdLabel}{" "}
                  <span className="tnum">{thresholdPct}%</span>
                </FieldLabel>
                <Slider
                  min={60}
                  max={90}
                  step={5}
                  value={[thresholdPct]}
                  onValueChange={([next]) =>
                    setThresholdPct(next ?? 80)
                  }
                  aria-label={t.utilities.textMergeFuzzyThresholdLabel}
                  className="w-full"
                />
                <div className="flex items-center justify-between text-[11px] text-foreground-secondary">
                  <span>60%</span>
                  <span>90%</span>
                </div>
              </div>
            ) : null}
          </div>

          <Button
            type="button"
            onClick={handlePreview}
            isLoading={loading}
            disabled={loading}
            className="w-full sm:w-auto"
          >
            <Eye className="h-4 w-4" />
            {loading ? t.utilities.analyzing : t.utilities.textMergePreviewButton}
          </Button>

          {error ? (
            <p className="text-[11px] font-semibold text-destructive" aria-live="polite">
              {error}
            </p>
          ) : null}
          {done ? (
            <p
              className="flex items-center gap-2 text-sm font-bold text-success"
              aria-live="polite"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {t.utilities.textMergeSuccessDone
                .replace("{updated}", String(done.updated))
                .replace("{skipped}", String(done.skipped))}
            </p>
          ) : null}
        </div>

        {loading && preview === null ? (
          <div className="px-4 py-3 flex flex-col" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Skeleton className="h-3 w-36 max-w-[50vw] rounded-full" />
                    <Skeleton className="h-3 w-24 max-w-[35vw] rounded-full" />
                    <Skeleton className="h-2.5 w-28 max-w-[45vw] rounded-full" />
                  </div>
                  <Skeleton className="h-4 w-20 shrink-0 rounded-full" />
                </div>
                <div className="mt-2 flex items-start gap-2.5 pl-4 py-1">
                  <Skeleton className="-ml-2.5 -my-2 h-11 w-11 shrink-0 rounded-md" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Skeleton className="h-3 w-44 max-w-full rounded-full" />
                    <Skeleton className="h-3 w-28 max-w-full rounded-full" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : preview !== null && appliedMapping ? (
          <>
            {candidates.length === 0 ? (
              <div className="px-4 py-10 flex flex-col items-center justify-center gap-3 text-center min-w-0 sm:flex-row sm:text-left">
                <Mascot mood="shrug" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
                <p className="min-w-0 max-w-full break-words text-sm text-foreground-secondary">
                  {t.utilities.textMergeNoCandidates}
                </p>
              </div>
            ) : (
              <div className="px-4 py-3 flex flex-col">
                {candidates.map((candidate) => {
                  const checkedCount = candidate.hits.filter(
                    (hit) => !isHitExcluded(candidate.id, hitKey(hit)),
                  ).length;
                  return (
                    <div
                      key={candidate.id}
                      className={cn("py-2.5", checkedCount === 0 && "opacity-50")}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <Link
                            href={`/transactions/${candidate.id}`}
                            onClick={(event) => event.stopPropagation()}
                            className="block line-clamp-2 break-words text-xs font-bold text-foreground hover:text-primary"
                          >
                            {rowTitle(candidate)}
                          </Link>
                          <div className="flex flex-wrap gap-x-2 text-[10px] font-mono text-foreground-secondary">
                            <span>{formatTxDate(candidate.transactionDate)}</span>
                            {candidate.categoryName ? (
                              <span className="min-w-0 break-words">{candidate.categoryName}</span>
                            ) : null}
                            {candidate.hits.length > 1 ? (
                              <span>
                                {t.utilities.textMergeChangesCount.replace(
                                  "{count}",
                                  String(candidate.hits.length),
                                )}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="shrink-0 whitespace-nowrap font-mono text-xs font-bold tnum text-foreground">
                            {candidate.type === "income" ? "+" : "-"}
                            {formatMoney(candidate.amount, candidate.currency)}
                          </span>
                        </span>
                      </div>

                      <div className="mt-2 pl-4 flex flex-col gap-1.5">
                        {candidate.hits.map((hit) => renderHitLine(candidate, hit))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="border-t border-border px-4 py-4 flex flex-col gap-3">
              {confirming ? (
                <>
                  <p className="text-sm text-foreground">
                    <span className="font-bold">{t.utilities.textMergeConfirmTitle}</span>{" "}
                    <span className="text-foreground-secondary">
                      {t.utilities.textMergeConfirmDesc.replace(
                        "{count}",
                        String(includedRows.length),
                      )
                        .replace("{old}", appliedMapping.oldText)
                        .replace("{new}", appliedMapping.newText)}
                    </span>
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirming(false)}
                      disabled={applying}
                      className="flex-1 sm:flex-none"
                    >
                      {t.utilities.textMergeCancel}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleApply}
                      isLoading={applying}
                      disabled={applying || includedRows.length === 0}
                      className="flex-1 sm:flex-none"
                    >
                      {t.utilities.textMergeApplyButton}
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <p className="text-[11px] text-foreground-secondary" aria-live="polite">
                    {t.utilities.textMergeSelectedSummary.replace(
                      "{count}",
                      String(includedRows.length),
                    )}
                  </p>
                  <Button
                    type="button"
                    onClick={() => setConfirming(true)}
                    disabled={includedRows.length === 0}
                    className="w-full sm:w-auto"
                  >
                    {t.utilities.textMergeApplyButton}
                  </Button>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
