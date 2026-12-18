import React from 'react'
import type { Metadata } from 'next'
import { getAccounts } from '@/actions/accounts'
import { getTransferHistoryPage } from '@/actions/transfers'
import { TransferHistoryView } from '@/components/accounts/transfer-history-view'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Transfer History | Pocketly',
  description: 'Every transfer between your accounts in one place',
}

const PAGE_SIZE = 20

interface TransferHistoryPageProps {
  searchParams: Promise<{
    account?: string
    start?: string
    end?: string
    page?: string
  }>
}

export default async function TransferHistoryPage({
  searchParams,
}: TransferHistoryPageProps) {
  const params = await searchParams
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1)
  const filters = {
    accountId: params.account,
    start: params.start,
    end: params.end,
    pageSize: PAGE_SIZE,
  }

  const [accounts, firstResult] = await Promise.all([
    getAccounts(),
    getTransferHistoryPage({ ...filters, page: requestedPage }),
  ])

  // A stale ?page= beyond the last page would render an empty list with a
  // valid total; refetch the clamped page instead.
  const totalPages = Math.max(1, Math.ceil(firstResult.total / PAGE_SIZE))
  const page = Math.min(requestedPage, totalPages)
  const result =
    page === requestedPage
      ? firstResult
      : await getTransferHistoryPage({ ...filters, page })

  return (
    <TransferHistoryView
      transfers={result.transfers}
      accounts={accounts}
      total={result.total}
      page={page}
      pageSize={PAGE_SIZE}
      accountId={params.account ?? 'all'}
      startDate={params.start ?? ''}
      endDate={params.end ?? ''}
    />
  )
}
