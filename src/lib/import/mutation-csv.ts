/**
 * Pure parser for bank/e-wallet mutation exports (CSV/TSV/TXT).
 *
 * Banks disagree on delimiters, header names, date formats, and whether the
 * amount is one signed column or separate debit/credit columns, so parsing is
 * template-driven: headers are auto-detected against common Indonesian and
 * English synonyms, and anything unrecognised falls back to a manual column
 * mapping in the UI. Rows come out normalised to one canonical shape; the UI
 * maps the raw bank direction ("out"/"in" for *this* statement account) onto
 * Pocketly kinds (expense/income/transfer) in the preview step.
 *
 * This module intentionally has no imports so it can run in the browser and
 * under the plain Node test runner.
 */

export type MutationRawDirection = "out" | "in";

export interface MutationColumnMapping {
  date: number | null;
  description: number | null;
  /** Signed single amount column (sign or a D/C indicator gives direction). */
  amount: number | null;
  /** Separate debit column (money leaving the statement account). */
  debit: number | null;
  /** Separate credit column (money entering the statement account). */
  credit: number | null;
  typeIndicator: number | null;
  balance: number | null;
  reference: number | null;
}

export interface ParsedMutationRow {
  /** Index into the tokenised file (0-based, includes preamble/header rows). */
  rowIndex: number;
  /** Normalised calendar date `yyyy-mm-dd`. */
  date: string;
  description: string;
  /** Absolute amount, rounded to the account currency's decimals. */
  amount: number;
  /** Direction relative to the statement account: out = debit/keluar, in = kredit/masuk. */
  rawDirection: MutationRawDirection;
  balanceAfter?: number;
  reference?: string;
  transferHint: boolean;
  duplicateInFile: boolean;
}

export interface MutationCsvAnalysis {
  tokenRows: string[][];
  delimiter: string;
  headerRowIndex: number;
  headers: string[];
  suggestedMapping: MutationColumnMapping;
  complete: boolean;
}

export interface MutationParseOutcome {
  rows: ParsedMutationRow[];
  brokenBalanceRowIndexes: number[];
  skipped: { rowNumber: number; reason: string }[];
}

export const EMPTY_MUTATION_MAPPING: MutationColumnMapping = {
  date: null,
  description: null,
  amount: null,
  debit: null,
  credit: null,
  typeIndicator: null,
  balance: null,
  reference: null,
};

const HEADER_SYNONYMS: Record<keyof MutationColumnMapping, string[]> = {
  date: ["tanggal", "tgl", "date", "transdate", "transactiondate", "postingdate", "valuedate", "waktutransaksi", "datetime", "hari"],
  description: [
    "keterangan", "uraian", "deskripsi", "description", "desc", "narasi", "catatan", "memo", "detail", "details",
    "remarks", "remark", "berita", "keterangantransaksi", "descriptiontransaksi", "transaksiketerangan", "mutasi",
  ],
  amount: ["nominal", "jumlah", "amount", "value", "total", "besaran", "transaksi", "mutationamount", "amountmutasi"],
  debit: ["debit", "debet", "dr", "withdrawal", "keluar", "pengeluaran", "penarikan", "out"],
  credit: ["credit", "kredit", "cr", "deposit", "masuk", "pemasukan", "setoran", "in", "penerimaan"],
  typeIndicator: ["type", "tipe", "jenistransaksi", "jenis", "dc", "drcr", "dbcr", "status", "arah"],
  balance: ["saldo", "saldoakhir", "balance", "runningbalance", "akhir", "saldomutasi", "newbalance", "saldoanda"],
  reference: ["referensi", "ref", "reference", "noreferensi", "refno", "referencenumber", "transactionid", "id", "notransaksi", "journalno", "kode"],
};

/** "Mutasi" alone is a description header on some exports and the signed amount on others; AMOUNT via `mutasi` is only trusted when a debit/credit split is absent. */
const DESCRIPTION_ONLY_SYNONYMS = new Set(["mutasi"]);

function normalizeHeader(cell: string): string {
  return cell.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function roundToDecimals(value: number, decimals: number): number {
  const factor = 10 ** Math.max(0, decimals);
  return Math.round(value * factor) / factor;
}

/** Split delimited text honouring double-quoted fields and embedded newlines. */
export function tokenizeDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStarted = false;

  const pushField = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted && field === "") {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }
    if (ch === delimiter) {
      pushField();
      continue;
    }
    if (ch === "\n") {
      pushRow();
      continue;
    }
    if (ch === "\r") {
      continue;
    }
    field += ch;
    fieldStarted = true;
  }
  if (field !== "" || row.length > 0 || fieldStarted) pushRow();

  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export function detectDelimiter(text: string): string {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .slice(0, 15);
  const candidates = [";", ",", "\t", "|"];
  let best = ",";
  let bestScore = -1;
  for (const candidate of candidates) {
    let score = 0;
    for (const line of lines) {
      const unquoted = line.replace(/"[^"]*"/g, "");
      score += unquoted.split(candidate).length - 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

export function suggestColumnMapping(headers: string[]): MutationColumnMapping {
  const normalized = headers.map(normalizeHeader);
  const mapping: MutationColumnMapping = { ...EMPTY_MUTATION_MAPPING };
  const used = new Set<number>();

  const findBySynonym = (field: keyof MutationColumnMapping): number | null => {
    for (const synonym of HEADER_SYNONYMS[field]) {
      if (field === "amount" && DESCRIPTION_ONLY_SYNONYMS.has(synonym)) continue;
      const idx = normalized.findIndex((h, i) => h === synonym && !used.has(i));
      if (idx >= 0) return idx;
    }
    return null;
  };

  const order: (keyof MutationColumnMapping)[] = [
    "date", "description", "debit", "credit", "amount", "typeIndicator", "balance", "reference",
  ];
  for (const field of order) {
    const idx = findBySynonym(field);
    if (idx != null) {
      mapping[field] = idx;
      used.add(idx);
    }
  }

  // "Mutasi" as the signed amount column when no debit/credit split exists.
  if (mapping.amount == null && mapping.debit == null && mapping.credit == null) {
    const idx = normalized.findIndex((h, i) => h === "mutasi" && !used.has(i));
    if (idx >= 0) mapping.amount = idx;
  }
  return mapping;
}

function mappingScore(mapping: MutationColumnMapping): number {
  let score = 0;
  if (mapping.date != null) score += 3;
  if (mapping.description != null) score += 2;
  if (mapping.amount != null) score += 2;
  if (mapping.debit != null) score += 2;
  if (mapping.credit != null) score += 2;
  if (mapping.balance != null) score += 1;
  if (mapping.reference != null) score += 1;
  return score;
}

export function isMappingComplete(mapping: MutationColumnMapping): boolean {
  return (
    mapping.date != null &&
    mapping.description != null &&
    (mapping.amount != null || mapping.debit != null || mapping.credit != null)
  );
}

export function analyzeMutationCsv(text: string): MutationCsvAnalysis {
  const clean = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(clean);
  const tokenRows = tokenizeDelimited(clean, delimiter);

  let bestIdx = -1;
  let bestScore = 0;
  let bestMapping: MutationColumnMapping = { ...EMPTY_MUTATION_MAPPING };
  const limit = Math.min(tokenRows.length, 20);
  for (let i = 0; i < limit; i++) {
    const mapping = suggestColumnMapping(tokenRows[i]);
    const score = mappingScore(mapping);
    if (mapping.date != null && score > bestScore) {
      bestScore = score;
      bestIdx = i;
      bestMapping = mapping;
    }
  }

  if (bestIdx < 0) {
    return {
      tokenRows,
      delimiter,
      headerRowIndex: -1,
      headers: [],
      suggestedMapping: { ...EMPTY_MUTATION_MAPPING },
      complete: false,
    };
  }

  return {
    tokenRows,
    delimiter,
    headerRowIndex: bestIdx,
    headers: tokenRows[bestIdx].map((h) => h.trim()),
    suggestedMapping: bestMapping,
    complete: isMappingComplete(bestMapping),
  };
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, mei: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, agu: 8, august: 8, agustus: 8,
  sep: 9, sept: 9, september: 9, oct: 10, oktober: 10, nov: 11, november: 11, dec: 12, december: 12, desember: 12, des: 12,
};

function toIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

function expandYear(y: number): number {
  if (y > 999) return y;
  return y <= 69 ? 2000 + y : 1900 + y;
}

/** Parse the date spellings bank exports use into `yyyy-mm-dd` (calendar date, no timezone shift). */
export function parseMutationDate(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const s = String(raw).trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?.*$/, "").trim();
  if (!s) return null;

  const ymd = s.match(/^(\d{4})[-/. ](\d{1,2})[-/. ](\d{1,2})$/);
  if (ymd) return toIsoDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));

  const dmyName = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})$/);
  if (dmyName) {
    const month = MONTH_NAMES[dmyName[2].toLowerCase()];
    return month ? toIsoDate(Number(dmyName[3]), month, Number(dmyName[1])) : null;
  }

  const nameDmy = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (nameDmy) {
    const month = MONTH_NAMES[nameDmy[1].toLowerCase()];
    return month ? toIsoDate(Number(nameDmy[3]), month, Number(nameDmy[2])) : null;
  }

  const numeric = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})$/);
  if (numeric) {
    const a = Number(numeric[1]);
    const b = Number(numeric[2]);
    const year = expandYear(Number(numeric[3]));
    // Indonesian exports are DMY; only read MDY when DMY is impossible.
    if (a > 12) return toIsoDate(year, b, a);
    if (b > 12) return toIsoDate(year, a, b);
    return toIsoDate(year, b, a);
  }
  return null;
}

function normalizeAmountSeparators(s: string, decimals: number): string | null {
  const count = (ch: string) => s.split(ch).length - 1;
  const dots = count(".");
  const commas = count(",");

  if (dots > 0 && commas > 0) {
    const decimalChar = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
    const thousandsChar = decimalChar === "," ? "." : ",";
    const parts = s.split(decimalChar);
    if (parts.length !== 2) return null;
    return `${parts[0].split(thousandsChar).join("")}.${parts[1].split(thousandsChar).join("")}`;
  }
  if (commas > 0) {
    if (commas > 1) return s.split(",").join("");
    const [intPart, fracPart] = s.split(",");
    if (fracPart.length === 0) return intPart;
    // "1,500" with a 0-decimal currency is thousands grouping, not 1.5.
    if (fracPart.length === 3 && intPart.length <= 3 && decimals !== 3) return intPart + fracPart;
    return `${intPart}.${fracPart}`;
  }
  if (dots > 0) {
    if (dots > 1) return s.split(".").join("");
    const [intPart, fracPart] = s.split(".");
    if (fracPart.length === 0) return intPart;
    // "1.500" with a 0-decimal currency (IDR/JPY/…) is thousands grouping.
    if (fracPart.length === 3 && intPart.length <= 3 && decimals !== 3) return intPart + fracPart;
    return `${intPart}.${fracPart}`;
  }
  return s;
}

/**
 * Parse a bank amount into a signed number: negative = money out of the
 * statement account. Handles ID format (`1.500.000,00`), EN format
 * (`1,500.00`), parentheses negatives, currency adornments, and DR/CR suffixes.
 */
export function parseMutationAmount(raw: string | null | undefined, decimals = 2): number | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;

  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }

  s = s.replace(/\s+/g, "");
  let suffixDirection: MutationRawDirection | null = null;
  const suffix = s.match(/(\d)(DR|CR|DB)$/i);
  if (suffix) {
    suffixDirection = suffix[2].toUpperCase() === "CR" ? "in" : "out";
    s = s.slice(0, -2);
  }
  s = s.replace(/^(IDR|RP|USD|SGD|EUR|GBP|MYR|JPY|\$|€|£)+/i, "");
  s = s.replace(/(IDR|USD|SGD|EUR|GBP|MYR|JPY)$/i, "");
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s)) return null;

  const normalized = normalizeAmountSeparators(s, decimals);
  if (normalized == null) return null;
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;

  const signed = suffixDirection === "out" ? -Math.abs(n) : suffixDirection === "in" ? Math.abs(n) : negative ? -n : n;
  return signed === 0 ? 0 : signed;
}

const TRANSFER_HINT_RES = [
  /\btransfer\b/i,
  /\btrsf\b/i,
  /\btrf\b/i,
  /\btf\b/i,
  /bi-?fast/i,
  /\brtgs\b/i,
  /\bskn\b/i,
  /pindah\s+dana/i,
  /antar\s+(rekening|akun|bank)/i,
];

export function hasTransferHint(description: string): boolean {
  return TRANSFER_HINT_RES.some((re) => re.test(description));
}

export function normalizeMutationDescription(description: string): string {
  return description.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Deterministic dedupe key for one imported row. The same file re-imported
 * (same account, date, amount, kind, description, reference) yields the same
 * key, so the server can skip rows that are already recorded.
 */
export function buildMutationRowKey(parts: {
  accountId: string;
  date: string;
  amount: number;
  kind: string;
  description: string;
  reference?: string | null;
}): string {
  const raw = [
    parts.accountId,
    parts.date,
    String(parts.amount),
    parts.kind,
    normalizeMutationDescription(parts.description),
    (parts.reference ?? "").trim(),
  ].join("|");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = (Math.imul(h2, 31) + code) >>> 0;
  }
  return `m1_${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}_${raw.length}`;
}

function indicatorDirection(cell: string): MutationRawDirection | null {
  const t = cell.trim().toLowerCase().replace(/[^a-z+-]/g, "");
  if (["debit", "debet", "dr", "db", "keluar", "pengeluaran", "penarikan", "out", "withdrawal", "-", "d"].includes(t)) return "out";
  if (["credit", "kredit", "cr", "masuk", "pemasukan", "setoran", "in", "deposit", "+", "c", "cr"].includes(t)) return "in";
  return null;
}

export function parseMutationRows(
  tokenRows: string[][],
  headerRowIndex: number,
  mapping: MutationColumnMapping,
  options: { decimals: number },
): MutationParseOutcome {
  if (!isMappingComplete(mapping)) {
    throw new Error("Column mapping is incomplete: date, description, and an amount column are required.");
  }
  const decimals = options.decimals;
  const rows: ParsedMutationRow[] = [];
  const skipped: MutationParseOutcome["skipped"] = [];
  const seenInFile = new Set<string>();

  const cell = (cols: string[], idx: number | null): string =>
    idx == null ? "" : (cols[idx] ?? "").trim();

  for (let i = headerRowIndex + 1; i < tokenRows.length; i++) {
    const cols = tokenRows[i];
    if (cols.every((c) => c.trim() === "")) continue;
    const rowNumber = i + 1;

    const date = parseMutationDate(cell(cols, mapping.date));
    if (!date) {
      skipped.push({ rowNumber, reason: "unreadable-date" });
      continue;
    }

    let amountAbs: number | null = null;
    let rawDirection: MutationRawDirection | null = null;

    if (mapping.amount != null) {
      const parsed = parseMutationAmount(cell(cols, mapping.amount), decimals);
      if (parsed == null) {
        skipped.push({ rowNumber, reason: "unreadable-amount" });
        continue;
      }
      const indicator = mapping.typeIndicator != null ? indicatorDirection(cell(cols, mapping.typeIndicator)) : null;
      if (indicator) {
        rawDirection = indicator;
        amountAbs = Math.abs(parsed);
      } else {
        if (parsed === 0) {
          skipped.push({ rowNumber, reason: "zero-amount" });
          continue;
        }
        rawDirection = parsed < 0 ? "out" : "in";
        amountAbs = Math.abs(parsed);
      }
    } else {
      const debitRaw = cell(cols, mapping.debit);
      const creditRaw = cell(cols, mapping.credit);
      const debit = debitRaw === "" ? 0 : Math.abs(parseMutationAmount(debitRaw, decimals) ?? NaN);
      const credit = creditRaw === "" ? 0 : Math.abs(parseMutationAmount(creditRaw, decimals) ?? NaN);
      if (!Number.isFinite(debit) || !Number.isFinite(credit)) {
        skipped.push({ rowNumber, reason: "unreadable-amount" });
        continue;
      }
      if (debit > 0 && credit > 0) {
        skipped.push({ rowNumber, reason: "both-debit-and-credit" });
        continue;
      }
      if (debit > 0) {
        rawDirection = "out";
        amountAbs = debit;
      } else if (credit > 0) {
        rawDirection = "in";
        amountAbs = credit;
      } else {
        skipped.push({ rowNumber, reason: "zero-amount" });
        continue;
      }
    }

    const amount = roundToDecimals(amountAbs, decimals);
    if (!rawDirection || !amount || amount <= 0) {
      skipped.push({ rowNumber, reason: "zero-amount" });
      continue;
    }

    const reference = cell(cols, mapping.reference).slice(0, 100) || undefined;
    let description = cell(cols, mapping.description).replace(/\s+/g, " ").slice(0, 500);
    if (!description) description = reference ?? "Mutasi bank";

    const balanceRaw = cell(cols, mapping.balance);
    const balanceParsed = balanceRaw === "" ? null : parseMutationAmount(balanceRaw, decimals);
    const balanceAfter = balanceParsed != null && Number.isFinite(balanceParsed)
      ? roundToDecimals(balanceParsed, decimals)
      : undefined;

    const dupKey = [date, String(amount), rawDirection, normalizeMutationDescription(description), reference ?? ""].join("|");
    const duplicateInFile = seenInFile.has(dupKey);
    seenInFile.add(dupKey);

    rows.push({
      rowIndex: i,
      date,
      description,
      amount,
      rawDirection,
      balanceAfter,
      reference,
      transferHint: hasTransferHint(description),
      duplicateInFile,
    });
  }

  return {
    rows,
    brokenBalanceRowIndexes: findBalanceChainBreaks(rows, decimals),
    skipped,
  };
}

/**
 * Verify the running-balance chain when the file carries a balance column.
 * Tries file order and reversed order (newest-first exports), keeps the
 * better one, and reports the rows whose balance does not continue the chain.
 */
export function findBalanceChainBreaks(rows: ParsedMutationRow[], decimals = 2): number[] {
  const withBalance = rows.filter((r) => r.balanceAfter != null);
  if (withBalance.length < 2) return [];
  const tolerance = Math.max(0.01, 10 ** -decimals) + 1e-9;

  const breaksFor = (ordered: ParsedMutationRow[]): number[] => {
    const breaks: number[] = [];
    let prev: ParsedMutationRow | null = null;
    for (const row of ordered) {
      if (prev && prev.balanceAfter != null && row.balanceAfter != null) {
        const delta = row.rawDirection === "in" ? row.amount : -row.amount;
        const expected = roundToDecimals(prev.balanceAfter + delta, decimals);
        if (Math.abs(expected - row.balanceAfter) > tolerance) breaks.push(row.rowIndex);
      }
      if (row.balanceAfter != null) prev = row;
    }
    return breaks;
  };

  const forward = breaksFor(rows);
  const reversed = breaksFor([...rows].reverse());
  return reversed.length < forward.length ? reversed : forward;
}

/** Convenience one-shot parse using auto-detected headers (used in tests). */
export function parseMutationCsv(text: string, decimals = 2): MutationParseOutcome & { headers: string[] } {
  const analysis = analyzeMutationCsv(text);
  if (analysis.headerRowIndex < 0 || !analysis.complete) {
    throw new Error("Could not detect mutation columns. Provide a manual column mapping.");
  }
  const outcome = parseMutationRows(analysis.tokenRows, analysis.headerRowIndex, analysis.suggestedMapping, { decimals });
  return { ...outcome, headers: analysis.headers };
}
