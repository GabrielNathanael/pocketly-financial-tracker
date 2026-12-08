"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { buildTransactionTags, normalizeTag } from "@/lib/tags/tag-utils";

const MAX_BULK_IDS = 200;

function revalidateTagViews() {
  revalidatePath("/tags");
  revalidatePath("/transactions");
  revalidatePath("/reports");
  revalidatePath("/dashboard");
}

/**
 * Shared bulk tag mutation. Rows are grouped by their resulting tag list
 * and each group is updated with ONE `IN (...)` statement (previously one
 * UPDATE round-trip per transaction — up to 200 sequential queries per
 * chunk). The per-row tag computation (including materializing hashtags
 * from the description via buildTransactionTags) is unchanged.
 */
async function bulkApplyTags(ids: string[], tags: string[], mode: "add" | "remove") {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("transactions")
    .select("id, tags, description")
    .eq("user_id", user.id)
    .in("id", ids);

  if (error || !data) return { error: error?.message ?? "Gagal membaca transaksi." };

  const groups = new Map<string, { nextTags: string[]; ids: string[] }>();
  for (const row of data) {
    const currentTags = buildTransactionTags(row.description, row.tags ?? []);
    const nextTags =
      mode === "add"
        ? Array.from(new Set([...currentTags, ...tags])).slice(0, 10)
        : currentTags.filter((t) => !tags.includes(t));
    const key = JSON.stringify(nextTags);
    const group = groups.get(key) ?? { nextTags, ids: [] };
    group.ids.push(row.id);
    groups.set(key, group);
  }

  let updated = 0;
  for (const group of groups.values()) {
    const { error: updateError } = await supabase
      .from("transactions")
      .update({ tags: group.nextTags })
      .eq("user_id", user.id)
      .in("id", group.ids);
    if (!updateError) updated += group.ids.length;
  }

  revalidateTagViews();
  return { success: true, updated };
}

function validateBulkIds(ids: string[]) {
  if (!ids.length || ids.length > MAX_BULK_IDS) {
    return { error: `Pilih 1–${MAX_BULK_IDS} transaksi.` };
  }
  return null;
}

function normalizeBulkTags(rawTags: string[]) {
  return Array.from(
    new Set(rawTags.map(normalizeTag).filter((t): t is string => !!t)),
  );
}

/** Tambahkan tag ke banyak transaksi sekaligus. Tag lama tidak dihapus. */
export async function bulkAddTags(ids: string[], rawTags: string[]) {
  const idsError = validateBulkIds(ids);
  if (idsError) return idsError;
  const tags = normalizeBulkTags(rawTags);
  if (tags.length === 0) return { error: "Tag tidak valid." };
  return bulkApplyTags(ids, tags, "add");
}

/** Hapus tag tertentu dari transaksi yang dipilih. */
export async function bulkRemoveTags(ids: string[], rawTags: string[]) {
  const idsError = validateBulkIds(ids);
  if (idsError) return idsError;
  const tags = normalizeBulkTags(rawTags);
  if (tags.length === 0) return { error: "Tag tidak valid." };
  return bulkApplyTags(ids, tags, "remove");
}
