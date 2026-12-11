import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  deactivateStuckEndedRules,
  processOneRecurringPeriod,
  type DueRecurringRule,
  type RecurringSupabaseClient,
} from "@/lib/recurring/process-due-recurring";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { getUserTimeZoneFromSettings } from "@/lib/utils/timezone-server";
import { fetchActiveTagRules } from "@/lib/tags/tag-rules";
import type { TagRule } from "@/types/database";

const MAX_CATCH_UP_PER_RULE = 36;
const DEFAULT_CRON_TIME_ZONE = "UTC";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function addDaysToDateString(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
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
    console.error("[cron/recurring] admin client error:", err);
    return NextResponse.json(
      { error: "SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY belum diatur" },
      { status: 500 },
    );
  }
  const admin = supabase as unknown as RecurringSupabaseClient;

  // Query generously across timezone boundaries, then filter precisely per user.
  const todayUtc = getTodayDateStringInTimeZone("UTC");
  const queryUpperBound = addDaysToDateString(todayUtc, 2);

  const { data: dueRules, error: dueErr } = await supabase
    .from("recurring_transactions")
    .select("*")
    .eq("is_active", true)
    .eq("auto_process", true)
    .lte("next_due_date", queryUpperBound)
    .order("next_due_date", { ascending: true })
    .limit(500);

  if (dueErr) {
    console.error("[cron/recurring] fetch due rules error:", dueErr);
    return NextResponse.json({ error: dueErr.message }, { status: 500 });
  }

  const deactivatedStuckEnded = await deactivateStuckEndedRules(admin);

  let processed = 0;
  let checked = 0;
  const skipped: Array<{ id: string; name: string; reason: string }> = [];
  const failed: Array<{ id: string; name: string; error: string }> = [];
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

    if (String(rule.next_due_date).substring(0, 10) > todayForUser) {
      continue;
    }

    checked++;
    let userTagRules = rulesByUser.get(rule.user_id);
    if (!userTagRules) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      userTagRules = await fetchActiveTagRules(supabase as any, rule.user_id);
      rulesByUser.set(rule.user_id, userTagRules);
    }

    let iterations = 0;
    // Catch-up: a rule missed for several periods inserts one transaction
    // per missed due date, each dated on its own due date.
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
        if (result.reason === "insert_failed" || result.reason === "update_failed") {
          failed.push({
            id: rule.id,
            name: rule.name,
            error: result.error || result.reason,
          });
        } else {
          // no_category / no_account / insufficient_balance: leave
          // next_due_date untouched so it retries tomorrow after the
          // user fixes the cause.
          skipped.push({ id: rule.id, name: rule.name, reason: result.reason });
        }
        break;
      }
      processed++;
      if (result.shouldDeactivate) break;
      // Advance in-memory rule for the next catch-up iteration.
      rule = { ...rule, next_due_date: result.nextDueDate };
    }
  }

  return NextResponse.json({
    ok: true,
    today: todayUtc,
    todayUtc,
    checked,
    deactivatedStuckEnded,
    processed,
    skipped,
    failed,
    timeZones: Object.fromEntries(tzByUser.entries()),
  });
}
