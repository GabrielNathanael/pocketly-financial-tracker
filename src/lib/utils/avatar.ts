import { Avatar, Style } from "@dicebear/core";
import micahDef from "@dicebear/styles/micah.json" with { type: "json" };
import bigSmileDef from "@dicebear/styles/big-smile.json" with { type: "json" };

/**
 * Avatar ilustrasi (DiceBear) yang di-generate di browser.
 * - Seed disimpan di database, bukan gambarnya -> avatar kecil & selalu sama.
 * - Nggak ada request ke server pihak ketiga (nama peserta nggak keluar dari device).
 */

export const AVATAR_STYLE_IDS = ["micah", "big-smile", "jonna"] as const;

export type AvatarStyleId = (typeof AVATAR_STYLE_IDS)[number];

const STYLE_DEFS: Record<Exclude<AvatarStyleId, "jonna">, unknown> = {
  micah: micahDef,
  "big-smile": bigSmileDef,
};

const JONNA_ASSETS: Record<string, string> = {
  "avatar-4": "/avatars/jonna/avatar-4.svg",
  "avatar-36": "/avatars/jonna/avatar-36.svg",
  "avatar-5": "/avatars/jonna/avatar-5.svg",
  "avatar-16": "/avatars/jonna/avatar-16.svg",
};

export function getAvatarImageSrc(styleId?: string | null, seed?: string | null) {
  return styleId === "jonna" && seed ? JONNA_ASSETS[seed] ?? null : null;
}

/** Style yang dipakai kalau peserta belum memilih avatar. */
export const DEFAULT_AVATAR_STYLE: Exclude<AvatarStyleId, "jonna"> = "micah";

/**
 * Seed per style. Tiap style berisi 4 cowok + 4 cewek.
 * Semua seed sudah dicek manual (render + lihat):
 *  - SELALU punya rambut (nggak ada yang botak)
 *  - ekspresinya positif/neutral (nggak ada yang mengekrut / mengerutu / sedih)
 */
export const AVATAR_SEEDS_BY_STYLE: Record<AvatarStyleId, readonly string[]> = {
  // 4 cowok
  micah: [
    "avatar-22",
    "avatar-36",
    "avatar-39",
    "avatar-67",
    // 4 cewek
    "avatar-5",
    "avatar-24",
    "avatar-38",
    "avatar-51",
  ],
  // 4 cowok
  "big-smile": [
    "avatar-8",
    "avatar-11",
    "avatar-41",
    "avatar-46",
    // 4 cewek
    "avatar-12",
    "avatar-13",
    "avatar-52",
    "avatar-56",
  ],
  // 2 cowok, lalu 2 cewek. Dirender statis karena Jonna memakai schema DiceBear v11.
  jonna: ["avatar-4", "avatar-36", "avatar-5", "avatar-16"],
};

export type AvatarRef = { style: string | null; seed: string | null };

export function isAvatarStyleId(value: unknown): value is AvatarStyleId {
  return typeof value === "string" && (AVATAR_STYLE_IDS as readonly string[]).includes(value);
}

/** Opsi avatar untuk picker: 2 style x 8 seed = 16 pilihan. */
export function buildAvatarOptions(): AvatarRef[] {
  const out: AvatarRef[] = [];
  for (const style of AVATAR_STYLE_IDS) {
    for (const seed of AVATAR_SEEDS_BY_STYLE[style]) {
      out.push({ style, seed });
    }
  }
  return out;
}

/** Avatar default (kalau belum ada yang dipilih): style + seed dari nama. */
export function defaultAvatarFor(name: string): AvatarRef {
  const n = (name || "").trim() || "pocketly";
  let h = 0;
  for (let i = 0; i < n.length; i++) {
    h = (h << 5) - h + n.charCodeAt(i);
    h |= 0;
  }
  const abs = Math.abs(h);
  const style = AVATAR_STYLE_IDS[abs % AVATAR_STYLE_IDS.length];
  const seeds = AVATAR_SEEDS_BY_STYLE[style];
  const seed = seeds[Math.floor(abs / AVATAR_STYLE_IDS.length) % seeds.length];
  return { style, seed };
}

/**
 * Avatar random untuk peserta baru: pilih dari semua opsi yang belum dipakai.
 * Kalau semua opsi sudah terpakai, bebas pilih mana saja (duplikasi tak terhindarkan).
 */
export function randomAvatarFor(
  used: Iterable<{ style?: string | null; seed?: string | null }> = [],
): AvatarRef {
  const usedKeys = new Set<string>();
  for (const u of used) {
    if (u?.style && u?.seed) usedKeys.add(`${u.style}::${u.seed}`);
  }
  const options = buildAvatarOptions();
  const pool = options.filter((o) => !usedKeys.has(`${o.style}::${o.seed}`));
  const source = pool.length > 0 ? pool : options;
  return source[Math.floor(Math.random() * source.length)];
}

// Palette kulit sengaja agak lebih cerah (masih hangat/natural, bukan pucat).
const MICHAH_BASE_COLORS = ["f9c9b6", "f2d3b1", "f5cfa0", "ecad80", "f7dcc8"] as const;
const BIG_SMILE_SKIN_COLORS = ["ffe1c4", "f5d0a9", "ffd5b8", "e8bc8a", "fce5d0"] as const;

const cache = new Map<string, string>();

/** Generate SVG string untuk (style, seed). Metadata dibuang biar ringan. */
export function renderAvatarSvg(styleId?: string | null, seed?: string | null): string {
  if (styleId === "jonna") return "";
  const style: Exclude<AvatarStyleId, "jonna"> =
    styleId === "micah"
      ? "micah"
      : styleId === "big-smile"
        ? "big-smile"
        : DEFAULT_AVATAR_STYLE;
  const s = seed || "pocketly";
  const key = `${style}::${s}`;
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const options =
      style === "micah"
        ? { seed: s, size: 120, baseColor: [...MICHAH_BASE_COLORS] }
        : { seed: s, size: 120, skinColor: [...BIG_SMILE_SKIN_COLORS] };
    const avatar = new Avatar(new Style(STYLE_DEFS[style] as never), options);
    const svg = avatar
      .toString()
      //_metadata berat & gak perlu
      .replace(/<metadata[\s\S]*?<\/metadata>/, "")
      // pastikan ikut ngikutin ukuran container
      .replace("<svg ", '<svg width="100%" height="100%" preserveAspectRatio="xMidYMid meet" ');
    cache.set(key, svg);
    return svg;
  } catch {
    return "";
  }
}
