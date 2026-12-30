import React from 'react'
import { notFound } from 'next/navigation'
import { getGoalById, getGoalDepositsPage } from '@/actions/goals'
import { getAccounts } from '@/actions/accounts'
import { getCategories } from '@/actions/categories'
import { getLatestForexRatesWithMeta } from '@/actions/exchange-rate'
import { GoalDetailView } from '@/components/goals/goal-detail-view'

export const dynamic = 'force-dynamic'

interface GoalDetailPageProps {
  params: Promise<{ id: string }>
}

export default async function GoalDetailPage({ params }: GoalDetailPageProps) {
  const { id } = await params

  const [goal, accounts, categories, forex, recentDeposits] = await Promise.all([
    getGoalById(id),
    getAccounts(),
    getCategories(),
    getLatestForexRatesWithMeta(),
    getGoalDepositsPage(id, 0, 5),
  ])

  if (!goal) notFound()

  return (
    <GoalDetailView
      goal={goal}
      recentDeposits={recentDeposits.deposits}
      totalDepositsCount={recentDeposits.total}
      accounts={accounts}
      categories={categories}
      rates={forex.rates}
      ratesAsOf={forex.asOf}
    />
  )
}
