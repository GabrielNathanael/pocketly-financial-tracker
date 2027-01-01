"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { AuditLog } from "@/types/database";
import { getLocalDateRangeBoundsUTC } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";

export async function getTransactionAuditLogs(
  transactionId: string,
): Promise<AuditLog[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase
    .from("audit_logs")
    .select("*")
    .eq("user_id", user.id)
    .eq("table_name", "transactions")
    .eq("record_id", transactionId)
    .order("changed_at", { ascending: false })
    .limit(200);

  if (error) {
    console.error("Error fetching audit logs:", error);
    return [];
  }

  return attachTransactionNames(
    supabase,
    (data as unknown as AuditLog[]) || [],
    user.id,
  );
}

/**
 * Transaction audit rows only snapshot account/category IDs (plus, since
 * migration 057, embedded split legs with account IDs). Resolve display
 * names and inject `account_name` / `category_name` /
 * `splits[].account_name` into snapshot COPIES — fetched rows are not
 * mutated beyond replacing their snapshot objects with enriched copies.
 */
async function attachTransactionNames(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  logs: AuditLog[],
  userId: string,
): Promise<AuditLog[]> {
  const txLogs = logs.filter((log) => log.table_name === "transactions");
  if (txLogs.length === 0) return logs;

  const accountIds = new Set<string>();
  const categoryIds = new Set<string>();
  const collectFrom = (snapshot: unknown) => {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      return;
    }
    const row = snapshot as Record<string, unknown>;
    if (typeof row.account_id === "string") accountIds.add(row.account_id);
    if (typeof row.category_id === "string") categoryIds.add(row.category_id);
    if (Array.isArray(row.splits)) {
      for (const leg of row.splits) {
        if (leg && typeof leg === "object") {
          const legRow = leg as Record<string, unknown>;
          if (typeof legRow.account_id === "string") {
            accountIds.add(legRow.account_id);
          }
        }
      }
    }
  };
  for (const log of txLogs) {
    collectFrom(log.new_values);
    collectFrom(log.old_values);
  }
  if (accountIds.size === 0 && categoryIds.size === 0) return logs;

  const [accountsRes, categoriesRes] = await Promise.all([
    accountIds.size > 0
      ? supabase
          .from("accounts")
          .select("id, name")
          .eq("user_id", userId)
          .in("id", Array.from(accountIds))
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
    categoryIds.size > 0
      ? supabase
          .from("categories")
          .select("id, name")
          .eq("user_id", userId)
          .in("id", Array.from(categoryIds))
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
  ]);

  const accountNameById = new Map(
    (accountsRes.data ?? []).map((a) => [a.id, a.name]),
  );
  const categoryNameById = new Map(
    (categoriesRes.data ?? []).map((c) => [c.id, c.name]),
  );
  if (accountNameById.size === 0 && categoryNameById.size === 0) return logs;

  const enrich = (snapshot: unknown): unknown => {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      return snapshot;
    }
    const row = { ...(snapshot as Record<string, unknown>) };
    if (typeof row.account_id === "string") {
      const name = accountNameById.get(row.account_id);
      if (name && !row.account_name) row.account_name = name;
    }
    if (typeof row.category_id === "string") {
      const name = categoryNameById.get(row.category_id);
      if (name && !row.category_name) row.category_name = name;
    }
    if (Array.isArray(row.splits)) {
      row.splits = row.splits.map((leg) => {
        if (!leg || typeof leg !== "object") return leg;
        const legRow = { ...(leg as Record<string, unknown>) };
        if (typeof legRow.account_id === "string" && !legRow.account_name) {
          const name = accountNameById.get(legRow.account_id);
          if (name) legRow.account_name = name;
        }
        return legRow;
      });
    }
    return row;
  };

  return logs.map((log) => {
    if (log.table_name !== "transactions") return log;
    return {
      ...log,
      old_values: enrich(log.old_values) as AuditLog["old_values"],
      new_values: enrich(log.new_values) as AuditLog["new_values"],
    };
  });
}

export interface GlobalAuditLogsOptions {
  limit?: number;
  offset?: number;
  start?: string;
  end?: string;
  module?: string;
  action?: string;
  search?: string;
}

/**
 * Audit rows only snapshot the transfer table, which stores account IDs —
 * not names. Resolve them from `accounts` so the log shows real names
 * instead of the generic "Source Account → Destination Account" fallback.
 */
async function attachTransferAccountNames(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  logs: AuditLog[],
  userId: string,
): Promise<AuditLog[]> {
  const transferLogs = logs.filter((log) => log.table_name === "transfers");
  if (transferLogs.length === 0) return logs;

  const ids = new Set<string>();
  for (const log of transferLogs) {
    for (const snapshot of [log.new_values, log.old_values]) {
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        continue;
      }
      const row = snapshot as Record<string, unknown>;
      if (typeof row.from_account_id === "string") ids.add(row.from_account_id);
      if (typeof row.to_account_id === "string") ids.add(row.to_account_id);
    }
  }
  if (ids.size === 0) return logs;

  const { data: accounts } = await supabase
    .from("accounts")
    .select("id, name")
    .eq("user_id", userId)
    .in("id", Array.from(ids));

  if (!accounts?.length) return logs;
  const nameById = new Map(accounts.map((a) => [a.id, a.name]));

  for (const log of transferLogs) {
    for (const key of ["new_values", "old_values"] as const) {
      const snapshot = log[key];
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        continue;
      }
      const row = snapshot as Record<string, unknown>;
      const fromName =
        typeof row.from_account_id === "string"
          ? nameById.get(row.from_account_id)
          : undefined;
      const toName =
        typeof row.to_account_id === "string"
          ? nameById.get(row.to_account_id)
          : undefined;
      if (fromName) row.from_account_name = fromName;
      if (toName) row.to_account_name = toName;
    }
  }

  return logs;
}

/**
 * Spending-need audit rows only snapshot member UUIDs (category_ids,
 * manual_ids, excluded_ids). Resolve display names from `categories` /
 * `transactions` and inject them into each snapshot as
 * `category_names` / `transaction_names` maps (id -> name / raw
 * description). The humanizer labels members by name and falls back to a
 * short ID prefix when a name is unavailable (e.g. since-deleted rows).
 * Manual transaction labels prefer the snapshot's own `manual_meta`.
 */
async function attachSpendingNeedNames(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  logs: AuditLog[],
  userId: string,
): Promise<AuditLog[]> {
  const needLogs = logs.filter((log) => log.table_name === "spending_needs");
  if (needLogs.length === 0) return logs;

  const categoryIds = new Set<string>();
  const transactionIds = new Set<string>();
  const collect = (target: Set<string>, snap: unknown, key: string) => {
    if (!snap || typeof snap !== "object" || Array.isArray(snap)) return;
    const row = snap as Record<string, unknown>;
    const list = row[key];
    if (!Array.isArray(list)) return;
    for (const id of list) {
      if (typeof id === "string") target.add(id);
    }
  };
  for (const log of needLogs) {
    for (const snapshot of [log.new_values, log.old_values]) {
      collect(categoryIds, snapshot, "category_ids");
      collect(transactionIds, snapshot, "manual_ids");
      collect(transactionIds, snapshot, "excluded_ids");
    }
  }
  if (categoryIds.size === 0 && transactionIds.size === 0) return logs;

  const [categoriesRes, transactionsRes] = await Promise.all([
    categoryIds.size > 0
      ? supabase
          .from("categories")
          .select("id, name")
          .eq("user_id", userId)
          .in("id", Array.from(categoryIds))
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
    transactionIds.size > 0
      ? supabase
          .from("transactions")
          .select("id, description")
          .eq("user_id", userId)
          .in("id", Array.from(transactionIds))
      : Promise.resolve({
          data: [] as Array<{ id: string; description: string | null }>,
        }),
  ]);

  const categoryNames: Record<string, string> = {};
  for (const c of categoriesRes.data ?? []) categoryNames[c.id] = c.name;
  const transactionNames: Record<string, string> = {};
  for (const t of transactionsRes.data ?? []) {
    if (t.description) transactionNames[t.id] = t.description;
  }
  if (
    Object.keys(categoryNames).length === 0 &&
    Object.keys(transactionNames).length === 0
  ) {
    return logs;
  }

  for (const log of needLogs) {
    for (const key of ["new_values", "old_values"] as const) {
      const snapshot = log[key];
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        continue;
      }
      const row = snapshot as Record<string, unknown>;
      if (Object.keys(categoryNames).length > 0) {
        row.category_names = categoryNames;
      }
      if (Object.keys(transactionNames).length > 0) {
        row.transaction_names = transactionNames;
      }
    }
  }

  return logs;
}

/**
 * Investment asset event audit rows snapshot `asset_id` but not the
 * asset's display name. Resolve names so the humanizer can show which
 * asset was affected (the event row itself has no name column).
 */
async function attachInvestmentAssetNames(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  logs: AuditLog[],
  userId: string,
): Promise<AuditLog[]> {
  const eventLogs = logs.filter((log) => log.table_name === "investment_asset_events");
  if (eventLogs.length === 0) return logs;

  const assetIds = new Set<string>();
  for (const log of eventLogs) {
    for (const snapshot of [log.new_values, log.old_values]) {
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) continue;
      const row = snapshot as Record<string, unknown>;
      if (typeof row.asset_id === "string") assetIds.add(row.asset_id);
    }
  }
  if (assetIds.size === 0) return logs;

  const { data: assets } = await supabase
    .from("investment_assets")
    .select("id, name, asset_class, currency")
    .eq("user_id", userId)
    .in("id", Array.from(assetIds));

  if (!assets?.length) return logs;
  const byId = new Map(assets.map((a) => [a.id, a]));

  for (const log of eventLogs) {
    for (const key of ["new_values", "old_values"] as const) {
      const snapshot = log[key];
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) continue;
      const row = snapshot as Record<string, unknown>;
      if (typeof row.asset_id === "string") {
        const asset = byId.get(row.asset_id);
        if (asset) {
          if (!row.asset_name) row.asset_name = asset.name;
          if (!row.asset_class && asset.asset_class) row.asset_class = asset.asset_class;
          if (!row.currency && asset.currency) row.currency = asset.currency;
          if (!row.asset_currency && asset.currency) row.asset_currency = asset.currency;
        }
      }
    }
  }

  return logs;
}

export async function getGlobalAuditLogs(
  options: GlobalAuditLogsOptions = {},
): Promise<{ logs: AuditLog[]; total: number }> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { logs: [], total: 0 };
  const {
    limit = 50,
    offset = 0,
    start: startDate,
    end: endDate,
    module,
    action,
    search,
  } = options;

  let query = supabase
    .from("audit_logs")
    .select("*", { count: "exact" })
    .eq("user_id", user.id)
    .order("changed_at", { ascending: false })
    // Derived holdings are not user actions; hide even legacy rows.
    .not(
      "table_name",
      "in",
      '("stock_holdings","crypto_holdings","etf_holdings")',
    )
    .range(offset, offset + limit - 1);

  if (module && module !== "all") {
    query = query.eq("table_name", module);
  }

  if (action && action !== "all") {
    query = query.eq("action", action as "INSERT" | "UPDATE" | "DELETE");
  }

  const q = (search || "").trim().replace(/[,()\\%_]/g, "").slice(0, 100);
  if (q) {
    query = query.or(
      `table_name.ilike.%${q}%,action.ilike.%${q}%,new_values->>description.ilike.%${q}%,old_values->>description.ilike.%${q}%,new_values->>title.ilike.%${q}%,old_values->>title.ilike.%${q}%,new_values->>counterparty_name.ilike.%${q}%,old_values->>counterparty_name.ilike.%${q}%,new_values->>name.ilike.%${q}%,old_values->>name.ilike.%${q}%,new_values->>amount.ilike.%${q}%,old_values->>amount.ilike.%${q}%,new_values->>ticker.ilike.%${q}%,old_values->>ticker.ilike.%${q}%,new_values->>symbol.ilike.%${q}%,old_values->>symbol.ilike.%${q}%,new_values->>source_symbol.ilike.%${q}%,old_values->>source_symbol.ilike.%${q}%,new_values->>destination_symbol.ilike.%${q}%,old_values->>destination_symbol.ilike.%${q}%,new_values->>quote_amount.ilike.%${q}%,old_values->>quote_amount.ilike.%${q}%,new_values->>event_type.ilike.%${q}%,old_values->>event_type.ilike.%${q}%,new_values->>asset_class.ilike.%${q}%,old_values->>asset_class.ilike.%${q}%,new_values->>gross_amount.ilike.%${q}%,old_values->>gross_amount.ilike.%${q}%,new_values->>net_amount.ilike.%${q}%,old_values->>net_amount.ilike.%${q}%`,
    );
  }

  if (startDate || endDate) {
    const timeZone = await getUserTimeZone();
    if (startDate && endDate) {
      const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
        startDate,
        endDate,
        timeZone,
      );
      query = query.gte("changed_at", startUtc);
      query = query.lt("changed_at", endUtcExclusive);
    } else if (startDate) {
      const { startUtc } = getLocalDateRangeBoundsUTC(
        startDate,
        startDate,
        timeZone,
      );
      query = query.gte("changed_at", startUtc);
    } else if (endDate) {
      const { endUtcExclusive } = getLocalDateRangeBoundsUTC(
        endDate,
        endDate,
        timeZone,
      );
      query = query.lt("changed_at", endUtcExclusive);
    }
  }

  const { data, error, count } = await query;

  if (error) {
    console.error("Error fetching global audit logs:", error);
    return { logs: [], total: 0 };
  }

  const enriched = await attachTransferAccountNames(
    supabase,
    (data as unknown as AuditLog[]) || [],
    user.id,
  );
  const withNeeds = await attachSpendingNeedNames(supabase, enriched, user.id);
  const withInvestmentAssets = await attachInvestmentAssetNames(supabase, withNeeds, user.id);
  return {
    logs: await attachTransactionNames(supabase, withInvestmentAssets, user.id),
    total: count ?? 0,
  };
}
