import { z } from 'zod'
import { defaultedCurrencyCodeSchema } from '@/lib/validations/currency'

/** Shared credit-card fields (migration 065); ignored for other account types. */
const creditCardFields = {
  creditLimit: z.number().nonnegative().nullable().optional(),
  statementDay: z.number().int().min(1).max(31).nullable().optional(),
  dueDay: z.number().int().min(1).max(31).nullable().optional(),
  interestRateMonthly: z.number().nonnegative().max(100).optional(),
  minPaymentPct: z.number().nonnegative().max(100).optional(),
  lateFeePct: z.number().nonnegative().max(100).optional(),
  lateFeeCap: z.number().nonnegative().optional(),
}

export const accountSchema = z.object({
  name: z.string().min(1, 'Account name is required').max(50, 'Name too long'),
  type: z.enum(['bank', 'cash', 'ewallet', 'credit_card', 'investment']),
  currency: defaultedCurrencyCodeSchema,
  initialBalance: z.number().default(0),
  icon: z.string().optional().nullable(),
  color: z.string().optional().nullable(),
  isActive: z.boolean().default(true),
  ...creditCardFields,
})

export type AccountInput = z.infer<typeof accountSchema>
