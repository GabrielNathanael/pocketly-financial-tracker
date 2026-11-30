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

/** Tambahkan tag ke banyak transaksi sekaligus. Tag lama tidak dihapus. */
export async function bulkAddTags(ids: string[], rawTags: string[]) {
  if (!ids.length || ids.length > MAX_BULK_IDS) {
    return { error: `Pilih 1–${MAX_BULK_IDS} transaksi.` };
  }
  const tags = Array.from(
    new Set(rawTags.map(normalizeTag).filter((t): t is string => !!t)),
  );
  if (tags.length === 0) return { error: "Tag tidak valid." };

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

  let updated = 0;
  for (const row of data) {
    const currentTags = buildTransactionTags(row.description, row.tags ?? []);
    const nextTags = Array.from(new Set([...currentTags, ...tags])).slice(0, 10);
    const { error: updateError } = await supabase
      .from("transactions")
      .update({ tags: nextTags })
      .eq("id", row.id)
      .eq("user_id", user.id);
    if (!updateError) updated += 1;
  }

  revalidateTagViews();
  return { success: true, updated };
}

/** Hapus tag tertentu dari transaksi yang dipilih. */
export async function bulkRemoveTags(ids: string[], rawTags: string[]) {
  if (!ids.length || ids.length > MAX_BULK_IDS) {
    return { error: `Pilih 1–${MAX_BULK_IDS} transaksi.` };
  }
  const tags = Array.from(
    new Set(rawTags.map(normalizeTag).filter((t): t is string => !!t)),
  );
  if (tags.length === 0) return { error: "Tag tidak valid." };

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

  let updated = 0;
  for (const row of data) {
    const currentTags = buildTransactionTags(row.description, row.tags ?? []);
    const nextTags = currentTags.filter((t) => !tags.includes(t));
    const { error: updateError } = await supabase
      .from("transactions")
      .update({ tags: nextTags })
      .eq("id", row.id)
      .eq("user_id", user.id);
    if (!updateError) updated += 1;
  }

  revalidateTagViews();
  return { success: true, updated };
}
