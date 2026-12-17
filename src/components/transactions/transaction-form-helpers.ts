import { HASHTAG_REGEX, normalizeTag } from "@/lib/tags/tag-utils";
import { findBracketTag } from "@/lib/utils/bracket-tags";
import { parseItemsSummary } from "@/lib/utils/transaction-items";
import {
  parseChargesSummary,
  type TransactionChargeRow,
} from "@/lib/utils/transaction-charges";

export interface ItemRow {
  name: string;
  quantity: string;
  price: string;
  subtotal?: string;
  /** Input mode of the per-item discount panel, restored when it reopens. */
  discountMode?: "%" | "amount";
  /** Row belongs to a Split Bill "my portion" transaction. */
  portion?: boolean;
  shareCount?: string;
  mySubtotal?: string;
}


export function parseTransactionDescription(
  rawDesc?: string | null,
  rawTags?: string[],
) {
  if (!rawDesc && (!rawTags || rawTags.length === 0)) {
    return { baseDescription: "", items: [], charges: [] as TransactionChargeRow[], memo: "", tags: [] };
  }

  let text = rawDesc || "";
  const items: ItemRow[] = [];
  const charges: TransactionChargeRow[] = [];
  let memo = "";
  const tagsSet = new Set<string>();
  (rawTags || []).forEach((tag) => {
    const clean = normalizeTag(tag);
    if (clean) tagsSet.add(clean);
  });

  // Extract [Items: ...] — balanced parser handles nested split metadata
  // like `[÷3, mine Rp 8.334]`, plus qty suffix and legacy item formats.
  const itemsTag = findBracketTag(text, "Items");
  if (itemsTag) {
    items.push(...parseItemsSummary(itemsTag.inner));
    text = (text.slice(0, itemsTag.start) + text.slice(itemsTag.end)).trim();
  }

  // Extract [Charges: ...] — bill-level tax/service/discount/other as
  // bracket metadata (same pattern as [Items] / [Memo]).
  const chargesTag = findBracketTag(text, "Charges");
  if (chargesTag) {
    charges.push(...parseChargesSummary(chargesTag.inner));
    text = (text.slice(0, chargesTag.start) + text.slice(chargesTag.end)).trim();
  }

  // Extract [Memo: ...] (balanced, like the items tag)
  const memoTag = findBracketTag(text, "Memo");
  if (memoTag) {
    memo = memoTag.inner.trim();
    text = (text.slice(0, memoTag.start) + text.slice(memoTag.end)).trim();
  }

  // Extract inline hashtags #tag (sama dengan regex di server & audit)
  const hashtagPattern = new RegExp(HASHTAG_REGEX.source, "g");
  const inlineTags = text.match(hashtagPattern);
  if (inlineTags) {
    inlineTags.forEach((t) => {
      const clean = normalizeTag(t);
      if (clean) tagsSet.add(clean);
    });
    text = text.replace(hashtagPattern, "").trim();
  }

  return {
    baseDescription: text.replace(/\s+/g, " ").trim(),
    items,
    charges,
    memo,
    tags: Array.from(tagsSet),
  };
}

