import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { getUserTimeZoneFromSettings } from "@/lib/utils/timezone-server";
import {
  DEFAULT_PUSH_BADGE,
  DEFAULT_PUSH_ICON,
  isPushConfigured,
  sendPush,
  type PushPayload,
} from "@/lib/push/web-push";

const DEFAULT_TIME_ZONE = "UTC";
const MAX_LINES = 3;
const MAX_SUBSCRIPTIONS = 5000;

type PushLang = "id" | "en";

type SubscriptionRow = {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  last_notified_on: string | null;
  last_weekly_report_on: string | null;
};

type DueLine = { label: string; amount: string; note?: string; late?: boolean };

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

type MaturityRow = {
  user_id: string;
  name: string;
  currency: string;
  principal_amount: number | null;
  cost_basis: number;
  maturity_date: string;
  asset_class: string;
};

type GoalRow = {
  user_id: string;
  name: string;
  target_amount: number;
  current_amount: number;
  currency: string;
  target_date: string;
};

type TransactionRow = {
  user_id: string;
  amount: number;
  type: string;
  currency: string;
  transaction_date: string;
};

type DeliveryResult = {
  sent: number;
  failed: number;
  pruned: number;
  notified: boolean;
};

function dateOnly(value: string | null | undefined): string {
  return value ? String(value).slice(0, 10) : "";
}

function addDaysToDateString(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function formatAmount(
  amount: number,
  currency: string,
  lang: PushLang,
): string {
  const locale = lang === "id" ? "id-ID" : "en-US";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString(locale)}`;
  }
}

function truncateLabel(label: string, max = 28): string {
  const trimmed = label.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function buildDueBody(lines: DueLine[], copy: (typeof COPY)[PushLang]): string {
  const visible = lines.slice(0, MAX_LINES).map((line) => `${line.label} ${line.amount}`);
  const remaining = lines.length - visible.length;
  const items =
    visible.length === 1
      ? visible[0]
      : `${visible.slice(0, -1).join(", ")} ${copy.and} ${visible[visible.length - 1]}`;
  return `${items}${remaining > 0 ? copy.more(remaining) : ""}.`;
}

function noteFor(lang: PushLang, today: string, due: string): string {
  const copy = COPY[lang];
  if (due >= today) return copy.todayNote;
  const days = Math.max(
    1,
    Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000),
  );
  return copy.overdueNote(days);
}

function buildDuePayload(
  lines: DueLine[],
  lang: PushLang,
  bucket: "today" | "tomorrow",
): PushPayload {
  const copy = COPY[lang];
  const single = lines.length === 1;
  const title = single
    ? bucket === "today"
      ? copy.singleTitle(truncateLabel(lines[0].label))
      : copy.tomorrowSingleTitle(truncateLabel(lines[0].label))
    : bucket === "today"
      ? copy.multiTitle(lines.length)
      : copy.tomorrowMultiTitle(lines.length);
  const body = single
    ? bucket === "today"
      ? `${lines[0].amount}, ${lines[0].note ?? copy.todayNote}. ${
          lines[0].late ? copy.overdueTail : copy.todayTail
        }`
      : `${lines[0].amount}. ${copy.tomorrowTail}`
    : buildDueBody(lines, copy);

  return {
    title,
    body,
    url: "/due-center",
    tag: bucket === "today" ? "pocketly-due-center" : "pocketly-due-tomorrow",
    icon: DEFAULT_PUSH_ICON,
    badge: DEFAULT_PUSH_BADGE,
  };
}

const COPY: Record<
  PushLang,
  {
    singleTitle: (label: string) => string;
    multiTitle: (count: number) => string;
    tomorrowSingleTitle: (label: string) => string;
    tomorrowMultiTitle: (count: number) => string;
    todayNote: string;
    overdueNote: (days: number) => string;
    todayTail: string;
    overdueTail: string;
    tomorrowTail: string;
    and: string;
    more: (count: number) => string;
  }
> = {
  id: {
    singleTitle: (label) => `${label} jatuh tempo`,
    multiTitle: (count) => `${count} pengingat hari ini`,
    tomorrowSingleTitle: (label) => `${label} jatuh tempo besok`,
    tomorrowMultiTitle: (count) => `${count} pengingat besok`,
    todayNote: "hari ini",
    overdueNote: (days) => `udah lewat ${days} hari`,
    todayTail: "Jangan lupa ya.",
    overdueTail: "Cek lagi yuk.",
    tomorrowTail: "Disiapin dulu ya.",
    and: "dan",
    more: (count) => `, dan ${count} lainnya`,
  },
  en: {
    singleTitle: (label) => `${label} is due`,
    multiTitle: (count) => `${count} reminders today`,
    tomorrowSingleTitle: (label) => `${label} is due tomorrow`,
    tomorrowMultiTitle: (count) => `${count} reminders tomorrow`,
    todayNote: "today",
    overdueNote: (days) => `is ${days} ${days === 1 ? "day" : "days"} late`,
    todayTail: "Don't forget.",
    overdueTail: "Let's check.",
    tomorrowTail: "Get it ready.",
    and: "and",
    more: (count) => `, and ${count} more`,
  },
};

type MaturityBucket = "soon" | "today" | "overdue";

const MATURITY_COPY: Record<
  PushLang,
  {
    singleTitle: (label: string, bucket: MaturityBucket, daysLate: number) => string;
    multiTitle: (count: number, bucket: MaturityBucket, daysLate: number) => string;
    in7Note: string;
    todayNote: string;
    overdueNote: (days: number) => string;
    classLabel: (assetClass: string) => string;
  }
> = {
  id: {
    singleTitle: (label, bucket, daysLate) =>
      bucket === "overdue"
        ? `${label} sudah lewat jatuh tempo ${daysLate} hari`
        : bucket === "today"
          ? `${label} jatuh tempo hari ini`
          : `${label} segera jatuh tempo`,
    multiTitle: (count, bucket) =>
      bucket === "overdue"
        ? `${count} aset sudah lewat jatuh tempo`
        : bucket === "today"
          ? `${count} aset jatuh tempo hari ini`
          : `${count} aset segera jatuh tempo`,
    in7Note: "jatuh tempo 7 hari lagi",
    todayNote: "jatuh tempo hari ini",
    overdueNote: (days) => `sudah lewat jatuh tempo ${days} hari`,
    classLabel: (assetClass) =>
      assetClass === "bond" ? "Obligasi" : assetClass === "deposit" ? "Deposito" : "",
  },
  en: {
    singleTitle: (label, bucket, daysLate) =>
      bucket === "overdue"
        ? `${label} is ${daysLate} ${daysLate === 1 ? "day" : "days"} past maturity`
        : bucket === "today"
          ? `${label} matures today`
          : `${label} maturing soon`,
    multiTitle: (count, bucket) =>
      bucket === "overdue"
        ? `${count} assets past maturity`
        : bucket === "today"
          ? `${count} assets mature today`
          : `${count} assets maturing soon`,
    in7Note: "matures in 7 days",
    todayNote: "matures today",
    overdueNote: (days) => `overdue by ${days} ${days === 1 ? "day" : "days"}`,
    classLabel: (assetClass) =>
      assetClass === "bond" ? "Bond" : assetClass === "deposit" ? "Deposit" : "",
  },
};

function maturityBucketFor(lines: DueLine[]): { bucket: MaturityBucket; daysLate: number } {
  // Most urgent wins for the title when mixed.
  let hasOverdue = false;
  let hasToday = false;
  let maxLate = 0;
  for (const line of lines) {
    if (line.late) {
      hasOverdue = true;
      const m = line.note?.match(/(\d+)/);
      const days = m ? Number(m[1]) : 1;
      if (days > maxLate) maxLate = days;
    } else if (line.note && /today|hari ini/i.test(line.note)) {
      hasToday = true;
    }
  }
  if (hasOverdue) return { bucket: "overdue", daysLate: maxLate || 1 };
  if (hasToday) return { bucket: "today", daysLate: 0 };
  return { bucket: "soon", daysLate: 0 };
}

function buildMaturityPayload(lines: DueLine[], lang: PushLang): PushPayload {
  const copy = MATURITY_COPY[lang];
  const dueCopy = COPY[lang];
  const { bucket, daysLate } = maturityBucketFor(lines);
  const title =
    lines.length === 1
      ? copy.singleTitle(truncateLabel(lines[0].label), bucket, daysLate)
      : copy.multiTitle(lines.length, bucket, daysLate);
  const body =
    lines.length === 1
      ? `${lines[0].amount}, ${lines[0].note ?? copy.todayNote}.`
      : `${lines
          .slice(0, MAX_LINES)
          .map((line) => `${line.label} ${line.amount}`)
          .join(", ")}${lines.length > MAX_LINES ? dueCopy.more(lines.length - MAX_LINES) : ""}.`;
  return {
    title,
    body,
    url: "/investments",
    tag: "pocketly-investment-maturity",
    icon: DEFAULT_PUSH_ICON,
    badge: DEFAULT_PUSH_BADGE,
  };
}

const WEEKLY_COPY: Record<
  PushLang,
  {
    title: string;
    line: (income: string, expense: string) => string;
    surplus: (amount: string) => string;
    deficit: (amount: string) => string;
    more: (count: number) => string;
  }
> = {
  id: {
    title: "Rekap minggu ini dari Pocky",
    line: (income, expense) => `Masuk ${income}, keluar ${expense}.`,
    surplus: (amount) => `Sisa ${amount}, lumayan kan.`,
    deficit: (amount) => `Kurang ${amount}, minggu depan kita rapikan ya.`,
    more: (count) => `+${count} mata uang lain.`,
  },
  en: {
    title: "Your week with Pocky",
    line: (income, expense) => `${income} in, ${expense} out.`,
    surplus: (amount) => `${amount} left, not bad.`,
    deficit: (amount) => `${amount} short, we'll tidy it up next week.`,
    more: (count) => `+${count} more currencies.`,
  },
};

async function deliverToSubs(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  subs: SubscriptionRow[],
  payload: PushPayload,
  dedupeColumn: "last_notified_on" | "last_weekly_report_on",
  today: string,
): Promise<DeliveryResult> {
  const result: DeliveryResult = {
    sent: 0,
    failed: 0,
    pruned: 0,
    notified: false,
  };

  for (const sub of subs) {
    const sent = await sendPush(sub, payload);
    if (sent.ok) {
      result.sent++;
      result.notified = true;
      await supabase
        .from("push_subscriptions")
        .update({ [dedupeColumn]: today })
        .eq("id", sub.id);
    } else if (sent.expired) {
      result.pruned++;
      await supabase.from("push_subscriptions").delete().eq("id", sub.id);
    } else {
      result.failed++;
    }
  }

  return result;
}

export type NotificationCronOptions = {
  /** Force a mode instead of reading ?mode= from the URL. */
  mode?: "due" | "weekly";
  /** Weekly only: skip users whose local date is not Monday. */
  weekdayOnlyMonday?: boolean;
};

export async function handleCronNotifications(
  req: NextRequest,
  options: NotificationCronOptions = {},
) {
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
    console.error("[cron/notifications] admin client error:", err);
    return NextResponse.json(
      { error: "SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY belum diatur" },
      { status: 500 },
    );
  }

  return runNotificationCron(supabase, {
    ...options,
    mode:
      options.mode ??
      (req.nextUrl.searchParams.get("mode") === "weekly" ? "weekly" : "due"),
  });
}

/**
 * Core sender, reusable from other cron routes that already authorized
 * themselves (e.g. /api/cron/daily) so one failing stage never blocks push.
 */
export async function runNotificationCron(
  supabase: ReturnType<typeof createAdminSupabaseClient>,
  options: NotificationCronOptions = {},
) {
  if (!isPushConfigured()) {
    return NextResponse.json(
      { error: "VAPID keys belum diatur (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)" },
      { status: 500 },
    );
  }

  const mode = options.mode ?? "due";

  const { data: subsData, error: subsErr } = await supabase
    .from("push_subscriptions")
    .select(
      "id, user_id, endpoint, p256dh, auth, last_notified_on, last_weekly_report_on",
    )
    .limit(MAX_SUBSCRIPTIONS);

  if (subsErr) {
    return NextResponse.json({ error: subsErr.message }, { status: 500 });
  }

  const subs = (subsData || []) as SubscriptionRow[];
  const userIds = Array.from(new Set(subs.map((s) => s.user_id)));
  if (userIds.length === 0) {
    return NextResponse.json({
      ok: true,
      mode,
      users: 0,
      sent: 0,
      failed: 0,
      pruned: 0,
    });
  }

  // Language comes from user_settings (synced by the language switcher);
  // English is the fallback for users who never changed it.
  const langByUser = new Map<string, PushLang>();
  const { data: settingsRows } = await supabase
    .from("user_settings")
    .select("user_id, language")
    .in("user_id", userIds);
  for (const row of settingsRows || []) {
    langByUser.set(row.user_id, row.language === "id" ? "id" : "en");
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
  const todayValues = Array.from(todayByUser.values()).sort();
  const earliestToday =
    todayValues[0] || getTodayDateStringInTimeZone("UTC");
  const latestToday = todayValues.at(-1) || earliestToday;
  const upperBound = addDaysToDateString(latestToday, 1);

  let sent = 0;
  let failed = 0;
  let pruned = 0;
  let usersNotified = 0;

  const tally = (result: DeliveryResult) => {
    sent += result.sent;
    failed += result.failed;
    pruned += result.pruned;
    if (result.notified) usersNotified++;
  };

  if (mode === "weekly") {
    let skippedNotMonday = 0;
    const windowStart = addDaysToDateString(earliestToday, -6);

    const { data: txData, error: txErr } = await supabase
      .from("transactions")
      .select("user_id, amount, type, currency, transaction_date")
      .in("user_id", userIds)
      .is("transfer_id", null)
      .gte("transaction_date", windowStart)
      .lte("transaction_date", upperBound)
      .limit(10000);

    if (txErr) {
      return NextResponse.json({ error: txErr.message }, { status: 500 });
    }

    const totalsByUser = new Map<
      string,
      Map<string, { income: number; expense: number }>
    >();

    for (const row of (txData || []) as TransactionRow[]) {
      const today = todayByUser.get(row.user_id);
      if (!today) continue;
      const day = dateOnly(row.transaction_date);
      if (day < addDaysToDateString(today, -6) || day > today) continue;

      const perCurrency =
        totalsByUser.get(row.user_id) ||
        new Map<string, { income: number; expense: number }>();
      const entry = perCurrency.get(row.currency) || {
        income: 0,
        expense: 0,
      };
      if (row.type === "income") entry.income += row.amount;
      else if (row.type === "expense") entry.expense += row.amount;
      perCurrency.set(row.currency, entry);
      totalsByUser.set(row.user_id, perCurrency);
    }

    for (const userId of userIds) {
      const perCurrency = totalsByUser.get(userId);
      if (!perCurrency || perCurrency.size === 0) continue;

      const today = todayByUser.get(userId)!;
      if (
        options.weekdayOnlyMonday &&
        new Date(`${today}T00:00:00Z`).getUTCDay() !== 1
      ) {
        skippedNotMonday++;
        continue;
      }
      const pendingSubs = subs.filter(
        (s) => s.user_id === userId && s.last_weekly_report_on !== today,
      );
      if (pendingSubs.length === 0) continue;

      const lang = langByUser.get(userId) ?? "en";
      const copy = WEEKLY_COPY[lang];
      const entries = Array.from(perCurrency.entries());
      const lines = entries
        .slice(0, MAX_LINES)
        .map(([currency, totals]) =>
          copy.line(
            formatAmount(totals.income, currency, lang),
            formatAmount(totals.expense, currency, lang),
          ),
        );
      if (entries.length === 1) {
        const [currency, totals] = entries[0];
        const net = totals.income - totals.expense;
        lines.push(
          net >= 0
            ? copy.surplus(formatAmount(net, currency, lang))
            : copy.deficit(formatAmount(Math.abs(net), currency, lang)),
        );
      }
      if (entries.length > MAX_LINES) {
        lines.push(copy.more(entries.length - MAX_LINES));
      }

      const payload: PushPayload = {
        title: copy.title,
        body: lines.join("\n"),
        url: "/reports",
        tag: "pocketly-weekly-report",
        icon: DEFAULT_PUSH_ICON,
        badge: DEFAULT_PUSH_BADGE,
      };

      tally(
        await deliverToSubs(
          supabase,
          pendingSubs,
          payload,
          "last_weekly_report_on",
          today,
        ),
      );
    }

    return NextResponse.json({
      ok: true,
      mode,
      users: userIds.length,
      usersNotified,
      sent,
      failed,
      pruned,
      skippedNotMonday,
    });
  }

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

  // Deposit/bond maturities: remind at H-7 and on/after the maturity day.
  // The table arrives with migration 088; a missing table must never block
  // the regular due-center push, so errors degrade to "no rows".
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const maturityQuery: any = supabase
    .from("investment_assets")
    .select("user_id, name, currency, principal_amount, cost_basis, maturity_date, asset_class")
    .in("user_id", userIds)
    .neq("status", "closed")
    .in("asset_class", ["deposit", "bond"])
    .not("maturity_date", "is", null)
    .lte("maturity_date", addDaysToDateString(latestToday, 7))
    .limit(5000);

  const [recurringRes, installmentRes, goalsRes, maturityRes] = await Promise.all([
    recurringQuery,
    installmentQuery,
    goalsQuery,
    maturityQuery,
  ]);
  if (maturityRes.error) {
    console.warn("[cron/notifications] investment maturity query failed:", maturityRes.error.message);
  }

  type DueBuckets = { today: DueLine[]; tomorrow: DueLine[] };
  const linesByUser = new Map<string, DueBuckets>();
  const addLine = (
    userId: string,
    bucket: "today" | "tomorrow",
    line: DueLine,
  ) => {
    const entry = linesByUser.get(userId) || { today: [], tomorrow: [] };
    entry[bucket].push(line);
    linesByUser.set(userId, entry);
  };
  const bucketFor = (
    today: string,
    due: string,
  ): "today" | "tomorrow" | null => {
    if (due <= today) return "today";
    if (due === addDaysToDateString(today, 1)) return "tomorrow";
    return null;
  };

  for (const row of (recurringRes.data || []) as RecurringRow[]) {
    const today = todayByUser.get(row.user_id);
    if (!today) continue;
    const due = dateOnly(row.next_due_date);
    const bucket = bucketFor(today, due);
    if (!bucket) continue;
    const lang = langByUser.get(row.user_id) ?? "en";
    addLine(row.user_id, bucket, {
      label: row.name,
      amount: formatAmount(row.amount, row.currency, lang),
      note: bucket === "today" ? noteFor(lang, today, due) : undefined,
      late: bucket === "today" ? due < today : undefined,
    });
  }

  for (const row of (installmentRes.data || []) as InstallmentRow[]) {
    const today = todayByUser.get(row.user_id);
    if (!today) continue;
    const due = dateOnly(row.due_date);
    const bucket = bucketFor(today, due);
    if (!bucket) continue;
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
    const lang = langByUser.get(row.user_id) ?? "en";
    const label =
      row.debt?.counterparty_name || (lang === "id" ? "Cicilan" : "Installment");
    addLine(row.user_id, bucket, {
      label,
      amount: formatAmount(owed, row.currency, lang),
      note: bucket === "today" ? noteFor(lang, today, due) : undefined,
      late: bucket === "today" ? due < today : undefined,
    });
  }

  for (const row of (goalsRes.data || []) as GoalRow[]) {
    const today = todayByUser.get(row.user_id);
    if (!today) continue;
    const due = dateOnly(row.target_date);
    const bucket = bucketFor(today, due);
    const remaining = row.target_amount - row.current_amount;
    if (!bucket || remaining <= 0.005) continue;
    const lang = langByUser.get(row.user_id) ?? "en";
    addLine(row.user_id, bucket, {
      label: row.name,
      amount: formatAmount(remaining, row.currency, lang),
      note: bucket === "today" ? noteFor(lang, today, due) : undefined,
      late: bucket === "today" ? due < today : undefined,
    });
  }

  const maturityLinesByUser = new Map<string, DueLine[]>();
  for (const row of ((maturityRes.error ? [] : maturityRes.data) || []) as MaturityRow[]) {
    const today = todayByUser.get(row.user_id);
    if (!today) continue;
    const due = dateOnly(row.maturity_date);
    const daysLeft = Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000);
    // Notify exactly at H-7 and on/after maturity day (daily cron dedupes
    // per subscription per local day via last_notified_on).
    if (daysLeft !== 7 && daysLeft > 0) continue;
    const lang = langByUser.get(row.user_id) ?? "en";
    const mCopy = MATURITY_COPY[lang];
    const principal = Number(row.principal_amount ?? row.cost_basis) || 0;
    if (principal <= 0.005) continue;
    const classLabel = mCopy.classLabel(row.asset_class);
    const line: DueLine = {
      label: classLabel ? `${classLabel} ${row.name}` : row.name,
      amount: formatAmount(principal, row.currency, lang),
      note:
        daysLeft < 0
          ? mCopy.overdueNote(Math.abs(daysLeft))
          : daysLeft === 0
            ? mCopy.todayNote
            : mCopy.in7Note,
      late: daysLeft < 0,
    };
    const existing = maturityLinesByUser.get(row.user_id) || [];
    existing.push(line);
    maturityLinesByUser.set(row.user_id, existing);
  }

  for (const userId of userIds) {
    const buckets = linesByUser.get(userId) || { today: [], tomorrow: [] };
    const maturityLines = maturityLinesByUser.get(userId) || [];
    if (
      buckets.today.length === 0 &&
      buckets.tomorrow.length === 0 &&
      maturityLines.length === 0
    ) {
      continue;
    }
    const today = todayByUser.get(userId)!;
    const pendingSubs = subs.filter(
      (s) => s.user_id === userId && s.last_notified_on !== today,
    );
    if (pendingSubs.length === 0) continue;

    const lang = langByUser.get(userId) ?? "en";
    const payloads: PushPayload[] = [];
    if (buckets.today.length > 0) {
      payloads.push(buildDuePayload(buckets.today, lang, "today"));
    }
    if (buckets.tomorrow.length > 0) {
      payloads.push(buildDuePayload(buckets.tomorrow, lang, "tomorrow"));
    }
    if (maturityLines.length > 0) {
      payloads.push(buildMaturityPayload(maturityLines, lang));
    }

    let notified = false;
    for (const payload of payloads) {
      const result = await deliverToSubs(
        supabase,
        pendingSubs,
        payload,
        "last_notified_on",
        today,
      );
      sent += result.sent;
      failed += result.failed;
      pruned += result.pruned;
      notified = notified || result.notified;
    }
    if (notified) usersNotified++;
  }

  return NextResponse.json({
    ok: true,
    mode,
    users: userIds.length,
    usersNotified,
    sent,
    failed,
    pruned,
  });
}
