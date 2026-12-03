import React from 'react'
import { getSavingsGoals } from '@/actions/goals'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { getLatestForexRatesWithMeta } from '@/actions/exchange-rate'
import { GoalsManager } from '@/components/goals/goals-manager'

export const dynamic = 'force-dynamic'

export default async function GoalsPage() {
  const [savingsGoals, accounts, categories, forex] = await Promise.all([
    getSavingsGoals(),
    getAccounts(),
    getCategories(),
    getLatestForexRatesWithMeta(),
  ])

  return (
    <GoalsManager
      savingsGoals={savingsGoals}
      accounts={accounts}
      categories={categories}
      rates={forex.rates}
      ratesAsOf={forex.asOf}
    />
  )
}
