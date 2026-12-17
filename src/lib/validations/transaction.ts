import { z } from 'zod'
import { defaultedCurrencyCodeSchema } from '@/lib/validations/currency'

/** Rincian item transaksi (disimpan di kolom `transactions.items` JSONB). */
const positiveNumericString = (max = 40) =>
  z
    .string()
    .max(max)
    .refine((v) => {
      const n = parseFloat(v);
      return Number.isFinite(n) && n > 0;
    }, "Must be greater than 0");

const transactionItemSchema = z.object({
  name: z.string().max(200),
  quantity: positiveNumericString().optional(),
  price: z.string().max(40).optional(),
  subtotal: z.string().max(40).optional(),
  discountMode: z.enum(["%", "amount"]).optional(),
  portion: z.boolean().optional(),
  shareCount: positiveNumericString().optional(),
  mySubtotal: z.string().max(40).optional(),
})

/** One payment leg of a split payment (migration 056, table transaction_splits). */
export const paymentSplitSchema = z.object({
  accountId: z.string().uuid('Please select a valid account'),
  amount: z.number().positive('Amount must be greater than 0'),
})

export const transactionSchema = z.object({
  accountId: z.string().uuid('Please select a valid account'),
  /** Split-payment legs. Absent = single leg from accountId+amount (legacy). */
  payments: z
    .array(paymentSplitSchema)
    .min(1, 'At least one payment account is required')
    .max(20, 'Maksimal 20 akun pembayaran per transaksi')
    .optional(),
  categoryId: z.string().uuid('Please select a valid category'),
  type: z.enum(['income', 'expense']),
  amount: z.number().positive('Amount must be greater than 0'),
  currency: defaultedCurrencyCodeSchema,
  description: z.string().max(2000, 'Description too long').optional().nullable(),
  tags: z
    .array(
      z
        .string()
        .max(41)
        .regex(/^#?[a-zA-Z0-9_-]{1,40}$/, "Tag hanya boleh huruf, angka, - dan _"),
    )
    .max(10, "Maksimal 10 tag per transaksi")
    .default([]),
  items: z.array(transactionItemSchema).max(200).optional(),
  transactionDate: z.string().min(1, 'Transaction date is required'),
}).refine(
  (data) =>
    !data.payments ||
    new Set(data.payments.map((p) => p.accountId)).size === data.payments.length,
  { message: 'Satu akun hanya boleh muncul sekali dalam pembayaran', path: ['payments'] },
)

export type TransactionInput = z.infer<typeof transactionSchema>
