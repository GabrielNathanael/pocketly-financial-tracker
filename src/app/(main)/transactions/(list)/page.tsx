import React, { Suspense } from 'react'
import { getTransactions, getTransactionsCount, getAllUserTags, TransactionFilterParams } from '@/actions/transactions'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { TransactionsView } from '@/components/transactions/transactions-view'
import { TransactionsSkeleton } from '@/components/transactions/transactions-skeleton'
import { PageTransition } from '@/components/ui/page-transition'
import { TransactionType } from '@/types/database'

export const dynamic = 'force-dynamic'

interface TransactionsPageProps {
  searchParams: Promise<{
    type?: string
    accountId?: string
    categoryId?: string
    categories?: string
    tag?: string
    tags?: string
    tagMode?: string
    startDate?: string
    endDate?: string
    search?: string
    sort?: string
  }>
}

async function TransactionsContent({ searchParams }: { searchParams: TransactionsPageProps['searchParams'] }) {
  const params = await searchParams
  const sort =
    params.sort === 'date_desc' ||
    params.sort === 'date_asc' ||
    params.sort === 'amount_desc' ||
    params.sort === 'amount_asc'
      ? params.sort
      : undefined

  const filterParams: TransactionFilterParams = {
    type: params.type as TransactionType | 'all',
    accountId: params.accountId,
    categoryId: params.categoryId,
    categories: params.categories ? params.categories.split(',').filter(Boolean) : undefined,
    tag: params.tag,
    tags: params.tags ? params.tags.split(',').filter(Boolean) : undefined,
    tagMode: params.tagMode === 'all' ? 'all' : undefined,
    startDate: params.startDate,
    endDate: params.endDate,
    search: params.search,
    sort,
  }

  // Server pagination: first page only (50) + exact filtered count for
  // the header/footer. Previously every matching row was transferred so
  // the client could slice locally — payload grew with total history.
  // "Load more" fetches subsequent pages via getTransactionsPage.
  const [transactions, totalCount, accounts, categories, availableTags] = await Promise.all([
    getTransactions({ ...filterParams, limit: 50 }),
    getTransactionsCount(filterParams),
    getAccounts(),
    getCategories(),
    getAllUserTags(),
  ])

  return (
    <TransactionsView
      transactions={transactions}
      totalCount={totalCount}
      accounts={accounts}
      categories={categories}
      availableTags={availableTags}
      activeCategories={params.categories ? params.categories.split(',').filter(Boolean) : []}
      activeTag={params.tag}
      activeTags={params.tags ? params.tags.split(',').filter(Boolean) : []}
    />
  )
}

// Sync shell on purpose: awaiting searchParams here would suspend the
// segment ABOVE this Suspense boundary, flashing the root app/loading.tsx
// shell skeleton before this page's own skeleton (perceived duplicate).
// The promise is awaited inside TransactionsContent instead; the segment
// loading.tsx renders the same skeleton while the RSC payload is in flight.
export default function TransactionsPage({ searchParams }: TransactionsPageProps) {
  return (
    <PageTransition>
      <Suspense fallback={<TransactionsSkeleton />}>
        <TransactionsContent searchParams={searchParams} />
      </Suspense>
    </PageTransition>
  )
}
