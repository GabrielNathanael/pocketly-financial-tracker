import React, { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { getTransactionById } from '@/actions/transactions'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { TransactionDetailView } from '@/components/transactions/transaction-detail-view'
import { TransactionDetailSkeleton } from '@/components/transactions/transaction-detail-skeleton'

export const dynamic = 'force-dynamic'

interface TransactionDetailPageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{ edit?: string | string[] }>
}

async function TransactionDetailContent({
  id,
  initialEditing,
}: {
  id: string
  initialEditing: boolean
}) {
  const [transaction, accounts, categories] = await Promise.all([
    getTransactionById(id),
    getAccounts(),
    getCategories(),
  ])

  if (!transaction) {
    notFound()
  }

  return (
    <TransactionDetailView
      transaction={transaction}
      accounts={accounts}
      categories={categories}
      initialEditing={initialEditing}
    />
  )
}

export default async function TransactionDetailPage({
  params,
  searchParams,
}: TransactionDetailPageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  return (
    <Suspense fallback={<TransactionDetailSkeleton />}>
      <TransactionDetailContent id={id} initialEditing={query.edit === '1'} />
    </Suspense>
  )
}
