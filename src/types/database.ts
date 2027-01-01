export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type AccountType =
  | "bank"
  | "cash"
  | "ewallet"
  | "credit_card"
  | "investment";
export type KnownCurrencyCode = "IDR" | "USD" | "SGD";
/** Extensible ISO 4217-style currency code for forward-compatible fields. */
export type IsoCurrencyCode = KnownCurrencyCode | (string & {});
/**
 * Backward-compatible currency type name used across DB/domain types.
 * Widened to IsoCurrencyCode so DB-facing fields can carry any valid ISO code
 * while preserving KnownCurrencyCode autocomplete for common currencies.
 */
export type CurrencyCode = IsoCurrencyCode;
export type TransactionType = "income" | "expense";
export type DebtType = "debt" | "receivable";
export type DebtStatus = "active" | "paid" | "written_off" | "cancelled";
/** Legacy preset column value; "custom" marks a non-preset interval (migration 042). */
export type DebtScheduleFrequency = "monthly" | "weekly" | "biweekly" | "custom";
export type DebtScheduleIntervalUnit = "day" | "week" | "month";
export type AuditAction = "INSERT" | "UPDATE" | "DELETE";
export type RecurringFrequency = "daily" | "weekly" | "monthly" | "yearly";
export type GoalStatus = "in_progress" | "completed" | "paused";
/** Savings-challenge schedule config stored on `savings_goals.challenge_config` (migration 044). Mirrors `GoalChallengeConfig` in `@/lib/goals/challenge`. */
export interface GoalChallengeConfig {
  frequency: "weekly" | "daily";
  startAmount: number;
  stepAmount: number;
  periods: number;
}
/** Preset pattern chosen at creation, stored on `savings_goals.challenge_preset` (migration 045). Mirrors `ChallengePresetId` in `@/lib/goals/challenge`. */
export type GoalChallengePreset = "weekly52Up" | "weekly52Down" | "daily365" | "weeklyFlat" | "custom";
export type GoalDepositType = "deposit" | "withdraw";
export type CryptoTradeType = "buy" | "sell";

export interface Database {
  public: {
    Tables: {
      accounts: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          name: string;
          type: AccountType;
          currency: CurrencyCode;
          initial_balance: number;
          current_balance: number;
          icon: string | null;
          color: string | null;
          is_active: boolean;
          is_default: boolean;
          created_at: string;
          /** Credit-card settings (migration 065); NULL/default for other types. */
          credit_limit: number | null;
          statement_day: number | null;
          due_day: number | null;
          interest_rate_monthly: number;
          min_payment_pct: number;
          late_fee_pct: number;
          late_fee_cap: number;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          type: AccountType;
          currency?: CurrencyCode;
          initial_balance?: number;
          current_balance?: number;
          icon?: string | null;
          color?: string | null;
          is_active?: boolean;
          is_default?: boolean;
          created_at?: string;
          credit_limit?: number | null;
          statement_day?: number | null;
          due_day?: number | null;
          interest_rate_monthly?: number;
          min_payment_pct?: number;
          late_fee_pct?: number;
          late_fee_cap?: number;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          type?: AccountType;
          currency?: CurrencyCode;
          initial_balance?: number;
          current_balance?: number;
          icon?: string | null;
          color?: string | null;
          is_active?: boolean;
          is_default?: boolean;
          created_at?: string;
          credit_limit?: number | null;
          statement_day?: number | null;
          due_day?: number | null;
          interest_rate_monthly?: number;
          min_payment_pct?: number;
          late_fee_pct?: number;
          late_fee_cap?: number;
        };
      };
      credit_card_statements: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string;
          period_start: string;
          period_end: string;
          statement_balance: number;
          min_payment: number;
          due_date: string;
          paid_amount: number;
          interest_charged: number;
          late_fee: number;
          status: "open" | "paid" | "partial" | "overdue";
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id: string;
          period_start: string;
          period_end: string;
          statement_balance?: number;
          min_payment?: number;
          due_date: string;
          paid_amount?: number;
          interest_charged?: number;
          late_fee?: number;
          status?: "open" | "paid" | "partial" | "overdue";
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string;
          period_start?: string;
          period_end?: string;
          statement_balance?: number;
          min_payment?: number;
          due_date?: string;
          paid_amount?: number;
          interest_charged?: number;
          late_fee?: number;
          status?: "open" | "paid" | "partial" | "overdue";
          created_at?: string;
          updated_at?: string;
        };
      };
      categories: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          name: string;
          type: TransactionType;
          icon: string;
          is_default: boolean;
          parent_id: string | null;
          bucket: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          type: TransactionType;
          icon?: string;
          is_default?: boolean;
          parent_id?: string | null;
          bucket?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          type?: TransactionType;
          icon?: string;
          is_default?: boolean;
          parent_id?: string | null;
          bucket?: string | null;
          created_at?: string;
        };
      };
      transactions: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string;
          category_id: string;
          transfer_id: string | null;
          recurring_id: string | null;
          crypto_trade_id: string | null;
          stock_trade_id: string | null;
          etf_trade_id: string | null;
          investment_asset_event_id: string | null;
          type: TransactionType;
          amount: number;
          currency: CurrencyCode;
          description: string | null;
          tags: string[];
          /** Rincian item (JSONB): [{name, quantity, price, subtotal}] */
          items: Json | null;
          transaction_date: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id: string;
          category_id: string;
          transfer_id?: string | null;
          recurring_id?: string | null;
          crypto_trade_id?: string | null;
          stock_trade_id?: string | null;
          etf_trade_id?: string | null;
          investment_asset_event_id?: string | null;
          type: TransactionType;
          amount: number;
          currency?: CurrencyCode;
          description?: string | null;
          tags?: string[];
          items?: Json | null;
          transaction_date?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string;
          category_id?: string;
          transfer_id?: string | null;
          recurring_id?: string | null;
          crypto_trade_id?: string | null;
          stock_trade_id?: string | null;
          etf_trade_id?: string | null;
          investment_asset_event_id?: string | null;
          type?: TransactionType;
          amount?: number;
          currency?: CurrencyCode;
          description?: string | null;
          tags?: string[];
          items?: Json | null;
          transaction_date?: string;
          created_at?: string;
          updated_at?: string;
        };
      };
      transaction_splits: {
        Relationships: [];
        Row: {
          id: string;
          transaction_id: string;
          user_id: string;
          account_id: string;
          amount: number;
          currency: CurrencyCode;
          exchange_rate_used: number;
          transaction_type: TransactionType;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          transaction_id: string;
          user_id: string;
          account_id: string;
          amount: number;
          currency: CurrencyCode;
          exchange_rate_used?: number;
          transaction_type: TransactionType;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          transaction_id?: string;
          user_id?: string;
          account_id?: string;
          amount?: number;
          currency?: CurrencyCode;
          exchange_rate_used?: number;
          transaction_type?: TransactionType;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
      };
      transfers: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          from_account_id: string;
          to_account_id: string;
          amount: number;
          from_currency: CurrencyCode;
          to_currency: CurrencyCode;
          exchange_rate_used: number;
          fee_amount: number;
          fee_mode: "added_to_source" | "deducted_from_amount";
          net_amount: number;
          description: string | null;
          transfer_date: string;
          created_at: string;
          /** Planned multi-currency ledger metadata (migration 032+). */
          fee_currency?: IsoCurrencyCode | null;
          exchange_rate_as_of?: string | null;
          exchange_rate_source?: string | null;
          amount_base?: number | null;
          net_amount_base?: number | null;
          fee_amount_base?: number | null;
          updated_at?: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          from_account_id: string;
          to_account_id: string;
          amount: number;
          from_currency?: CurrencyCode;
          to_currency?: CurrencyCode;
          exchange_rate_used?: number;
          fee_amount?: number;
          fee_mode?: "added_to_source" | "deducted_from_amount";
          net_amount?: number;
          description?: string | null;
          transfer_date?: string;
          created_at?: string;
          fee_currency?: IsoCurrencyCode | null;
          exchange_rate_as_of?: string | null;
          exchange_rate_source?: string | null;
          amount_base?: number | null;
          net_amount_base?: number | null;
          fee_amount_base?: number | null;
          updated_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          from_account_id?: string;
          to_account_id?: string;
          amount?: number;
          from_currency?: CurrencyCode;
          to_currency?: CurrencyCode;
          exchange_rate_used?: number;
          fee_amount?: number;
          fee_mode?: "added_to_source" | "deducted_from_amount";
          net_amount?: number;
          description?: string | null;
          transfer_date?: string;
          created_at?: string;
          fee_currency?: IsoCurrencyCode | null;
          exchange_rate_as_of?: string | null;
          exchange_rate_source?: string | null;
          amount_base?: number | null;
          net_amount_base?: number | null;
          fee_amount_base?: number | null;
          updated_at?: string | null;
        };
      };
      budgets: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          category_id: string;
          amount: number;
          currency: CurrencyCode;
          period_start_date: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          category_id: string;
          amount: number;
          currency?: CurrencyCode;
          period_start_date: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          category_id?: string;
          amount?: number;
          currency?: CurrencyCode;
          period_start_date?: string;
          created_at?: string;
        };
      };
      debts: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          type: DebtType;
          counterparty_name: string;
          initial_amount: number;
          remaining_amount: number;
          currency: CurrencyCode;
          status: DebtStatus;
          due_date: string | null;
          notes: string | null;
          created_at: string;
          start_date: string | null;
          interest_rate_percent: number;
          upfront_fee_amount: number;
          written_off_amount: number;
          schedule_frequency: DebtScheduleFrequency;
          schedule_interval_count: number;
          schedule_interval_unit: DebtScheduleIntervalUnit;
          planned_payment_amount: number | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          type: DebtType;
          counterparty_name: string;
          initial_amount: number;
          remaining_amount?: number;
          currency?: CurrencyCode;
          status?: DebtStatus;
          due_date?: string | null;
          notes?: string | null;
          created_at?: string;
          start_date?: string | null;
          interest_rate_percent?: number;
          upfront_fee_amount?: number;
          written_off_amount?: number;
          schedule_frequency?: DebtScheduleFrequency;
          schedule_interval_count?: number;
          schedule_interval_unit?: DebtScheduleIntervalUnit;
          planned_payment_amount?: number | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          type?: DebtType;
          counterparty_name?: string;
          initial_amount?: number;
          remaining_amount?: number;
          currency?: CurrencyCode;
          status?: DebtStatus;
          due_date?: string | null;
          notes?: string | null;
          created_at?: string;
          start_date?: string | null;
          interest_rate_percent?: number;
          upfront_fee_amount?: number;
          written_off_amount?: number;
          schedule_frequency?: DebtScheduleFrequency;
          schedule_interval_count?: number;
          schedule_interval_unit?: DebtScheduleIntervalUnit;
          planned_payment_amount?: number | null;
        };
      };
      debt_installments: {
        Relationships: [];
        Row: {
          id: string;
          debt_id: string;
          user_id: string;
          sequence: number;
          due_date: string | null;
          principal_amount: number;
          interest_amount: number;
          fee_amount: number;
          paid_principal_amount: number;
          paid_interest_amount: number;
          paid_fee_amount: number;
          written_off_principal_amount: number;
          written_off_interest_amount: number;
          written_off_fee_amount: number;
          currency: CurrencyCode;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          debt_id: string;
          user_id: string;
          sequence: number;
          due_date: string | null;
          principal_amount: number;
          interest_amount?: number;
          fee_amount?: number;
          paid_principal_amount?: number;
          paid_interest_amount?: number;
          paid_fee_amount?: number;
          written_off_principal_amount?: number;
          written_off_interest_amount?: number;
          written_off_fee_amount?: number;
          currency: CurrencyCode;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          debt_id?: string;
          user_id?: string;
          sequence?: number;
          due_date?: string | null;
          principal_amount?: number;
          interest_amount?: number;
          fee_amount?: number;
          paid_principal_amount?: number;
          paid_interest_amount?: number;
          paid_fee_amount?: number;
          written_off_principal_amount?: number;
          written_off_interest_amount?: number;
          written_off_fee_amount?: number;
          currency?: CurrencyCode;
          created_at?: string;
          updated_at?: string;
        };
      };
      debt_payment_allocations: {
        Relationships: [];
        Row: {
          id: string;
          payment_id: string;
          installment_id: string;
          debt_id: string;
          user_id: string;
          principal_amount: number;
          interest_amount: number;
          fee_amount: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          payment_id: string;
          installment_id: string;
          debt_id?: string;
          user_id: string;
          principal_amount?: number;
          interest_amount?: number;
          fee_amount?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          payment_id?: string;
          installment_id?: string;
          debt_id?: string;
          user_id?: string;
          principal_amount?: number;
          interest_amount?: number;
          fee_amount?: number;
          created_at?: string;
        };
      };
      debt_payments: {
        Relationships: [];
        Row: {
          id: string;
          debt_id: string;
          amount: number;
          payment_date: string;
          linked_transaction_id: string | null;
          created_at: string;
          /** Planned multi-currency support for debt payments. */
          currency?: IsoCurrencyCode | null;
        };
        Insert: {
          id?: string;
          debt_id: string;
          amount: number;
          payment_date?: string;
          linked_transaction_id?: string | null;
          created_at?: string;
          currency?: IsoCurrencyCode | null;
        };
        Update: {
          id?: string;
          debt_id?: string;
          amount?: number;
          payment_date?: string;
          linked_transaction_id?: string | null;
          created_at?: string;
          currency?: IsoCurrencyCode | null;
        };
      };
      audit_logs: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          table_name: string;
          record_id: string;
          action: AuditAction;
          old_values: Json | null;
          new_values: Json | null;
          changed_at: string;
          /** 'pocky' when a confirmed Pocky action wrote the audited row (migration 071). */
          source: string | null;
          /** pocky_messages.id of the Pocky action card, when known. */
          pocky_action_id: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          table_name: string;
          record_id: string;
          action: AuditAction;
          old_values?: Json | null;
          new_values?: Json | null;
          changed_at?: string;
          source?: string | null;
          pocky_action_id?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          table_name?: string;
          record_id?: string;
          action?: AuditAction;
          old_values?: Json | null;
          new_values?: Json | null;
          changed_at?: string;
          source?: string | null;
          pocky_action_id?: string | null;
        };
      };
      exchange_rates: {
        Relationships: [];
        Row: {
          id: string;
          base_currency: string;
          target_currency: string;
          rate: number;
          fetched_at: string;
          /** Optional metadata for planned multi-source forex snapshots. */
          source?: string | null;
          as_of?: string | null;
        };
        Insert: {
          id?: string;
          base_currency: string;
          target_currency: string;
          rate: number;
          fetched_at?: string;
          source?: string | null;
          as_of?: string | null;
        };
        Update: {
          id?: string;
          base_currency?: string;
          target_currency?: string;
          rate?: number;
          fetched_at?: string;
          source?: string | null;
          as_of?: string | null;
        };
      };
      recurring_transactions: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          name: string;
          type: TransactionType;
          amount: number;
          currency: CurrencyCode;
          account_id: string;
          category_id: string | null;
          frequency: RecurringFrequency;
          interval_count: number;
          start_date: string;
          next_due_date: string;
          end_date: string | null;
          is_active: boolean;
          auto_process: boolean;
          notes: string | null;
          last_processed_date: string | null;
          anchor_day: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          type: TransactionType;
          amount: number;
          currency?: CurrencyCode;
          account_id: string;
          category_id?: string | null;
          frequency: RecurringFrequency;
          interval_count?: number;
          start_date?: string;
          anchor_day?: number | null;
          next_due_date: string;
          end_date?: string | null;
          is_active?: boolean;
          auto_process?: boolean;
          notes?: string | null;
          last_processed_date?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          type?: TransactionType;
          amount?: number;
          currency?: CurrencyCode;
          account_id?: string;
          category_id?: string | null;
          frequency?: RecurringFrequency;
          interval_count?: number;
          start_date?: string;
          next_due_date?: string;
          end_date?: string | null;
          is_active?: boolean;
          auto_process?: boolean;
          notes?: string | null;
          last_processed_date?: string | null;
          anchor_day?: number | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      savings_goals: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          name: string;
          target_amount: number;
          current_amount: number;
          currency: CurrencyCode;
          target_date: string;
          category_id: string | null;
          icon: string;
          color: string;
          status: GoalStatus;
          notes: string | null;
          challenge_config: GoalChallengeConfig | null;
          challenge_preset: GoalChallengePreset | null;
          challenge_start_date: string | null;
          paused_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          target_amount: number;
          current_amount?: number;
          currency?: CurrencyCode;
          target_date: string;
          category_id?: string | null;
          icon?: string;
          color?: string;
          status?: GoalStatus;
          notes?: string | null;
          challenge_config?: GoalChallengeConfig | null;
          challenge_preset?: GoalChallengePreset | null;
          challenge_start_date?: string | null;
          paused_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          target_amount?: number;
          current_amount?: number;
          currency?: CurrencyCode;
          target_date?: string;
          category_id?: string | null;
          icon?: string;
          color?: string;
          status?: GoalStatus;
          notes?: string | null;
          challenge_config?: GoalChallengeConfig | null;
          challenge_preset?: GoalChallengePreset | null;
          challenge_start_date?: string | null;
          paused_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      savings_goal_deposits: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          goal_id: string;
          account_id: string | null;
          type: GoalDepositType;
          amount: number;
          currency: CurrencyCode;
          deposit_date: string;
          notes: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          goal_id: string;
          account_id?: string | null;
          type: GoalDepositType;
          amount: number;
          currency?: CurrencyCode;
          deposit_date?: string;
          notes?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          goal_id?: string;
          account_id?: string | null;
          type?: GoalDepositType;
          amount?: number;
          currency?: CurrencyCode;
          deposit_date?: string;
          notes?: string | null;
          created_at?: string;
        };
      };
      stock_holdings: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string;
          ticker: string;
          currency: CurrencyCode;
          total_cost: number;
          lots: number;
          total_shares: number;
          avg_buy_price: number;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id: string;
          ticker: string;
          currency?: CurrencyCode;
          total_cost: number;
          lots?: number;
          total_shares?: number;
          avg_buy_price?: number;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string;
          ticker?: string;
          currency?: CurrencyCode;
          total_cost?: number;
          lots?: number;
          total_shares?: number;
          avg_buy_price?: number;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      stock_trades: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string | null;
          holding_id: string | null;
          ticker: string;
          currency: CurrencyCode;
          type: "buy" | "sell";
          net_amount: number;
          buy_cost: number;
          realized_pnl: number;
          lots: number;
          shares: number;
          price_per_share: number;
          stamp_duty: number;
          skip_cash_impact: boolean;
          notes: string | null;
          trade_date: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id?: string | null;
          holding_id?: string | null;
          ticker: string;
          currency?: CurrencyCode;
          type: "buy" | "sell";
          net_amount: number;
          buy_cost?: number;
          realized_pnl?: number;
          lots?: number;
          shares?: number;
          price_per_share?: number;
          stamp_duty?: number;
          skip_cash_impact?: boolean;
          notes?: string | null;
          trade_date?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string | null;
          holding_id?: string | null;
          ticker?: string;
          currency?: CurrencyCode;
          type?: "buy" | "sell";
          net_amount?: number;
          buy_cost?: number;
          realized_pnl?: number;
          lots?: number;
          shares?: number;
          price_per_share?: number;
          stamp_duty?: number;
          skip_cash_impact?: boolean;
          notes?: string | null;
          trade_date?: string;
          created_at?: string;
        };
      };
      crypto_holdings: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string;
          symbol: string;
          name: string;
          quantity: number;
          cost_basis: number;
          average_buy_price: number;
          price_currency: CurrencyCode;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id: string;
          symbol: string;
          name: string;
          quantity?: number;
          cost_basis?: number;
          average_buy_price?: number;
          price_currency?: CurrencyCode;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string;
          symbol?: string;
          name?: string;
          quantity?: number;
          cost_basis?: number;
          average_buy_price?: number;
          price_currency?: CurrencyCode;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      crypto_trades: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string | null;
          holding_id: string | null;
          symbol: string;
          type: CryptoTradeType;
          quantity: number;
          requested_amount: number;
          gross_amount: number;
          fee_amount: number;
          fee_currency: CurrencyCode;
          currency: CurrencyCode;
          price_per_unit: number;
          cost_basis: number;
          realized_pnl: number;
          skip_cash_impact: boolean;
          notes: string | null;
          trade_date: string;
          created_at: string;
          swap_id?: string | null;
          swap_side?: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id?: string | null;
          holding_id?: string | null;
          symbol: string;
          type: CryptoTradeType;
          quantity: number;
          requested_amount?: number;
          gross_amount: number;
          fee_amount?: number;
          fee_currency?: CurrencyCode;
          currency?: CurrencyCode;
          price_per_unit: number;
          cost_basis?: number;
          realized_pnl?: number;
          skip_cash_impact?: boolean;
          notes?: string | null;
          trade_date?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string | null;
          holding_id?: string | null;
          symbol?: string;
          type?: CryptoTradeType;
          quantity?: number;
          requested_amount?: number;
          gross_amount?: number;
          fee_amount?: number;
          fee_currency?: CurrencyCode;
          currency?: CurrencyCode;
          price_per_unit?: number;
          cost_basis?: number;
          realized_pnl?: number;
          skip_cash_impact?: boolean;
          notes?: string | null;
          trade_date?: string;
          created_at?: string;
        };
      };
      pinned_templates: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          name: string;
          account_id: string;
          category_id: string;
          type: "income" | "expense";
          amount: number;
          currency: CurrencyCode;
          description: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          account_id: string;
          category_id: string;
          type: "income" | "expense";
          amount: number;
          currency?: CurrencyCode;
          description?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          account_id?: string;
          category_id?: string;
          type?: "income" | "expense";
          amount?: number;
          currency?: CurrencyCode;
          description?: string | null;
          created_at?: string;
        };
      };
      etf_holdings: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string;
          ticker: string;
          currency: CurrencyCode;
          quantity: number;
          total_cost: number;
          avg_buy_price: number;
          broker_name: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id: string;
          ticker: string;
          currency?: CurrencyCode;
          quantity?: number;
          total_cost?: number;
          avg_buy_price?: number;
          broker_name?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string;
          ticker?: string;
          currency?: CurrencyCode;
          quantity?: number;
          total_cost?: number;
          avg_buy_price?: number;
          broker_name?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      etf_trades: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string | null;
          ticker: string;
          currency: CurrencyCode;
          type: "buy" | "sell";
          quantity: number;
          price_per_unit: number;
          gross_amount: number;
          fee_amount: number;
          buy_cost: number;
          realized_pnl: number;
          skip_cash_impact: boolean;
          notes: string | null;
          trade_date: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id: string;
          ticker: string;
          currency?: CurrencyCode;
          type: "buy" | "sell";
          quantity: number;
          price_per_unit: number;
          gross_amount: number;
          fee_amount?: number;
          buy_cost?: number;
          realized_pnl?: number;
          notes?: string | null;
          trade_date?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string;
          ticker?: string;
          currency?: CurrencyCode;
          type?: "buy" | "sell";
          quantity?: number;
          price_per_unit?: number;
          gross_amount?: number;
          fee_amount?: number;
          buy_cost?: number;
          realized_pnl?: number;
          notes?: string | null;
          trade_date?: string;
          created_at?: string;
        };
      };
      investment_assets: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string | null;
          asset_class: "mutual_fund" | "bond" | "deposit" | "gold" | "other";
          sub_type: string | null;
          name: string;
          code: string | null;
          institution: string | null;
          currency: CurrencyCode;
          quantity: number;
          cost_basis: number;
          avg_unit_cost: number;
          valuation_mode: "spot_auto" | "manual_unit" | "manual_value" | "par_value";
          current_unit_price: number | null;
          current_value: number;
          price_updated_at: string | null;
          principal_amount: number | null;
          interest_rate: number | null;
          tax_rate: number | null;
          start_date: string | null;
          maturity_date: string | null;
          payout_frequency:
            | "monthly"
            | "quarterly"
            | "semiannual"
            | "annual"
            | "at_maturity"
            | null;
          is_aro: boolean;
          status: "active" | "matured" | "closed";
          metadata: Json;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id?: string | null;
          asset_class: "mutual_fund" | "bond" | "deposit" | "gold" | "other";
          sub_type?: string | null;
          name: string;
          code?: string | null;
          institution?: string | null;
          currency?: CurrencyCode;
          quantity?: number;
          cost_basis?: number;
          avg_unit_cost?: number;
          valuation_mode?: "spot_auto" | "manual_unit" | "manual_value" | "par_value";
          current_unit_price?: number | null;
          current_value?: number;
          price_updated_at?: string | null;
          principal_amount?: number | null;
          interest_rate?: number | null;
          tax_rate?: number | null;
          start_date?: string | null;
          maturity_date?: string | null;
          payout_frequency?:
            | "monthly"
            | "quarterly"
            | "semiannual"
            | "annual"
            | "at_maturity"
            | null;
          is_aro?: boolean;
          status?: "active" | "matured" | "closed";
          metadata?: Json;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string | null;
          asset_class?: "mutual_fund" | "bond" | "deposit" | "gold" | "other";
          sub_type?: string | null;
          name?: string;
          code?: string | null;
          institution?: string | null;
          currency?: CurrencyCode;
          quantity?: number;
          cost_basis?: number;
          avg_unit_cost?: number;
          valuation_mode?: "spot_auto" | "manual_unit" | "manual_value" | "par_value";
          current_unit_price?: number | null;
          current_value?: number;
          price_updated_at?: string | null;
          principal_amount?: number | null;
          interest_rate?: number | null;
          tax_rate?: number | null;
          start_date?: string | null;
          maturity_date?: string | null;
          payout_frequency?:
            | "monthly"
            | "quarterly"
            | "semiannual"
            | "annual"
            | "at_maturity"
            | null;
          is_aro?: boolean;
          status?: "active" | "matured" | "closed";
          metadata?: Json;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      investment_asset_events: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          asset_id: string;
          account_id: string | null;
          event_type: "buy" | "sell" | "income" | "revalue" | "rollover";
          skip_cash_impact: boolean;
          quantity_delta: number;
          unit_price: number;
          gross_amount: number;
          fee_amount: number;
          tax_amount: number;
          net_amount: number;
          cost_basis_delta: number;
          realized_pnl: number;
          event_date: string;
          metadata: Json;
          notes: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          asset_id: string;
          account_id?: string | null;
          event_type: "buy" | "sell" | "income" | "revalue" | "rollover";
          skip_cash_impact?: boolean;
          quantity_delta?: number;
          unit_price?: number;
          gross_amount?: number;
          fee_amount?: number;
          tax_amount?: number;
          net_amount?: number;
          cost_basis_delta?: number;
          realized_pnl?: number;
          event_date?: string;
          metadata?: Json;
          notes?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          asset_id?: string;
          account_id?: string | null;
          event_type?: "buy" | "sell" | "income" | "revalue" | "rollover";
          skip_cash_impact?: boolean;
          quantity_delta?: number;
          unit_price?: number;
          gross_amount?: number;
          fee_amount?: number;
          tax_amount?: number;
          net_amount?: number;
          cost_basis_delta?: number;
          realized_pnl?: number;
          event_date?: string;
          metadata?: Json;
          notes?: string | null;
          created_at?: string;
        };
      };
      tag_rules: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          field: "description" | "category" | "account" | "type";
          operator: "contains" | "equals";
          value: string;
          tags: string[];
          is_active: boolean;
          priority: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          field: "description" | "category" | "account" | "type";
          operator: "contains" | "equals";
          value: string;
          tags: string[];
          is_active?: boolean;
          priority?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          field?: "description" | "category" | "account" | "type";
          operator?: "contains" | "equals";
          value?: string;
          tags?: string[];
          is_active?: boolean;
          priority?: number;
          created_at?: string;
          updated_at?: string;
        };
      };
      spending_needs: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          name: string;
          category_ids: string[];
          keywords: string[];
          manual_ids: string[];
          manual_meta: Json;
          excluded_ids: string[];
          excluded_items: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          category_ids?: string[];
          keywords?: string[];
          manual_ids?: string[];
          manual_meta?: Json;
          excluded_ids?: string[];
          excluded_items?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          category_ids?: string[];
          keywords?: string[];
          manual_ids?: string[];
          manual_meta?: Json;
          excluded_ids?: string[];
          excluded_items?: Json;
          created_at?: string;
          updated_at?: string;
        };
      };
      purchase_interval_dismissals: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          keyword: string;
          transaction_ids: string[];
          item_exclusions: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          keyword: string;
          transaction_ids?: string[];
          item_exclusions?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          keyword?: string;
          transaction_ids?: string[];
          item_exclusions?: Json;
          created_at?: string;
          updated_at?: string;
        };
      };
      utilities_scenarios: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          slug: string;
          name: string;
          payload: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          slug: string;
          name: string;
          payload?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          slug?: string;
          name?: string;
          payload?: Json;
          created_at?: string;
          updated_at?: string;
        };
      };
      electricity_settings: {
        Relationships: [];
        Row: {
          user_id: string;
          tariff_per_kwh: number;
          currency: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          tariff_per_kwh?: number;
          currency?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          tariff_per_kwh?: number;
          currency?: string;
          created_at?: string;
          updated_at?: string;
        };
      };
      electricity_items: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          name: string;
          watts: number;
          hours_per_day: number;
          days_per_month: number;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name?: string;
          watts?: number;
          hours_per_day?: number;
          days_per_month?: number;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          watts?: number;
          hours_per_day?: number;
          days_per_month?: number;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
      };
      wishlist_settings: {
        Relationships: [];
        Row: {
          user_id: string;
          monthly_saving: number;
          currency: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          monthly_saving?: number;
          currency?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          monthly_saving?: number;
          currency?: string;
          created_at?: string;
          updated_at?: string;
        };
      };
      wishlist_items: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          name: string;
          price: number;
          currency: string;
          importance: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name?: string;
          price?: number;
          currency?: string;
          importance?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          price?: number;
          currency?: string;
          importance?: string;
          created_at?: string;
          updated_at?: string;
        };
      };
      mutation_import_refs: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          row_key: string;
          account_id: string;
          record_kind: string;
          record_id: string;
          tx_date: string;
          amount: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          row_key: string;
          account_id: string;
          record_kind: string;
          record_id: string;
          tx_date: string;
          amount: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          row_key?: string;
          account_id?: string;
          record_kind?: string;
          record_id?: string;
          tx_date?: string;
          amount?: number;
          created_at?: string;
        };
      };
      push_subscriptions: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          last_notified_on: string | null;
          last_weekly_report_on: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent?: string | null;
          last_notified_on?: string | null;
          last_weekly_report_on?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          endpoint?: string;
          p256dh?: string;
          auth?: string;
          user_agent?: string | null;
          last_notified_on?: string | null;
          last_weekly_report_on?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      net_worth_snapshots: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          snapshot_date: string;
          total_assets_idr: number;
          total_liabilities_idr: number;
          net_worth_idr: number;
          breakdown: Json;
          rates: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          snapshot_date: string;
          total_assets_idr?: number;
          total_liabilities_idr?: number;
          net_worth_idr?: number;
          breakdown?: Json;
          rates?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          snapshot_date?: string;
          total_assets_idr?: number;
          total_liabilities_idr?: number;
          net_worth_idr?: number;
          breakdown?: Json;
          rates?: Json;
          created_at?: string;
        };
      };
      asset_prices: {
        Relationships: [];
        Row: {
          id: string;
          kind: "stock" | "crypto" | "etf" | "commodity";
          symbol: string;
          price: number;
          currency: string;
          source: string;
          fetched_at: string;
        };
        Insert: {
          id?: string;
          kind: "stock" | "crypto" | "etf" | "commodity";
          symbol: string;
          price: number;
          currency?: string;
          source?: string;
          fetched_at?: string;
        };
        Update: {
          id?: string;
          kind?: "stock" | "crypto" | "etf" | "commodity";
          symbol?: string;
          price?: number;
          currency?: string;
          source?: string;
          fetched_at?: string;
        };
      };
      user_mascot_stats: {
        Relationships: [];
        Row: {
          user_id: string;
          first_seen: string;
          pet_days: number;
          last_pet_day: string | null;
          pets: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          first_seen?: string;
          pet_days?: number;
          last_pet_day?: string | null;
          pets?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          first_seen?: string;
          pet_days?: number;
          last_pet_day?: string | null;
          pets?: number;
          created_at?: string;
          updated_at?: string;
        };
      };
      user_settings: {
        Relationships: [];
        Row: {
          user_id: string;
          timezone: string;
          timezone_manual: string | null;
          timezone_detected: string | null;
          preferred_display_currency: IsoCurrencyCode;
          birth_date: string | null;
          language: string;
          pocky_access_mode: string;
          pocky_consent_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          timezone?: string;
          timezone_manual?: string | null;
          timezone_detected?: string | null;
          preferred_display_currency?: IsoCurrencyCode;
          birth_date?: string | null;
          language?: string;
          pocky_access_mode?: string;
          pocky_consent_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          timezone?: string;
          timezone_manual?: string | null;
          timezone_detected?: string | null;
          preferred_display_currency?: IsoCurrencyCode;
          birth_date?: string | null;
          language?: string;
          pocky_access_mode?: string;
          pocky_consent_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      currencies: {
        Relationships: [];
        Row: {
          code: string;
          name: string;
          symbol: string;
          minor_unit: number;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          code: string;
          name: string;
          symbol: string;
          minor_unit?: number;
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          code?: string;
          name?: string;
          symbol?: string;
          minor_unit?: number;
          is_active?: boolean;
          created_at?: string;
        };
      };
      account_balance_events: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          account_id: string;
          source_type:
            | "stock_trade"
            | "crypto_trade"
            | "transfer"
            | "transaction"
            | "adjustment";
          source_id: string | null;
          direction: "credit" | "debit";
          amount: number;
          balance_before: number;
          balance_after: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          account_id: string;
          source_type:
            | "stock_trade"
            | "crypto_trade"
            | "transfer"
            | "transaction"
            | "adjustment";
          source_id?: string | null;
          direction: "credit" | "debit";
          amount: number;
          balance_before: number;
          balance_after: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          account_id?: string;
          source_type?:
            | "stock_trade"
            | "crypto_trade"
            | "transfer"
            | "transaction"
            | "adjustment";
          source_id?: string | null;
          direction?: "credit" | "debit";
          amount?: number;
          balance_before?: number;
          balance_after?: number;
          created_at?: string;
        };
      };
      pocky_conversations: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          title: string;
          created_at: string;
          updated_at: string;
          archived_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          title?: string;
          created_at?: string;
          updated_at?: string;
          archived_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          created_at?: string;
          updated_at?: string;
          archived_at?: string | null;
        };
      };
      pocky_messages: {
        Relationships: [];
        Row: {
          id: string;
          conversation_id: string;
          user_id: string;
          role: "user" | "assistant" | "tool";
          content: string;
          tool_calls: Json | null;
          tokens_in: number;
          tokens_out: number;
          source: string | null;
          tool_name: string | null;
          duration_ms: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          conversation_id: string;
          user_id: string;
          role: "user" | "assistant" | "tool";
          content?: string;
          tool_calls?: Json | null;
          tokens_in?: number;
          tokens_out?: number;
          source?: string | null;
          tool_name?: string | null;
          duration_ms?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          conversation_id?: string;
          user_id?: string;
          role?: "user" | "assistant" | "tool";
          content?: string;
          tool_calls?: Json | null;
          tokens_in?: number;
          tokens_out?: number;
          source?: string | null;
          tool_name?: string | null;
          duration_ms?: number | null;
          created_at?: string;
        };
      };
      pocky_action_receipts: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          message_id: string;
          kind: string;
          entity_id: string | null;
          entity_table: string | null;
          undone_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          message_id: string;
          kind: string;
          entity_id?: string | null;
          entity_table?: string | null;
          undone_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          message_id?: string;
          kind?: string;
          entity_id?: string | null;
          entity_table?: string | null;
          undone_at?: string | null;
          created_at?: string;
        };
      };
      pocky_feedback: {
        Relationships: [];
        Row: {
          id: string;
          message_id: string;
          user_id: string;
          rating: number;
          reason: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          message_id: string;
          user_id: string;
          rating: number;
          reason?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          message_id?: string;
          user_id?: string;
          rating?: number;
          reason?: string | null;
          created_at?: string;
        };
      };
      pocky_memories: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          key: string;
          value: string;
          source: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          key: string;
          value: string;
          source?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          key?: string;
          value?: string;
          source?: string;
          created_at?: string;
          updated_at?: string;
        };
      };
      pocky_usage: {
        Relationships: [];
        Row: {
          user_id: string;
          usage_date: string;
          requests: number;
          tokens_in: number;
          tokens_out: number;
        };
        Insert: {
          user_id: string;
          usage_date?: string;
          requests?: number;
          tokens_in?: number;
          tokens_out?: number;
        };
        Update: {
          user_id?: string;
          usage_date?: string;
          requests?: number;
          tokens_in?: number;
          tokens_out?: number;
        };
      };
    };
    Views: Record<string, never>;
    Functions: {
      cleanup_old_audit_logs: {
        Args: { retention_months?: number };
        Returns: number;
      };
      recompute_account_balance: {
        Args: { p_account_id: string };
        Returns: number;
      };
      normalize_currency_code: {
        Args: { code: string };
        Returns: string;
      };
      round_money: {
        Args: { amount: number; currency_code: string };
        Returns: number;
      };
      get_user_timezone: {
        Args: { uid: string };
        Returns: string;
      };
      validate_transaction_split_payments: {
        Args: { p_user_id: string; p_amount: number; p_currency: string; p_payments: Json };
        Returns: Array<{ out_account_id: string; out_amount: number; out_sort_order: number }>;
      };
      create_transaction_with_splits: {
        Args: {
          p_user_id: string;
          p_account_id: string;
          p_category_id: string;
          p_type: string;
          p_amount: number;
          p_currency: string;
          p_description: string | null;
          p_tags: string[];
          p_items: Json | null;
          p_transaction_date: string;
          p_payments: Json;
        };
        Returns: string;
      };
      update_transaction_with_splits: {
        Args: {
          p_transaction_id: string;
          p_user_id: string;
          p_account_id: string;
          p_category_id: string;
          p_type: string;
          p_amount: number;
          p_currency: string;
          p_description: string | null;
          p_tags: string[];
          p_items: Json | null;
          p_transaction_date: string;
          p_payments: Json;
        };
        Returns: string;
      };
    };
  };
}

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];
export type Enums<T extends keyof Database["public"]> = T extends T ? never : never;

export type Account = Tables<"accounts">;
export type CreditCardStatement = Tables<"credit_card_statements">;
export type PockyConversation = Tables<"pocky_conversations">;
export type PockyMessage = Tables<"pocky_messages">;
export type PockyMemory = Tables<"pocky_memories">;
export type Category = Tables<"categories">;
export type Transaction = Tables<"transactions">;
export type TransactionSplit = Tables<"transaction_splits">;
export type Transfer = Tables<"transfers">;
export type Budget = Tables<"budgets">;
export type Debt = Tables<"debts">;
export type DebtPayment = Tables<"debt_payments">;
export type DebtInstallment = Tables<"debt_installments">;
export type DebtPaymentAllocation = Tables<"debt_payment_allocations">;
export type AuditLog = Tables<"audit_logs">;
export type ExchangeRate = Tables<"exchange_rates">;
export type RecurringTransaction = Tables<"recurring_transactions">;
export type SavingsGoal = Tables<"savings_goals">;
export type SavingsGoalDeposit = Tables<"savings_goal_deposits">;
export type StockHolding = Tables<"stock_holdings">;
export type StockTrade = Tables<"stock_trades">;
export type CryptoHolding = Tables<"crypto_holdings">;
export type CryptoTrade = Tables<"crypto_trades">;
export interface CryptoSwap {
  id: string;
  user_id: string;
  account_id: string;
  source_symbol: string;
  destination_symbol: string;
  source_quantity: number;
  destination_quantity: number;
  execution_rate: number;
  quote_amount: number;
  quote_currency: CurrencyCode;
  realized_pnl: number | null;
  cost_basis: number | null;
  pnl_currency: CurrencyCode | null;
  realized_pnl_idr: number | null;
  pnl_status: "calculated" | "missing_basis" | "missing_quote";
  fee_asset_kind: "none" | "source" | "destination" | "crypto" | "cash";
  fee_asset_symbol: string | null;
  fee_quantity: number;
  fee_quote_amount: number;
  fee_cash_amount: number;
  fee_currency: CurrencyCode | null;
  platform: string | null;
  reference: string | null;
  tx_hash: string | null;
  notes: string | null;
  source_trade_id: string | null;
  destination_trade_id: string | null;
  trade_date: string;
  created_at: string;
  updated_at: string;
  account?: Account;
}
export type EtfHolding = {
  id: string;
  user_id: string;
  account_id: string;
  ticker: string;
  currency: CurrencyCode;
  quantity: number;
  total_cost: number;
  avg_buy_price: number;
  broker_name: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};
export type EtfTrade = {
  id: string;
  user_id: string;
  account_id: string | null;
  ticker: string;
  currency: CurrencyCode;
  type: "buy" | "sell";
  quantity: number;
  price_per_unit: number;
  gross_amount: number;
  fee_amount: number;
  buy_cost: number;
  realized_pnl: number;
  skip_cash_impact: boolean;
  notes: string | null;
  trade_date: string;
  created_at: string;
};
export type PinnedTemplateDB = Tables<"pinned_templates">;
export type TagRule = Tables<"tag_rules">;
export type NetWorthSnapshot = Tables<"net_worth_snapshots">;
export type AssetPrice = Tables<"asset_prices">;
export type InvestmentAsset = Tables<"investment_assets">;
export type InvestmentAssetEvent = Tables<"investment_asset_events">;
export type UserSettings = Tables<"user_settings">;
export type UserMascotStats = Tables<"user_mascot_stats">;
export type Currency = Tables<"currencies">;
export type AccountBalanceEvent = Tables<"account_balance_events">;

// Joined / enriched view types
export interface EnrichedTransactionSplit extends TransactionSplit {
  account?: Account;
}

export interface EnrichedTransaction extends Transaction {
  account?: Account;
  category?: Category;
  /** Payment legs (migration 056). Synthesized as one leg pre-migration. */
  payments?: EnrichedTransactionSplit[];
}

export interface EnrichedTransfer extends Transfer {
  from_account?: Account;
  to_account?: Account;
}

export interface EnrichedBudget extends Budget {
  category?: Category;
  actual_spent?: number;
}

export interface EnrichedDebt extends Debt {
  payments?: DebtPayment[];
  installments?: DebtInstallment[];
}

export interface EnrichedRecurringTransaction extends RecurringTransaction {
  account?: Account;
  category?: Category;
}

export interface EnrichedSavingsGoalDeposit extends SavingsGoalDeposit {
  account?: Account;
}

export interface EnrichedSavingsGoal extends SavingsGoal {
  category?: Category;
  deposits?: EnrichedSavingsGoalDeposit[];
}

export interface EnrichedStockHolding extends StockHolding {
  account?: Account;
}

export interface EnrichedStockTrade extends StockTrade {
  account?: Account;
}
export interface EnrichedCryptoHolding extends CryptoHolding {
  account?: Account;
}
export interface EnrichedCryptoTrade extends CryptoTrade {
  account?: Account;
}
export interface EnrichedEtfHolding extends EtfHolding {
  account?: Account;
}
export interface EnrichedEtfTrade extends EtfTrade {
  account?: Account;
}
