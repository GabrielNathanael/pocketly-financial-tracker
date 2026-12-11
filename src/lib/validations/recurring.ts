import { z } from 'zod'
import { defaultedCurrencyCodeSchema } from '@/lib/validations/currency'

export const recurringTransactionSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255, 'Name too long'),
  type: z.enum(['income', 'expense']),
  amount: z.number().positive('Amount must be greater than 0'),
  currency: defaultedCurrencyCodeSchema,
  accountId: z.string().uuid('Please select a valid account'),
  categoryId: z.string().uuid().optional().nullable(),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']).default('monthly'),
  intervalCount: z.number().int().min(1).default(1),
  startDate: z.string().min(1, 'Start date is required'),
  nextDueDate: z.string().min(1, 'Next due date is required'),
  endDate: z.string().optional().nullable(),
  isActive: z.boolean().default(true),
  autoProcess: z.boolean().default(false),
  notes: z.string().max(500, 'Notes too long').optional().nullable(),
}).superRefine((v, ctx) => {
  // A template whose end predates its next occurrence can never be
  // processed or deactivated by cron — it would sit "overdue" forever.
  if (v.endDate && v.nextDueDate && v.endDate.slice(0, 10) < v.nextDueDate.slice(0, 10)) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'End date cannot be before the next due date',
    })
  }
})

export type RecurringTransactionInput = z.infer<typeof recurringTransactionSchema>
