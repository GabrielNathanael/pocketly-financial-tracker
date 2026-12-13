"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleX,
  Loader2,
  Lock,
  Pencil,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCurrency } from "@/lib/utils/currency";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { cn } from "@/lib/utils/cn";
import type { Account, Category } from "@/types/database";
import type {
  BulkDraftItem,
  TextParseMarks,
} from "@/lib/text-transaction/types";
import type { TextParseField } from "./quick-add-text-parse-hook";

export interface BulkSaveSummary {
  created: number;
  failed: number;
}

interface QuickAddBulkReviewViewProps {
  drafts: BulkDraftItem[];
  accounts: Account[];
  categories: Category[];
  isSaving: boolean;
  highlightedId?: string | null;
  saveSummary?: BulkSaveSummary | null;
  onDelete: (item: BulkDraftItem) => void;
  onEdit: (item: BulkDraftItem) => void;
  onRetry: (item: BulkDraftItem) => void;
  onMarkPress: (item: BulkDraftItem, field: TextParseField) => void;
  onSaveAll: () => void;
}

type Qa = ReturnType<typeof useLanguage>["t"]["quickAdd"];
type Lang = ReturnType<typeof useLanguage>["language"];

function isReadyDraft(d: BulkDraftItem): boolean {
  return (
    !d.blocked &&
    d.data.amount > 0 &&
    !!d.data.accountId &&
    !!d.data.categoryId
  );
}

function needsCheckDraft(d: BulkDraftItem): boolean {
  if (d.blocked || d.saveError) return true;
  if (Object.values(d.marks).some((m) => m?.kind === "warning")) return true;
  return !isReadyDraft(d);
}

function formatDraftDate(iso: string, language: Lang): string {
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(language === "id" ? "id-ID" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function reasonForMark(qa: Qa, code: string): string {
  switch (code) {
    case "amountCurrency":
      return qa.textParseMarkAmountCurrency;
    case "amountMissing":
      return qa.textParseMarkAmountMissing;
    case "accountUnmatched":
      return qa.textParseMarkAccountUnmatched;
    case "accountAmbiguous":
      return qa.textParseMarkAccountAmbiguous;
    case "accountSwitched":
      return qa.textParseMarkAccountSwitched;
    default:
      return qa.textParseMarkCategoryGuessed;
  }
}

function initialDeckIndex(
  drafts: BulkDraftItem[],
  highlightedId?: string | null,
): number {
  if (highlightedId) {
    const highlighted = drafts.findIndex((d) => d.id === highlightedId);
    if (highlighted >= 0) return highlighted;
  }
  const failed = drafts.findIndex((d) => d.saveError);
  if (failed >= 0) return failed;
  const flagged = drafts.findIndex((d) => needsCheckDraft(d));
  if (flagged >= 0) return flagged;
  return 0;
}

interface DraftCardProps {
  item: BulkDraftItem;
  account?: Account;
  accounts?: Account[];
  category?: Category;
  language: Lang;
  qa: Qa;
  isSaving: boolean;
  highlighted: boolean;
  money: (value: number, currency: string) => string;
  onDelete: (item: BulkDraftItem) => void;
  onEdit: (item: BulkDraftItem) => void;
  onRetry: (item: BulkDraftItem) => void;
  onMarkPress: (item: BulkDraftItem, field: TextParseField) => void;
}

/**
 * Satu card draft fokus yang selalu menampilkan detail lengkapnya
 * (rincian, memo, tag, meta) tanpa membuka form. Ubah yang eksplisit
 * berupa icon-only di kanan bawah baru masuk form edit.
 */
function DraftCard({
  item,
  account,
  accounts,
  category,
  language,
  qa,
  isSaving,
  highlighted,
  money,
  onDelete,
  onEdit,
  onRetry,
  onMarkPress,
}: DraftCardProps) {
  const [itemsExpanded, setItemsExpanded] = useState(false);
  const currency = account?.currency ?? "IDR";
  const marks = item.marks;
  const warningFields = (
    Object.entries(marks) as Array<
      [TextParseField, TextParseMarks[TextParseField]]
    >
  ).filter(([, m]) => m?.kind === "warning");
  const guessFields = (
    Object.entries(marks) as Array<
      [TextParseField, TextParseMarks[TextParseField]]
    >
  ).filter(([, m]) => m?.kind === "guess");
  const hasWarning = warningFields.length > 0;
  const amountLabel = `${item.data.type === "expense" ? "−" : "+"}${money(item.data.amount || 0, currency)}`;

  const itemRows = item.data.items
    .filter((it) => it.name.trim() && parseFloat(it.price) > 0)
    .map((it) => {
      const qty = parseFloat(it.quantity || "1") || 1;
      const price = parseFloat(it.price) || 0;
      const subtotal = it.subtotal ? parseFloat(it.subtotal) : qty * price;
      return {
        name: it.name,
        quantity: it.quantity || "1",
        unit: price,
        amount: subtotal,
      };
    });
  const itemTotal = itemRows.reduce((sum, it) => sum + it.amount, 0);
  const visibleItems = itemsExpanded ? itemRows : itemRows.slice(0, 5);

  const statusText = item.blocked
    ? qa.bulkBlockedHint
    : item.saveError
      ? item.saveError
      : warningFields.length > 0
        ? reasonForMark(qa, warningFields[0][1]?.code ?? "")
        : guessFields.length > 0
          ? reasonForMark(qa, guessFields[0][1]?.code ?? "")
          : null;

  const metaRow = (
    label: string,
    value: React.ReactNode,
    valueClassName?: string,
  ) => (
    <div className="flex items-baseline justify-between gap-3">
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
        {label}
      </span>
      <span
        className={cn(
          "min-w-0 truncate text-right text-xs font-bold text-foreground",
          valueClassName,
        )}
      >
        {value}
      </span>
    </div>
  );

  return (
    <article
      data-draft-id={item.id}
      className={cn(
        "relative overflow-hidden rounded-2xl glass p-4 flex flex-col gap-2.5",
        item.blocked && "opacity-60",
        highlighted && "ring-2 ring-info/40 !border-info/40",
      )}
    >
      {(hasWarning || item.saveError) && (
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-y-0 left-0 w-[3px]",
            item.saveError ? "bg-destructive" : "bg-warning",
          )}
        />
      )}

      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
            hasWarning && !item.saveError
              ? "border border-dashed border-warning/70 bg-warning/10 text-warning"
              : "glass-soft text-foreground",
          )}
        >
          {hasWarning && !item.saveError ? (
            <TriangleAlert className="w-4 h-4" />
          ) : (
            <DynamicIcon name={category?.icon || "Tag"} className="w-4 h-4" />
          )}
        </span>

        <div className="flex-1 min-w-0">
          <p className="truncate text-sm font-bold text-foreground sm:text-base">
            {category
              ? formatCategoryName(category.name, language)
              : item.data.type === "expense"
                ? qa.expense
                : qa.income}
          </p>
          <p className="truncate text-[11px] text-foreground-secondary">
            {item.data.description || ""}
          </p>
        </div>

        <span
          className={cn(
            "shrink-0 font-mono text-xl font-bold tracking-tight tabular-nums sm:text-2xl",
            item.data.type === "income"
              ? "text-success"
              : "text-foreground",
            marks.amount?.kind === "warning" && "text-warning",
          )}
        >
          {amountLabel}
          {marks.amount?.kind === "warning" ? " ?" : ""}
        </span>
      </div>

      {statusText && (
        <button
          type="button"
          disabled={isSaving}
          onClick={() =>
            warningFields.length > 0
              ? onMarkPress(item, warningFields[0][0])
              : undefined
          }
          className="flex items-start gap-1.5 rounded-lg glass-soft px-2.5 py-1.5 text-left text-[11px] leading-tight text-foreground cursor-pointer transition-opacity hover:opacity-75 disabled:opacity-50"
        >
          {item.blocked ? (
            <Lock className="w-3.5 h-3.5 shrink-0 mt-px text-foreground-secondary" />
          ) : item.saveError ? (
            <CircleX className="w-3.5 h-3.5 shrink-0 mt-px text-destructive" />
          ) : warningFields.length > 0 ? (
            <TriangleAlert className="w-3.5 h-3.5 shrink-0 mt-px text-warning" />
          ) : (
            <CircleAlert className="w-3.5 h-3.5 shrink-0 mt-px text-info" />
          )}
          <span className="flex-1 min-w-0 line-clamp-2">{statusText}</span>
        </button>
      )}

      <div className="flex flex-col gap-1.5">
        {item.data.payments && item.data.payments.length > 1 ? (
          <>
            {item.data.payments.map((leg, legIndex) => {
              const legAccount =
                accounts?.find((a) => a.id === leg.accountId) ??
                (legIndex === 0 ? account : undefined);
              return metaRow(
                legIndex === 0 ? qa.splitPaymentLabel : "",
                <span className="inline-flex items-center gap-1">
                  <span className="truncate">
                    {legAccount?.name ?? qa.account}
                  </span>
                  <span className="shrink-0 font-mono tabular-nums">
                    {money(leg.amount, legAccount?.currency ?? currency)}
                  </span>
                  {legIndex === 0 && marks.account?.kind === "guess" && (
                    <CircleAlert className="w-3 h-3 shrink-0 text-info" />
                  )}
                </span>,
              );
            })}
            <span className="sr-only">
              {qa.splitPaymentAccountsCount.replace(
                "{n}",
                String(item.data.payments.length),
              )}
            </span>
          </>
        ) : (
          metaRow(
            qa.account,
            account ? (
              <span className="inline-flex items-center gap-1">
                {account.name}
                {marks.account?.kind === "guess" && (
                  <CircleAlert className="w-3 h-3 shrink-0 text-info" />
                )}
              </span>
            ) : (
              `${qa.account}?`
            ),
          )
        )}
        {metaRow(qa.bulkDateLabel, formatDraftDate(item.data.date, language))}
        {metaRow(
          qa.bulkSourceLabel,
          item.source === "ai" ? qa.bulkSourceAi : qa.bulkSourceManual,
        )}
        {marks.category?.kind === "guess" && category && (
          <div className="flex items-center justify-end gap-1 text-[11px] text-foreground-secondary">
            <CircleAlert className="w-3 h-3 shrink-0 text-info" />
            {qa.textParseMarkCategoryGuessed}
          </div>
        )}
      </div>

      {itemRows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {qa.items}
          </span>
          {visibleItems.map((it, i) => (
            <div
              key={`${it.name}-${i}`}
              className="glass-soft flex items-center justify-between gap-2 p-2 rounded text-xs"
            >
              <div className="flex flex-col min-w-0">
                <span className="text-foreground font-medium truncate">
                  {it.name}
                </span>
                <span className="text-[11px] text-foreground-secondary font-mono">
                  {it.quantity} × {money(it.unit, currency)}
                </span>
              </div>
              <span className="shrink-0 font-mono font-semibold text-foreground">
                {money(it.amount, currency)}
              </span>
            </div>
          ))}
          {itemRows.length > 5 && (
            <button
              type="button"
              onClick={() => setItemsExpanded((v) => !v)}
              aria-expanded={itemsExpanded}
              className="self-start text-[11px] font-bold text-primary cursor-pointer transition-opacity hover:opacity-75"
            >
              {itemsExpanded
                ? qa.bulkShowLessItems
                : qa.bulkMoreItems.replace(
                    "{n}",
                    String(itemRows.length - 5),
                  )}
            </button>
          )}
          <div className="flex flex-col gap-1 pt-1 border-t border-border text-[11px] font-mono">
            <div className="flex items-center justify-between">
              <span className="text-foreground-secondary">
                {qa.receiptTotalLabel}
              </span>
              <span className="font-semibold text-foreground">
                {money(itemTotal, currency)}
              </span>
            </div>
          </div>
        </div>
      )}

      {item.data.memo.trim() && (
        <div className="flex flex-col gap-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {qa.memo}
          </span>
          <p className="glass-soft rounded-lg p-2.5 text-xs text-foreground whitespace-pre-wrap">
            {item.data.memo}
          </p>
        </div>
      )}

      {item.data.tags.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            Tag
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {item.data.tags.map((tag) => (
              <span
                key={tag}
                className="glass-soft text-[9px] font-bold px-1.5 py-0.5 rounded-md text-primary"
              >
                #{tag}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border pt-2.5">
        <button
          type="button"
          disabled={isSaving}
          onClick={() => onDelete(item)}
          aria-label={qa.bulkDeleteDraft}
          title={qa.bulkDeleteDraft}
          className="glass-soft flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-destructive transition-opacity hover:opacity-75 disabled:opacity-50 cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
        </button>

        <span className="flex-1" />

        {item.saveError && (
          <button
            type="button"
            disabled={isSaving}
            onClick={() => onRetry(item)}
            aria-label={qa.bulkRetry}
            title={qa.bulkRetry}
            className="glass-soft flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-destructive/40 text-destructive transition-opacity hover:opacity-75 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          disabled={isSaving}
          aria-disabled={item.blocked ? true : undefined}
          aria-label={
            hasWarning ? qa.bulkFixAction : qa.bulkEditAction
          }
          title={hasWarning ? qa.bulkFixAction : qa.bulkEditAction}
          onClick={() =>
            item.blocked ? onMarkPress(item, "amount") : onEdit(item)
          }
          className={cn(
            "gloss-strong flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-primary/20 shadow-2xs transition-all hover:brightness-105 disabled:opacity-50 cursor-pointer",
            item.blocked && "opacity-40",
            hasWarning &&
              !item.blocked &&
              "ring-2 ring-warning/50 border-warning/60",
          )}
        >
          <Pencil className="w-[18px] h-[18px]" />
        </button>
      </div>
    </article>
  );
}

/**
 * Antrean bulk sebagai deck satu-per-satu: satu draft fokus dalam satu
 * waktu dengan detail lengkapnya terlihat di card itu. Ubah yang
 * eksplisit baru masuk form; semua draft ikut disimpan kecuali dihapus.
 */
export function QuickAddBulkReviewView({
  drafts,
  accounts,
  categories,
  isSaving,
  highlightedId,
  saveSummary,
  onDelete,
  onEdit,
  onRetry,
  onMarkPress,
  onSaveAll,
}: QuickAddBulkReviewViewProps) {
  const { language, t } = useLanguage();
  const qa = t.quickAdd;
  const isPrivate = usePrivacyMode();
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [index, setIndex] = useState(() =>
    initialDeckIndex(drafts, highlightedId),
  );
  const [deckHeight, setDeckHeight] = useState<number | undefined>(undefined);
  const [reducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const stackRef = useRef<HTMLDivElement | null>(null);
  const activeCardRef = useRef<HTMLDivElement | null>(null);
  const prevCardRef = useRef<HTMLDivElement | null>(null);
  const nextCardRef = useRef<HTMLDivElement | null>(null);
  const widthRef = useRef(360);
  const dragDeltaRef = useRef(0);
  const startXRef = useRef<number | null>(null);
  const lastPointRef = useRef<{ x: number; t: number } | null>(null);
  const velocityRef = useRef(0);
  const capturedRef = useRef(false);
  const animatingRef = useRef(false);
  const animTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastHighlightRef = useRef<string | null>(null);

  const readyDrafts = drafts.filter(isReadyDraft);
  const needsCheckCount = drafts.filter(needsCheckDraft).length;
  const money = (value: number, currency: string) =>
    maskCurrency(formatCurrency(value, currency), isPrivate);

  useEffect(() => {
    if (!highlightedId || highlightedId === lastHighlightRef.current) return;
    lastHighlightRef.current = highlightedId;
    const found = drafts.findIndex((d) => d.id === highlightedId);
    if (found < 0) return;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      if (!cancelled) setIndex(found);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [highlightedId, drafts]);

  const safeIndex =
    drafts.length === 0 ? 0 : Math.min(Math.max(index, 0), drafts.length - 1);
  const active = drafts[safeIndex];
  const prevDraft = safeIndex > 0 ? drafts[safeIndex - 1] : undefined;
  const nextDraft =
    safeIndex < drafts.length - 1 ? drafts[safeIndex + 1] : undefined;

  // Tinggi container mengikuti card aktif saja (tetangga absolute, tidak
  // ikut menentukan tinggi). Perubahan tinggi antar draft dianimasikan
  // lewat transisi height di wrapper, bukan lompat mendadak.
  useLayoutEffect(() => {
    const h = activeCardRef.current?.offsetHeight;
    if (h) {
      setDeckHeight((prev) => (prev === h ? prev : h));
    }
  }, [active?.id, drafts]);

  const prefersReducedMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Pindah draft: card aktif keluar searah geseran sementara card tetangga
  // yang selama drag sudah terlihat masuk ke posisi nol — tanpa snap balik,
  // tanpa re-render per gerakan pointer (transform ditulis langsung ke DOM).
  const animateToIndex = (next: number, dir: "next" | "prev") => {
    if (drafts.length === 0 || animatingRef.current) return;
    const target = Math.min(Math.max(next, 0), drafts.length - 1);
    if (target === safeIndex) return;
    if (prefersReducedMotion()) {
      setIndex(target);
      return;
    }
    const w = widthRef.current || stackRef.current?.clientWidth || 360;
    const transition =
      "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)";
    const activeEl = activeCardRef.current;
    const neighborEl =
      dir === "next" ? nextCardRef.current : prevCardRef.current;
    animatingRef.current = true;
    if (activeEl) {
      activeEl.style.transition = transition;
      activeEl.style.transform = `translateX(${dir === "next" ? -w : w}px) rotate(${dir === "next" ? -1 : 1}deg) scale(0.97)`;
      activeEl.style.opacity = "0.6";
    }
    if (neighborEl) {
      neighborEl.style.transition = transition;
      neighborEl.style.transform = "translateX(0px) scale(1)";
      neighborEl.style.opacity = "1";
    }
    animTimeoutRef.current = setTimeout(() => {
      setIndex(target);
      animatingRef.current = false;
    }, 200);
  };

  const springBack = () => {
    const transition =
      "transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms cubic-bezier(0.22, 1, 0.36, 1)";
    const delta = dragDeltaRef.current;
    dragDeltaRef.current = 0;
    const activeEl = activeCardRef.current;
    if (activeEl) {
      activeEl.style.transition = transition;
      activeEl.style.transform = "";
      activeEl.style.opacity = "";
    }
    const neighborEl =
      delta < 0
        ? nextCardRef.current
        : delta > 0
          ? prevCardRef.current
          : null;
    if (neighborEl) {
      neighborEl.style.transition = transition;
      neighborEl.style.transform =
        delta < 0
          ? "translateX(100%) scale(0.97)"
          : "translateX(-100%) scale(0.97)";
      neighborEl.style.opacity = "0.75";
    }
  };

  useEffect(
    () => () => {
      if (animTimeoutRef.current) clearTimeout(animTimeoutRef.current);
    },
    [],
  );

  const applyDragTransforms = (governed: number) => {
    const w = widthRef.current || 360;
    const progress = Math.min(Math.abs(governed) / w, 1);
    const activeEl = activeCardRef.current;
    if (activeEl) {
      activeEl.style.transition = "none";
      activeEl.style.transform = `translateX(${governed}px) rotate(${governed * 0.004}deg) scale(${1 - progress * 0.03})`;
      activeEl.style.opacity = String(1 - progress * 0.15);
    }
    const neighborEl =
      governed < 0
        ? nextCardRef.current
        : governed > 0
          ? prevCardRef.current
          : null;
    if (neighborEl) {
      const x = governed < 0 ? w + governed : -w + governed;
      neighborEl.style.transition = "none";
      neighborEl.style.transform = `translateX(${x}px) scale(0.97)`;
      neighborEl.style.opacity = String(0.75 + progress * 0.25);
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isSaving || animatingRef.current) return;
    widthRef.current = stackRef.current?.clientWidth || 360;
    startXRef.current = e.clientX;
    lastPointRef.current = { x: e.clientX, t: performance.now() };
    velocityRef.current = 0;
    capturedRef.current = false;
    dragDeltaRef.current = 0;
  };
  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (startXRef.current == null) return;
    const delta = e.clientX - startXRef.current;
    if (!capturedRef.current) {
      if (Math.abs(delta) < 8) return;
      capturedRef.current = true;
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // capture is a progressive enhancement for swipe; ignore failures
      }
    }
    const atEdge =
      (safeIndex === 0 && delta > 0) ||
      (safeIndex >= drafts.length - 1 && delta < 0);
    const governed = atEdge ? delta * 0.35 : delta;
    dragDeltaRef.current = governed;
    applyDragTransforms(governed);

    const now = performance.now();
    const last = lastPointRef.current;
    if (last && now > last.t) {
      velocityRef.current = (e.clientX - last.x) / (now - last.t);
    }
    lastPointRef.current = { x: e.clientX, t: now };
  };
  const handlePointerEnd = (commit: boolean) => {
    if (startXRef.current == null) return;
    startXRef.current = null;
    capturedRef.current = false;
    if (!commit) {
      springBack();
      return;
    }
    const delta = dragDeltaRef.current;
    const velocity = velocityRef.current;
    velocityRef.current = 0;
    if ((delta <= -72 || velocity <= -0.5) && safeIndex < drafts.length - 1) {
      animateToIndex(safeIndex + 1, "next");
    } else if ((delta >= 72 || velocity >= 0.5) && safeIndex > 0) {
      animateToIndex(safeIndex - 1, "prev");
    } else {
      springBack();
    }
  };

  // Ringkasan per akun dari draft yang siap disimpan.
  const summaries = new Map<
    string,
    { name: string; currency: string; income: number; expense: number }
  >();
  for (const d of readyDrafts) {
    const legs =
      d.data.payments && d.data.payments.length > 1
        ? d.data.payments
        : [{ accountId: d.data.accountId, amount: d.data.amount || 0 }];
    for (const leg of legs) {
      const account = accounts.find((a) => a.id === leg.accountId);
      const currency = account?.currency ?? "IDR";
      const key = `${leg.accountId}|${currency}`;
      const entry =
        summaries.get(key) ??
        { name: account?.name ?? "—", currency, income: 0, expense: 0 };
      if (d.data.type === "income") entry.income += leg.amount || 0;
      else entry.expense += leg.amount || 0;
      summaries.set(key, entry);
    }
  }
  const summaryRows = [...summaries.values()];
  const distinctCurrencies = new Set(summaryRows.map((s) => s.currency));
  const singleCurrency =
    distinctCurrencies.size === 1 ? summaryRows[0]?.currency : undefined;
  const singleNet = singleCurrency
    ? summaryRows.reduce((sum, s) => sum + (s.income - s.expense), 0)
    : 0;

  const renderSummaryRows = () =>
    summaryRows.map((s) => (
      <div key={`${s.name}|${s.currency}`} className="flex flex-col gap-0.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-foreground">
              {s.name}
            </span>
            {distinctCurrencies.size > 1 && (
              <span className="shrink-0 rounded bg-foreground/5 border border-border px-1 py-px text-[9px] font-bold text-foreground-secondary">
                {s.currency}
              </span>
            )}
          </span>
          <span
            className={cn(
              "shrink-0 font-mono text-xs font-bold tabular-nums",
              s.income - s.expense >= 0
                ? "text-success"
                : "text-foreground",
            )}
          >
            {s.income - s.expense >= 0 ? "+" : "−"}
            {money(Math.abs(s.income - s.expense), s.currency)}
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-foreground-secondary tabular-nums">
          <span className="inline-flex items-center gap-1">
            <ArrowDownLeft className="w-3 h-3 text-success" />
            {money(s.income, s.currency)}
          </span>
          <span className="inline-flex items-center gap-1">
            <ArrowUpRight className="w-3 h-3 text-destructive" />
            {money(s.expense, s.currency)}
          </span>
        </div>
      </div>
    ));

  const renderDraftCard = (d: BulkDraftItem, highlighted: boolean) => (
    <DraftCard
      item={d}
      account={accounts.find((a) => a.id === d.data.accountId)}
      accounts={accounts}
      category={categories.find((c) => c.id === d.data.categoryId)}
      language={language}
      qa={qa}
      isSaving={isSaving}
      highlighted={highlighted}
      money={money}
      onDelete={onDelete}
      onEdit={onEdit}
      onRetry={onRetry}
      onMarkPress={onMarkPress}
    />
  );

  // Antrean kosong tidak punya tampilan sendiri — sheet otomatis kembali
  // ke form (lihat effect di quick-add-sheet), jadi di sini cukup jaga null.
  if (!active) return null;

  return (
    <div className="flex flex-col gap-3">
      {saveSummary && saveSummary.failed > 0 && (
        <div className="flex items-center gap-1.5 rounded-xl border border-destructive/30 bg-destructive-muted px-3 py-2 text-[11px] text-foreground">
          <TriangleAlert className="w-3.5 h-3.5 shrink-0 text-destructive" />
          {qa.bulkSavePartial
            .replace("{created}", String(saveSummary.created))
            .replace("{failed}", String(saveSummary.failed))}
        </div>
      )}

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={isSaving || safeIndex === 0}
          onClick={() => animateToIndex(safeIndex - 1, "prev")}
          aria-label={qa.bulkEditAction}
          title={qa.bulkEditAction}
          className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground-secondary transition-colors hover:glass-soft hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer sm:flex"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <span className="flex-1 text-center text-xs font-medium text-foreground-secondary tabular-nums">
          {qa.bulkDeckCounter
            .replace("{i}", String(safeIndex + 1))
            .replace("{n}", String(drafts.length))}
        </span>
        <button
          type="button"
          disabled={isSaving || safeIndex >= drafts.length - 1}
          onClick={() => animateToIndex(safeIndex + 1, "next")}
          aria-label={qa.bulkEditAction}
          title={qa.bulkEditAction}
          className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground-secondary transition-colors hover:glass-soft hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer sm:flex"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      <div className="flex items-center gap-1 px-1" aria-hidden="true">
        {drafts.map((d, i) => (
          <button
            key={d.id}
            type="button"
            tabIndex={-1}
            aria-label={qa.bulkDeckCounter
              .replace("{i}", String(i + 1))
              .replace("{n}", String(drafts.length))}
            onClick={() =>
              animateToIndex(i, i > safeIndex ? "next" : "prev")
            }
            className="flex-1 py-2 cursor-pointer"
          >
            <span
              className={cn(
                "block h-1 rounded-full transition-colors",
                i === safeIndex
                  ? d.saveError
                    ? "bg-destructive"
                    : needsCheckDraft(d)
                      ? "bg-warning"
                      : "bg-foreground"
                  : d.saveError
                    ? "bg-destructive/40"
                    : needsCheckDraft(d)
                      ? "bg-warning/40"
                      : "bg-foreground/15",
              )}
            />
          </button>
        ))}
      </div>

      <div
        ref={stackRef}
        className="relative overflow-hidden rounded-2xl"
        style={{
          height: deckHeight ?? undefined,
          transition: reducedMotion
            ? undefined
            : "height 240ms cubic-bezier(0.22, 1, 0.36, 1)",
          touchAction: "pan-y",
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => handlePointerEnd(true)}
        onPointerCancel={() => handlePointerEnd(false)}
      >
        <div key={active.id} className="relative">
          {prevDraft && (
            <div
              ref={prevCardRef}
              aria-hidden="true"
              inert
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{
                transform: "translateX(-100%) scale(0.97)",
                opacity: 0.75,
              }}
            >
              {renderDraftCard(prevDraft, false)}
            </div>
          )}
          {nextDraft && (
            <div
              ref={nextCardRef}
              aria-hidden="true"
              inert
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{
                transform: "translateX(100%) scale(0.97)",
                opacity: 0.75,
              }}
            >
              {renderDraftCard(nextDraft, false)}
            </div>
          )}
          <div ref={activeCardRef} className="relative z-10">
            {renderDraftCard(active, highlightedId === active.id)}
          </div>
        </div>
      </div>

      {readyDrafts.length > 0 && (
        <div className="sticky bottom-0 flex flex-col gap-2 rounded-xl glass-strong border border-primary/20 p-2 shadow-2xs">
          {summaryRows.length > 1 && summaryExpanded && (
            <div className="flex flex-col gap-2 px-1 pt-1">
              {renderSummaryRows()}
            </div>
          )}
          {summaryRows.length > 1 ? (
            <button
              type="button"
              onClick={() => setSummaryExpanded((v) => !v)}
              aria-expanded={summaryExpanded}
              className="flex items-center justify-between px-1 py-1 cursor-pointer"
            >
              <span className="text-[11px] text-foreground-secondary">
                {qa.bulkReadyOfTotal
                  .replace("{ready}", String(readyDrafts.length))
                  .replace("{total}", String(drafts.length))}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-foreground">
                {qa.bulkSummary}
                <ChevronDown
                  className={cn(
                    "w-3.5 h-3.5 text-foreground-secondary transition-transform",
                    summaryExpanded && "rotate-180",
                  )}
                />
              </span>
            </button>
          ) : (
            singleCurrency && (
              <div className="flex items-center justify-between px-1 py-1">
                <span className="text-[11px] text-foreground-secondary">
                  {qa.bulkReadyOfTotal
                    .replace("{ready}", String(readyDrafts.length))
                    .replace("{total}", String(drafts.length))}
                </span>
                <span
                  className={cn(
                    "font-mono text-sm font-bold tabular-nums",
                    singleNet >= 0 ? "text-success" : "text-foreground",
                  )}
                >
                  {singleNet >= 0 ? "+" : "−"}
                  {money(Math.abs(singleNet), singleCurrency)}
                </span>
              </div>
            )
          )}

          <button
            type="button"
            disabled={isSaving || readyDrafts.length === 0}
            onClick={onSaveAll}
            className="gloss-strong flex w-full items-center justify-center gap-1.5 rounded-xl border border-primary/20 py-2.5 text-xs font-bold shadow-2xs transition-all hover:brightness-105 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {readyDrafts.length === 0
              ? qa.bulkNoneReady
              : (needsCheckCount > 0
                  ? qa.bulkSaveReady
                  : qa.bulkSaveAll
                ).replace("{n}", String(readyDrafts.length))}
          </button>
        </div>
      )}
    </div>
  );
}
