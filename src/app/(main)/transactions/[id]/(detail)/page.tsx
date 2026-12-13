import React, { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { getTransactionById, getAllUserTags } from '@/actions/transactions'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { TransactionDetailView } from '@/components/transactions/transaction-detail-view'
import { createServerSupabaseClient } from '@/lib/supabase/server'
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

  // Debt payments link back via debt_payments.linked_transaction_id (their
  // ledger rows carry no Ref tag) — resolve the owning debt for the
  // managed-transaction banner/link in the detail view.
  let debtId: string | null = null
  let splitBillId: string | null = null
  try {
    const supabase = await createServerSupabaseClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: debtPayment } = await (supabase.from('debt_payments') as any)
      .select('debt_id')
      .eq('linked_transaction_id', transaction.id)
      .maybeSingle()
    debtId = (debtPayment as { debt_id?: string } | null)?.debt_id ?? null
    // Recorded split-bill portions link back via
    // split_bills.my_recorded_transaction_id — resolve the owning bill
    // for the managed-transaction banner/link in the detail view.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: splitBill } = await (supabase.from('split_bills') as any)
      .select('id')
      .eq('my_recorded_transaction_id', transaction.id)
      .maybeSingle()
    splitBillId = (splitBill as { id?: string } | null)?.id ?? null
  } catch {
    debtId = null
    splitBillId = null
  }

  return (
    <TransactionDetailView
      transaction={transaction}
      accounts={accounts}
      categories={categories}
      availableTags={availableTags}
      initialEditing={initialEditing}
      debtId={debtId}
      splitBillId={splitBillId}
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
