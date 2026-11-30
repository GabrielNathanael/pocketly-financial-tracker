"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  buildTransactionTags,
  HASHTAG_REGEX,
  normalizeTag,
  normalizeTagList,
} from "@/lib/tags/tag-utils";

interface TagRow {
  id: string;
  tags: string[] | null;
  description: string | null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Ganti atau hapus hashtag tertentu di deskripsi tanpa menyentuh bracket tag. */
function rewriteHashtag(
  description: string | null,
  oldTag: string,
  newTag: string | null,
): string | null {
  if (!description) return null;
  const pattern = new RegExp(
    `#${escapeRegExp(oldTag)}(?![a-zA-Z0-9_-])`,
    "gi",
  );
  const rewritten = description.replace(
    pattern,
    newTag ? `#${newTag}` : "",
  );
  return rewritten.replace(/[ \t]{2,}/g, " ").trim() || null;
}

function stripAllHashtags(description: string | null): string | null {
  if (!description) return null;
  const cleaned = description.replace(HASHTAG_REGEX, "").replace(/[ \t]{2,}/g, " ").trim();
  return cleaned || null;
}

async function fetchTagRows(): Promise<TagRow[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase
    .from("transactions")
    .select("id, tags, description")
    .eq("user_id", user.id);

  if (error || !data) return [];
  return data as TagRow[];
}

function revalidateTagViews() {
  revalidatePath("/tags");
  revalidatePath("/transactions");
  revalidatePath("/reports");
  revalidatePath("/dashboard");
}

/** Ganti nama tag di seluruh transaksi (tag kolom + hashtag di deskripsi). */
export async function renameTag(oldTagRaw: string, newTagRaw: string) {
  const oldTag = normalizeTag(oldTagRaw);
  const newTag = normalizeTag(newTagRaw);
  if (!oldTag) return { error: "Tag lama tidak valid." };
  if (!newTag) return { error: "Nama tag baru tidak valid." };
  if (oldTag === newTag) return { error: "Nama baru harus berbeda." };

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const rows = await fetchTagRows();
  let updated = 0;

  for (const row of rows) {
    const currentTags = normalizeTagList(row.tags);
    const hasInTags = currentTags.includes(oldTag);
    const descriptionHasOld =
      rewriteHashtag(row.description, oldTag, newTag) !== row.description;
    if (!hasInTags && !descriptionHasOld) continue;

    const nextTags = normalizeTagList(
      currentTags.map((t) => (t === oldTag ? newTag : t)),
    );
    const nextDescription = rewriteHashtag(row.description, oldTag, newTag);

    const { error } = await supabase
      .from("transactions")
      .update({ tags: nextTags, description: nextDescription })
      .eq("id", row.id)
      .eq("user_id", user.id);

    if (!error) updated += 1;
  }

  revalidateTagViews();
  return { success: true, updated };
}

/** Satukan beberapa tag ke satu tag target (misalnya gabung duplikat/typo). */
export async function mergeTags(sourceTagsRaw: string[], targetTagRaw: string) {
  const target = normalizeTag(targetTagRaw);
  const sources = Array.from(
    new Set(sourceTagsRaw.map(normalizeTag).filter((t): t is string => !!t && t !== target)),
  );
  if (!target) return { error: "Tag tujuan tidak valid." };
  if (sources.length === 0) return { error: "Pilih minimal satu tag sumber." };

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const rows = await fetchTagRows();
  let updated = 0;

  for (const row of rows) {
    let description = row.description;
    let changed = false;
    for (const source of sources) {
      const nextDescription = rewriteHashtag(description, source, target);
      if (nextDescription !== description) {
        description = nextDescription;
        changed = true;
      }
    }
    const currentTags = normalizeTagList(row.tags);
    const nextTags = normalizeTagList(
      currentTags.map((t) => (sources.includes(t) ? target : t)),
    );
    if (!changed && nextTags.join(",") === currentTags.join(",")) continue;

    const { error } = await supabase
      .from("transactions")
      .update({ tags: nextTags, description })
      .eq("id", row.id)
      .eq("user_id", user.id);

    if (!error) updated += 1;
  }

  revalidateTagViews();
  return { success: true, updated };
}

/** Hapus satu tag dari semua transaksi (riwayat transaksi tetap ada). */
export async function removeTagEverywhere(rawTag: string) {
  const tag = normalizeTag(rawTag);
  if (!tag) return { error: "Tag tidak valid." };

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const rows = await fetchTagRows();
  let updated = 0;

  for (const row of rows) {
    const currentTags = normalizeTagList(row.tags);
    const nextTags = currentTags.filter((t) => t !== tag);
    const nextDescription = rewriteHashtag(row.description, tag, null);
    if (
      nextTags.join(",") === currentTags.join(",") &&
      nextDescription === row.description
    ) {
      continue;
    }

    const { error } = await supabase
      .from("transactions")
      .update({ tags: nextTags, description: nextDescription })
      .eq("id", row.id)
      .eq("user_id", user.id);

    if (!error) updated += 1;
  }

  revalidateTagViews();
  return { success: true, updated };
}

/**
 * Normalisasi sekali jalan: hashtag di description dipindahkan ke kolom tags.
 * Dipakai untuk merapikan data lama supaya filter & analisis konsisten.
 */
export async function backfillTagDescriptions() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const rows = await fetchTagRows();
  let updated = 0;

  for (const row of rows) {
    const nextTags = buildTransactionTags(row.description, row.tags ?? []);
    const nextDescription = stripAllHashtags(row.description);
    if (
      nextTags.join(",") === normalizeTagList(row.tags).join(",") &&
      nextDescription === row.description
    ) {
      continue;
    }

    const { error } = await supabase
      .from("transactions")
      .update({ tags: nextTags, description: nextDescription })
      .eq("id", row.id)
      .eq("user_id", user.id);

    if (!error) updated += 1;
  }

  revalidateTagViews();
  return { success: true, updated };
}
