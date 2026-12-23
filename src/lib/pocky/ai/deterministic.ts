/**
 * Deterministic reply templates for Pocky AI.
 *
 * The router can answer common intents without an LLM (spec Lampiran A.3).
 * These functions turn the matching read-tool output into a short, honest
 * ID/EN reply: template text is fixed, every number comes from the tool data
 * and amounts are always rendered per currency (never summed across them).
 *
 * Pure module: no IO, no Supabase types. `data` is `unknown` on purpose so the
 * templates stay decoupled from `tools.server.ts` and tolerate a partial or
 * failed tool result (null renders the "unavailable" line).
 */

import { formatCurrency } from "@/lib/utils/currency";

export type PockyLanguage = "id" | "en";

type UnknownRecord = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Safe narrowing helpers
// ---------------------------------------------------------------------------

function asRecord(value: unknown): UnknownRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as UnknownRecord;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function money(amount: number, currency: string): string {
  return formatCurrency(amount, currency);
}

function text(language: PockyLanguage, id: string, en: string): string {
  return language === "en" ? en : id;
}

/** Shown when the backing tool failed or the row has no data at all. */
export function unavailableReply(language: PockyLanguage): string {
  return text(
    language,
    "Datanya belum bisa gue ambil sekarang. Coba lagi sebentar lagi ya.",
    "I couldn't load that data right now. Try again in a moment.",
  );
}

// ---------------------------------------------------------------------------
// Intent templates
// ---------------------------------------------------------------------------

/** "hai pocky" - short greeting that points at what Pocky can check. */
export function greetingReply(language: PockyLanguage): string {
  return text(
    language,
    "Hai, gue Pocky - companion keuangan lo di Pocketly. Mau cek saldo, pengeluaran, budget, tagihan, atau kartu kredit? Tanya aja.",
    "Hi, I'm Pocky - your finance companion in Pocketly. Want to check balances, spending, budgets, bills, or credit cards? Just ask.",
  );
}

/** "bisa apa" / "help" - capability list. */
export function helpReply(language: PockyLanguage): string {
  return text(
    language,
    "Gue bisa bantu soal saldo akun, pengeluaran, budget, tagihan jatuh tempo, kartu kredit, goal, utang, investasi, split bill, dan fitur Pocketly lainnya. Contoh: \"saldo gue berapa?\" atau \"bulan ini habis berapa?\"",
    "I can help with account balances, spending, budgets, bills due, credit cards, goals, debts, investments, split bills and other Pocketly features. Try \"what are my balances?\" or \"how much did I spend this month?\"",
  );
}

interface CurrencyTotal {
  currency: string;
  amount: number;
}

function currencyTotals(value: unknown): CurrencyTotal[] {
  const totals: CurrencyTotal[] = [];
  for (const entry of asArray(value)) {
    const row = asRecord(entry);
    if (!row) continue;
    const currency = asString(row.currency);
    const amount = asNumber(row.amount);
    if (currency && amount !== null) totals.push({ currency, amount });
  }
  return totals;
}

/**
 * getAccountBalances -> liquid money and credit-card debt per currency plus
 * the largest accounts. The two totals are always rendered separately: a
 * card's negative balance is money owed, never spendable cash, so they are
 * never merged into one number (and never summed across currencies).
 */
export function balancesReply(data: unknown, language: PockyLanguage): string {
  const record = asRecord(data);
  if (!record) return unavailableReply(language);

  // Legacy rows (pre-split contract) only had byCurrency: treat it as liquid.
  const liquid = currencyTotals(record.liquidByCurrency ?? record.byCurrency);
  const cardOutstanding = currencyTotals(record.cardOutstandingByCurrency);
  const accounts: Array<{ name: string; type: string | null; currency: string; balance: number }> = [];
  for (const entry of asArray(record.accounts)) {
    const row = asRecord(entry);
    if (!row) continue;
    const name = asString(row.name);
    const currency = asString(row.currency);
    const balance = asNumber(row.balance);
    if (name && currency && balance !== null) {
      accounts.push({ name, type: asString(row.type), currency, balance });
    }
  }

  if (liquid.length === 0 && cardOutstanding.length === 0 && accounts.length === 0) {
    return text(language, "Kamu belum punya akun aktif.", "You have no active accounts yet.");
  }

  const count = asNumber(record.accountCount);
  const lines = [
    text(
      language,
      count !== null ? `Saldo kamu (${count} akun):` : "Saldo kamu:",
      count !== null ? `Your balances (${count} accounts):` : "Your balances:",
    ),
  ];
  if (liquid.length > 0) {
    lines.push(text(language, "Saldo cair:", "Liquid balance:"));
    for (const total of liquid) {
      lines.push(`${total.currency}: ${money(total.amount, total.currency)}`);
    }
  }
  if (cardOutstanding.length > 0) {
    lines.push(text(language, "Tagihan kartu kredit:", "Credit card outstanding:"));
    for (const total of cardOutstanding) {
      lines.push(`${total.currency}: ${money(total.amount, total.currency)}`);
    }
  }
  for (const account of accounts.slice(0, 4)) {
    const kind = account.type ? ` (${account.type})` : "";
    lines.push(`- ${account.name}${kind}: ${money(account.balance, account.currency)}`);
  }
  return lines.join("\n");
}

/**
 * One neutral note for the system categories (Loan & Debt, Savings...) that
 * are part of the expense totals, each with its own currency. Entries are
 * listed side by side, never added into a single cross-currency number.
 */
function systemCategoriesNote(value: unknown, language: PockyLanguage): string | null {
  const entries: string[] = [];
  for (const item of asArray(value)) {
    const row = asRecord(item);
    if (!row) continue;
    const name = asString(row.name);
    const currency = asString(row.currency);
    const amount = asNumber(row.amount);
    if (!name || !currency || amount === null) continue;
    entries.push(`${name} ${money(amount, currency)}`);
  }
  if (entries.length === 0) return null;
  const shown = entries.slice(0, 4);
  const suffix = entries.length > shown.length ? "…" : "";
  return text(
    language,
    `Catatan: termasuk kategori sistem - ${shown.join("; ")}${suffix}`,
    `Note: includes system categories - ${shown.join("; ")}${suffix}`,
  );
}

const SHORT_MONTHS: Record<PockyLanguage, readonly string[]> = {
  id: ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

/** "2026-11-01".."2026-11-23" -> "1–23 Nov"; null when the range is unusable. */
function shortRangeLabel(range: UnknownRecord | null, language: PockyLanguage): string | null {
  if (!range) return null;
  const dayMonth = (value: unknown): string | null => {
    const date = asString(value);
    if (!date) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) return date;
    const month = SHORT_MONTHS[language][Number(match[2]) - 1];
    return month ? `${Number(match[3])} ${month}` : null;
  };
  const from = dayMonth(range.startDate);
  const to = dayMonth(range.endDate);
  if (!from || !to) return from ?? to;
  return `${from}–${to}`;
}

/** getSpendingSummary -> income/expense/net per currency plus top categories. */
export function spendingReply(data: unknown, language: PockyLanguage): string {
  const record = asRecord(data);
  if (!record) return unavailableReply(language);

  const lines: string[] = [];
  for (const entry of asArray(record.byCurrency)) {
    const row = asRecord(entry);
    if (!row) continue;
    const currency = asString(row.currency);
    if (!currency) continue;
    const income = asNumber(row.income) ?? 0;
    const expense = asNumber(row.expense) ?? 0;
    const net = asNumber(row.net) ?? income - expense;
    lines.push(
      text(
        language,
        `${currency}: keluar ${money(expense, currency)}, masuk ${money(income, currency)}, net ${money(net, currency)}`,
        `${currency}: spent ${money(expense, currency)}, received ${money(income, currency)}, net ${money(net, currency)}`,
      ),
    );
    const top = asArray(row.topCategories)
      .map(asRecord)
      .filter((category): category is UnknownRecord => category !== null)
      .slice(0, 2)
      .map((category) => {
        const name = asString(category.name);
        const amount = asNumber(category.amount);
        return name && amount !== null ? `${name} ${money(amount, currency)}` : null;
      })
      .filter((line): line is string => line !== null);
    if (top.length > 0) {
      lines.push(`  ${text(language, "Terbesar", "Top")}: ${top.join(", ")}`);
    }
    // Period comparison computed by the tool (never by the model): direction,
    // amount and percentage against the equally-long previous window. Only a
    // complete pair of scans is compared - a capped one would show a delta of
    // half a period as if it meant something.
    const comparison = asRecord(row.comparison);
    const status = asString(comparison?.status);
    const expenseDelta = asRecord(asRecord(comparison?.delta)?.expense);
    const deltaAmount = asNumber(expenseDelta?.amount);
    const deltaPct = asNumber(expenseDelta?.pct);
    if (
      comparison &&
      status === "ok" &&
      record.totalsComplete !== false &&
      deltaAmount !== null &&
      deltaAmount !== 0
    ) {
      const direction =
        deltaAmount > 0
          ? text(language, "naik", "up")
          : text(language, "turun", "down");
      const percent = deltaPct !== null ? ` (${deltaPct}%)` : "";
      const previousLabel =
        shortRangeLabel(asRecord(record.compareRange), language) ??
        text(language, "periode sebelumnya", "the previous period");
      lines.push(
        `  ${text(language, "Pengeluaran", "Expense")} ${direction} ${money(Math.abs(deltaAmount), currency)}${percent} ${text(language, "vs", "vs")} ${previousLabel}`,
      );
      const driver = asArray(comparison.expenseDrivers)
        .map(asRecord)
        .filter((entry): entry is UnknownRecord => entry !== null)
        .map((entry) => ({ name: asString(entry.name), delta: asNumber(entry.delta) }))
        .find(
          (entry) =>
            entry.name !== null &&
            entry.delta !== null &&
            entry.delta !== 0 &&
            Math.sign(entry.delta) === Math.sign(deltaAmount),
        );
      if (driver?.name && driver.delta !== null) {
        const sign = driver.delta > 0 ? "+" : "-";
        lines.push(
          `  ${text(language, "Pendorong", "Driver")}: ${driver.name} ${sign}${money(Math.abs(driver.delta), currency)}`,
        );
      }
    }
  }

  const note = systemCategoriesNote(record.systemCategories, language);
  // A capped ledger scan is a partial sum: say so instead of presenting it
  // as the period total.
  const partial =
    record.truncated === true
      ? text(
          language,
          "Angka ini sebagian: pemindaian kena batas aman.",
          "These numbers are partial: the scan hit its safety cap.",
        )
      : null;
  if (lines.length === 0) {
    const empty = text(
      language,
      "Belum ada transaksi di periode ini.",
      "No transactions in this period yet.",
    );
    return [empty, note, partial].filter((line): line is string => Boolean(line)).join("\n");
  }
  return [
    text(language, "Ringkasan pengeluaran:", "Spending summary:"),
    ...lines,
    ...(note ? [note] : []),
    ...(partial ? [partial] : []),
  ].join("\n");
}

/** getBudgetStatus -> limit vs spent per currency plus the tightest budgets. */
export function budgetReply(data: unknown, language: PockyLanguage): string {
  const record = asRecord(data);
  if (!record) return unavailableReply(language);

  const total = asNumber(record.totalBudgets) ?? 0;
  if (total === 0) {
    return text(language, "Belum ada budget bulan ini.", "No budgets set for this month yet.");
  }
  const over = asNumber(record.overCount) ?? 0;
  const near = asNumber(record.nearCount) ?? 0;
  const flags = [
    over > 0 ? text(language, `${over} over`, `${over} over`) : "",
    near > 0 ? text(language, `${near} mendekati limit`, `${near} near limit`) : "",
  ].filter(Boolean);
  const lines = [
    text(
      language,
      `Budget bulan ini (${total}${flags.length > 0 ? `, ${flags.join(", ")}` : ""}):`,
      `Budget this month (${total}${flags.length > 0 ? `, ${flags.join(", ")}` : ""}):`,
    ),
  ];

  for (const entry of asArray(record.byCurrency)) {
    const row = asRecord(entry);
    if (!row) continue;
    const currency = asString(row.currency);
    if (!currency) continue;
    const limit = asNumber(row.limit) ?? 0;
    const spent = asNumber(row.spent) ?? 0;
    const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
    lines.push(`${currency}: ${money(spent, currency)} / ${money(limit, currency)} (${pct}%)`);
  }
  for (const entry of asArray(record.budgets).slice(0, 3)) {
    const row = asRecord(entry);
    if (!row) continue;
    const category = asString(row.category);
    const currency = asString(row.currency);
    if (!category || !currency) continue;
    const limit = asNumber(row.limit) ?? 0;
    const spent = asNumber(row.spent) ?? 0;
    const pct = asNumber(row.pct) ?? 0;
    lines.push(
      `- ${category}: ${pct}% (${money(spent, currency)} / ${money(limit, currency)})`,
    );
  }
  if (record.truncated === true) {
    lines.push(
      text(
        language,
        "Angka ini sebagian: pemindaian kena batas aman.",
        "These numbers are partial: the scan hit its safety cap.",
      ),
    );
  }
  return lines.join("\n");
}

/** getDueItems -> the next bills, with overdue and minimum payment hints. */
export function dueReply(data: unknown, language: PockyLanguage): string {
  const record = asRecord(data);
  if (!record) return unavailableReply(language);

  const horizon = asNumber(record.horizonDays) ?? 30;
  const total = asNumber(record.total) ?? asArray(record.items).length;
  const overdue = asNumber(record.overdueCount) ?? 0;
  if (total === 0) {
    return text(
      language,
      `Tidak ada tagihan dalam ${horizon} hari ke depan.`,
      `Nothing due in the next ${horizon} days.`,
    );
  }

  const flags = overdue > 0 ? text(language, `, ${overdue} telat`, `, ${overdue} overdue`) : "";
  const lines = [
    text(
      language,
      `Jatuh tempo ${horizon} hari ke depan (${total}${flags}):`,
      `Due in the next ${horizon} days (${total}${flags}):`,
    ),
  ];
  let shown = 0;
  for (const entry of asArray(record.items)) {
    if (shown >= 5) break;
    const row = asRecord(entry);
    if (!row) continue;
    const title = asString(row.title) ?? text(language, "Tagihan", "Bill");
    const currency = asString(row.currency) ?? "IDR";
    const amount = asNumber(row.amount) ?? 0;
    const dueDate = asString(row.dueDate) ?? "";
    const minPayment = asNumber(row.minPayment);
    let line = `- ${dueDate ? `${dueDate} ` : ""}${title}: ${money(amount, currency)}`;
    if (minPayment !== null && minPayment > 0) {
      line += text(language, ` (min ${money(minPayment, currency)})`, ` (min ${money(minPayment, currency)})`);
    }
    if (row.overdue === true) line += text(language, " (telat)", " (overdue)");
    lines.push(line);
    shown += 1;
  }
  if (total > shown) lines.push(text(language, "…dan lainnya.", "…and more."));
  if (record.truncated === true) {
    lines.push(
      text(
        language,
        "Angka ini sebagian: pemindaian kena batas aman.",
        "These numbers are partial: the scan hit its safety cap.",
      ),
    );
  }
  return lines.join("\n");
}

/** getCreditCardStatus -> outstanding, limit, remaining limit and due date. */
export function cardReply(data: unknown, language: PockyLanguage): string {
  const record = asRecord(data);
  if (!record) return unavailableReply(language);

  const cards = asArray(record.cards)
    .map(asRecord)
    .filter((card): card is UnknownRecord => card !== null);
  if (cards.length === 0) {
    return text(language, "Belum ada kartu kredit aktif.", "You have no active credit cards.");
  }

  const lines = [text(language, "Kartu kredit:", "Credit cards:")];
  for (const card of cards.slice(0, 4)) {
    const name = asString(card.name) ?? text(language, "Kartu", "Card");
    const currency = asString(card.currency) ?? "IDR";
    const outstanding = asNumber(card.outstanding) ?? 0;
    const limit = asNumber(card.creditLimit);
    const available = asNumber(card.availableLimit);
    const dueDate = asString(card.nextDueDate);
    const minPayment = asNumber(card.minimumPayment);

    let line = `- ${name}: ${money(outstanding, currency)}`;
    if (limit !== null) {
      line += text(
        language,
        ` dari limit ${money(limit, currency)}`,
        ` of ${money(limit, currency)} limit`,
      );
    }
    if (available !== null) {
      line += text(language, ` (sisa ${money(available, currency)})`, ` (${money(available, currency)} left)`);
    }
    if (dueDate) line += text(language, `, jatuh tempo ${dueDate}`, `, due ${dueDate}`);
    if (minPayment !== null && minPayment > 0) {
      line += `, min ${money(minPayment, currency)}`;
    }
    lines.push(line);
  }
  return lines.join("\n");
}
