import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  deactivateStuckEndedRules,
  processOneRecurringPeriod,
  type DueRecurringRule,
  type RecurringSupabaseClient,
} from "@/lib/recurring/process-due-recurring";
import { fetchAndSaveForexRatesAdmin } from "@/lib/net-worth/forex";
import { refreshAssetPrices } from "@/lib/net-worth/prices";
import { snapshotNetWorthForUser } from "@/lib/net-worth/snapshot";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { getUserTimeZoneFromSettings } from "@/lib/utils/timezone-server";
import { fetchActiveTagRules } from "@/lib/tags/tag-rules";
import type { TagRule } from "@/types/database";
import type { ForexRatesMap } from "@/lib/utils/currency";
import { runNotificationCron } from "@/lib/push/notification-cron";
import { processCreditCardStatements } from "@/lib/credit-cards/process";

const MAX_CATCH_UP_PER_RULE = 36;
const DEFAULT_CRON_TIME_ZONE = "UTC";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function addDaysToDateString(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function resolveUserTimeZoneCached(
  supabase: ReturnType<typeof createAdminSupabaseClient>,
  userId: string,
  cache: Map<string, string>,
): Promise<string> {
  const cached = cache.get(userId);
  if (cached) return cached;
  const tz =
    (await getUserTimeZoneFromSettings(
      supabase as unknown as Parameters<typeof getUserTimeZoneFromSettings>[0],
      userId,
    )) || DEFAULT_CRON_TIME_ZONE;
  cache.set(userId, tz);
  return tz;
}

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = req.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else {
    return NextResponse.json(
      { error: "CRON_SECRET belum diatur di environment" },
      { status: 500 },
    );
  }

  let supabase;
  try {
    supabase = createAdminSupabaseClient();
  } catch (err) {
    console.error("[cron/daily] admin client error:", err);
    return NextResponse.json(
      { error: "SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY belum diatur" },
      { status: 500 },
    );
  }
  const admin = supabase as unknown as RecurringSupabaseClient;

  // Every stage below is isolated: one failure is recorded in `errors` and
  // never stops the stages after it (especially the push notification).
  const errors: Record<string, string> = {};

  // 0) Push notifications first: a failing maintenance stage must never
  // block them, and they should see bills before recurring auto-process
  // advances their due dates.
  let push: unknown = null;
  try {
    const pushRes = await runNotificationCron(supabase, { mode: "due" });
    push = await pushRes.json();
    if (!pushRes.ok) {
      errors.push =
        (push as { error?: string } | null)?.error || "push gagal dikirim";
    }
  } catch (err) {
    errors.push = errorMessage(err);
  }

  // Use UTC as the canonical cron day for global jobs (rates/prices/snapshots).
  const todayUtc = getTodayDateStringInTimeZone("UTC");
  const queryUpperBound = addDaysToDateString(todayUtc, 2);

  // 1) Market prices for owned assets (crypto/stock/ETF cache)
  let prices: Awaited<ReturnType<typeof refreshAssetPrices>> | null = null;
  try {
    prices = await refreshAssetPrices(
      supabase as unknown as Parameters<typeof refreshAssetPrices>[0],
    );
  } catch (err) {
    errors.prices = errorMessage(err);
  }

  // 1b) Forex rates only for currencies used by active financial records/prices.
  let rates: ForexRatesMap | null = null;
  try {
    rates = await fetchAndSaveForexRatesAdmin(
      supabase as unknown as Parameters<typeof fetchAndSaveForexRatesAdmin>[0],
      prices?.currencies ?? [],
    );
  } catch (err) {
    errors.rates = errorMessage(err);
  }

  // 2) Recurring auto-process (catch-up), per-user timezone aware.
  const recurringSummary = {
    checked: 0,
    processed: 0,
    skipped: [] as Array<{ id: string; name: string; reason: string }>,
    failed: [] as Array<{ id: string; name: string; error: string }>,
    deactivatedStuckEnded: 0,
  };
  try {
    const { data: dueRules, error: dueErr } = await supabase
      .from("recurring_transactions")
      .select("*")
      .eq("is_active", true)
      .eq("auto_process", true)
      .lte("next_due_date", queryUpperBound)
      .order("next_due_date", { ascending: true })
      .limit(500);

    if (dueErr) throw new Error(dueErr.message);

    // Templates whose end_date already precedes next_due_date can never be
    // processed or self-deactivate — sweep them off before the due loop.
    recurringSummary.deactivatedStuckEnded =
      await deactivateStuckEndedRules(admin);

    const rulesByUser = new Map<string, TagRule[]>();
    const tzByUser = new Map<string, string>();

    for (const initialRule of dueRules || []) {
      let rule = initialRule as DueRecurringRule;
      const userTimeZone = await resolveUserTimeZoneCached(
        supabase,
        rule.user_id,
        tzByUser,
      );
      const todayForUser = getTodayDateStringInTimeZone(userTimeZone);
      if (String(rule.next_due_date).substring(0, 10) > todayForUser) continue;

      recurringSummary.checked++;
      let userTagRules = rulesByUser.get(rule.user_id);
      if (!userTagRules) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        userTagRules = await fetchActiveTagRules(supabase as any, rule.user_id);
        rulesByUser.set(rule.user_id, userTagRules);
      }
      let iterations = 0;
      while (
        rule &&
        String(rule.next_due_date).substring(0, 10) <= todayForUser &&
        (!rule.end_date ||
          String(rule.next_due_date).substring(0, 10) <=
            String(rule.end_date).substring(0, 10)) &&
        iterations < MAX_CATCH_UP_PER_RULE
      ) {
        iterations++;
        const result = await processOneRecurringPeriod(
          admin,
          rule,
          userTimeZone,
          undefined,
          userTagRules,
        );
        if (!result.ok) {
          if (
            result.reason === "insert_failed" ||
            result.reason === "update_failed"
          ) {
            recurringSummary.failed.push({
              id: rule.id,
              name: rule.name,
              error: result.error || result.reason,
            });
          } else {
            recurringSummary.skipped.push({
              id: rule.id,
              name: rule.name,
              reason: result.reason,
            });
          }
          break;
        }
        recurringSummary.processed++;
        if (result.shouldDeactivate) break;
        rule = { ...rule, next_due_date: result.nextDueDate };
      }
    }
  } catch (err) {
    errors.recurring = errorMessage(err);
  }

  // 2b) Credit card statements, interest and late fees. Statement dates are
  // calendar dates, so the UTC cron day is acceptable and consistent with the
  // net-worth snapshot below.
  let creditCards: Awaited<
    ReturnType<typeof processCreditCardStatements>
  > | null = null;
  try {
    creditCards = await processCreditCardStatements(
      supabase as unknown as Parameters<typeof processCreditCardStatements>[0],
      todayUtc,
    );
  } catch (err) {
    errors.creditCards = errorMessage(err);
  }

  // 3) Net worth snapshot per user (distinct owners with an active account).
  // Snapshot date is UTC for a single consistent daily snapshot key.
  const snapshotSummary = {
    users: 0,
    snapshotted: 0,
    failed: [] as Array<{ userId: string; error: string }>,
  };
  try {
    const { data: accountOwners } = await supabase
      .from("accounts")
      .select("user_id")
      .eq("is_active", true)
      .limit(1000);

    const userIds = Array.from(
      new Set(
        ((accountOwners || []) as Array<{ user_id: string | null }>)
          .map((r) => r.user_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    snapshotSummary.users = userIds.length;

    for (const userId of userIds) {
      try {
        const res = await snapshotNetWorthForUser(
          supabase as unknown as Parameters<typeof snapshotNetWorthForUser>[0],
          userId,
          todayUtc,
          rates ?? ({} as ForexRatesMap),
        );
        if (res.ok) snapshotSummary.snapshotted++;
        else snapshotSummary.failed.push({ userId, error: res.error || "failed" });
      } catch (err) {
        snapshotSummary.failed.push({ userId, error: errorMessage(err) });
      }
    }
  } catch (err) {
    errors.snapshots = errorMessage(err);
  }

  // 4) Audit retention: prune rows older than 12 months (best-effort).
  let auditLogsDeleted: number | null = null;
  try {
    const { data: deletedCount, error: auditErr } = await supabase.rpc(
      "cleanup_old_audit_logs",
      { retention_months: 12 },
    );
    if (auditErr) {
      console.error("[cron/daily] audit cleanup failed:", auditErr.message);
    } else {
      auditLogsDeleted = typeof deletedCount === "number" ? deletedCount : null;
    }
  } catch (err) {
    console.error("[cron/daily] audit cleanup failed:", err);
  }

  return NextResponse.json({
    ok: Object.keys(errors).length === 0,
    today: todayUtc,
    errors,
    push,
    rates,
    prices,
    auditRetention: { months: 12, deleted: auditLogsDeleted },
    recurring: recurringSummary,
    creditCards,
    snapshots: snapshotSummary,
  });
}
