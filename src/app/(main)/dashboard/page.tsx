import React from 'react'
import { getAccounts } from '@/actions/accounts'
import { getTransactions } from '@/actions/transactions'
import { getBudgetsWithActuals } from '@/actions/budgets'
import { getLatestForexRatesMeta } from '@/actions/exchange-rate'
import { getUserSettings } from '@/actions/user-settings'
import { normalizeCurrencyCode } from '@/lib/constants/currencies'
import { getRecurringTransactionsForDashboard } from '@/actions/recurring'
import { getDebts } from '@/actions/debts'
import { getGoalsForDashboard } from '@/actions/goals'
import { BalanceSummary } from '@/components/dashboard/balance-summary'
import { AccountsWidget } from '@/components/dashboard/accounts-widget'
import { BudgetOverviewWidget } from '@/components/dashboard/budget-overview-widget'
import { RecentTransactions } from '@/components/dashboard/recent-transactions'
import { PinnedTransactionsWidget } from '@/components/dashboard/pinned-transactions-widget'
import { CashflowChartWidget } from '@/components/dashboard/cashflow-chart-widget'
import { CompactDueBanner } from '@/components/dashboard/compact-due-banner'
import { getCurrentPeriodStartDate, getCurrentMonthDateStrings, getLocalDateRangeBoundsUTC, getTodayDateStringInTimeZone } from '@/lib/utils/date'
import { getUserTimeZone } from '@/lib/utils/timezone-server'
import { convertAmountSafe, getRequiredForexCurrencies, roundMoney } from '@/lib/utils/currency'
import {
  isLiquidAccountType,
  isPayableDebt,
  recurringObligationsUntil,
  resolveSafeSpendHorizon,
  sumInstallmentObligations,
  type InstallmentObligationInput,
  dateOnlyKey,
} from '@/lib/utilities/safe-to-spend'
import { installmentRemaining } from '@/lib/debts/debt-schedule'
import { SafeToSpendWidget } from '@/components/dashboard/safe-to-spend-widget'

export const dynamic = 'force-dynamic'

export default async function DashboardPage() {
  const timeZone = await getUserTimeZone()
  const currentPeriod = getCurrentPeriodStartDate(timeZone)
  const { startDate, endDate } = getCurrentMonthDateStrings(timeZone)

  // First day of last month (YYYY-MM-DD), derived from the current
  // month's start so the chart's last-month tab is covered by the same
  // bounded range query below.
  const [startYear, startMonth] = startDate.split('-').map(Number)
  const lastMonthStartDate = new Date(Date.UTC(startYear, startMonth - 2, 1))
    .toISOString()
    .slice(0, 10)

  // Settings start immediately (independent of the batch below) instead
  // of being awaited after it — previously a serial waterfall step.
  const userSettingsPromise = getUserSettings()

  // ONE bounded range query [last month start .. current month end]
  // feeds both the month totals (BalanceSummary) and the cashflow chart
  // (this week / this month / last month tabs filter it client-side).
  // Previously this page ran a separate month query AND a latest-100
  // query (plus layout's recent-50), with the chart silently capped at
  // the newest 100 transactions if a month had more than that.
  // The limit:5 query stays separate: the 5 newest overall can predate
  // the range window for returning users.
  // Debts/goals/recurring use dashboard-slim reads: the due banner only
  // needs active debts' schedules, goal status/target_date/currency,
  // and recurring is_active/next_due_date/amount/currency.
  const [
    accounts,
    recentTransactions,
    rangeTransactions,
    budgets,
    recurringTransactions,
    debts,
    goals,
    userSettings,
  ] = await Promise.all([
    getAccounts(),
    getTransactions({ limit: 5 }),
    getTransactions({ startDate: lastMonthStartDate, endDate, timeZone, sort: 'date_desc' }),
    getBudgetsWithActuals(currentPeriod),
    getRecurringTransactionsForDashboard(),
    getDebts(undefined, 'active'),
    getGoalsForDashboard(),
    userSettingsPromise,
  ])

  const { startUtc: monthStartUtc, endUtcExclusive: monthEndUtcExclusive } =
    getLocalDateRangeBoundsUTC(startDate, endDate, timeZone)
  const monthStartMs = Date.parse(monthStartUtc)
  const monthEndMs = Date.parse(monthEndUtcExclusive)
  const monthTransactions = rangeTransactions.filter((tx) => {
    const t = Date.parse(tx.transaction_date)
    return t >= monthStartMs && t < monthEndMs
  })

  const dashboardCurrencies = new Set<string>()
  const addDashboardCurrency = (value: string | null | undefined) => {
    const currency = normalizeCurrencyCode(value || 'IDR')
    if (/^[A-Z]{3}$/.test(currency)) dashboardCurrencies.add(currency)
  }
  for (const account of accounts) {
    if (account.is_active) addDashboardCurrency(account.currency)
  }
  for (const recurring of recurringTransactions) {
    if (recurring.is_active) addDashboardCurrency(recurring.currency || recurring.account?.currency)
  }
  for (const debt of debts) addDashboardCurrency(debt.currency)
  for (const goal of goals) addDashboardCurrency(goal.currency)

  let requiredFxCurrencies: string[] = []
  if (dashboardCurrencies.size > 0) {
    requiredFxCurrencies = getRequiredForexCurrencies(
      dashboardCurrencies,
      userSettings.preferredDisplayCurrency,
    )
  }
  const forexMeta = await getLatestForexRatesMeta(requiredFxCurrencies)
  const rates = forexMeta.rates
  const ratesAsOf = forexMeta.asOf
  const exchangeRate = rates.IDR ?? 0
  const ratesIncomplete = !rates || Object.keys(rates).length === 0

  // Calculate aggregated balances in canonical IDR
  let totalBalanceIdr = 0
  let rateMissing = ratesIncomplete
  for (const acc of accounts) {
    if (acc.is_active) {
      const converted = convertAmountSafe(Number(acc.current_balance), acc.currency, 'IDR', rates)
      if (converted === null) {
        rateMissing = true
        continue
      }
      totalBalanceIdr += converted
    }
  }
  totalBalanceIdr = roundMoney(totalBalanceIdr, 'IDR')


  // Calculate month income & expenses in IDR
  // Exclude Goals (savings allocation/withdrawal) to match Reports
  const isSavingsTransfer = (tx: { category?: { name?: string } | null; description?: string | null }) => {
    const catName = (tx.category?.name || '').toLowerCase()
    const desc = tx.description || ''
    return (
      catName === 'savings' ||
      catName === 'tabungan' ||
      catName === 'alokasi tabungan' ||
      desc.includes('[Ref:goal-') ||
      desc.startsWith('Alokasi Tabungan:') ||
      desc.startsWith('Penarikan Tabungan:')
    )
  }

  const totalIncomeMonthByCurrency: Record<string, number> = {}
  const totalExpenseMonthByCurrency: Record<string, number> = {}

  for (const tx of monthTransactions) {
    if (isSavingsTransfer(tx)) continue
    const currency = tx.currency || tx.account?.currency || 'IDR'
    const amount = Number(tx.amount) || 0
    if (tx.type === 'income') {
      totalIncomeMonthByCurrency[currency] = (totalIncomeMonthByCurrency[currency] || 0) + amount
    } else {
      totalExpenseMonthByCurrency[currency] = (totalExpenseMonthByCurrency[currency] || 0) + amount
    }
  }
  for (const currency of Object.keys(totalIncomeMonthByCurrency)) {
    totalIncomeMonthByCurrency[currency] = roundMoney(totalIncomeMonthByCurrency[currency], currency)
  }
  for (const currency of Object.keys(totalExpenseMonthByCurrency)) {
    totalExpenseMonthByCurrency[currency] = roundMoney(totalExpenseMonthByCurrency[currency], currency)
  }

  const displayCurrency = normalizeCurrencyCode(userSettings.preferredDisplayCurrency || 'IDR')
  const todayKey = getTodayDateStringInTimeZone(timeZone)
  const safeHorizon = resolveSafeSpendHorizon({
    todayKey,
    mode: userSettings.safeSpendHorizon,
    paydayDay: userSettings.safeSpendPayday,
  })
  const safeMonthEnd = safeHorizon.endKey
  const safeDaysLeft = safeHorizon.daysLeft

  const liquidByCurrency: Record<string, number> = {}
  for (const acc of accounts) {
    if (!acc.is_active || !isLiquidAccountType(acc.type)) continue
    const currency = normalizeCurrencyCode(acc.currency || 'IDR')
    const balance = Number(acc.current_balance)
    if (!Number.isFinite(balance)) continue
    liquidByCurrency[currency] = (liquidByCurrency[currency] || 0) + balance
  }

  const safeCurrencies = new Set<string>(Object.keys(liquidByCurrency))
  for (const item of recurringTransactions) {
    if (item.is_active && item.type === 'expense') {
      safeCurrencies.add(normalizeCurrencyCode(item.currency || item.account?.currency || 'IDR'))
    }
  }
  for (const debt of debts) {
    if (isPayableDebt(debt)) {
      safeCurrencies.add(normalizeCurrencyCode(debt.currency || 'IDR'))
    }
  }

  let safePoolDisplay = 0
  let safeObligationsDisplay = 0
  let safeToSpendHasData = Object.keys(liquidByCurrency).length > 0

  for (const currency of safeCurrencies) {
    const liquid = liquidByCurrency[currency] || 0

    const recurring = recurringObligationsUntil(
      recurringTransactions.map((item) => ({
        type: item.type,
        isActive: item.is_active,
        currency: normalizeCurrencyCode(item.currency || item.account?.currency || 'IDR'),
        amount: Number(item.amount),
        nextDueDate: item.next_due_date,
        endDate: item.end_date ?? null,
        frequency: item.frequency,
        intervalCount: item.interval_count ?? null,
        anchorDay: item.anchor_day ?? null,
        startDate: item.start_date ?? null,
      })),
      currency,
      safeMonthEnd
    )

    const installmentEntries: InstallmentObligationInput[] = []
    for (const debt of debts) {
      if (!isPayableDebt(debt)) continue
      if (normalizeCurrencyCode(debt.currency || 'IDR') !== currency) continue
      const installments = debt.installments ?? []
      if (installments.length === 0) {
        const due = dateOnlyKey(debt.due_date)
        const summaryRemaining = (debt as { summary?: { totalRemaining?: number } }).summary?.totalRemaining
        const remaining = Number(summaryRemaining ?? debt.remaining_amount)
        if (due && Number.isFinite(remaining) && remaining > 0) {
          installmentEntries.push({ dueDate: due, remaining })
        }
        continue
      }
      for (const installment of installments) {
        installmentEntries.push({
          dueDate: installment.due_date,
          remaining: installmentRemaining(installment).total,
        })
      }
    }
    const debtObligations = sumInstallmentObligations(installmentEntries, safeMonthEnd)
    const obligations = recurring.total + debtObligations.total
    const pool = liquid - obligations

    const convertedPool = convertAmountSafe(pool, currency, displayCurrency, rates)
    const convertedObligations = convertAmountSafe(obligations, currency, displayCurrency, rates)
    if (convertedPool === null || convertedObligations === null) {
      continue
    }
    safePoolDisplay += convertedPool
    safeObligationsDisplay += convertedObligations
  }

  safePoolDisplay = roundMoney(safePoolDisplay, displayCurrency)
  safeObligationsDisplay = roundMoney(safeObligationsDisplay, displayCurrency)
  const safePerDayDisplay = roundMoney(
    safeDaysLeft > 0 ? safePoolDisplay / safeDaysLeft : safePoolDisplay,
    displayCurrency
  )

  return (
    <div className="flex flex-col gap-6">
      {/* 0. Compact Due Date & Bill Reminder Banner */}
      <CompactDueBanner
        recurringTransactions={recurringTransactions}
        debts={debts}
        goals={goals}
        exchangeRate={exchangeRate}
        rates={rates}
      />

      {/* 1. Main Aggregate Balance Card */}
      <BalanceSummary
        totalBalanceIdr={totalBalanceIdr}
        totalIncomeMonthByCurrency={totalIncomeMonthByCurrency}
        totalExpenseMonthByCurrency={totalExpenseMonthByCurrency}
        exchangeRate={exchangeRate}
        rates={rates}
        ratesAsOf={ratesAsOf}
        rateMissing={rateMissing}
        hasNonIdrDashboardValues={Array.from(dashboardCurrencies).some(
          (currency) => currency !== 'IDR',
        )}
      />
      {rateMissing && (
        <p data-rate-missing className="px-1 text-[11px] font-semibold text-warning">
          FX rates unavailable / Kurs tidak tersedia
        </p>
      )}

      {/* 2. Cashflow & Category Analytics Chart Widget (Weekly & Monthly Summary) */}
      <CashflowChartWidget transactions={rangeTransactions} />

      {/* 3. Safe To Spend */}
      <SafeToSpendWidget
        displayCurrency={displayCurrency}
        perDay={safePerDayDisplay}
        safePool={safePoolDisplay}
        obligations={safeObligationsDisplay}
        daysLeft={safeDaysLeft}
        hasData={safeToSpendHasData}
      />

      {/* 4. Pinned Frequent Transactions (1-Tap Fast Logging) */}
      <PinnedTransactionsWidget />

      {/* 5. Accounts List Carousel */}
      <AccountsWidget accounts={accounts} exchangeRate={exchangeRate} rates={rates} ratesAsOf={ratesAsOf} />

      {/* 6. Budget Overview Widget */}
      <BudgetOverviewWidget budgets={budgets} />

      {/* 7. Recent Ledger Entries */}
      <RecentTransactions transactions={recentTransactions} rates={rates} />
    </div>
  )
}
