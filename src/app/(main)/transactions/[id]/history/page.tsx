import React from 'react'
import { notFound } from 'next/navigation'
import { transactionExists } from '@/actions/transactions'
import { getTransactionAuditLogs } from '@/actions/audit-logs'
import { SingleTransactionAuditView } from '@/components/transactions/single-transaction-audit-view'

export const dynamic = 'force-dynamic'

interface TransactionHistoryPageProps {
  params: Promise<{ id: string }>
}

export default async function TransactionHistoryPage({ params }: TransactionHistoryPageProps) {
  const { id } = await params
  // Existence only — the full enriched join was fetched and discarded.
  const [exists, logs] = await Promise.all([
    transactionExists(id),
    getTransactionAuditLogs(id),
  ])

  if (!exists) {
    notFound()
  }

  return <SingleTransactionAuditView transactionId={id} logs={logs} />
}
