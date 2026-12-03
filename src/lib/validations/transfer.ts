import { z } from "zod";
import { optionalCurrencyCodeSchema } from "./currency";

export const transferSchema = z
  .object({
    fromAccountId: z.string().uuid("Please select a source account"),
    toAccountId: z.string().uuid("Please select a destination account"),
    amount: z.number().positive("Amount must be greater than 0"),
    /** Nominal aktual yang diterima di akun tujuan (net amount, mata uang tujuan). */
    receivedAmount: z.number().positive().optional(),
    transferFee: z.number().min(0).optional().default(0),
    feeCurrency: optionalCurrencyCodeSchema,
    feeMode: z.enum(["added_to_source"]).optional().default("added_to_source"),
    exchangeRateUsed: z.number().positive().default(1),
    exchangeRateAsOf: z.string().datetime().optional().nullable(),
    exchangeRateSource: z.string().max(120).optional().nullable(),
    description: z.string().max(255).optional().nullable(),
    transferDate: z.string().min(1, "Transfer date is required"),
    transferDateLocal: z.string().min(1),
  })
  .refine((data) => data.fromAccountId !== data.toAccountId, {
    message: "Destination account must be different from source account",
    path: ["toAccountId"],
  });

export type TransferInput = z.infer<typeof transferSchema>;

export const updateTransferSchema = transferSchema;

export type UpdateTransferInput = z.infer<typeof updateTransferSchema>;
