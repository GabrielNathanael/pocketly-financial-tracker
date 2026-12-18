import { parseISO } from "date-fns";
import { calculateNextDueDate } from "@/lib/utils/recurring";
import { zonedDateToUtc, getZonedTimeOfDay } from "@/lib/utils/date";
import { roundMoney } from "@/lib/utils/currency";
import { normalizeCurrencyCode } from "@/lib/constants/currencies";
import type { AccountType, RecurringFrequency, TagRule } from "@/types/database";
import { applyTagRules } from "@/lib/tags/tag-rules";
import { canGoNegative } from "@/lib/utils/balance-guard";

/**
 * Minimal Supabase client surface needed by the helper.
 * Works with both the user-scoped server client and the service-role
 * admin client (cron), since balance is maintained by the DB trigger.
 */
export interface RecurringSupabaseClient {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: unknown) => {
        eq: (column: string, value: unknown) => {
          single: () => PromiseLike<{ data: Record<string, unknown> | null; error: { message?: string } | null }>;
        };
      };
    };
    insert: (values: unknown) => {
      select: (columns: string) => {
        single: () => PromiseLike<{ data: { id: string } | null; error: { message?: string } | null }>;
      };
    };
    update: (values: unknown) => {
      eq: (
        column: string,
        value: unknown,
      ) => PromiseLike<{ error: { message?: string } | null }> & {
        eq: (
          column: string,
          value: unknown,
        ) => PromiseLike<{ error: { message?: string } | null }> & {
          eq: (
            column: string,
            value: unknown,
          ) => {
            select: (
              columns: string,
            ) => PromiseLike<{
              data: Array<Record<string, unknown>> | null;
              error: { message?: string } | null;
            }>;
          };
        };
      };
    };
  };
}

export interface DueRecurringRule {
  id: string;
  user_id: string;
  name: string;
  type: string;
  amount: number | string;
  currency: string;
  account_id: string;
  category_id: string | null;
  frequency: string;
  interval_count: number;
  next_due_date: string;
  end_date: string | null;
  is_active: boolean;
  notes: string | null;
  start_date?: string | null;
  last_processed_date?: string | null;
  anchor_day?: number | null;
}

export type ProcessDueResult =
  | {
      ok: true;
      transactionId: string;
      processedDate: string;
      nextDueDate: string;
      shouldDeactivate: boolean;
    }
  | {
      ok: false;
      reason:
        | "no_category"
        | "no_account"
        | "currency_mismatch"
        | "insufficient_balance"
        | "insert_failed"
        | "update_failed"
        | "conflict";
      error?: string;
    };

/**
 * Deactivate templates whose end_date already precedes next_due_date.
 * Such rows can never be processed (cron requires next_due <= end_date)
 * and never reach the post-insert deactivation, so without this sweep
 * they linger as permanently "overdue". Returns how many were deactivated.
 */
export async function deactivateStuckEndedRules(
  supabase: RecurringSupabaseClient,
): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client = supabase as any;
  const { data } = await client
    .from("recurring_transactions")
    .select("id, user_id, next_due_date, end_date")
    .eq("is_active", true)
    .not("end_date", "is", null);
  let count = 0;
  for (const row of (data ?? []) as Array<{
    id: string;
    user_id: string;
    next_due_date: string;
    end_date: string;
  }>) {
    if (String(row.next_due_date).slice(0, 10) <= String(row.end_date).slice(0, 10)) continue;
    const { error } = await client
      .from("recurring_transactions")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("user_id", row.user_id)
      .eq("next_due_date", String(row.next_due_date).slice(0, 10))
      .select("id");
    if (!error) count++;
  }
  return count;
}

/**
 * Process ONE period of a recurring rule.
 * - Transaction date = the effective date itself (due date, or the manual
 *   override date) carrying the time-of-day this period is actually
 *   processed in `timeZone`. Keeping the date component intact lets cron
 *   catch-up after missed days keep the original schedule dates, while
 *   the action time-of-day keeps intraday ordering on the transactions
 *   page truthful (the old fixed noon always sandwiched entries at midday).
 * - Balance is NOT updated here: the `trg_transaction_balance` DB trigger
 *   already adjusts `accounts.current_balance` on transaction INSERT.
 *   (The old manual flow updated it a second time — double counting.)
 * - Expense respects the app's non-negative balance guard, like a normal
 *   transaction. Insufficient balance returns a reason instead of inserting.
 */
export async function processOneRecurringPeriod(
  supabase: RecurringSupabaseClient,
  rule: DueRecurringRule,
  timeZone: string = "UTC",
  /** Manual "Pay Now" override (YYYY-MM-DD). Cron leaves this empty and
   *  uses the due date itself so catch-up keeps original schedule dates. */
  overrideDate?: string,
  /** Aturan tag aktif milik user (diambil sekali per user oleh pemanggil). */
  tagRules: readonly TagRule[] = [],
): Promise<ProcessDueResult> {
  if (!rule.category_id) {
    return { ok: false, reason: "no_category" };
  }

  const { data: account, error: accErr } = await supabase
    .from("accounts")
    .select("id, current_balance, currency, type")
    .eq("id", rule.account_id)
    .eq("user_id", rule.user_id)
    .single();

  if (accErr || !account) {
    return { ok: false, reason: "no_account", error: accErr?.message };
  }

  const accountCurrency = normalizeCurrencyCode(account.currency as string | null | undefined);
  const ruleCurrency = normalizeCurrencyCode(rule.currency || accountCurrency);
  if (ruleCurrency !== accountCurrency) {
    return {
      ok: false,
      reason: "currency_mismatch",
      error: `Recurring currency (${ruleCurrency}) does not match account currency (${accountCurrency})`,
    };
  }

  const amount = roundMoney(Number(rule.amount) || 0, accountCurrency);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, reason: "insert_failed", error: "Invalid recurring amount" };
  }

  if (rule.type === "expense") {
    // Credit cards are liabilities: their balance may go negative.
    const accountType = account.type as AccountType | undefined;
    if (!accountType || !canGoNegative(accountType)) {
      const currentBal = roundMoney(Number(account.current_balance) || 0, accountCurrency);
      if (currentBal - amount < 0) {
        return { ok: false, reason: "insufficient_balance" };
      }
    }
  }

  const dueDateStr = String(rule.next_due_date).substring(0, 10);
  const processedDate = overrideDate || dueDateStr;
  const { hours, minutes, seconds } = getZonedTimeOfDay(new Date(), timeZone);
  const txDate = zonedDateToUtc(processedDate, timeZone, hours, minutes, seconds);
  const cleanDescription = rule.notes
    ? `${rule.name} - ${rule.notes}`
    : rule.name;
  const tags = applyTagRules(
    tagRules,
    {
      description: cleanDescription,
      categoryId: rule.category_id,
      accountId: rule.account_id,
      type: rule.type as "income" | "expense",
    },
    [],
  );

  const anchorDay =
    rule.anchor_day ??
    (Number(String(rule.start_date ?? dueDateStr).substring(8, 10)) || undefined);
  const nextDueDate = calculateNextDueDate(
    dueDateStr,
    rule.frequency as RecurringFrequency,
    rule.interval_count || 1,
    anchorDay,
  );
  const shouldDeactivate =
    !!rule.end_date && parseISO(nextDueDate) > parseISO(rule.end_date);

  // Claim this occurrence BEFORE inserting the transaction: the schedule
  // advances only if next_due_date still equals the value we read, so two
  // concurrent runs (daily + recurring cron, double-clicks, retries) can
  // never both book the same period. The loser gets a conflict and skips.
  const { data: claimed, error: claimErr } = await supabase
    .from("recurring_transactions")
    .update({
      next_due_date: nextDueDate,
      last_processed_date: processedDate,
      is_active: shouldDeactivate ? false : rule.is_active,
      updated_at: new Date().toISOString(),
    })
    .eq("id", rule.id)
    .eq("user_id", rule.user_id)
    .eq("next_due_date", dueDateStr)
    .select("id");

  if (claimErr) {
    return {
      ok: false,
      reason: "update_failed",
      error: claimErr.message,
    };
  }
  if (!claimed || claimed.length === 0) {
    return {
      ok: false,
      reason: "conflict",
      error: "Periode ini sudah diproses di tempat lain.",
    };
  }

  const { data: tx, error: txErr } = await supabase
    .from("transactions")
    .insert({
      user_id: rule.user_id,
      account_id: rule.account_id,
      recurring_id: rule.id,
      category_id: rule.category_id,
      type: rule.type,
      amount,
      currency: accountCurrency,
      description: cleanDescription,
      tags,
      transaction_date: txDate,
    })
    .select("id")
    .single();

  if (txErr || !tx) {
    // Compensate the claim so the next run retries this period instead of
    // silently skipping it (the schedule was already advanced above).
    await supabase
      .from("recurring_transactions")
      .update({
        next_due_date: dueDateStr,
        last_processed_date: rule.last_processed_date ?? null,
        is_active: rule.is_active,
        updated_at: new Date().toISOString(),
      })
      .eq("id", rule.id)
      .eq("user_id", rule.user_id)
      .eq("next_due_date", nextDueDate);
    return {
      ok: false,
      reason: "insert_failed",
      error: txErr?.message || "insert failed",
    };
  }

  return {
    ok: true,
    transactionId: tx.id,
    processedDate,
    nextDueDate,
    shouldDeactivate,
  };
}
