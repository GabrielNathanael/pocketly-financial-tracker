import { z } from "zod";

/**
 * Skema input + output model untuk parse-to-draft teks bebas.
 *
 * Field output model sengaja toleran (catch -> null/kosong): satu field
 * yang rusak dari model tidak boleh menggagalkan seluruh draft — resolver
 * deterministik di `src/lib/text-transaction/resolver.ts` yang memutuskan
 * field mana yang dipakai, dan field mana yang ditandai perlu perhatian.
 */

/** Input dari client: kalimat bebas user (satu transaksi). */
export const transactionTextInputSchema = z
  .string()
  .trim()
  .min(3)
  .max(500);

/** Input bulk: teks multi-transaksi (tempelan mutasi/catatan harian). */
export const transactionTextsInputSchema = z
  .string()
  .trim()
  .min(3)
  .max(5000);

const nullablePositiveNumber = z.coerce
  .number()
  .finite()
  .positive()
  .max(1e12)
  .nullable()
  .optional()
  .catch(null);

export const aiTextDraftSchema = z.object({
  type: z
    .enum(["expense", "income"])
    .nullable()
    .optional()
    .transform((v) => v ?? null)
    .catch(null),
  amount: nullablePositiveNumber,
  currency: z.string().trim().max(8).nullable().optional().catch(null),
  accountName: z.string().trim().max(80).nullable().optional().catch(null),
  categoryName: z.string().trim().max(80).nullable().optional().catch(null),
  description: z.string().trim().max(2000).nullable().optional().catch(null),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .catch(null),
  tags: z
    .array(z.string().trim().max(41))
    .max(20)
    .optional()
    .catch([])
    .transform((v) => v ?? []),
  memo: z.string().trim().max(2000).nullable().optional().catch(null),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        quantity: z.coerce.number().positive().optional().catch(undefined),
        price: z.coerce.number().positive().max(1e12),
        subtotal: z.coerce
          .number()
          .positive()
          .max(1e12)
          .nullable()
          .optional()
          .catch(null),
      }),
    )
    .max(200)
    .optional()
    .catch([])
    .transform((v) => v ?? []),
  unsupported: z.enum(["transfer"]).nullable().optional().catch(null),
  sourceText: z.string().trim().max(500).nullable().optional().catch(null),
});
