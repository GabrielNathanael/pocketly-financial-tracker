/**
 * Shared Zod payload schemas of the Pocky action cards.
 *
 * confirmPockyAction validates every stored/clientside card payload against
 * these before a domain action runs, and the proposal tools build exactly the
 * same payloads - so the schemas live here (a plain module) instead of in the
 * "use server" action file, which may only export async functions.
 *
 * POCKY_CARD_PAYLOAD_SCHEMAS maps every action kind to the schema its payload
 * must pass; the manifest (action-manifest.ts) describes the same kinds.
 */
import { z } from "zod";
import type { PockyActionKind } from "./ai/types.ts";

export const transactionCardPayloadSchema = z.object({
  accountId: z.string().uuid(),
  categoryId: z.string().uuid(),
  type: z.enum(["expense", "income"]),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  description: z.string().max(500).nullable().optional(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * The delete card names its target row plus display-only fields. Only
 * `transactionId` is used: the row is reloaded user-scoped before deleting, so
 * the rest can never redirect the action to another transaction.
 */
export const transactionDeleteCardPayloadSchema = z.object({
  transactionId: z.string().uuid(),
  amount: z.number().finite().optional(),
  description: z.string().max(500).nullable().optional(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  accountId: z.string().uuid().optional(),
});

/**
 * An update card names the target row plus only the fields the user changed.
 * Everything else (account legs, tags, items, category, date) is re-read from
 * the current row at execution time - the payload can never redirect the
 * update to another row or smuggle in unlisted columns.
 */
export const transactionUpdateCardPayloadSchema = z
  .object({
    transactionId: z.string().uuid(),
    amount: z.number().finite().positive().optional(),
    description: z.string().max(500).nullable().optional(),
    categoryId: z.string().uuid().optional(),
    transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .refine(
    (data) =>
      data.amount !== undefined ||
      data.description !== undefined ||
      data.categoryId !== undefined ||
      data.transactionDate !== undefined,
    { message: "At least one change is required" },
  );

/**
 * Update cards for modules whose Undo receipt stores the pre-update snapshot
 * and replays it through the same domain update action (migration 073). Each
 * card names its target row plus the editable values; the executor reloads the
 * row user-scoped and re-validates everything else.
 */
export const accountUpdateCardPayloadSchema = z
  .object({
    accountId: z.string().uuid(),
    name: z.string().trim().min(1).max(50).optional(),
    type: z.enum(["bank", "cash", "ewallet", "credit_card", "investment"]).optional(),
    icon: z.string().max(100).nullable().optional(),
  })
  .refine((data) => data.name !== undefined || data.type !== undefined || data.icon !== undefined, {
    message: "At least one change is required",
  });

export const categoryUpdateCardPayloadSchema = z
  .object({
    categoryId: z.string().uuid(),
    name: z.string().trim().min(1).max(255).optional(),
    icon: z.string().max(100).optional(),
  })
  .refine((data) => data.name !== undefined || data.icon !== undefined, {
    message: "At least one change is required",
  });

export const goalUpdateCardPayloadSchema = z
  .object({
    goalId: z.string().uuid(),
    name: z.string().trim().min(1).max(255).optional(),
    targetAmount: z.number().finite().positive().optional(),
    targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    /** Display context for the editor's amount input; never sent to the action. */
    currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined || data.targetAmount !== undefined || data.targetDate !== undefined,
    { message: "At least one change is required" },
  );

export const debtUpdateCardPayloadSchema = z
  .object({
    debtId: z.string().uuid(),
    counterpartyName: z.string().trim().min(1).max(255).optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
  })
  .refine(
    (data) =>
      data.counterpartyName !== undefined ||
      data.dueDate !== undefined ||
      data.notes !== undefined,
    { message: "At least one change is required" },
  );

/** Exactly the fields createDbPinnedTemplate accepts. */
export const pinnedTemplateCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  accountId: z.string().uuid(),
  categoryId: z.string().uuid(),
  type: z.enum(["expense", "income"]),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
  description: z.string().max(500).nullable().optional(),
});

/**
 * Delete and toggle cards name their target row plus display-only labels.
 * Only `targetId` is used: the row is reloaded user-scoped before acting, so
 * the labels can never redirect the action to another entity.
 */
export const entityDeleteCardPayloadSchema = z.object({
  targetId: z.string().uuid(),
  name: z.string().max(255).optional(),
  amountLabel: z.string().max(120).optional(),
  dateLabel: z.string().max(120).optional(),
  statusLabel: z.string().max(120).optional(),
  /**
   * Draft-time undo assessment for account/category deletes (the only
   * deletes that may run without an exact restore). Display/eligibility only:
   * the executor re-checks before deleting and never trusts it for safety.
   */
  undoable: z.boolean().optional(),
});

export const entityToggleCardPayloadSchema = z.object({
  targetId: z.string().uuid(),
  isActive: z.boolean(),
  name: z.string().max(255).optional(),
  statusLabel: z.string().max(120).optional(),
});

export const budgetCardPayloadSchema = z.object({
  categoryId: z.string().uuid(),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  periodStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const goalCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  targetAmount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(500).nullable().optional(),
  // Savings challenge: re-validated like the goal form before createSavingsGoal
  // (which is authoritative for the target total).
  challengeConfig: z
    .object({
      frequency: z.enum(["weekly", "daily"]),
      startAmount: z.number().finite().positive(),
      stepAmount: z.number().finite(),
      periods: z.number().int().min(1).max(366),
    })
    .nullable()
    .optional(),
  challengePreset: z
    .enum(["weekly52Up", "weekly52Down", "daily365", "weeklyFlat", "custom"])
    .nullable()
    .optional(),
  challengeStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export const recurringCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.enum(["income", "expense"]),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
  accountId: z.string().uuid(),
  categoryId: z.string().uuid().nullable().optional(),
  frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
  intervalCount: z.number().int().min(1),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  isActive: z.boolean().optional(),
  autoProcess: z.boolean().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const debtPaymentCardPayloadSchema = z.object({
  debtId: z.string().uuid(),
  amount: z.number().finite().positive(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  accountId: z.string().uuid().nullable().optional(),
});

export const accountCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.enum(["bank", "cash", "ewallet", "credit_card", "investment"]),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  initialBalance: z.number().finite().min(0),
});

export const debtCardPayloadSchema = z.object({
  type: z.enum(["debt", "receivable"]),
  counterpartyName: z.string().trim().min(1).max(255),
  initialAmount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const transferCardPayloadSchema = z
  .object({
    fromAccountId: z.string().uuid(),
    toAccountId: z.string().uuid(),
    amount: z.number().finite().positive(),
    receivedAmount: z.number().finite().positive().optional(),
    transferFee: z.number().finite().min(0).optional(),
    feeCurrency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
    description: z.string().max(255).nullable().optional(),
    transferDate: z.string().min(1),
    transferDateLocal: z.string().min(1),
  })
  .refine((data) => data.fromAccountId !== data.toAccountId, {
    message: "Destination account must be different from source account",
    path: ["toAccountId"],
  });

export const investmentCashTransferCardPayloadSchema = z
  .object({
    fromAccountId: z.string().uuid(),
    toAccountId: z.string().uuid(),
    grossAmount: z.number().finite().positive(),
    description: z.string().max(255).nullable().optional(),
    transferDate: z.string().min(1),
  })
  .refine((data) => data.fromAccountId !== data.toAccountId, {
    message: "Destination account must be different from source account",
    path: ["toAccountId"],
  });

export const goalDepositCardPayloadSchema = z.object({
  goalId: z.string().uuid(),
  accountId: z.string().uuid(),
  type: z.literal("deposit").optional(),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  depositDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(255).nullable().optional(),
});

export const categoryCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.enum(["expense", "income"]),
  icon: z.string().trim().max(100).optional(),
});

export const refreshPricesCardPayloadSchema = z.object({
  scope: z.enum(["assets", "forex"]).optional(),
});

export const stockTradeCardPayloadSchema = z.object({
  side: z.enum(["buy", "sell"]),
  ticker: z.string().trim().min(1).max(20),
  holdingId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  lots: z.number().finite().positive(),
  netAmount: z.number().finite().positive(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).superRefine((v, ctx) => {
  if (v.side === "buy" && !v.accountId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["accountId"], message: "accountId is required for buy" });
  if (v.side === "sell" && !v.holdingId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["holdingId"], message: "holdingId is required for sell" });
});

export const cryptoTradeCardPayloadSchema = z.object({
  side: z.enum(["buy", "sell"]),
  symbol: z.string().trim().min(1).max(20),
  name: z.string().trim().max(100).optional(),
  holdingId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  quantity: z.number().finite().positive(),
  grossAmount: z.number().finite().positive(),
  pricePerUnit: z.number().finite().positive(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).superRefine((v, ctx) => {
  if (v.side === "buy" && !v.accountId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["accountId"], message: "accountId is required for buy" });
  if (v.side === "sell" && !v.holdingId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["holdingId"], message: "holdingId is required for sell" });
});

export const cryptoSwapCardPayloadSchema = z.object({
  accountId: z.string().uuid(),
  sourceSymbol: z.string().trim().min(1).max(20),
  destinationSymbol: z.string().trim().min(1).max(20),
  sourceQuantity: z.number().finite().positive(),
  destinationQuantity: z.number().finite().positive(),
  executionRate: z.number().finite().positive().optional(),
  quoteAmount: z.number().finite().positive(),
  quoteCurrency: z.enum(["IDR", "USD", "SGD"]).optional(),
  feeAssetKind: z.enum(["none", "source", "destination", "crypto", "cash"]).optional(),
  feeAssetSymbol: z.string().trim().max(20).nullable().optional(),
  feeQuantity: z.number().finite().min(0).optional(),
  feeQuoteAmount: z.number().finite().min(0).optional(),
  feeCashAmount: z.number().finite().min(0).optional(),
  feeCurrency: z.enum(["IDR", "USD", "SGD"]).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).superRefine((v, ctx) => {
  if (v.sourceSymbol.trim().toUpperCase() === v.destinationSymbol.trim().toUpperCase()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["destinationSymbol"], message: "destinationSymbol must differ from sourceSymbol" });
  }
});

export const cryptoSwapUpdateCardPayloadSchema = z.object({
  id: z.string().uuid(),
  accountId: z.string().uuid().optional(),
  sourceSymbol: z.string().trim().min(1).max(20),
  destinationSymbol: z.string().trim().min(1).max(20),
  sourceQuantity: z.number().finite().positive(),
  destinationQuantity: z.number().finite().positive(),
  executionRate: z.number().finite().positive().optional(),
  quoteAmount: z.number().finite().positive(),
  quoteCurrency: z.enum(["IDR", "USD", "SGD"]).optional(),
  feeAssetKind: z.enum(["none", "source", "destination", "crypto", "cash"]).optional(),
  feeAssetSymbol: z.string().trim().max(20).nullable().optional(),
  feeQuantity: z.number().finite().min(0).optional(),
  feeQuoteAmount: z.number().finite().min(0).optional(),
  feeCashAmount: z.number().finite().min(0).optional(),
  feeCurrency: z.enum(["IDR", "USD", "SGD"]).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).superRefine((v, ctx) => {
  if (v.sourceSymbol.trim().toUpperCase() === v.destinationSymbol.trim().toUpperCase()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["destinationSymbol"], message: "destinationSymbol must differ from sourceSymbol" });
  }
});

export const etfTradeCardPayloadSchema = z.object({
  side: z.enum(["buy", "sell"]),
  ticker: z.string().trim().min(1).max(20),
  holdingId: z.string().uuid().optional(),
  accountId: z.string().uuid(),
  quantity: z.number().finite().positive(),
  grossAmount: z.number().finite().positive(),
  pricePerUnit: z.number().finite().positive(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const stockTradeUpdateCardPayloadSchema = z.object({
  id: z.string().uuid(),
  ticker: z.string().trim().min(1).max(20).optional(),
  lots: z.number().finite().positive().optional(),
  netAmount: z.number().finite().positive(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const cryptoTradeUpdateCardPayloadSchema = z.object({
  id: z.string().uuid(),
  quantity: z.number().finite().positive(),
  grossAmount: z.number().finite().positive(),
  pricePerUnit: z.number().finite().positive(),
  feeAmount: z.number().finite().min(0).optional(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const etfTradeUpdateCardPayloadSchema = z.object({
  id: z.string().uuid(),
  quantity: z.number().finite().positive(),
  pricePerUnit: z.number().finite().positive(),
  feeAmount: z.number().finite().min(0).optional(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const tagRuleCardPayloadSchema = z.object({
  field: z.enum(["description", "category", "account", "type"]),
  operator: z.enum(["contains", "equals"]),
  value: z.string().trim().min(1).max(200),
  tags: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  isActive: z.boolean().optional(),
});

export const tagMergeCardPayloadSchema = z.object({
  sourceTags: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  targetTag: z.string().trim().min(1).max(40),
});

export const tagRemoveCardPayloadSchema = z.object({
  tag: z.string().trim().min(1).max(40),
});

const pockyDateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const pockyOptionalDateSchema = pockyDateStringSchema.nullable().optional();

export const investmentAssetCardPayloadSchema = z.object({
  assetClass: z.enum(["mutual_fund", "bond", "deposit", "gold", "other"]),
  subType: z.string().trim().max(64).nullable().optional(),
  name: z.string().trim().min(1).max(160),
  code: z.string().trim().max(64).nullable().optional(),
  institution: z.string().trim().max(120).nullable().optional(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  accountId: z.string().uuid().nullable().optional(),
  skipCashImpact: z.boolean().optional(),
  valuationMode: z.enum(["spot_auto", "manual_unit", "manual_value", "par_value"]).optional(),
  quantity: z.number().finite().nonnegative().optional(),
  unitPrice: z.number().finite().nonnegative().optional(),
  grossAmount: z.number().finite().positive(),
  feeAmount: z.number().finite().nonnegative().optional(),
  currentUnitPrice: z.number().finite().nonnegative().nullable().optional(),
  currentValue: z.number().finite().nonnegative().optional(),
  principalAmount: z.number().finite().nonnegative().nullable().optional(),
  interestRate: z.number().finite().min(0).max(1000).nullable().optional(),
  taxRate: z.number().finite().min(0).max(100).nullable().optional(),
  startDate: pockyOptionalDateSchema,
  maturityDate: pockyOptionalDateSchema,
  payoutFrequency: z
    .enum(["monthly", "quarterly", "semiannual", "annual", "at_maturity"])
    .nullable()
    .optional(),
  isAro: z.boolean().optional(),
  eventDate: pockyDateStringSchema.optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const investmentAssetEventCardPayloadSchema = z.object({
  assetId: z.string().uuid(),
  // Rollover is deliberately excluded from chat drafts: undoing it through
  // event deletion would not restore the previous contract dates exactly.
  eventType: z.enum(["buy", "sell", "income", "revalue"]),
  accountId: z.string().uuid().nullable().optional(),
  skipCashImpact: z.boolean().optional(),
  quantityDelta: z.number().finite().optional(),
  unitPrice: z.number().finite().min(0).optional(),
  grossAmount: z.number().finite().min(0).optional(),
  feeAmount: z.number().finite().min(0).optional(),
  taxAmount: z.number().finite().min(0).optional(),
  sellFraction: z.number().finite().min(0).max(1).optional(),
  eventDate: pockyDateStringSchema.optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const investmentAssetEventUpdateCardPayloadSchema = z.object({
  id: z.string().uuid(),
  quantityDelta: z.number().finite().optional(),
  unitPrice: z.number().finite().min(0).optional(),
  grossAmount: z.number().finite().min(0),
  feeAmount: z.number().finite().min(0).optional(),
  taxAmount: z.number().finite().min(0).optional(),
  accountId: z.string().uuid().nullable().optional(),
  skipCashImpact: z.boolean().optional(),
  eventDate: pockyDateStringSchema.optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const depositRolloverCardPayloadSchema = z
  .object({
    assetId: z.string().uuid(),
    eventDate: pockyDateStringSchema.optional(),
    newStartDate: pockyDateStringSchema,
    newMaturityDate: pockyDateStringSchema,
    newInterestRate: z.number().finite().min(0).max(1000).nullable().optional(),
    newTaxRate: z.number().finite().min(0).max(100).nullable().optional(),
    grossAmount: z.number().finite().min(0).optional(),
    taxAmount: z.number().finite().min(0).optional(),
    capitalizeInterest: z.boolean().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine((v) => v.newMaturityDate > v.newStartDate, {
    message: "Tanggal jatuh tempo baru harus setelah tanggal mulai baru",
    path: ["newMaturityDate"],
  });

export const legacyInvestmentIncomeCardPayloadSchema = z.object({
  assetKind: z.enum(["stock", "crypto", "etf"]),
  symbol: z.string().trim().min(1).max(32),
  /** Net amount credited to account (gross - feeAmount). */
  amount: z.number().finite().positive(),
  feeAmount: z.number().finite().min(0).optional(),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
  accountId: z.string().uuid().nullable().optional(),
  skipCashImpact: z.boolean().optional(),
  incomeDate: pockyDateStringSchema.optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

/** Payload schema every action kind must pass before it can execute. */
export const POCKY_CARD_PAYLOAD_SCHEMAS = {
  transaction: transactionCardPayloadSchema,
  transactionDelete: transactionDeleteCardPayloadSchema,
  transactionUpdate: transactionUpdateCardPayloadSchema,
  budget: budgetCardPayloadSchema,
  budgetDelete: entityDeleteCardPayloadSchema,
  goal: goalCardPayloadSchema,
  recurring: recurringCardPayloadSchema,
  recurringDelete: entityDeleteCardPayloadSchema,
  recurringPause: entityToggleCardPayloadSchema,
  debtPayment: debtPaymentCardPayloadSchema,
  account: accountCardPayloadSchema,
  accountUpdate: accountUpdateCardPayloadSchema,
  accountDelete: entityDeleteCardPayloadSchema,
  debt: debtCardPayloadSchema,
  debtUpdate: debtUpdateCardPayloadSchema,
  debtDelete: entityDeleteCardPayloadSchema,
  debtPaymentDelete: entityDeleteCardPayloadSchema,
  transfer: transferCardPayloadSchema,
  transferDelete: entityDeleteCardPayloadSchema,
  investmentCashTransfer: investmentCashTransferCardPayloadSchema,
  investmentCashTransferDelete: entityDeleteCardPayloadSchema,
  goalDeposit: goalDepositCardPayloadSchema,
  goalUpdate: goalUpdateCardPayloadSchema,
  goalDelete: entityDeleteCardPayloadSchema,
  goalDepositDelete: entityDeleteCardPayloadSchema,
  category: categoryCardPayloadSchema,
  categoryUpdate: categoryUpdateCardPayloadSchema,
  categoryDelete: entityDeleteCardPayloadSchema,
  refreshPrices: refreshPricesCardPayloadSchema,
  stockTrade: stockTradeCardPayloadSchema,
  cryptoTrade: cryptoTradeCardPayloadSchema,
  cryptoSwap: cryptoSwapCardPayloadSchema,
  cryptoSwapUpdate: cryptoSwapUpdateCardPayloadSchema,
  etfTrade: etfTradeCardPayloadSchema,
  stockTradeUpdate: stockTradeUpdateCardPayloadSchema,
  cryptoTradeUpdate: cryptoTradeUpdateCardPayloadSchema,
  etfTradeUpdate: etfTradeUpdateCardPayloadSchema,
  stockTradeDelete: entityDeleteCardPayloadSchema,
  cryptoTradeDelete: entityDeleteCardPayloadSchema,
  cryptoSwapDelete: entityDeleteCardPayloadSchema,
  etfTradeDelete: entityDeleteCardPayloadSchema,
  tagRule: tagRuleCardPayloadSchema,
  tagRuleDelete: entityDeleteCardPayloadSchema,
  tagRuleToggle: entityToggleCardPayloadSchema,
  tagMerge: tagMergeCardPayloadSchema,
  tagRemove: tagRemoveCardPayloadSchema,
  pinnedTemplate: pinnedTemplateCardPayloadSchema,
  pinnedTemplateDelete: entityDeleteCardPayloadSchema,
  investmentAsset: investmentAssetCardPayloadSchema,
  investmentAssetEvent: investmentAssetEventCardPayloadSchema,
  investmentAssetEventUpdate: investmentAssetEventUpdateCardPayloadSchema,
  investmentAssetEventDelete: entityDeleteCardPayloadSchema,
  depositRollover: depositRolloverCardPayloadSchema,
  legacyInvestmentIncome: legacyInvestmentIncomeCardPayloadSchema,
  legacyInvestmentIncomeDelete: entityDeleteCardPayloadSchema,
} as const satisfies Record<PockyActionKind, z.ZodType>;
