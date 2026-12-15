import React, { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { getTransactionById, getAllUserTags } from '@/actions/transactions'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { TransactionDetailView } from '@/components/transactions/transaction-detail-view'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { findBracketTag } from '@/lib/utils/bracket-tags'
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
  // ledger rows carry no Ref tag) and Goal/Debt-generated rows carry a
  // [Ref:goal-…]/[Ref:debt-…] tag. The tag may outlive its owner (the module
  // record was deleted but the ledger row is kept as history), so the owner is
  // only passed to the view when it still exists - otherwise the banner would
  // link to a 404 page and the row would stay locked as "managed".
  const refInner = findBracketTag(transaction.description || '', 'Ref')?.inner ?? ''
  const refGoalId = refInner.startsWith('goal-') ? refInner.slice(5) : null
  const refDebtId = refInner.startsWith('debt-') ? refInner.slice(5) : null
  // recurring_id has no FK: the schedule may have been deleted while its
  // generated rows remain, so resolve it like the Ref tags above.
  const refRecurringId = transaction.recurring_id ?? null
  let goalId: string | null = null
  let debtId: string | null = null
  let recurringId: string | null = null
  let splitBillId: string | null = null
  try {
    const supabase = await createServerSupabaseClient()
    const [debtPaymentRes, splitBillRes, goalRefRes, debtRefRes, recurringRefRes] =
      await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('debt_payments') as any)
        .select('debt_id')
        .eq('linked_transaction_id', transaction.id)
        .maybeSingle(),
      // Recorded split-bill portions link back via
      // split_bills.my_recorded_transaction_id.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('split_bills') as any)
        .select('id')
        .eq('my_recorded_transaction_id', transaction.id)
        .maybeSingle(),
      refGoalId
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (supabase.from('savings_goals') as any)
            .select('id')
            .eq('id', refGoalId)
            .eq('user_id', transaction.user_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      refDebtId
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (supabase.from('debts') as any)
            .select('id')
            .eq('id', refDebtId)
            .eq('user_id', transaction.user_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      refRecurringId
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (supabase.from('recurring_transactions') as any)
            .select('id')
            .eq('id', refRecurringId)
            .eq('user_id', transaction.user_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    goalId = (goalRefRes.data as { id?: string } | null)?.id ?? null
    recurringId = (recurringRefRes.data as { id?: string } | null)?.id ?? null
    debtId =
      (debtRefRes.data as { id?: string } | null)?.id ??
      (debtPaymentRes.data as { debt_id?: string } | null)?.debt_id ??
      null
    splitBillId = (splitBillRes.data as { id?: string } | null)?.id ?? null
  } catch {
    goalId = null
    debtId = null
    recurringId = null
    splitBillId = null
  }

  return (
    <TransactionDetailView
      transaction={transaction}
      accounts={accounts}
      categories={categories}
      availableTags={availableTags}
      initialEditing={initialEditing}
      goalId={goalId}
      debtId={debtId}
      recurringId={recurringId}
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
