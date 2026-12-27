import { z } from "zod";

export const generalizedAssetClassSchema = z.enum([
  "mutual_fund",
  "bond",
  "deposit",
  "gold",
  "other",
]);

export const valuationModeSchema = z.enum([
  "spot_auto",
  "manual_unit",
  "manual_value",
  "par_value",
]);

export const payoutFrequencySchema = z.enum([
  "monthly",
  "quarterly",
  "semiannual",
  "annual",
  "at_maturity",
]);

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Mata uang tidak valid");

const optionalDateStr = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
  .nullable()
  .optional();

export const createInvestmentAssetSchema = z
  .object({
    assetClass: generalizedAssetClassSchema,
    subType: z.string().trim().max(64).nullable().optional(),
    name: z.string().trim().min(1, "Nama aset wajib diisi").max(160),
    code: z.string().trim().max(64).nullable().optional(),
    institution: z.string().trim().max(120).nullable().optional(),
    currency: currencySchema.default("IDR"),
    accountId: z.string().uuid().nullable().optional(),
    skipCashImpact: z.boolean().default(false),
    valuationMode: valuationModeSchema.optional(),
    // Initial buy / position sizing
    quantity: z.number().nonnegative().optional(),
    unitPrice: z.number().nonnegative().optional(),
    grossAmount: z.number().positive("Nominal harus lebih besar dari 0"),
    feeAmount: z.number().min(0).default(0),
    currentUnitPrice: z.number().nonnegative().nullable().optional(),
    currentValue: z.number().nonnegative().optional(),
    // Contract fields (deposit / bond)
    principalAmount: z.number().nonnegative().nullable().optional(),
    interestRate: z.number().min(0).max(1000).nullable().optional(),
    taxRate: z.number().min(0).max(100).nullable().optional(),
    startDate: optionalDateStr,
    maturityDate: optionalDateStr,
    payoutFrequency: payoutFrequencySchema.nullable().optional(),
    isAro: z.boolean().default(false),
    eventDate: z.string().trim().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.skipCashImpact && !val.accountId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pilih akun investasi atau aktifkan kepemilikan awal.",
        path: ["accountId"],
      });
    }
    if (
      val.startDate &&
      val.maturityDate &&
      val.maturityDate < val.startDate
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Tanggal jatuh tempo tidak boleh sebelum tanggal mulai.",
        path: ["maturityDate"],
      });
    }
  });

export const addInvestmentAssetEventSchema = z
  .object({
    assetId: z.string().uuid(),
    eventType: z.enum(["buy", "sell", "income", "revalue", "rollover"]),
    accountId: z.string().uuid().nullable().optional(),
    skipCashImpact: z.boolean().default(false),
    quantityDelta: z.number().default(0),
    unitPrice: z.number().min(0).default(0),
    grossAmount: z.number().min(0).default(0),
    feeAmount: z.number().min(0).default(0),
    taxAmount: z.number().min(0).default(0),
    eventDate: z.string().trim().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    // Optional rollover / deposit close extras
    newStartDate: optionalDateStr,
    newMaturityDate: optionalDateStr,
    newInterestRate: z.number().min(0).max(1000).nullable().optional(),
    newTaxRate: z.number().min(0).max(100).nullable().optional(),
    capitalizeInterest: z.boolean().optional(),
    sellFraction: z.number().min(0).max(1).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((val, ctx) => {
    if (
      (val.eventType === "buy" ||
        val.eventType === "sell" ||
        val.eventType === "income") &&
      !val.skipCashImpact &&
      !val.accountId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pilih akun atau centang tanpa dampak saldo.",
        path: ["accountId"],
      });
    }
    if (val.eventType === "buy" && val.grossAmount <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Nominal pembelian harus lebih besar dari 0.",
        path: ["grossAmount"],
      });
    }
    if (val.eventType === "sell" && val.grossAmount < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Nominal penjualan tidak valid.",
        path: ["grossAmount"],
      });
    }
    if (val.eventType === "sell" && val.feeAmount > val.grossAmount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Biaya tidak boleh melebihi nominal pencairan.",
        path: ["feeAmount"],
      });
    }
    if (
      val.eventType === "income" &&
      val.grossAmount - val.feeAmount - val.taxAmount <= 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Nominal bersih pendapatan harus lebih besar dari 0.",
        path: ["grossAmount"],
      });
    }
  });

export const updateInvestmentAssetMetaSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(160).optional(),
  subType: z.string().trim().max(64).nullable().optional(),
  code: z.string().trim().max(64).nullable().optional(),
  institution: z.string().trim().max(120).nullable().optional(),
  valuationMode: valuationModeSchema.optional(),
  interestRate: z.number().min(0).max(1000).nullable().optional(),
  taxRate: z.number().min(0).max(100).nullable().optional(),
  maturityDate: optionalDateStr,
  payoutFrequency: payoutFrequencySchema.nullable().optional(),
  isAro: z.boolean().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const updateInvestmentAssetEventSchema = z
  .object({
    id: z.string().uuid(),
    quantityDelta: z.number().optional(),
    unitPrice: z.number().min(0).optional(),
    grossAmount: z.number().min(0),
    feeAmount: z.number().min(0).default(0),
    taxAmount: z.number().min(0).default(0),
    eventDate: z.string().trim().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    accountId: z.string().uuid().nullable().optional(),
    skipCashImpact: z.boolean().optional(),
    rolloverMetadata: z
      .object({
        newStartDate: optionalDateStr,
        newMaturityDate: optionalDateStr,
        newInterestRate: z.number().min(0).max(1000).optional(),
        capitalizeInterest: z.boolean().optional(),
        principalAmount: z.number().min(0).optional(),
      })
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.skipCashImpact === false && val.accountId === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pilih akun atau aktifkan tanpa ubah saldo.",
        path: ["accountId"],
      });
    }
  });
