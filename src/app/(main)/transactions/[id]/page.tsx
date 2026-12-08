import React, { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { getTransactionById, getAllUserTags } from '@/actions/transactions'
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
  params,
  searchParams,
}: TransactionDetailPageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const initialEditing = query.edit === '1'
  const [transaction, accounts, categories, availableTags] = await Promise.all([
    getTransactionById(id),
    getAccounts(),
    getCategories(),
    // Server-side here (RPC distinct + per-request cached with the
    // layout's execution on cold loads) instead of a client fetch when
    // the edit form mounts.
    getAllUserTags(),
  ])

  if (!transaction) {
    notFound()
  }

  return (
    <TransactionDetailView
      transaction={transaction}
      accounts={accounts}
      categories={categories}
      availableTags={availableTags}
      initialEditing={initialEditing}
    />
  )
}

// Sync shell on purpose (see transactions/page.tsx): awaiting params/
// searchParams here suspends above this Suspense boundary and flashes the
// root app/loading.tsx shell skeleton before this page's own skeleton.
export default function TransactionDetailPage({
  params,
  searchParams,
}: TransactionDetailPageProps) {
  return (
    <Suspense fallback={<TransactionDetailSkeleton />}>
      <TransactionDetailContent params={params} searchParams={searchParams} />
    </Suspense>
  )
}
