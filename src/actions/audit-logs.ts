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

  return (data as unknown as AuditLog[]) || [];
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
      `table_name.ilike.%${q}%,action.ilike.%${q}%,new_values->>description.ilike.%${q}%,old_values->>description.ilike.%${q}%,new_values->>counterparty_name.ilike.%${q}%,old_values->>counterparty_name.ilike.%${q}%,new_values->>name.ilike.%${q}%,old_values->>name.ilike.%${q}%,new_values->>amount.ilike.%${q}%,old_values->>amount.ilike.%${q}%`,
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

  return {
    logs: await attachTransferAccountNames(
      supabase,
      (data as unknown as AuditLog[]) || [],
      user.id,
    ),
    total: count ?? 0,
  };
}
