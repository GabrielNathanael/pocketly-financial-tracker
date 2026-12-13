import React from 'react'
import { notFound } from 'next/navigation'
import { getRecurringById, getLatestRecurringActualAmount } from '@/actions/recurring'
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

  // By-id fetch (previously all schedules downloaded and find()ed in
  // memory); latest-actual amount is computed server-side in parallel
  // instead of transferring 30 fully-enriched transactions.
  const [recurring, accounts, categories, ratesMeta, latestActualAmount] = await Promise.all([
    getRecurringById(id),
    getAccounts(),
    getCategories(),
    getLatestForexRatesWithMeta(),
    getLatestRecurringActualAmount(id),
  ])

  if (!recurring) notFound()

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
