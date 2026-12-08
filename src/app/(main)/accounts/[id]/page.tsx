import React, { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { getAccountMutations, getAccounts } from '@/actions/accounts'
import { getLatestForexRatesMeta } from '@/actions/exchange-rate'
import { AccountDetailView } from '@/components/accounts/account-detail-view'
import { AccountDetailSkeleton } from '@/components/accounts/account-detail-skeleton'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 50

interface AccountDetailPageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{ page?: string; start?: string; end?: string }>
}

async function AccountDetailContent({ params, searchParams }: AccountDetailPageProps) {
  const { id } = await params
  const { page: pageParam, start, end } = await searchParams
  const page = Math.max(1, Number(pageParam) || 1)
  const [accounts, result, forexMeta] = await Promise.all([
    getAccounts(),
    getAccountMutations(id, {
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
      start,
      end,
    }),
    getLatestForexRatesMeta(),
  ])

  // Derived from the (per-request cached) accounts list instead of a
  // separate by-id query repeating auth + select for the same row.
  const account = accounts.find((a) => a.id === id)

  if (!account) {
    notFound()
  }

  const totalPages = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)

  // If requested page is beyond range (e.g. item deleted), refetch last page
  let mutations = result.mutations
  let total = result.total
  if (safePage !== page) {
    const last = await getAccountMutations(id, {
      limit: PAGE_SIZE,
      offset: (safePage - 1) * PAGE_SIZE,
      start,
      end,
    })
    mutations = last.mutations
    total = last.total
  }

  return (
    <AccountDetailView
      account={account}
      mutations={mutations}
      totalMutations={total}
      page={safePage}
      totalPages={totalPages}
      startDate={start || ''}
      endDate={end || ''}
      accounts={accounts}
      rates={forexMeta.rates}
      ratesAsOf={forexMeta.asOf}
    />
  )
}

// Sync shell on purpose (see transactions/page.tsx): awaiting params/
// searchParams here suspends above this Suspense boundary and flashes the
// root app/loading.tsx shell skeleton before this page's own skeleton.
export default function AccountDetailPage({ params, searchParams }: AccountDetailPageProps) {
  return (
    <Suspense fallback={<AccountDetailSkeleton />}>
      <AccountDetailContent params={params} searchParams={searchParams} />
    </Suspense>
  )
}
