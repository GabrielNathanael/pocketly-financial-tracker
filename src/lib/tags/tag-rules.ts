import type { TagRule } from "@/types/database";
import {
  buildTransactionTags,
  MAX_TAGS_PER_TRANSACTION,
  normalizeTagList,
} from "./tag-utils";

export interface TagRuleMatchInput {
  description?: string | null;
  categoryId?: string | null;
  accountId?: string | null;
  /** All payment-leg account ids (split payment); an account rule matches any. */
  accountIds?: string[] | null;
  type?: "income" | "expense";
}

export type TagRulePredicate = Pick<
  TagRule,
  "field" | "operator" | "value" | "is_active"
>;

export type TagRuleWithTags = TagRulePredicate & Pick<TagRule, "tags">;

/** Cocokkan satu aturan terhadap data transaksi. Murni, tanpa efek samping. */
export function tagRuleMatches(
  rule: TagRulePredicate,
  input: TagRuleMatchInput,
): boolean {
  if (!rule.is_active) return false;
  const needle = rule.value.trim().toLowerCase();
  if (!needle) return false;

  switch (rule.field) {
    case "description": {
      const description =(input.description ?? "").toLowerCase();
      return rule.operator === "contains"
        ? description.includes(needle)
        : description === needle;
    }
    case "category":
      return input.categoryId === rule.value;
    case "account":
      return (
        input.accountId === rule.value ||
        (input.accountIds?.includes(rule.value) ?? false)
      );
    case "type":
      return input.type === rule.value;
    default:
      return false;
  }
}

/**
 * Tambahkan tag dari semua aturan yang cocok ke tag yang sudah ada.
 * Tag manual selalu dipertahankan; aturan hanya menambah yang belum ada.
 */
export function applyTagRules(
  rules: readonly TagRuleWithTags[],
  input: TagRuleMatchInput,
  explicitTags?: string[],
): string[] {
  const tags = buildTransactionTags(input.description, explicitTags);
  for (const rule of rules) {
    if (!tagRuleMatches(rule, input)) continue;
    for (const tag of normalizeTagList(rule.tags)) {
      if (!tags.includes(tag)) tags.push(tag);
    }
  }
  return tags.slice(0, MAX_TAGS_PER_TRANSACTION);
}

/** Hitung berapa transaksi yang akan terkena sekumpulan aturan (untuk preview). */
export function countRuleMatches(
  rules: readonly TagRulePredicate[],
  transactions: readonly TagRuleMatchInput[],
): number {
  return transactions.filter((tx) => rules.some((rule) => tagRuleMatches(rule, tx)))
    .length;
}

/** Client surface minimal: user-scoped server client maupun service-role cron. */
export interface TagRulesQueryClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
}

/** Ambil aturan aktif milik user, diurutkan berdasarkan prioritas. */
export async function fetchActiveTagRules(
  client: TagRulesQueryClient,
  userId: string,
): Promise<TagRule[]> {
  const { data, error } = await client
    .from("tag_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("priority", { ascending: true });

  if (error || !data) return [];
  return data as TagRule[];
}
