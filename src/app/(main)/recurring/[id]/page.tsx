import React from 'react'
import { notFound } from 'next/navigation'
import { getRecurringTransactions, getRecurringPaymentHistory } from '@/actions/recurring'
import { normalizeCurrencyCode } from '@/lib/constants/currencies'
import type { EnrichedTransaction } from '@/types/database'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { getLatestForexRatesWithMeta } from '@/actions/exchange-rate'
import { RecurringDetailView } from '@/components/recurring/recurring-detail-view'

export const dynamic = 'force-dynamic'

interface RecurringDetailPageProps {
  params: Promise<{ id: string }>
}

export default async function RecurringDetailPage({
  params,
}: RecurringDetailPageProps) {
  const { id } = await params

  const [recurrings, accounts, categories, ratesMeta] = await Promise.all([
    getRecurringTransactions(),
    getAccounts(),
    getCategories(),
    getLatestForexRatesWithMeta(),
  ])

  // getRecurringTransactions is already scoped to the signed-in user.
  const recurring = recurrings.find((item) => item.id === id)
  if (!recurring) notFound()

  // Latest actual amount in the template's currency, for the nominal-drift flag.
  const history = (await getRecurringPaymentHistory(
    recurring.name,
    recurring.category_id || undefined,
    recurring.account_id,
  )) as EnrichedTransaction[]
  const recurringCurrency = normalizeCurrencyCode(
    recurring.currency || recurring.account?.currency,
  )
  const latestWithCurrency = history.find(
    (tx) =>
      normalizeCurrencyCode(tx.currency || tx.account?.currency) ===
      recurringCurrency,
  )
  const latestActualAmount = latestWithCurrency
    ? Number(latestWithCurrency.amount) || 0
    : null

  return (
    <RecurringDetailView
      recurring={recurring}
      latestActualAmount={latestActualAmount}
      accounts={accounts}
      categories={categories}
      rates={ratesMeta.rates}
      ratesAsOf={ratesMeta.asOf}
    />
  )
}
