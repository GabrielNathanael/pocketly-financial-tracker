import React from 'react'
import { notFound } from 'next/navigation'
import { getDebtById } from '@/actions/debts'
import { getAccounts } from '@/actions/accounts'
import { getLatestForexRatesWithMeta } from '@/actions/exchange-rate'
import { DebtDetailView } from '@/components/debts/debt-detail-view'

export const dynamic = 'force-dynamic'

interface DebtDetailPageProps {
  params: Promise<{ id: string }>
}

export default async function DebtDetailPage({ params }: DebtDetailPageProps) {
  const { id } = await params
  const [debt, accounts, forex] = await Promise.all([
    // Detail only renders the 5 newest payments — don't transfer the
    // whole payment history (full history lives on the history page).
    getDebtById(id, 5),
    getAccounts(),
    getLatestForexRatesWithMeta(),
  ])

  if (!debt) {
    notFound()
  }

  return (
    <DebtDetailView
      debt={debt}
      accounts={accounts}
      rates={forex.rates}
      ratesAsOf={forex.asOf}
    />
  )
}
