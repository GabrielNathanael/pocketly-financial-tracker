/**
 * Report-insight formulas exposed to Pocky.
 *
 * view: none - the Reports UI computes its own KPIs with different filters, so
 *       these are TOOL-ONLY formulas (pinned as such in pocky-parity tests).
 * tool: src/lib/pocky/ai/tools.server.ts -> runReportInsights (getReportInsights)
 *
 * Dependency-free so node:test can load it.
 */

/** Savings rate as a rounded whole percent of income; null without income. */
export function savingsRatePct(income: number, expense: number): number | null {
  return income > 0
    ? Math.round(((income - expense) / income) * 100)
    : null;
}

/**
 * Expense change against the previous window as a rounded whole percent;
 * null when the previous window has no expense base.
 */
export function expenseChangePct(
  currentExpense: number,
  priorExpense: number,
): number | null {
  return priorExpense > 0
    ? Math.round(((currentExpense - priorExpense) / priorExpense) * 100)
    : null;
}
