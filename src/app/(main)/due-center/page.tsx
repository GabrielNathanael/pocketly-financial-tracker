import React from 'react'
import { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { getAccounts } from '@/actions/accounts'
import { getRecurringTransactions } from '@/actions/recurring'
import { getDebts } from '@/actions/debts'
import { getSavingsGoals } from '@/actions/goals'
import { getLatestForexRatesWithMeta } from '@/actions/exchange-rate'
import { getUserSettings } from '@/actions/user-settings'
import { getRequiredForexCurrencies } from '@/lib/utils/currency'
import { DueCenterView } from '@/components/due-center/due-center-view'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Due Dates & Bills | Pocketly',
  description: 'Track upcoming recurring bills, loan installments, and savings milestones',
}

export default async function DueCenterPage() {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const [accounts, recurringTransactions, debts, goals, userSettings] = await Promise.all([
    getAccounts(),
    getRecurringTransactions(),
    getDebts('all', 'all'),
    getSavingsGoals(),
    getUserSettings(),
  ])
  const sourceCurrencies = new Set<string>()
  for (const account of accounts) {
    if (account.is_active) sourceCurrencies.add(account.currency)
  }
  for (const recurring of recurringTransactions) {
    if (recurring.is_active) {
      sourceCurrencies.add(recurring.currency || recurring.account?.currency || 'IDR')
    }
  }
  for (const debt of debts) {
    if (debt.status === 'active') sourceCurrencies.add(debt.currency || 'IDR')
  }
  for (const goal of goals) sourceCurrencies.add(goal.currency || 'IDR')
  const ratesMeta = await getLatestForexRatesWithMeta(
    getRequiredForexCurrencies(sourceCurrencies, userSettings.preferredDisplayCurrency),
  )

  return (
    <DueCenterView
      recurringTransactions={recurringTransactions}
      debts={debts}
      goals={goals}
      accounts={accounts}
      rates={ratesMeta.rates}
      ratesAsOf={ratesMeta.asOf}
    />
  )
}
