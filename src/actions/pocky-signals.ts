"use server";

import { getBudgetsWithActuals } from "@/actions/budgets";
import { getRecurringForDueCenter } from "@/actions/recurring";
import { getDebtsForDueCenter } from "@/actions/debts";
import { getGoalsForPockySignals } from "@/actions/goals";
import {
  getCurrentPeriodStartDate,
  getLocalDateRangeBoundsUTC,
  getZonedDateString,
} from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";

/**
 * Slim, read-only signals for the Pocky companion's rare contextual
 * bubbles (overdue bills, over/near-limit budgets, goal progress).
 * Counts and percentages only — never monetary amounts — so nothing
 * here interacts with balance masking. The companion applies the
 * presence-library cooldowns before anything is shown.
 */
export interface PockySignals {
  overdueCount: number;
  dueTomorrowCount: number;
  overBudgets: string[];
  nearBudgets: { name: string; pct: number }[];
  goalHalf: string[];
  goalDone: string[];
}

const EMPTY: PockySignals = {
  overdueCount: 0,
  dueTomorrowCount: 0,
  overBudgets: [],
  nearBudgets: [],
  goalHalf: [],
  goalDone: [],
};

export async function getPockySignals(): Promise<PockySignals> {
  try {
    const timeZone = await getUserTimeZone();
    const today = getZonedDateString(new Date(), timeZone);
    // Tomorrow is a calendar date in the user's zone. Derive it from the
    // local-midnight bound (the same helpers the ledger uses) instead of
    // adding a day to a server-local Date and slicing its UTC ISO string,
    // which on a non-UTC server can collapse back to today.
    const tomorrow = getZonedDateString(
      new Date(getLocalDateRangeBoundsUTC(today, today, timeZone).endUtcExclusive),
      timeZone,
    );
    const periodStart = getCurrentPeriodStartDate(timeZone);

    const [budgets, recurring, debts, goals] = await Promise.all([
      getBudgetsWithActuals(periodStart),
      getRecurringForDueCenter(),
      getDebtsForDueCenter(tomorrow),
      getGoalsForPockySignals(),
    ]);

    // --- budgets: worst pct per category name across currencies ---
    const byName = new Map<string, { pct: number; over: boolean }>();
    for (const b of budgets) {
      const amount = Number(b.amount) || 0;
      if (amount <= 0 || !b.category?.name) continue;
      const pct = ((Number(b.actual_spent) || 0) / amount) * 100;
      const prev = byName.get(b.category.name);
      if (!prev || pct > prev.pct) {
        byName.set(b.category.name, { pct, over: pct >= 100 });
      }
    }
    const overBudgets: string[] = [];
    const nearBudgets: PockySignals["nearBudgets"] = [];
    for (const [name, v] of byName) {
      if (v.over) overBudgets.push(name);
      else if (v.pct >= 80) nearBudgets.push({ name, pct: Math.round(v.pct) });
    }
    nearBudgets.sort((a, b) => b.pct - a.pct);

    // --- dues: recurring next dates + debt installments ---
    let overdueCount = 0;
    let dueTomorrowCount = 0;
    for (const r of recurring) {
      if (!r.next_due_date) continue;
      if (r.next_due_date < today) overdueCount += 1;
      else if (r.next_due_date === tomorrow) dueTomorrowCount += 1;
    }
    for (const d of debts) {
      if (d.installments.length > 0) {
        for (const inst of d.installments) {
          if (!inst.due_date) continue;
          const due =
            Number(inst.principal_amount || 0) +
            Number(inst.interest_amount || 0) +
            Number(inst.fee_amount || 0);
          const paid =
            Number(inst.paid_principal_amount || 0) +
            Number(inst.paid_interest_amount || 0) +
            Number(inst.paid_fee_amount || 0);
          const writtenOff =
            Number(inst.written_off_principal_amount || 0) +
            Number(inst.written_off_interest_amount || 0) +
            Number(inst.written_off_fee_amount || 0);
          if (due - paid - writtenOff <= 0) continue;
          if (inst.due_date < today) overdueCount += 1;
          else if (inst.due_date === tomorrow) dueTomorrowCount += 1;
        }
      } else if (d.due_date && Number(d.remaining_amount) > 0) {
        if (d.due_date < today) overdueCount += 1;
        else if (d.due_date === tomorrow) dueTomorrowCount += 1;
      }
    }

    // --- goals: halfway (in progress) + recently completed ---
    const goalHalf: string[] = [];
    const goalDone: string[] = [];
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    for (const g of goals) {
      const target = Number(g.target_amount) || 0;
      if (target <= 0) continue;
      const pct = (Number(g.current_amount) || 0) / target * 100;
      if (g.status === "completed") {
        const stamp = g.updated_at ? Date.parse(g.updated_at) : NaN;
        if (Number.isFinite(stamp) && stamp >= weekAgo) goalDone.push(g.name);
      } else if (g.status === "in_progress" && pct >= 50 && pct < 100) {
        goalHalf.push(g.name);
      }
    }

    return {
      overdueCount,
      dueTomorrowCount,
      overBudgets: overBudgets.slice(0, 3),
      nearBudgets: nearBudgets.slice(0, 3),
      goalHalf: goalHalf.slice(0, 3),
      goalDone: goalDone.slice(0, 3),
    };
  } catch {
    return EMPTY;
  }
}
