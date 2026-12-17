import React from 'react'
import type { Metadata } from 'next'
import { getAccounts } from '@/actions/accounts'
import { getTransfers } from '@/actions/transfers'
import { TransferHistoryView } from '@/components/accounts/transfer-history-view'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Transfer History | Pocketly',
  description: 'Every transfer between your accounts in one place',
}

export default async function TransferHistoryPage() {
  const [transfers, accounts] = await Promise.all([
    getTransfers(),
    getAccounts(),
  ])

  return <TransferHistoryView transfers={transfers} accounts={accounts} />
}
