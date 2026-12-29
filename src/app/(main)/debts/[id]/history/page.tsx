import React from 'react'
import { notFound } from 'next/navigation'
import { getDebtRow, getDebtPaymentsPage, getDebtWriteOffs } from '@/actions/debts'
import { getAccounts } from '@/actions/accounts'
import { DebtHistoryView } from '@/components/debts/debt-history-view'

export const dynamic = 'force-dynamic'

const HISTORY_PAGE_SIZE = 30

interface DebtHistoryPageProps {
  params: Promise<{ id: string }>
}

export default async function DebtHistoryPage({ params }: DebtHistoryPageProps) {
  const { id } = await params
  const [debt, accounts, firstPage, writeOffs] = await Promise.all([
    getDebtRow(id),
    getAccounts(),
    getDebtPaymentsPage(id, 0, HISTORY_PAGE_SIZE),
    getDebtWriteOffs(id),
  ])

  if (!debt) {
    notFound()
  }

  return (
    <DebtHistoryView
      debt={debt}
      accounts={accounts}
      initialPayments={firstPage.payments}
      totalPayments={firstPage.total}
      writeOffs={writeOffs}
    />
  )
}
