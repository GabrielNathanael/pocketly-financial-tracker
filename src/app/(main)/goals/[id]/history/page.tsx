import React from 'react'
import { notFound } from 'next/navigation'
import { getGoalById, getGoalDepositsPage } from '@/actions/goals'
import { GoalHistoryView } from '@/components/goals/goal-history-view'

export const dynamic = 'force-dynamic'

interface GoalHistoryPageProps {
  params: Promise<{ id: string }>
}

export default async function GoalHistoryPage({ params }: GoalHistoryPageProps) {
  const { id } = await params

  // Goal row (user-scoped) + first page of deposits only — previously
  // every deposit of every goal was downloaded to render 25 rows.
  const [goal, firstPage] = await Promise.all([
    getGoalById(id),
    getGoalDepositsPage(id, 0, 25),
  ])

  if (!goal) notFound()

  return (
    <GoalHistoryView
      goal={goal}
      initialDeposits={firstPage.deposits}
      totalDeposits={firstPage.total}
    />
  )
}
