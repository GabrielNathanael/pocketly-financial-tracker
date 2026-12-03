import React from 'react'
import { getAccounts } from '@/actions/accounts'
import { getTransactions } from '@/actions/transactions'
import { getBudgetsWithActuals } from '@/actions/budgets'
import { getLatestForexRatesMeta } from '@/actions/exchange-rate'
import { getUserSettings } from '@/actions/user-settings'
import { normalizeCurrencyCode } from '@/lib/constants/currencies'
import { getRecurringTransactions } from '@/actions/recurring'
import { getDebts } from '@/actions/debts'
import { getSavingsGoals } from '@/actions/goals'
import { BalanceSummary } from '@/components/dashboard/balance-summary'
import { AccountsWidget } from '@/components/dashboard/accounts-widget'
import { BudgetOverviewWidget } from '@/components/dashboard/budget-overview-widget'
import { RecentTransactions } from '@/components/dashboard/recent-transactions'
import { PinnedTransactionsWidget } from '@/components/dashboard/pinned-transactions-widget'
import { CashflowChartWidget } from '@/components/dashboard/cashflow-chart-widget'
import { CompactDueBanner } from '@/components/dashboard/compact-due-banner'
import { getCurrentPeriodStartDate, getCurrentMonthDateStrings } from '@/lib/utils/date'
import { getUserTimeZone } from '@/lib/utils/timezone-server'
import { convertAmountSafe, getRequiredForexCurrencies, roundMoney } from '@/lib/utils/currency'

export const dynamic = 'force-dynamic'

export default async function DashboardPage() {
  const timeZone = await getUserTimeZone()
  const currentPeriod = getCurrentPeriodStartDate(timeZone)
  const { startDate, endDate } = getCurrentMonthDateStrings(timeZone)

  const [
    accounts,
    recentTransactions,
    monthTransactions,
    allRecentTransactions,
    budgets,
    recurringTransactions,
    debts,
    goals,
  ] = await Promise.all([
    getAccounts(),
    getTransactions({ limit: 5 }),
    getTransactions({ startDate, endDate }),
    getTransactions({ limit: 100 }),
    getBudgetsWithActuals(currentPeriod),
    getRecurringTransactions(),
    getDebts(),
    getSavingsGoals(),
  ])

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
    const { preferredDisplayCurrency } = await getUserSettings()
    requiredFxCurrencies = getRequiredForexCurrencies(
      dashboardCurrencies,
      preferredDisplayCurrency,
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

  return (
    <div className="flex flex-col gap-6">
      {/* 0. Compact Due Date & Bill Reminder Banner */}
      <CompactDueBanner
        recurringTransactions={recurringTransactions}
        debts={debts}
        goals={goals}
        accounts={accounts}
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
      <CashflowChartWidget
        transactions={allRecentTransactions}
        exchangeRate={exchangeRate}
        rates={rates}
        ratesAsOf={ratesAsOf}
      />

      {/* 3. Pinned Frequent Transactions (1-Tap Fast Logging) */}
      <PinnedTransactionsWidget />

      {/* 4. Accounts List Carousel */}
      <AccountsWidget accounts={accounts} exchangeRate={exchangeRate} rates={rates} />

      {/* 5. Budget Overview Widget */}
      <BudgetOverviewWidget budgets={budgets} />

      {/* 6. Recent Ledger Entries */}
      <RecentTransactions transactions={recentTransactions} rates={rates} />
    </div>
  )
}
