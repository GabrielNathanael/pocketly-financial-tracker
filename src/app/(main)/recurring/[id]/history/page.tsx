import React from 'react'
import { notFound } from 'next/navigation'
import {
  getRecurringById,
  getRecurringPaymentHistoryPage,
} from '@/actions/recurring'
import { RecurringHistoryView } from '@/components/recurring/recurring-history-view'

export const dynamic = 'force-dynamic'

interface RecurringHistoryPageProps {
  params: Promise<{ id: string }>
}

export default async function RecurringHistoryPage({
  params,
}: RecurringHistoryPageProps) {
  const { id } = await params

  // By-id schedule + first history page only (previously all schedules
  // plus up to 30 fully-enriched transactions, then local slicing).
  const [recurring, firstPage] = await Promise.all([
    getRecurringById(id),
    getRecurringPaymentHistoryPage(id, 0, 25),
  ])

  if (!recurring) notFound()

  return (
    <RecurringHistoryView
      recurring={recurring}
      initialHistory={firstPage.transactions}
      totalHistory={firstPage.total}
    />
  )
}
