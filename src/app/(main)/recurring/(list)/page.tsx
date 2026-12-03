import React from 'react'
import { getRecurringTransactions } from '@/actions/recurring'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { getLatestForexRatesWithMeta } from '@/actions/exchange-rate'
import { RecurringManager } from '@/components/recurring/recurring-manager'

export const dynamic = 'force-dynamic'

export default async function RecurringPage() {
  const [recurringTransactions, accounts, categories, ratesMeta] = await Promise.all([
    getRecurringTransactions(),
    getAccounts(),
    getCategories(),
    getLatestForexRatesWithMeta(),
  ])

  return (
    <RecurringManager
      recurringTransactions={recurringTransactions}
      accounts={accounts}
      categories={categories}
      rates={ratesMeta.rates}
      ratesAsOf={ratesMeta.asOf}
    />
  )
}
