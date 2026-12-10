/**
 * Sumber kebenaran tunggal untuk normalisasi hashtag/tag.
 * Dipakai action, komponen, audit, dan aturan tag supaya aturan casing,
 * panjang, dan karakter selalu sama di semua jalur.
 */

import { stripSystemTags } from "@/lib/utils/bracket-tags";

export const HASHTAG_REGEX = /#[a-zA-Z0-9_-]+/g;
export const TAG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const MAX_TAGS_PER_TRANSACTION = 10;

/** `#Foo-Bar` -> `foo-bar`. Mengembalikan null untuk input kosong/tidak valid. */
export function normalizeTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.replace(/^#/, "").toLowerCase().trim();
  return TAG_PATTERN.test(clean) ? clean : null;
}

/** Ambil semua hashtag dari deskripsi (sudah dinormalisasi, tanpa duplikat). */
export function extractHashtags(description?: string | null): string[] {
  if (!description) return [];
  const out = new Set<string>();
  const matches = description.match(HASHTAG_REGEX) ?? [];
  for (const match of matches) {
    const tag = normalizeTag(match);
    if (tag) out.add(tag);
  }
  return Array.from(out);
}

/** Normalisasi array tag dari mana pun (DB, input UI, atau aturan). */
export function normalizeTagList(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const raw of tags) {
    const tag = normalizeTag(raw);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out.slice(0, MAX_TAGS_PER_TRANSACTION);
}

/**
 * Gabungkan tag eksplisit dan hashtag di deskripsi menjadi satu array bersih.
 * Bracket sistem ([Items]/[Charges]/[Memo]/...) dibuang dulu supaya
 * nama item/biaya di dalamnya (mis. "Kopi #1") tidak menjadi tag hantu —
 * sama seperti parser form yang membuang bracket sebelum regex hashtag.
 */
export function buildTransactionTags(
  description?: string | null,
  explicitTags?: string[],
): string[] {
  return normalizeTagList([
    ...normalizeTagList(explicitTags),
    ...extractHashtags(stripSystemTags(description ?? "")),
  ]);
}
