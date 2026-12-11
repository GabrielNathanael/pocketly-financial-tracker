"use client";

import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { parseTransactionTexts } from "@/lib/text-transaction/client";
import type {
  BulkDraftItem,
  TextParseMarks,
} from "@/lib/text-transaction/types";
import { useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";
import type { Language, translations } from "@/lib/i18n/translations";
import type { TransactionType } from "@/types/database";
import type { TransactionChargeRow } from "@/lib/utils/transaction-charges";
import type { ItemRow } from "./quick-add-items-breakdown";

export type TextParseField = "amount" | "account" | "category";

interface UseQuickAddTextParseParams {
  selectedAccountId: string;
  type: TransactionType;
  language: Language;
  t: (typeof translations)["id"];
  resolveDefaultCategory: (
    accountId: string,
    txType: TransactionType,
  ) => string | undefined;
  setType: Dispatch<SetStateAction<TransactionType>>;
  setAmountStr: Dispatch<SetStateAction<string>>;
  setDescription: Dispatch<SetStateAction<string>>;
  setTxDate: Dispatch<SetStateAction<string>>;
  setItems: Dispatch<SetStateAction<ItemRow[]>>;
  setCharges: Dispatch<SetStateAction<TransactionChargeRow[]>>;
  setShowItemsBreakdown: Dispatch<SetStateAction<boolean>>;
  setItemsViewMode: Dispatch<SetStateAction<"edit" | "preview">>;
  setSelectedAccountId: Dispatch<SetStateAction<string>>;
  setSelectedCategoryId: Dispatch<SetStateAction<string>>;
  setTags: Dispatch<SetStateAction<string[]>>;
  setShowTags: Dispatch<SetStateAction<boolean>>;
  setFreeTextMemo: Dispatch<SetStateAction<string>>;
  setShowFreeMemo: Dispatch<SetStateAction<boolean>>;
  /** Antrean bulk milik sheet (dipakai untuk hasil parse multi-transaksi). */
  setBulkDrafts: Dispatch<SetStateAction<BulkDraftItem[]>>;
  /** Dipanggil setelah hasil bulk masuk antrean (mis. keluar dari mode edit draf). */
  onBulkDraftsAdded?: () => void;
  /** Dipanggil untuk membuka tampilan daftar antrean di sheet yang sama. */
  onOpenBulkReview?: () => void;
}

/**
 * Parse-to-draft dari kalimat bebas: pola sama dengan useQuickAddScan —
 * hasil hanya mengisi state form yang sudah ada, tidak pernah menyimpan.
 * Field yang tidak yakin ditandai lewat `marks` (icon peringatan di form)
 * dan tanda itu dicabut sheet begitu user mengubah field tersebut.
 */
export function useQuickAddTextParse({
  selectedAccountId,
  type,
  language,
  t,
  resolveDefaultCategory,
  setType,
  setAmountStr,
  setDescription,
  setTxDate,
  setItems,
  setCharges,
  setShowItemsBreakdown,
  setItemsViewMode,
  setSelectedAccountId,
  setSelectedCategoryId,
  setTags,
  setShowTags,
  setFreeTextMemo,
  setShowFreeMemo,
  setBulkDrafts,
  onBulkDraftsAdded,
  onOpenBulkReview,
}: UseQuickAddTextParseParams) {
  void language;
  const todayStr = useTodayDateStringInTimeZone();
  const [isTextParseOpen, setIsTextParseOpen] = useState(false);
  const [textInput, setTextInput] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [parseErrorMsg, setParseErrorMsg] = useState("");
  const [parseHighlight, setParseHighlight] = useState(false);
  const [marks, setMarks] = useState<TextParseMarks>({});
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearFieldMark = useCallback((field: TextParseField) => {
    setMarks((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }, []);

  const clearAllMarks = useCallback(() => setMarks({}), []);

  const toggleTextParseOpen = useCallback(() => {
    setParseErrorMsg("");
    setIsTextParseOpen((v) => !v);
  }, []);

  const handleMarkPress = useCallback(
    (field: TextParseField) => {
      const mark = marks[field];
      if (!mark) return;
      const qa = t.quickAdd;
      const message =
        mark.code === "amountCurrency"
          ? qa.textParseMarkAmountCurrency
          : mark.code === "amountMissing"
            ? qa.textParseMarkAmountMissing
            : mark.code === "accountUnmatched"
              ? qa.textParseMarkAccountUnmatched
              : mark.code === "accountAmbiguous"
                ? qa.textParseMarkAccountAmbiguous
                : qa.textParseMarkCategoryGuessed;
      if (mark.kind === "warning") toast.warning(message);
      else toast.info(message);
    },
    [marks, t],
  );

  const runTextParse = useCallback(async () => {
    const text = textInput.trim();
    if (text.length < 3 || isParsing) return;
    setIsParsing(true);
    setParseErrorMsg("");

    try {
      const drafts = await parseTransactionTexts(text);
      if (drafts.length === 0) throw new Error("no_data");

      // Multi-transaksi: masuk antrean untuk ditinjau, bukan menimpa form.
      if (drafts.length > 1) {
        const items: BulkDraftItem[] = drafts.map((d, index) => {
          const targetType = d.type ?? type;
          const targetAccountId = d.accountId ?? selectedAccountId;
          let categoryId = d.categoryId ?? "";
          const itemMarks: TextParseMarks = {};
          if (
            d.accountSource === "currency" &&
            d.accountId &&
            d.accountId !== selectedAccountId
          ) {
            itemMarks.account = { kind: "guess", code: "accountSwitched" };
          }
          if (d.attention.account === "unmatched") {
            itemMarks.account = { kind: "warning", code: "accountUnmatched" };
          } else if (d.attention.account === "ambiguous") {
            itemMarks.account = { kind: "warning", code: "accountAmbiguous" };
          }
          if (d.attention.amount === "missing") {
            itemMarks.amount = { kind: "warning", code: "amountMissing" };
          } else if (d.attention.amount === "currency") {
            itemMarks.amount = { kind: "warning", code: "amountCurrency" };
          }
          if (!categoryId && !d.unsupported) {
            const defaultCategoryId = resolveDefaultCategory(
              targetAccountId,
              targetType,
            );
            if (defaultCategoryId) {
              categoryId = defaultCategoryId;
              itemMarks.category = { kind: "guess", code: "categoryGuessed" };
            }
          }
          return {
            id: `ai-${index}-${Math.random().toString(36).slice(2, 10)}`,
            source: "ai" as const,
            included: !d.unsupported,
            ...(d.unsupported ? { blocked: d.unsupported } : {}),
            marks: itemMarks,
            data: {
              type: targetType,
              amount: d.amount ?? 0,
              accountId: targetAccountId,
              categoryId,
              description: d.description ?? d.sourceText ?? "",
              date: d.date ?? todayStr,
              tags: d.tags ?? [],
              memo: d.memo ?? "",
              items: d.items ?? [],
            },
          };
        });
        setBulkDrafts((prev) => [...prev, ...items]);
        onBulkDraftsAdded?.();
        toast.success(
          t.quickAdd.bulkParsedCount.replace("{n}", String(items.length)),
        );
        setIsTextParseOpen(false);
        setTextInput("");
        onOpenBulkReview?.();
        return;
      }

      const draft = drafts[0];

      if (draft.unsupported === "transfer") {
        toast.warning(t.quickAdd.textParseUnsupported);
        setIsTextParseOpen(false);
        return;
      }

      const nextMarks: TextParseMarks = {};
      const targetType = draft.type ?? type;
      const targetAccountId = draft.accountId ?? selectedAccountId;

      if (draft.type && draft.type !== type) setType(draft.type);

      if (draft.accountId && draft.accountId !== selectedAccountId) {
        setSelectedAccountId(draft.accountId);
        if (draft.accountSource === "currency") {
          nextMarks.account = { kind: "guess", code: "accountSwitched" };
        }
      }
      if (draft.attention.account === "unmatched") {
        nextMarks.account = { kind: "warning", code: "accountUnmatched" };
      } else if (draft.attention.account === "ambiguous") {
        nextMarks.account = { kind: "warning", code: "accountAmbiguous" };
      }

      if (draft.amount != null) setAmountStr(String(draft.amount));
      if (draft.attention.amount === "missing") {
        nextMarks.amount = { kind: "warning", code: "amountMissing" };
      } else if (draft.attention.amount === "currency") {
        nextMarks.amount = { kind: "warning", code: "amountCurrency" };
      }

      if (draft.description) setDescription(draft.description);
      if (draft.date) setTxDate(draft.date);

      if (draft.categoryId) {
        setSelectedCategoryId(draft.categoryId);
      } else {
        const defaultCategoryId = resolveDefaultCategory(
          targetAccountId,
          targetType,
        );
        if (defaultCategoryId) {
          setSelectedCategoryId(defaultCategoryId);
          nextMarks.category = { kind: "guess", code: "categoryGuessed" };
        }
      }

      if (draft.items.length > 0) {
        setItems(draft.items);
        setShowItemsBreakdown(true);
        setItemsViewMode("edit");
      }
      // Draft teks menggantikan isi form: charges dari scan sebelumnya
      // sudah tidak relevan dengan nominal/item baru.
      setCharges([]);
      if (draft.tags.length > 0) {
        setTags(draft.tags);
        setShowTags(true);
      }
      if (draft.memo) {
        setFreeTextMemo(draft.memo);
        setShowFreeMemo(true);
      }

      setMarks(nextMarks);
      setParseHighlight(true);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setParseHighlight(false), 2200);

      toast.success(t.quickAdd.textParseSuccess);
      setIsTextParseOpen(false);
      setTextInput("");
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setParseErrorMsg(
        code === "no_data"
          ? t.quickAdd.textParseNoData
          : t.quickAdd.textParseFailed,
      );
    } finally {
      setIsParsing(false);
    }
  }, [
    textInput,
    isParsing,
    type,
    selectedAccountId,
    resolveDefaultCategory,
    setType,
    setSelectedAccountId,
    setAmountStr,
    setDescription,
    setTxDate,
    setSelectedCategoryId,
    setItems,
    setCharges,
    setShowItemsBreakdown,
    setItemsViewMode,
    setTags,
    setShowTags,
    setFreeTextMemo,
    setShowFreeMemo,
    setBulkDrafts,
    onBulkDraftsAdded,
    onOpenBulkReview,
    t,
    todayStr,
  ]);

  return {
    isTextParseOpen,
    textInput,
    setTextInput,
    isParsing,
    parseErrorMsg,
    parseHighlight,
    marks,
    setParseMarks: setMarks,
    clearFieldMark,
    clearAllMarks,
    toggleTextParseOpen,
    handleMarkPress,
    runTextParse,
  };
}
