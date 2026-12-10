import { z } from 'zod'
import { defaultedCurrencyCodeSchema } from '@/lib/validations/currency'

export const goalChallengeConfigSchema = z
  .object({
    frequency: z.enum(['weekly', 'daily']),
    startAmount: z.number().positive('Challenge start amount must be greater than 0').finite(),
    stepAmount: z.number().finite(),
    periods: z.number().int().min(1).max(366),
  })
  .refine(
    (config) => {
      // Linear schedule: the minimum period amount is at an endpoint, so
      // checking the first and last periods covers every period.
      const lastAmount = config.startAmount + (config.periods - 1) * config.stepAmount
      return config.startAmount > 0 && lastAmount > 0
    },
    {
      message: 'Every challenge period amount must be greater than 0',
      path: ['stepAmount'],
    },
  )
  .refine((config) => config.frequency !== 'weekly' || config.periods <= 260, {
    message: 'Weekly challenges can have at most 260 periods',
    path: ['periods'],
  })

export const savingsGoalSchema = z.object({
  name: z.string().min(1, 'Goal name is required').max(255, 'Goal name too long'),
  targetAmount: z.number().positive('Target amount must be greater than 0'),
  initialSaved: z.number().min(0).default(0),
  currency: defaultedCurrencyCodeSchema,
  targetDate: z.string().min(1, 'Target deadline date is required'),
  categoryId: z.string().uuid().optional().nullable(),
  icon: z.string().default('Target'),
  status: z.enum(['in_progress', 'completed', 'paused']).default('in_progress'),
  notes: z.string().max(500, 'Notes too long').optional().nullable(),
  challengeConfig: goalChallengeConfigSchema.optional().nullable(),
  challengePreset: z
    .enum(['weekly52Up', 'weekly52Down', 'daily365', 'weeklyFlat', 'custom'])
    .optional()
    .nullable(),
  challengeStartDate: z.string().min(1).optional().nullable(),
})

export const goalDepositSchema = z.object({
  goalId: z.string().uuid('Invalid goal ID'),
  accountId: z.string().uuid('Account is required'),
  type: z.enum(['deposit', 'withdraw']),
  amount: z.number().positive('Amount must be greater than 0'),
  currency: defaultedCurrencyCodeSchema,
  depositDate: z.string().min(1, 'Date is required'),
  notes: z.string().max(255).optional().nullable(),
})

export type GoalChallengeConfigInput = z.infer<typeof goalChallengeConfigSchema>
export type SavingsGoalInput = z.infer<typeof savingsGoalSchema>
export type GoalDepositInput = z.infer<typeof goalDepositSchema>
