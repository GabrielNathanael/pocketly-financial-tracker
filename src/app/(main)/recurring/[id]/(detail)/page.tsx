import React from 'react'
import { notFound } from 'next/navigation'
import {
  getRecurringById,
  getLatestRecurringActualAmount,
  getRecurringLifetimeStats,
  getRecurringPaymentHistoryPage,
} from '@/actions/recurring'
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
  // memory); latest-actual amount, lifetime stats, and 5 newest payments
  // load in parallel.
  const [recurring, accounts, categories, ratesMeta, latestActualAmount, lifetimeStats, recentHistory] = await Promise.all([
    getRecurringById(id),
    getAccounts(),
    getCategories(),
    getLatestForexRatesWithMeta(),
    getLatestRecurringActualAmount(id),
    getRecurringLifetimeStats(id),
    getRecurringPaymentHistoryPage(id, 0, 5),
  ])

  if (!recurring) notFound()

  return (
    <RecurringDetailView
      recurring={recurring}
      latestActualAmount={latestActualAmount}
      lifetimeStats={lifetimeStats}
      recentHistory={recentHistory.transactions}
      totalHistoryCount={recentHistory.total}
      accounts={accounts}
      categories={categories}
      rates={ratesMeta.rates}
      ratesAsOf={ratesMeta.asOf}
    />
  )
}
