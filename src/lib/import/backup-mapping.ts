/**
 * Pure helpers for importing a Pocketly JSON backup (export v1/v2).
 *
 * The backup payload stores raw rows either under `tables` (format v2) or at
 * the top level (legacy v1). Everything here is DB-free so it can be unit
 * tested with node:test.
 */

export type BackupRow = Record<string, unknown>;

/** Sections this importer understands (financial core). */
export const IMPORTABLE_SECTIONS = [
  "accounts",
  "creditCardStatements",
  "categories",
  "budgets",
  "transactions",
  "transactionSplits",
  "transfers",
  "debts",
  "debtPayments",
  "debtInstallments",
  "debtAllocations",
  "goals",
  "goalDeposits",
  "recurring",
  "stockHoldings",
  "stockTrades",
  "cryptoHoldings",
  "cryptoTrades",
  "etfHoldings",
  "etfTrades",
  "userSettings",
] as const;

export type ImportableSection = (typeof IMPORTABLE_SECTIONS)[number];

/** Sections required for a coherent restore. */
export const REQUIRED_SECTIONS: ImportableSection[] = [
  "accounts",
  "categories",
  "transactions",
];

export interface BackupShape {
  ok: boolean;
  formatVersion: number | null;
  exportedAt: string | null;
  tables: Partial<Record<string, BackupRow[]>>;
  errors: string[];
  warnings: string[];
}

/** Accept both `{ tables: {...} }` (v2) and top-level arrays (legacy v1). */
export function readBackupTables(payload: unknown): Partial<Record<string, BackupRow[]>> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  const root = payload as Record<string, unknown>;
  const source =
    root.tables && typeof root.tables === "object" && !Array.isArray(root.tables)
      ? (root.tables as Record<string, unknown>)
      : root;
  const out: Partial<Record<string, BackupRow[]>> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!Array.isArray(value)) continue;
    out[key] = value.filter(
      (row): row is BackupRow => !!row && typeof row === "object" && !Array.isArray(row),
    );
  }
  return out;
}

function countLabel(key: string, rows: BackupRow[]): string {
  return `${key} (${rows.length})`;
}

/** Validate a parsed backup file before any write happens. */
export function validateBackupShape(payload: unknown): BackupShape {
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      ok: false,
      formatVersion: null,
      exportedAt: null,
      tables: {},
      errors: ["File JSON tidak valid."],
      warnings,
    };
  }

  const root = payload as Record<string, unknown>;
  const formatVersion =
    typeof root.formatVersion === "number" ? root.formatVersion : null;
  const exportedAt = typeof root.exportedAt === "string" ? root.exportedAt : null;
  const tables = readBackupTables(payload);

  for (const key of REQUIRED_SECTIONS) {
    if (!tables[key] || tables[key]!.length === 0) {
      errors.push(`Bagian "${key}" tidak ada di file.`);
    }
  }

  const known = new Set<string>(IMPORTABLE_SECTIONS);
  const skipped = Object.keys(tables).filter(
    (key) => !known.has(key) && (tables[key]?.length ?? 0) > 0,
  );
  if (skipped.length > 0) {
    warnings.push(
      `Bagian berikut tidak diimpor: ${skipped
        .map((key) => countLabel(key, tables[key] ?? []))
        .join(", ")}.`,
    );
  }

  const hasLegs =
    (tables.transactionSplits?.length ?? 0) > 0 ||
    (tables.transactions ?? []).some((tx) => Array.isArray(tx.payments));
  if (!hasLegs) {
    warnings.push(
      "File tidak memuat leg pembayaran (transaction_splits); setiap transaksi dipulihkan sebagai satu akun.",
    );
  }

  return {
    ok: errors.length === 0,
    formatVersion,
    exportedAt,
    tables,
    errors,
    warnings,
  };
}

/**
 * Parent categories must be inserted before children (self FK). Cycles are
 * impossible in valid data, but a malformed file must not hang: a visited set
 * caps the depth walk at the first repeated ancestor.
 */
export function orderCategoriesByDepth(categories: BackupRow[]): BackupRow[] {
  const byId = new Map(categories.map((c) => [String(c.id), c]));
  const depthOf = (category: BackupRow): number => {
    let depth = 0;
    const seen = new Set<string>();
    let parentId = category.parent_id ? String(category.parent_id) : null;
    while (parentId && byId.has(parentId) && !seen.has(parentId)) {
      seen.add(parentId);
      depth += 1;
      const parent = byId.get(parentId)!;
      parentId = parent.parent_id ? String(parent.parent_id) : null;
    }
    return depth;
  };
  return categories
    .map((row) => ({ row, depth: depthOf(row) }))
    .sort((a, b) => a.depth - b.depth)
    .map((entry) => entry.row);
}

/** Remap one foreign key through an old→new id map; null when unknown. */
export function mapId(
  map: ReadonlyMap<string, string>,
  oldId: unknown,
): string | null {
  if (oldId === null || oldId === undefined || oldId === "") return null;
  return map.get(String(oldId)) ?? null;
}

/**
 * Rewrite module reference tags ([Ref:goal-<uuid>] / [Ref:debt-<uuid>]) and
 * any other embedded old ids to their new ids, so the restored ledger rows
 * still point at the restored goal/debt records.
 */
export function rewriteEmbeddedIds(
  text: string | null | undefined,
  map: ReadonlyMap<string, string>,
): string | null {
  if (!text) return text ?? null;
  let out = text;
  for (const [oldId, newId] of map) {
    if (oldId && out.includes(oldId)) out = out.split(oldId).join(newId);
  }
  return out;
}

/**
 * Reconcile imported categories against the target account's pre-seeded
 * default categories: same name+type default rows reuse the existing id
 * instead of duplicating the default set.
 */
export function reconcileCategoryIds(
  source: BackupRow[],
  target: Array<{ id: string; name: string; type: string; is_default?: boolean }>,
): { reuse: Map<string, string>; toInsert: BackupRow[] } {
  const key = (name: unknown, type: unknown) =>
    `${String(name ?? "").trim().toLowerCase()}|${String(type ?? "")}`;
  const existing = new Map(
    target.filter((c) => c.is_default).map((c) => [key(c.name, c.type), c.id]),
  );
  const reuse = new Map<string, string>();
  const toInsert: BackupRow[] = [];
  for (const row of source) {
    const match = row.id ? existing.get(key(row.name, row.type)) : undefined;
    if (match) {
      reuse.set(String(row.id), match);
    } else {
      toInsert.push(row);
    }
  }
  return { reuse, toInsert };
}
