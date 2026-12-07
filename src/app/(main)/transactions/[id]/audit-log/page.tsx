import React from 'react'
import { notFound } from 'next/navigation'
import { getTransactionById } from '@/actions/transactions'
import { getTransactionAuditLogs } from '@/actions/audit-logs'
import { SingleTransactionAuditView } from '@/components/transactions/single-transaction-audit-view'

export const dynamic = 'force-dynamic'

interface AuditLogPageProps {
  params: Promise<{ id: string }>
}

export default async function TransactionAuditLogPage({ params }: AuditLogPageProps) {
  const { id } = await params
  const [transaction, logs] = await Promise.all([
    getTransactionById(id),
    getTransactionAuditLogs(id),
  ])

  if (!transaction) {
    notFound()
  }

  return <SingleTransactionAuditView transactionId={id} logs={logs} />
}
