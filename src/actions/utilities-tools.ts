"use server";

import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { getLocalDateRangeBoundsUTC } from "@/lib/utils/date";
import { resolveUserTimeZone } from "@/lib/utils/timezone-server";

/**
 * Slim ledger projection for the newer utilities analyses. This is the
 * bounded-period sibling of `getUtilityExpenseTransactions`: that helper
 * requires a search/category criterion, while aggregate tools (patterns,
 * micro-spending, data health, …) need all expenses in a window. Only the
 * columns those views read are selected, every query is user-scoped, and
 * the caller chooses the window + limit (hard-capped here at 5000 rows).
 */
/** One split-payment leg (transaction_splits row) with its account name. */
export interface UtilityAnalysisPaymentLeg {
  account_id: string;
  amount: number;
  currency: string;
  sort_order: number;
  account: { name: string } | null;
}

export interface UtilityAnalysisTransaction {
  id: string;
  type: string;
  amount: number;
  currency: string;
  transaction_date: string;
  description: string | null;
  tags: string[] | null;
  items: unknown;
  category_id: string | null;
  category: { name: string } | null;
  account_id: string | null;
  /** Split-payment legs; only populated when `includePayments` is set. */
  payments?: UtilityAnalysisPaymentLeg[];
}

export interface UtilityAnalysisParams {
  startDate?: string;
  endDate?: string;
  /** Defaults to expenses only; pass ["expense", "income"] for data-health scans. */
  types?: Array<"expense" | "income">;
  limit?: number;
  /**
   * Include the `items` JSONB payload. Only data-health and price-tracker
   * read line items; every other caller should leave this off. Rows are
   * returned in mixed currencies — callers must group by `currency`.
   */
  includeItems?: boolean;
  /**
   * Include split-payment legs (`payments`) with account names. Opt-in so
   * the default projection stays byte-identical; only views that render
   * per-leg account names (e.g. data-health) should set this.
   */
  includePayments?: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Regex shape plus a real-calendar-date check (rejects e.g. 2026-99-99). */
function isValidDateString(value: string | undefined): value is string {
  if (!value || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}
const ANALYSIS_SELECT =
  "id, type, amount, currency, transaction_date, description, tags, category_id, account_id, category:categories(name)";
const ANALYSIS_SELECT_WITH_ITEMS =
  "id, type, amount, currency, transaction_date, description, tags, items, category_id, account_id, category:categories(name)";
const PAYMENTS_EMBED =
  ", payments:transaction_splits(account_id,amount,currency,sort_order,account:accounts(name))";

export async function getUtilityAnalysisTransactions(
  params: UtilityAnalysisParams = {},
): Promise<UtilityAnalysisTransaction[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const safeLimit = Math.min(
    Math.max(Number.isFinite(params.limit) ? Math.trunc(params.limit as number) : 2000, 1),
    5000,
  );
  const types = (params.types ?? ["expense"]).filter(
    (t) => t === "expense" || t === "income",
  );
  if (types.length === 0) return [];

  // A provided-but-invalid date is a caller bug: fail loudly (callers map
  // the throw to a sanitized load-failed message) instead of silently
  // widening the query to an unbounded window.
  if (params.startDate !== undefined && !isValidDateString(params.startDate)) {
    throw new Error("Invalid startDate for utility analysis transactions.");
  }
  if (params.endDate !== undefined && !isValidDateString(params.endDate)) {
    throw new Error("Invalid endDate for utility analysis transactions.");
  }
  const startDate = isValidDateString(params.startDate) ? params.startDate : undefined;
  const endDate = isValidDateString(params.endDate) ? params.endDate : undefined;

  const select =
    (params.includeItems ? ANALYSIS_SELECT_WITH_ITEMS : ANALYSIS_SELECT) +
    (params.includePayments ? PAYMENTS_EMBED : "");
  let query = supabase.from("transactions").select(select)
    .eq("user_id", user.id)
    .in("type", types);

  if (startDate || endDate) {
    const timeZone = await resolveUserTimeZone({
      supabase: supabase as never,
      userId: user.id,
    });
    if (startDate && endDate) {
      const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(startDate, endDate, timeZone);
      query = query.gte("transaction_date", startUtc).lt("transaction_date", endUtcExclusive);
    } else if (startDate) {
      const { startUtc } = getLocalDateRangeBoundsUTC(startDate, startDate, timeZone);
      query = query.gte("transaction_date", startUtc);
    } else if (endDate) {
      const { endUtcExclusive } = getLocalDateRangeBoundsUTC(endDate, endDate, timeZone);
      query = query.lt("transaction_date", endUtcExclusive);
    }
  }

  const { data, error } = await query
    .order("transaction_date", { ascending: false })
    .limit(safeLimit);

  if (error) {
    console.error("Error fetching utility analysis transactions:", error);
    // Throw so callers show a load-failed state instead of mistaking a
    // database failure for an empty ledger. Callers must never surface
    // this message (or the raw DB error) to the user.
    throw new Error("Failed to load utility analysis transactions.");
  }
  return (data ?? []) as unknown as UtilityAnalysisTransaction[];
}
