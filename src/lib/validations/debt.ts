import { z } from 'zod'
import { defaultedCurrencyCodeSchema } from '@/lib/validations/currency'

const optionalAmount = (max = 1_000_000_000_000) =>
  z.number().positive().max(max).optional().nullable()

export const debtScheduleSchema = z
  .object({
    mode: z.enum(['once', 'installments']).optional(),
    installmentCount: z.number().int().min(1).max(600).optional().nullable(),
    frequency: z.enum(['monthly', 'weekly', 'biweekly']).optional(),
    intervalCount: z.number().int().min(1).max(90).optional().nullable(),
    intervalUnit: z.enum(['day', 'week', 'month']).optional().nullable(),
    annualRatePercent: z.number().min(0).max(1000).optional().nullable(),
    upfrontFeeAmount: z.number().min(0).max(1_000_000_000_000).optional().nullable(),
    plannedPaymentAmount: optionalAmount(),
    firstDueDate: z.string().optional().nullable(),
  })
  .refine(
    (s) => {
      if (s.intervalCount == null || s.intervalUnit == null) return true
      const max = s.intervalUnit === 'day' ? 90 : s.intervalUnit === 'week' ? 26 : 12
      return s.intervalCount <= max
    },
    {
      message: 'Invalid schedule interval for this unit.',
      path: ['intervalCount'],
    },
  )

export const debtSchema = z.object({
  type: z.enum(['debt', 'receivable']),
  counterpartyName: z.string().min(1, 'Person / party name is required').max(100),
  initialAmount: z.number().positive('Amount must be greater than 0'),
  currency: defaultedCurrencyCodeSchema,
  dueDate: z.string().optional().nullable(),
  notes: z.string().max(255).optional().nullable(),
  accountId: z.string().uuid().optional().nullable(),
  recordTransaction: z.boolean().optional(),
  promiseDate: z.string().optional().nullable(),
  startDate: z.string().optional().nullable(),
  schedule: debtScheduleSchema.optional(),
})

export const debtPaymentSchema = z.object({
  debtId: z.string().uuid('Invalid debt ID'),
  amount: z.number().positive('Payment must be greater than 0'),
  paymentDate: z.string().min(1, 'Payment date is required'),
  accountId: z.string().uuid().optional().nullable(),
})

export const debtWriteOffSchema = z.object({
  debtId: z.string().uuid('Invalid debt ID'),
  amount: z.number().positive('Write-off amount must be greater than 0'),
})

export const debtRescheduleSchema = z.object({
  installmentId: z.string().uuid('Invalid installment ID'),
  newDueDate: z.string().min(1, 'New due date is required'),
})

export type DebtInput = z.infer<typeof debtSchema>
export type DebtPaymentInput = z.infer<typeof debtPaymentSchema>
export type DebtWriteOffInput = z.infer<typeof debtWriteOffSchema>
export type DebtRescheduleInput = z.infer<typeof debtRescheduleSchema>
export type DebtScheduleInput = z.infer<typeof debtScheduleSchema>
