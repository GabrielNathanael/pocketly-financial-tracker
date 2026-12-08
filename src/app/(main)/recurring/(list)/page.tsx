import React from 'react'
import { getRecurringForList } from '@/actions/recurring'
import { getRecentTransactionsForSuggestions } from '@/actions/transactions'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { getLatestForexRatesWithMeta } from '@/actions/exchange-rate'
import { RecurringManager } from '@/components/recurring/recurring-manager'

export const dynamic = 'force-dynamic'

export default async function RecurringPage() {
  const [recurringTransactions, accounts, categories, ratesMeta, transactions] =
    await Promise.all([
      getRecurringForList(),
      getAccounts(),
      getCategories(),
      getLatestForexRatesWithMeta(),
      // Recent transactions feed the recurring-detection suggestions
      // (slim projection: only fields the detector reads).
      getRecentTransactionsForSuggestions(500),
    ])

  return (
    <RecurringManager
      recurringTransactions={recurringTransactions}
      transactions={transactions}
      accounts={accounts}
      categories={categories}
      rates={ratesMeta.rates}
      ratesAsOf={ratesMeta.asOf}
    />
  )
}
