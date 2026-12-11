import React from 'react'
import { getTransactions } from '@/actions/transactions'
import { ReportsView } from '@/components/reports/reports-view'
import { getCurrentMonthDateStrings } from '@/lib/utils/date'
import { getUserTimeZone } from '@/lib/utils/timezone-server'

export const dynamic = 'force-dynamic'

type ReportsPeriod = 'this_month' | 'last_month' | 'this_year' | 'custom'

const DATE_STRING_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function isValidDateString(value: string | undefined): value is string {
  if (!value) return false
  const match = DATE_STRING_RE.exec(value)
  if (!match) return false
  const [, year, month, day] = match
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
  )
}

/** Calendar arithmetic on YYYY-MM-DD strings (pure Y/M/D math, no TZ shift). */
function addDaysToDateString(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day) + days * 86400000)
    .toISOString()
    .slice(0, 10)
}

function firstOfMonthOffset(year: number, monthOneIndexed: number, offset: number): string {
  return new Date(Date.UTC(year, monthOneIndexed - 1 + offset, 1)).toISOString().slice(0, 10)
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; start?: string; end?: string }>
}) {
  const params = await searchParams
  const timeZone = await getUserTimeZone()
  const { startDate: currentMonthStart, endDate: currentMonthEnd } =
    getCurrentMonthDateStrings(timeZone)
  const [curYear, curMonth] = currentMonthStart.split('-').map(Number)

  const requestedPeriod = params.period
  const period: ReportsPeriod =
    requestedPeriod === 'last_month' ||
    requestedPeriod === 'this_year' ||
    requestedPeriod === 'custom'
      ? requestedPeriod
      : 'this_month'

  // Fetch window = [prior interval start .. active interval end]: the
  // view compares the active period against the immediately preceding
  // equal-length period, so exactly those two windows are needed.
  // Previously every visit transferred ALL transactions ever recorded
  // (enriched joins) and filtered client-side; payload grew linearly
  // with account lifetime. Period switches are now URL navigations
  // that refetch only the bounded window being displayed.
  let fetchStartDate: string
  let fetchEndDate: string
  let initialCustomRange = { start: '', end: '' }

  if (period === 'this_year') {
    fetchStartDate = `${curYear - 1}-01-01`
    fetchEndDate = `${curYear}-12-31`
  } else if (period === 'last_month') {
    fetchStartDate = firstOfMonthOffset(curYear, curMonth, -2)
    fetchEndDate = addDaysToDateString(currentMonthStart, -1)
  } else if (period === 'custom') {
    if (isValidDateString(params.start) && isValidDateString(params.end) && params.start <= params.end) {
      initialCustomRange = { start: params.start, end: params.end }
      const durationDays = Math.round(
        (Date.parse(params.end) - Date.parse(params.start)) / 86400000,
      )
      // Prior interval mirrors the view: ends the day before start,
      // same length (durationDays span) ending there.
      fetchStartDate = addDaysToDateString(params.start, -(durationDays + 1))
      fetchEndDate = params.end
    } else {
      // No/invalid custom bounds: the view falls back to the current
      // month for its interval, so fetch last+current month.
      fetchStartDate = firstOfMonthOffset(curYear, curMonth, -1)
      fetchEndDate = currentMonthEnd
    }
  } else {
    fetchStartDate = firstOfMonthOffset(curYear, curMonth, -1)
    fetchEndDate = currentMonthEnd
  }

  const transactions = await getTransactions({
    startDate: fetchStartDate,
    endDate: fetchEndDate,
    timeZone,
    sort: 'date_desc',
  })

  return (
    <ReportsView
      transactions={transactions}
      period={period}
      customRange={initialCustomRange}
      timeZone={timeZone}
    />
  )
}
