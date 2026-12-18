/**
 * Peta tabel untuk backup & restore JSON.
 *
 * Satu file menjaga export dan import tetap sinkron: key yang sama dipakai
 * di payload backup, di urutan fetch, dan di urutan impor.
 */

/** Pilihan UI JSON -> tabel backup yang ikut. */
export const JSON_GROUP_MEMBERS: Record<string, string[]> = {
  transactions: ["transactions", "transactionSplits"],
  accounts: ["accounts", "creditCardStatements"],
  categories: ["categories"],
  budgets: ["budgets"],
  transfers: ["transfers"],
  debts: ["debts", "debtPayments", "debtInstallments", "debtAllocations"],
  goals: ["goals", "goalDeposits"],
  recurring: ["recurring"],
  investments: [
    "stockHoldings",
    "stockTrades",
    "cryptoHoldings",
    "cryptoTrades",
    "etfHoldings",
    "etfTrades",
  ],
  splitBills: [
    "splitBills",
    "splitBillContacts",
    "splitBillParticipants",
    "splitBillItems",
    "splitBillAssignments",
    "splitBillShareParticipants",
    "splitBillCharges",
    "splitBillImages",
  ],
  planning: ["tagRules", "pinnedTemplates", "userSettings"],
  utilities: [
    "spendingNeeds",
    "purchaseIntervalDismissals",
    "utilitiesScenarios",
    "electricitySettings",
    "electricityItems",
  ],
  wishlist: ["wishlistSettings", "wishlistItems"],
  history: ["netWorthSnapshots", "balanceEvents", "auditLogs"],
};

/** Tabel backup JSON: nama tabel Supabase + kolom pengurutan halaman. */
export const BACKUP_TABLES: Record<
  string,
  { table: string; order: string | null }
> = {
  transactions: { table: "transactions", order: "transaction_date" },
  transactionSplits: { table: "transaction_splits", order: "transaction_id" },
  accounts: { table: "accounts", order: "created_at" },
  creditCardStatements: { table: "credit_card_statements", order: "period_end" },
  categories: { table: "categories", order: "created_at" },
  budgets: { table: "budgets", order: "period_start_date" },
  transfers: { table: "transfers", order: "transfer_date" },
  debts: { table: "debts", order: "created_at" },
  debtPayments: { table: "debt_payments", order: "created_at" },
  debtInstallments: { table: "debt_installments", order: "sequence" },
  debtAllocations: { table: "debt_payment_allocations", order: "created_at" },
  goals: { table: "savings_goals", order: "created_at" },
  goalDeposits: { table: "savings_goal_deposits", order: "created_at" },
  recurring: { table: "recurring_transactions", order: "created_at" },
  stockHoldings: { table: "stock_holdings", order: "id" },
  stockTrades: { table: "stock_trades", order: "trade_date" },
  cryptoHoldings: { table: "crypto_holdings", order: "id" },
  cryptoTrades: { table: "crypto_trades", order: "trade_date" },
  etfHoldings: { table: "etf_holdings", order: "id" },
  etfTrades: { table: "etf_trades", order: "trade_date" },
  splitBills: { table: "split_bills", order: "created_at" },
  splitBillContacts: { table: "split_bill_contacts", order: "created_at" },
  splitBillParticipants: { table: "split_bill_participants", order: "id" },
  splitBillItems: { table: "split_bill_items", order: "id" },
  splitBillAssignments: { table: "split_bill_item_assignments", order: "id" },
  splitBillShareParticipants: {
    table: "split_bill_item_share_participants",
    order: "id",
  },
  splitBillCharges: { table: "split_bill_charges", order: "id" },
  splitBillImages: { table: "split_bill_images", order: "id" },
  tagRules: { table: "tag_rules", order: "created_at" },
  pinnedTemplates: { table: "pinned_templates", order: "created_at" },
  userSettings: { table: "user_settings", order: null },
  spendingNeeds: { table: "spending_needs", order: "id" },
  purchaseIntervalDismissals: {
    table: "purchase_interval_dismissals",
    order: "id",
  },
  utilitiesScenarios: { table: "utilities_scenarios", order: "id" },
  electricitySettings: { table: "electricity_settings", order: null },
  electricityItems: { table: "electricity_items", order: "id" },
  wishlistSettings: { table: "wishlist_settings", order: null },
  wishlistItems: { table: "wishlist_items", order: "created_at" },
  netWorthSnapshots: { table: "net_worth_snapshots", order: "snapshot_date" },
  balanceEvents: { table: "account_balance_events", order: "created_at" },
  auditLogs: { table: "audit_logs", order: "created_at" },
};

/** Tabel yang ikut terfilter rentang tanggal saat export. */
export const RANGED_TABLE_KEYS = new Set([
  "transactions",
  "transfers",
  "stockTrades",
  "cryptoTrades",
  "etfTrades",
]);

/** Kolom tanggal untuk filter rentang per tabel ranged. */
export const RANGED_TABLE_DATE_COLUMN: Record<string, string> = {
  transactions: "transaction_date",
  transfers: "transfer_date",
  stockTrades: "trade_date",
  cryptoTrades: "trade_date",
  etfTrades: "trade_date",
};

/**
 * Dependensi minimal supaya file backup koheren: transaksi tanpa akun/kategori
 * menghasilkan foreign key menggantung saat diimpor.
 */
export const JSON_DEPENDENCIES: Record<string, string[]> = {
  transactions: ["accounts", "categories"],
  transactionSplits: ["transactions"],
  transfers: ["accounts"],
  creditCardStatements: ["accounts"],
  budgets: ["categories"],
  stockHoldings: ["accounts"],
  stockTrades: ["accounts"],
  cryptoHoldings: ["accounts"],
  cryptoTrades: ["accounts"],
  etfHoldings: ["accounts"],
  etfTrades: ["accounts"],
  goalDeposits: ["goals"],
  debtPayments: ["debts"],
  debtInstallments: ["debts"],
  debtAllocations: ["debts", "debtPayments"],
  splitBillParticipants: ["splitBills"],
  splitBillItems: ["splitBills"],
  splitBillAssignments: ["splitBillItems"],
  splitBillShareParticipants: ["splitBillItems"],
  splitBillCharges: ["splitBills"],
  splitBillImages: ["splitBills"],
};

/** Urutan fetch export: stabil dan mudah dibaca saat file di-diff. */
export const BACKUP_TABLES_ORDER: string[] = [
  "userSettings",
  "accounts",
  "creditCardStatements",
  "categories",
  "budgets",
  "transactions",
  "transactionSplits",
  "transfers",
  "debts",
  "debtPayments",
  "debtInstallments",
  "debtAllocations",
  "goals",
  "goalDeposits",
  "recurring",
  "stockHoldings",
  "stockTrades",
  "cryptoHoldings",
  "cryptoTrades",
  "etfHoldings",
  "etfTrades",
  "splitBills",
  "splitBillContacts",
  "splitBillParticipants",
  "splitBillItems",
  "splitBillAssignments",
  "splitBillShareParticipants",
  "splitBillCharges",
  "splitBillImages",
  "tagRules",
  "pinnedTemplates",
  "spendingNeeds",
  "purchaseIntervalDismissals",
  "utilitiesScenarios",
  "electricitySettings",
  "electricityItems",
  "wishlistSettings",
  "wishlistItems",
  "netWorthSnapshots",
  "balanceEvents",
  "auditLogs",
];
