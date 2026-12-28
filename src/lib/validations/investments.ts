import { z } from "zod";
import {
  classUsesAro,
  classUsesInterestRate,
  classUsesMaturityDate,
  classUsesPrincipal,
  eventAllowsFee,
  eventAllowsTax,
  isPayoutFrequencyAllowed,
  isValuationModeAllowed,
} from "@/lib/investments/asset-rules";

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

const nonNeg = z.number().nonnegative();
const nonNegNullable = z.number().nonnegative().nullable().optional();

function rejectField(
  ctx: z.RefinementCtx,
  condition: boolean,
  path: (string | number)[],
  message: string,
) {
  if (condition) ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });
}

const createInvestmentAssetBaseSchema = z.object({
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
  quantity: nonNeg.optional(),
  unitPrice: nonNeg.optional(),
  grossAmount: z.number().positive("Nominal harus lebih besar dari 0"),
  feeAmount: z.number().min(0).default(0),
  currentUnitPrice: nonNegNullable,
  currentValue: nonNeg.optional(),
  // Contract fields (deposit / bond)
  principalAmount: nonNegNullable,
  interestRate: z.number().min(0).max(1000).nullable().optional(),
  taxRate: z.number().min(0).max(100).nullable().optional(),
  startDate: optionalDateStr,
  maturityDate: optionalDateStr,
  payoutFrequency: payoutFrequencySchema.nullable().optional(),
  isAro: z.boolean().default(false),
  eventDate: z.string().trim().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const createInvestmentAssetSchema = createInvestmentAssetBaseSchema.superRefine((val, ctx) => {
  const c = val.assetClass;
  if (!val.skipCashImpact && !val.accountId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Pilih akun investasi atau aktifkan kepemilikan awal.",
      path: ["accountId"],
    });
  }
  if (val.startDate && val.maturityDate && val.maturityDate < val.startDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Tanggal jatuh tempo tidak boleh sebelum tanggal mulai.",
      path: ["maturityDate"],
    });
  }

  // Valuation mode must be valid for class when provided.
  if (val.valuationMode && !isValuationModeAllowed(c, val.valuationMode)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Mode valuasi tidak berlaku untuk kelas aset ${c}.`,
      path: ["valuationMode"],
    });
  }
  // Payout frequency only bond/deposit, and deposit at_maturity only (Phase 0).
  if (val.payoutFrequency && !isPayoutFrequencyAllowed(c, val.payoutFrequency)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        c === "deposit"
          ? "Deposito hanya mendukung payout saat jatuh tempo (at_maturity)."
          : `Frekuensi payout tidak berlaku untuk kelas aset ${c}.`,
      path: ["payoutFrequency"],
    });
  }

  // Class-specific required/forbidden fields.
  const hasPrincipal = val.principalAmount !== undefined && val.principalAmount !== null;
  const hasInterest = val.interestRate !== undefined && val.interestRate !== null;
  const hasMaturity = !!val.maturityDate;
  const hasStart = !!val.startDate;
  const hasAro = val.isAro === true;
  const hasPayout = val.payoutFrequency !== undefined && val.payoutFrequency !== null;

  // Forbidden contract fields for non-contract classes.
  rejectField(ctx, !classUsesPrincipal(c) && hasPrincipal, ["principalAmount"], "Pokok/par hanya berlaku untuk obligasi/deposito.");
  rejectField(ctx, !classUsesInterestRate(c) && hasInterest, ["interestRate"], "Bunga/kupon hanya berlaku untuk obligasi/deposito.");
  rejectField(ctx, !classUsesMaturityDate(c) && hasMaturity, ["maturityDate"], "Tanggal jatuh tempo hanya berlaku untuk obligasi/deposito.");
  rejectField(ctx, !classUsesMaturityDate(c) && hasStart, ["startDate"], "Tanggal mulai hanya berlaku untuk obligasi/deposito.");
  rejectField(ctx, !classUsesAro(c) && hasAro, ["isAro"], "ARO hanya berlaku untuk deposito.");
  rejectField(ctx, !c.match(/^(bond|deposit)$/) && hasPayout, ["payoutFrequency"], "Frekuensi payout hanya berlaku untuk obligasi/deposito.");
  rejectField(ctx, c === "gold" && val.currentValue !== undefined && val.currentValue !== null, ["currentValue"], "Nilai manual hanya berlaku untuk aset lain (other).");
  rejectField(ctx, c === "mutual_fund" && val.currentValue !== undefined && val.currentValue !== null, ["currentValue"], "Nilai manual hanya berlaku untuk aset lain (other).");
  rejectField(ctx, c === "bond" && val.currentValue !== undefined && val.currentValue !== null, ["currentValue"], "Nilai manual hanya berlaku untuk aset lain (other).");
  rejectField(ctx, c === "deposit" && val.currentValue !== undefined && val.currentValue !== null, ["currentValue"], "Nilai manual hanya berlaku untuk aset lain (other).");

  if (c === "deposit") {
    rejectField(ctx, !hasInterest, ["interestRate"], "Bunga deposito wajib diisi.");
    rejectField(ctx, !hasMaturity, ["maturityDate"], "Tanggal jatuh tempo deposito wajib diisi.");
    // Deposit quantity/unitPrice are internal (1 / principal) - reject explicit nonsense.
    rejectField(ctx, val.quantity !== undefined && val.quantity !== 1 && val.quantity !== 0, ["quantity"], "Quantity deposito dikelola sistem.");
    rejectField(ctx, val.unitPrice !== undefined && val.unitPrice !== 0 && val.unitPrice !== val.grossAmount, ["unitPrice"], "Harga satuan deposito dikelola sistem.");
    // Principal, if sent, must match gross.
    if (hasPrincipal && Math.abs((val.principalAmount as number) - val.grossAmount) > 0.5) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pokok deposito harus sama dengan nominal penempatan.", path: ["principalAmount"] });
    }
  }

  if (c === "bond") {
    rejectField(ctx, !hasMaturity, ["maturityDate"], "Tanggal jatuh tempo obligasi wajib diisi.");
    // principal (par) is required for bond; accept fallback from gross only when clearly provided by legacy UI
    const par = val.principalAmount ?? val.quantity;
    if (!(par !== undefined && par !== null && par > 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Nilai par obligasi wajib diisi.", path: ["principalAmount"] });
    } else {
      const pct = val.unitPrice !== undefined && val.unitPrice > 0 ? val.unitPrice : 100;
      const expectedGross = (par * pct) / 100;
      if (Math.abs(expectedGross - val.grossAmount) > Math.max(1, expectedGross * 0.005)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Nominal pembelian obligasi harus sesuai par × harga (%).", path: ["grossAmount"] });
      }
    }
  }

  if (c === "mutual_fund") {
    const unit = val.unitPrice ?? 0;
    const qty = val.quantity ?? 0;
    if (!(unit > 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "NAV/harga per unit reksadana wajib diisi.", path: ["unitPrice"] });
    }
    if (qty > 0 && unit > 0 && Math.abs(qty * unit - val.grossAmount) > Math.max(1, val.grossAmount * 0.005)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Nominal, unit, dan NAB reksadana tidak konsisten.", path: ["grossAmount"] });
    }
  }

  if (c === "gold") {
    const unit = val.unitPrice ?? 0;
    const qty = val.quantity ?? 0;
    if (!(qty > 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Berat emas (gram) wajib diisi.", path: ["quantity"] });
    }
    if (!(unit > 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Harga per gram emas wajib diisi.", path: ["unitPrice"] });
    }
    if (qty > 0 && unit > 0 && Math.abs(qty * unit - val.grossAmount) > Math.max(1, val.grossAmount * 0.005)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Nominal, gram, dan harga emas tidak konsisten.", path: ["grossAmount"] });
    }
  }

  if (c === "other") {
    // currentValue allowed for other (create only) - no extra restriction.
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
    // Deposit sell amount > 0 is checked in action (needs asset context); allow >=0 here.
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

    // Matrix: fee only buy/sell.
    if (!eventAllowsFee(val.eventType) && (val.feeAmount ?? 0) > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Biaya hanya berlaku untuk transaksi beli/jual.",
        path: ["feeAmount"],
      });
    }
    // Matrix: tax only income/rollover.
    if (!eventAllowsTax(val.eventType) && (val.taxAmount ?? 0) > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pajak hanya berlaku untuk transaksi pendapatan (income) atau rollover.",
        path: ["taxAmount"],
      });
    }
    // Rollover-only fields.
    const hasRolloverFields =
      !!val.newStartDate ||
      !!val.newMaturityDate ||
      val.newInterestRate !== undefined && val.newInterestRate !== null ||
      val.capitalizeInterest !== undefined;
    if (val.eventType !== "rollover" && hasRolloverFields) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Field rollover hanya berlaku untuk event rollover.",
        path: ["newMaturityDate"],
      });
    }
    // sellFraction only meaningful for sell.
    if (val.eventType !== "sell" && val.sellFraction !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "sellFraction hanya berlaku untuk event jual.",
        path: ["sellFraction"],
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
// Note: class-aware meta field stripping is enforced in the action (needs asset class).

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
        newTaxRate: z.number().min(0).max(100).optional(),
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
    // Field-level matrix (fee/tax by event type) enforced in action where event type is known.
  });
