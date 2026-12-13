import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { getUserTimeZoneFromSettings } from "@/lib/utils/timezone-server";
import {
  DEFAULT_PUSH_BADGE,
  DEFAULT_PUSH_ICON,
  isPushConfigured,
  sendPush,
} from "@/lib/push/web-push";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DEFAULT_TIME_ZONE = "UTC";
const MAX_LINES = 3;
const MAX_SUBSCRIPTIONS = 5000;

type SubscriptionRow = {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  last_notified_on: string | null;
};

type RecurringRow = {
  user_id: string;
  name: string;
  amount: number;
  currency: string;
  next_due_date: string;
};

type InstallmentRow = {
  user_id: string;
  due_date: string;
  currency: string;
  principal_amount: number;
  interest_amount: number;
  fee_amount: number;
  paid_principal_amount: number;
  paid_interest_amount: number;
  paid_fee_amount: number;
  written_off_principal_amount: number;
  written_off_interest_amount: number;
  written_off_fee_amount: number;
  debt: { counterparty_name: string | null } | null;
};

type GoalRow = {
  user_id: string;
  name: string;
  target_amount: number;
  current_amount: number;
  currency: string;
  target_date: string;
};

function dateOnly(value: string | null | undefined): string {
  return value ? String(value).slice(0, 10) : "";
}

function addDaysToDateString(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function formatAmount(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString("id-ID")}`;
  }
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

  if (!isPushConfigured()) {
    return NextResponse.json(
      { error: "VAPID keys belum diatur (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)" },
      { status: 500 },
    );
  }

  let supabase;
  try {
    supabase = createAdminSupabaseClient();
  } catch (err) {
    console.error("[cron/notifications] admin client error:", err);
    return NextResponse.json(
      { error: "SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY belum diatur" },
      { status: 500 },
    );
  }

  const { data: subsData, error: subsErr } = await supabase
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth, last_notified_on")
    .limit(MAX_SUBSCRIPTIONS);

  if (subsErr) {
    return NextResponse.json({ error: subsErr.message }, { status: 500 });
  }

  const subs = (subsData || []) as SubscriptionRow[];
  const userIds = Array.from(new Set(subs.map((s) => s.user_id)));
  if (userIds.length === 0) {
    return NextResponse.json({ ok: true, users: 0, sent: 0, failed: 0, pruned: 0 });
  }

  // Per-user "today" follows the same timezone chain as the rest of the app.
  const timeZones = await Promise.all(
    userIds.map((userId) =>
      getUserTimeZoneFromSettings(
        supabase as unknown as Parameters<typeof getUserTimeZoneFromSettings>[0],
        userId,
      ).catch(() => DEFAULT_TIME_ZONE),
    ),
  );
  const todayByUser = new Map<string, string>();
  userIds.forEach((userId, i) => {
    todayByUser.set(
      userId,
      getTodayDateStringInTimeZone(timeZones[i] || DEFAULT_TIME_ZONE),
    );
  });
  const latestToday =
    Array.from(todayByUser.values()).sort().at(-1) ||
    getTodayDateStringInTimeZone("UTC");
  const upperBound = addDaysToDateString(latestToday, 1);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recurringQuery: any = supabase
    .from("recurring_transactions")
    .select("user_id, name, amount, currency, next_due_date")
    .in("user_id", userIds)
    .eq("is_active", true)
    .lte("next_due_date", upperBound)
    .limit(5000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const installmentQuery: any = supabase
    .from("debt_installments")
    .select(
      "user_id, due_date, currency, principal_amount, interest_amount, fee_amount, paid_principal_amount, paid_interest_amount, paid_fee_amount, written_off_principal_amount, written_off_interest_amount, written_off_fee_amount, debt:debts(counterparty_name)",
    )
    .in("user_id", userIds)
    .not("due_date", "is", null)
    .lte("due_date", upperBound)
    .limit(5000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const goalsQuery: any = supabase
    .from("savings_goals")
    .select("user_id, name, target_amount, current_amount, currency, target_date")
    .in("user_id", userIds)
    .eq("status", "in_progress")
    .lte("target_date", upperBound)
    .limit(5000);

  const [recurringRes, installmentRes, goalsRes] = await Promise.all([
    recurringQuery,
    installmentQuery,
    goalsQuery,
  ]);

  const linesByUser = new Map<string, string[]>();
  const addLine = (userId: string, line: string) => {
    const lines = linesByUser.get(userId) || [];
    lines.push(line);
    linesByUser.set(userId, lines);
  };

  for (const row of (recurringRes.data || []) as RecurringRow[]) {
    const today = todayByUser.get(row.user_id);
    if (today && dateOnly(row.next_due_date) <= today) {
      addLine(row.user_id, `${row.name} · ${formatAmount(row.amount, row.currency)}`);
    }
  }

  for (const row of (installmentRes.data || []) as InstallmentRow[]) {
    const today = todayByUser.get(row.user_id);
    if (!today || dateOnly(row.due_date) > today) continue;
    const owed =
      row.principal_amount +
      row.interest_amount +
      row.fee_amount -
      row.paid_principal_amount -
      row.paid_interest_amount -
      row.paid_fee_amount -
      row.written_off_principal_amount -
      row.written_off_interest_amount -
      row.written_off_fee_amount;
    if (owed <= 0.005) continue;
    const label = row.debt?.counterparty_name || "Cicilan";
    addLine(row.user_id, `${label} · ${formatAmount(owed, row.currency)}`);
  }

  for (const row of (goalsRes.data || []) as GoalRow[]) {
    const today = todayByUser.get(row.user_id);
    const remaining = row.target_amount - row.current_amount;
    if (today && dateOnly(row.target_date) <= today && remaining > 0.005) {
      addLine(row.user_id, `${row.name} · ${formatAmount(remaining, row.currency)}`);
    }
  }

  let sent = 0;
  let failed = 0;
  let pruned = 0;
  let usersNotified = 0;

  for (const userId of userIds) {
    const lines = linesByUser.get(userId);
    if (!lines || lines.length === 0) continue;
    const today = todayByUser.get(userId)!;
    const pendingSubs = subs.filter(
      (s) => s.user_id === userId && s.last_notified_on !== today,
    );
    if (pendingSubs.length === 0) continue;

    const body = [
      ...lines.slice(0, MAX_LINES),
      ...(lines.length > MAX_LINES ? [`+${lines.length - MAX_LINES} item`] : []),
    ].join("\n");

    const payload = {
      title: "Pocketly · Due Center",
      body,
      url: "/due-center",
      tag: "pocketly-due-center",
      icon: DEFAULT_PUSH_ICON,
      badge: DEFAULT_PUSH_BADGE,
    };

    let notified = false;
    for (const sub of pendingSubs) {
      const result = await sendPush(sub, payload);
      if (result.ok) {
        sent++;
        notified = true;
        await supabase
          .from("push_subscriptions")
          .update({ last_notified_on: today })
          .eq("id", sub.id);
      } else if (result.expired) {
        pruned++;
        await supabase.from("push_subscriptions").delete().eq("id", sub.id);
      } else {
        failed++;
      }
    }
    if (notified) usersNotified++;
  }

  return NextResponse.json({
    ok: true,
    users: userIds.length,
    usersNotified,
    sent,
    failed,
    pruned,
  });
}
