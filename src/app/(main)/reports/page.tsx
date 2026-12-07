import React from 'react'
import { getTransactions } from '@/actions/transactions'
import { ReportsView } from '@/components/reports/reports-view'

export const dynamic = 'force-dynamic'

export default async function ReportsPage() {
  const transactions = await getTransactions()

  return <ReportsView transactions={transactions} />
}
