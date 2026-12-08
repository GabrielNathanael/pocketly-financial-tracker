import React from 'react'
import { Metadata } from 'next'
import { addDays } from 'date-fns'
import { getAccounts } from '@/actions/accounts'
import { getRecurringForDueCenter } from '@/actions/recurring'
import { getDebtsForDueCenter } from '@/actions/debts'
import { getGoalsForDueCenter } from '@/actions/goals'
import { DueCenterView } from '@/components/due-center/due-center-view'
import { getZonedDateString } from '@/lib/utils/date'
import { getUserTimeZone } from '@/lib/utils/timezone-server'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Due Dates & Bills | Pocketly',
  description: 'Track upcoming recurring bills, loan installments, and savings milestones',
}

export default async function DueCenterPage() {
  const timeZone = await getUserTimeZone()
  // The view's calendar horizon is today + 30 days (its own filtering);
  // installment DTOs are truncated to the same window server-side.
  const horizonDate = getZonedDateString(addDays(new Date(), 30), timeZone)

  const [accounts, recurringTransactions, debts, goals] = await Promise.all([
    getAccounts(),
    getRecurringForDueCenter(),
    getDebtsForDueCenter(horizonDate),
    getGoalsForDueCenter(),
  ])

  return (
    <DueCenterView
      recurringTransactions={recurringTransactions}
      debts={debts}
      goals={goals}
      accounts={accounts}
    />
  )
}
