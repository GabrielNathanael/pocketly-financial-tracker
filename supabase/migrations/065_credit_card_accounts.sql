-- 065: Credit card accounts as real liabilities + monthly statements.
--
--    - `accounts` gains credit-card-only settings (all nullable/defaulted so
--      every existing account keeps working unchanged):
--        credit_limit, statement_day, due_day, interest_rate_monthly,
--        min_payment_pct, late_fee_pct, late_fee_cap.
--    - `credit_card_statements` stores one monthly statement per card:
--      the balance snapshot at closing, minimum payment, due date and the
--      payment/interest/fee tracking fields. Payments are allocated FIFO to
--      the oldest unpaid statement by the app's recompute helper.
--    - No non-negative CHECK is added to accounts.current_balance (see 032):
--      a credit card balance is a liability and may be negative by design.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS credit_limit NUMERIC,
  ADD COLUMN IF NOT EXISTS statement_day INTEGER,
  ADD COLUMN IF NOT EXISTS due_day INTEGER,
  ADD COLUMN IF NOT EXISTS interest_rate_monthly NUMERIC NOT NULL DEFAULT 1.75,
  ADD COLUMN IF NOT EXISTS min_payment_pct NUMERIC NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS late_fee_pct NUMERIC NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS late_fee_cap NUMERIC NOT NULL DEFAULT 100000;

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_credit_limit_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_credit_limit_check
  CHECK (credit_limit IS NULL OR credit_limit >= 0);

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_statement_day_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_statement_day_check
  CHECK (statement_day IS NULL OR (statement_day BETWEEN 1 AND 31));

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_due_day_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_due_day_check
  CHECK (due_day IS NULL OR (due_day BETWEEN 1 AND 31));

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_interest_rate_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_interest_rate_check
  CHECK (interest_rate_monthly >= 0);

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_min_payment_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_min_payment_check
  CHECK (min_payment_pct >= 0 AND min_payment_pct <= 100);

COMMENT ON COLUMN public.accounts.credit_limit IS
  'Credit limit for credit_card accounts; NULL = unknown/unset (migration 065).';
COMMENT ON COLUMN public.accounts.statement_day IS
  'Day of month the statement closes (1-31, clamped to the month length); credit_card only.';
COMMENT ON COLUMN public.accounts.due_day IS
  'Day of month the statement payment is due (1-31, clamped); credit_card only.';
COMMENT ON COLUMN public.accounts.interest_rate_monthly IS
  'Monthly interest rate in percent for carried credit card balances (BI cap: 1.75).';
COMMENT ON COLUMN public.accounts.min_payment_pct IS
  'Minimum payment as percent of statement balance (BI policy: 5).';
COMMENT ON COLUMN public.accounts.late_fee_pct IS
  'Late fee percent of statement balance (BI cap: 1).';
COMMENT ON COLUMN public.accounts.late_fee_cap IS
  'Absolute cap for the late fee (BI cap: 100000).';

CREATE TABLE IF NOT EXISTS public.credit_card_statements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    statement_balance NUMERIC NOT NULL DEFAULT 0,
    min_payment NUMERIC NOT NULL DEFAULT 0,
    due_date DATE NOT NULL,
    paid_amount NUMERIC NOT NULL DEFAULT 0,
    interest_charged NUMERIC NOT NULL DEFAULT 0,
    late_fee NUMERIC NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'paid', 'partial', 'overdue')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT credit_card_statements_unique_period UNIQUE (account_id, period_end)
);

CREATE INDEX IF NOT EXISTS idx_credit_card_statements_user_due
    ON public.credit_card_statements (user_id, due_date ASC);
CREATE INDEX IF NOT EXISTS idx_credit_card_statements_account_period
    ON public.credit_card_statements (account_id, period_end DESC);

ALTER TABLE public.credit_card_statements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own credit card statements" ON public.credit_card_statements;
CREATE POLICY "Users can manage own credit card statements"
    ON public.credit_card_statements
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_credit_card_statements_audit ON public.credit_card_statements;
CREATE TRIGGER trg_credit_card_statements_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.credit_card_statements
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.credit_card_statements IS
  'Monthly credit card statements: closing snapshot, minimum payment, due date, payments/interest/fees (migration 065).';
