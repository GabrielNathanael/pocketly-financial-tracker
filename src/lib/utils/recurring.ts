import { RecurringFrequency } from '@/types/database'
import { addDays, addWeeks, addMonths, addYears, format, getDaysInMonth, parseISO } from 'date-fns'

/**
 * Calculate the next due date given the current due date, frequency, and interval.
 *
 * `anchorDay` (1–31) preserves month-end anchors: a Jan-31 monthly rule
 * goes Feb-28 (clamped) then back to Mar-31 instead of drifting to the
 * 28th forever, and a Feb-29 yearly rule returns to Feb-29 in leap years.
 * Without an anchor the previous sequential behavior is kept.
 */
export function calculateNextDueDate(
  currentDueDateStr: string,
  frequency: RecurringFrequency,
  intervalCount: number = 1,
  anchorDay?: number | null
): string {
  const current = parseISO(currentDueDateStr)
  let next: Date

  switch (frequency) {
    case 'daily':
      next = addDays(current, intervalCount)
      break
    case 'weekly':
      next = addWeeks(current, intervalCount)
      break
    case 'monthly': {
      next = addMonths(current, intervalCount)
      const day = Math.min(anchorDay ?? next.getDate(), getDaysInMonth(next))
      next.setDate(day)
      break
    }
    case 'yearly': {
      next = addYears(current, intervalCount)
      const day = Math.min(anchorDay ?? current.getDate(), getDaysInMonth(next))
      next.setDate(day)
      break
    }
    default: {
      next = addMonths(current, 1)
      const day = Math.min(anchorDay ?? next.getDate(), getDaysInMonth(next))
      next.setDate(day)
    }
  }

  return format(next, 'yyyy-MM-dd')
}
