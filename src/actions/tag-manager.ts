"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  buildTransactionTags,
  HASHTAG_REGEX,
  MAX_TAGS_PER_TRANSACTION,
  normalizeTag,
  normalizeTagList,
} from "@/lib/tags/tag-utils";
import {
  planTagMergeRow,
  planTagRemoveRow,
  planTransactionTagsRow,
  readTransactionTagsAction,
  rewriteHashtag,
} from "@/lib/pocky/ai/entity-snapshots";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

type ServerClient = Awaited<ReturnType<typeof createServerSupabaseClient>>;

interface TagRow {
  id: string;
  tags: string[] | null;
  description: string | null;
}

function stripAllHashtags(description: string | null): string | null {
  if (!description) return null;
  const cleaned = description.replace(HASHTAG_REGEX, "").replace(/[ \t]{2,}/g, " ").trim();
  return cleaned || null;
}

/** Escape user text for use inside a Postgres LIKE/ILIKE pattern. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

async function fetchTagRows(supabase: ServerClient, userId: string): Promise<TagRow[]> {
  const { data, error } = await supabase
    .from("transactions")
    .select("id, tags, description")
    .eq("user_id", userId);

  if (error || !data) return [];
  return data as TagRow[];
}

/**
 * Only rows that can possibly contain one of `tags` — the tags column
 * (overlap query) or a `#tag` hashtag in the description (ILIKE is a
 * necessary condition for the JS rewrite check; exactness is still
 * verified per row by the callers). Previously rename/merge/remove
 * transferred every transaction the user had ever made.
 */
async function fetchTagRowsForTags(
  supabase: ServerClient,
  userId: string,
  tags: string[],
): Promise<TagRow[]> {
  if (tags.length === 0) return [];

  const selectColumns = "id, tags, description";
  const byTagsColumn = supabase
    .from("transactions")
    .select(selectColumns)
    .eq("user_id", userId)
    .or(`tags.ov.{${tags.join(",")}}`);
  const byDescription = tags.map((tag) =>
    supabase
      .from("transactions")
      .select(selectColumns)
      .eq("user_id", userId)
      .ilike("description", `%#${escapeLikePattern(tag)}%`),
  );

  const results = await Promise.all([byTagsColumn, ...byDescription]);
  const byId = new Map<string, TagRow>();
  for (const result of results) {
    if (result.error || !result.data) continue;
    for (const row of result.data as TagRow[]) {
      byId.set(row.id, row);
    }
  }
  return Array.from(byId.values());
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

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  const rows = await fetchTagRowsForTags(supabase, user.id, [oldTag]);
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

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  const rows = await fetchTagRowsForTags(supabase, user.id, sources);
  let updated = 0;

  for (const row of rows) {
    // Same per-row plan the tag snapshot reader replays on Undo.
    const plan = planTagMergeRow(row, sources, target);
    if (!plan) continue;

    const { error } = await supabase
      .from("transactions")
      .update({ tags: plan.tags, description: plan.description })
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

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  const rows = await fetchTagRowsForTags(supabase, user.id, [tag]);
  let updated = 0;

  for (const row of rows) {
    const plan = planTagRemoveRow(row, tag);
    if (!plan) continue;

    const { error } = await supabase
      .from("transactions")
      .update({ tags: plan.tags, description: plan.description })
      .eq("id", row.id)
      .eq("user_id", user.id);

    if (!error) updated += 1;
  }

  revalidateTagViews();
  return { success: true, updated };
}

/**
 * Upper bound on one tag snapshot. Mirrored as
 * TRANSACTION_TAGS_SNAPSHOT_MAX_ROWS in lib/pocky/ai/entity-snapshots.ts
 * (which validates the stored snapshot); the two values must stay equal.
 * 2000 tagged transactions is far beyond a normal personal ledger; past it
 * the caller refuses the action instead of storing a partial restore.
 */
const TAG_SNAPSHOT_MAX_TRANSACTIONS = 2000;

/** Rows per snapshot page, well under the API's per-response row cap. */
const TAG_SNAPSHOT_PAGE_SIZE = 500;

/**
 * Snapshot ids per restore read: keeps the PostgREST `in.(...)` URL (one UUID
 * per id) far below its length limit while the whole snapshot is still read
 * before anything is written.
 */
const TAG_RESTORE_ID_PAGE_SIZE = 100;

const SNAPSHOT_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One transaction's previous tags and description, as stored in an undo receipt. */
export interface TagSnapshotEntry {
  id: string;
  tags: string[];
  /** Merge/remove also rewrite `#hashtags` here, so Undo restores it too. */
  description: string | null;
}

/**
 * Strict entry validation for a stored tag snapshot (Undo input):
 * an array of `{ id: uuid, tags: string[] }` with no extra keys, unique ids,
 * and 1..10 already-normalized unique tags per row. Returns null when anything
 * would have to be normalized away - Undo must write back exactly what was
 * captured, never a silently changed tag set.
 */
function parseTagSnapshotEntries(value: unknown): TagSnapshotEntry[] | null {
  if (!Array.isArray(value) || value.length > TAG_SNAPSHOT_MAX_TRANSACTIONS) return null;
  const seen = new Set<string>();
  const entries: TagSnapshotEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    if (
      Object.keys(record).some(
        (key) => key !== "id" && key !== "tags" && key !== "description",
      )
    ) {
      return null;
    }
    if (typeof record.id !== "string" || !SNAPSHOT_UUID_RE.test(record.id)) return null;
    if (seen.has(record.id)) return null;
    if (
      record.description !== null &&
      (typeof record.description !== "string" || record.description.length > 2000)
    ) {
      return null;
    }
    if (
      !Array.isArray(record.tags) ||
      record.tags.length === 0 ||
      record.tags.length > MAX_TAGS_PER_TRANSACTION
    ) {
      return null;
    }
    const rawTags = record.tags;
    const tags = normalizeTagList(rawTags);
    if (
      tags.length !== rawTags.length ||
      tags.some((tag, index) => tag !== rawTags[index])
    ) {
      return null;
    }
    seen.add(record.id);
    entries.push({ id: record.id, tags, description: record.description });
  }
  return entries;
}

/**
 * Tags of every transaction that has at least one tag, ordered by id - the
 * pre-state an undo of a tag merge/remove restores.
 *
 * Paged (500 rows per request) instead of one big query: the Supabase API caps
 * how many rows one response may return, so a single query could silently come
 * back truncated and produce a partial snapshot. Returns null when it cannot be
 * captured completely: a read failure, more than TAG_SNAPSHOT_MAX_TRANSACTIONS
 * tagged transactions, or a row whose stored tags would not survive
 * normalization unchanged (restoring it would silently drop a tag).
 */
export async function captureTagSnapshot(
  userId: string,
): Promise<TagSnapshotEntry[] | null> {
  if (typeof userId !== "string" || !userId) return null;
  const { supabase, user } = await getCachedAuthClient();
  if (!user || user.id !== userId) return null;

  const entries: TagSnapshotEntry[] = [];
  for (let from = 0; ; from += TAG_SNAPSHOT_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("transactions")
      .select("id, tags, description")
      .eq("user_id", userId)
      .not("tags", "is", null)
      .order("id", { ascending: true })
      .range(from, from + TAG_SNAPSHOT_PAGE_SIZE - 1);
    if (error || !data) return null;

    for (const row of data as Array<{
      id: string;
      tags: unknown;
      description: string | null;
    }>) {
      if (!Array.isArray(row.tags)) return null;
      const rawTags = row.tags;
      // No real tag: skipped, never counted against the cap.
      if (rawTags.length === 0) continue;
      const tags = normalizeTagList(rawTags);
      if (
        tags.length !== rawTags.length ||
        tags.some((tag, index) => tag !== rawTags[index])
      ) {
        return null;
      }
      entries.push({ id: row.id, tags, description: row.description ?? null });
      // One row over the cap: refuse rather than store a partial snapshot.
      if (entries.length > TAG_SNAPSHOT_MAX_TRANSACTIONS) return null;
    }

    if (data.length < TAG_SNAPSHOT_PAGE_SIZE) break;
  }
  return entries;
}

/**
 * Exact state comparison for the restore guard: tags are order-sensitive (the
 * action keeps their order) and the description must match exactly too.
 */
function sameTagState(
  row: { tags: string[] | null; description: string | null },
  expected: { tags: string[]; description: string | null },
): boolean {
  if (!Array.isArray(row.tags) || row.tags.length !== expected.tags.length) {
    return false;
  }
  if (row.tags.some((tag, index) => tag !== expected.tags[index])) return false;
  return (row.description ?? null) === expected.description;
}

/**
 * Undo of a tag merge/remove: writes each captured tags array (and the
 * description the action rewrote) back, one row at a time, user-scoped.
 *
 * A snapshot stores the state BEFORE the action, so restoring it blindly would
 * also revert tag edits the user made afterwards. Instead the action is
 * replayed over every entry with the same planner the action uses, and an
 * entry is only written while its row still equals that expected post-action
 * state (tags AND description). Everything else is skipped: rows edited since,
 * rows the action never changed, and rows deleted since.
 *
 * It never touches amounts, accounts or balances, and writes the columns
 * directly, so tag rules are not re-run on restore.
 */
export async function restoreTransactionTags(
  entries: unknown,
  action: unknown,
): Promise<{
  success?: boolean;
  restored?: number;
  skipped?: number;
  error?: string;
}> {
  const parsed = parseTagSnapshotEntries(entries);
  const parsedAction = readTransactionTagsAction(action);
  if (!parsed || !parsedAction) return { error: "Snapshot tag tidak valid." };

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  // Read the current state of exactly the snapshot rows first (user-scoped,
  // ids paged): deciding from stale data could revert an edit made between the
  // read and the write. A failed read aborts before anything is written.
  const current = new Map<
    string,
    { tags: string[] | null; description: string | null }
  >();
  for (let from = 0; from < parsed.length; from += TAG_RESTORE_ID_PAGE_SIZE) {
    const ids = parsed
      .slice(from, from + TAG_RESTORE_ID_PAGE_SIZE)
      .map((entry) => entry.id);
    const { data, error } = await supabase
      .from("transactions")
      .select("id, tags, description")
      .eq("user_id", user.id)
      .in("id", ids);
    if (error || !data) {
      console.error("[tag-manager] failed to read transaction tags", error);
      return { error: "Gagal mengembalikan tag transaksi." };
    }
    for (const row of data as TagRow[]) {
      current.set(row.id, { tags: row.tags, description: row.description });
    }
  }

  let restored = 0;
  let skipped = 0;
  for (const entry of parsed) {
    const row = current.get(entry.id);
    // Deleted (or no longer owned) since the snapshot: nothing to write.
    if (!row) {
      skipped += 1;
      continue;
    }
    const expected = planTransactionTagsRow(entry, parsedAction);
    // Null: the action never changed this row. Mismatch: the row no longer
    // looks like the action left it (a later manual tag/description edit).
    if (!expected || !sameTagState(row, expected)) {
      skipped += 1;
      continue;
    }

    const { error } = await supabase
      .from("transactions")
      .update({ tags: entry.tags, description: entry.description })
      .eq("id", entry.id)
      .eq("user_id", user.id);
    if (error) {
      console.error("[tag-manager] failed to restore transaction tags", error);
      // Rows already restored stay restored; the receipt is not marked undone,
      // and a retry skips them (they no longer match the action's output).
      revalidateTagViews();
      return { error: "Gagal mengembalikan tag transaksi." };
    }
    restored += 1;
  }

  revalidateTagViews();
  return { success: true, restored, skipped };
}

/**
 * Normalisasi sekali jalan: hashtag di description dipindahkan ke kolom tags.
 * Dipakai untuk merapikan data lama supaya filter & analisis konsisten.
 */
export async function backfillTagDescriptions() {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  // Backfill intentionally needs every row (moves hashtags to the tags
  // column), unlike rename/merge/remove which only need candidates.
  const rows = await fetchTagRows(supabase, user.id);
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
