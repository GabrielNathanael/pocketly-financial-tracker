-- ==============================================================================
-- 032_multi_currency_overhaul.sql
-- Pocketly multi-currency overhaul: ISO currency reference, money helpers,
-- user settings/timezone, account/transaction/transfer hardening, exchange-rate
-- provenance, debt payment currency metadata, and balance recompute helper.
--
-- Design notes / assumptions:
-- - Canonical monetary storage remains NUMERIC; no float/double money columns.
-- - IDR is the canonical/base reporting currency; preferred display is per-user.
-- - Existing app behavior treats transfer fees as source-side expense transactions
--   (linked by transactions.transfer_id). The transfer trigger therefore moves
--   only transfer amount/net_amount and MUST NOT debit fee again.
-- - fee_mode is constrained to 'added_to_source' for correctness/safety. Current
--   data and app flows use this mode only. deducted_from_amount can be added in a
--   future migration with explicit ledger semantics.
-- - exchange_rates become service-role writable only; authenticated users retain
--   SELECT. This is compatible with server-side/admin cron writers.
-- - No non-negative CHECK is added to accounts.current_balance (can break flows).
-- ==============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ------------------------------------------------------------------------------
-- 1) Currencies reference (ISO 4217 extensible)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.currencies (
    code CHAR(3) PRIMARY KEY,
    name TEXT NOT NULL,
    symbol TEXT NOT NULL,
    minor_unit SMALLINT NOT NULL DEFAULT 2 CHECK (minor_unit >= 0 AND minor_unit <= 6),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT currencies_code_upper_check CHECK (code = upper(code)),
    CONSTRAINT currencies_code_format_check CHECK (code ~ '^[A-Z]{3}$')
);

INSERT INTO public.currencies (code, name, symbol, minor_unit, is_active)
VALUES
    ('IDR', 'Indonesian Rupiah', 'Rp', 0, true),
    ('USD', 'US Dollar', '$', 2, true),
    ('SGD', 'Singapore Dollar', 'S$', 2, true)
ON CONFLICT (code) DO UPDATE
SET
    name = EXCLUDED.name,
    symbol = EXCLUDED.symbol,
    minor_unit = EXCLUDED.minor_unit,
    is_active = EXCLUDED.is_active;

ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Currencies are readable by anyone" ON public.currencies;
CREATE POLICY "Currencies are readable by anyone"
    ON public.currencies
    FOR SELECT
    USING (true);

-- No INSERT/UPDATE/DELETE policies: reference data is migration/admin managed.
-- Service role bypasses RLS when needed.

-- ------------------------------------------------------------------------------
-- 2) Money helpers
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_currency_code(code TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
    SELECT upper(btrim(code));
$$;

CREATE OR REPLACE FUNCTION public.round_money(amount NUMERIC, currency_code TEXT)
RETURNS NUMERIC
LANGUAGE sql
STABLE
AS $$
    SELECT CASE
        WHEN amount IS NULL THEN NULL
        ELSE round(
            amount,
            COALESCE(
                (
                    SELECT c.minor_unit
                    FROM public.currencies c
                    WHERE c.code = public.normalize_currency_code(currency_code)
                ),
                2
            )::int
        )
    END;
$$;

COMMENT ON FUNCTION public.round_money(NUMERIC, TEXT) IS
    'Rounds money to the currency minor_unit from public.currencies; falls back to 2 decimals. STABLE because it reads currency metadata.';

-- ------------------------------------------------------------------------------
-- 3) User settings / timezone / preferred display currency
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_settings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    preferred_display_currency CHAR(3) NOT NULL DEFAULT 'IDR' REFERENCES public.currencies(code),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT user_settings_timezone_not_blank CHECK (length(btrim(timezone)) > 0),
    CONSTRAINT user_settings_preferred_display_currency_format CHECK (preferred_display_currency ~ '^[A-Z]{3}$')
);

CREATE INDEX IF NOT EXISTS idx_user_settings_preferred_display_currency
    ON public.user_settings(preferred_display_currency);

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own settings" ON public.user_settings;
CREATE POLICY "Users can view their own settings"
    ON public.user_settings
    FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own settings" ON public.user_settings;
CREATE POLICY "Users can insert their own settings"
    ON public.user_settings
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own settings" ON public.user_settings;
CREATE POLICY "Users can update their own settings"
    ON public.user_settings
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.handle_user_settings_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_settings_updated_at ON public.user_settings;
CREATE TRIGGER trg_user_settings_updated_at
    BEFORE UPDATE ON public.user_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_user_settings_updated_at();

CREATE OR REPLACE FUNCTION public.get_user_timezone(uid UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(
        (SELECT us.timezone FROM public.user_settings us WHERE us.user_id = uid),
        'UTC'
    );
$$;

-- ------------------------------------------------------------------------------
-- 4) Accounts hardening
-- ------------------------------------------------------------------------------
ALTER TABLE public.accounts
    ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT false;

UPDATE public.accounts
SET currency = public.normalize_currency_code(currency)
WHERE currency IS DISTINCT FROM public.normalize_currency_code(currency);

ALTER TABLE public.accounts
    ALTER COLUMN current_balance SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'accounts_current_balance_not_null_check'
          AND conrelid = 'public.accounts'::regclass
    ) THEN
        -- Defensive; column is already NOT NULL in schema, but keep explicit intent.
        ALTER TABLE public.accounts
            ADD CONSTRAINT accounts_current_balance_not_null_check CHECK (current_balance IS NOT NULL);
    END IF;
END $$;

-- One default active-style account per user. We scope to is_default=true only;
-- inactive defaults are rare but still considered "default" ownership-wise.
CREATE UNIQUE INDEX IF NOT EXISTS uq_accounts_user_default
    ON public.accounts(user_id)
    WHERE is_default = true;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'accounts_currency_fk'
          AND conrelid = 'public.accounts'::regclass
    ) THEN
        ALTER TABLE public.accounts
            ADD CONSTRAINT accounts_currency_fk
            FOREIGN KEY (currency) REFERENCES public.currencies(code)
            NOT VALID;
    END IF;
END $$;

ALTER TABLE public.accounts VALIDATE CONSTRAINT accounts_currency_fk;

CREATE OR REPLACE FUNCTION public.prevent_account_currency_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.currency IS DISTINCT FROM OLD.currency THEN
        RAISE EXCEPTION 'Account currency is immutable once created (account_id=%)', OLD.id
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounts_currency_immutable ON public.accounts;
CREATE TRIGGER trg_accounts_currency_immutable
    BEFORE UPDATE OF currency ON public.accounts
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_account_currency_change();

-- ------------------------------------------------------------------------------
-- 5) Transactions tx == account currency invariant
-- ------------------------------------------------------------------------------
UPDATE public.transactions
SET currency = public.normalize_currency_code(currency)
WHERE currency IS DISTINCT FROM public.normalize_currency_code(currency);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'transactions_currency_fk'
          AND conrelid = 'public.transactions'::regclass
    ) THEN
        ALTER TABLE public.transactions
            ADD CONSTRAINT transactions_currency_fk
            FOREIGN KEY (currency) REFERENCES public.currencies(code)
            NOT VALID;
    END IF;
END $$;

ALTER TABLE public.transactions VALIDATE CONSTRAINT transactions_currency_fk;

CREATE OR REPLACE FUNCTION public.validate_transaction_currency_matches_account()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    account_currency TEXT;
BEGIN
    IF NEW.amount IS NULL OR NEW.amount <= 0 THEN
        RAISE EXCEPTION 'Transaction amount must be > 0'
            USING ERRCODE = '23514';
    END IF;

    NEW.currency := public.normalize_currency_code(NEW.currency);

    IF NOT EXISTS (SELECT 1 FROM public.currencies c WHERE c.code = NEW.currency) THEN
        RAISE EXCEPTION 'Invalid transaction currency: %', NEW.currency
            USING ERRCODE = '23514';
    END IF;

    SELECT a.currency INTO account_currency
    FROM public.accounts a
    WHERE a.id = NEW.account_id;

    IF account_currency IS NULL THEN
        RAISE EXCEPTION 'Transaction account not found: %', NEW.account_id
            USING ERRCODE = '23503';
    END IF;

    IF NEW.currency IS DISTINCT FROM account_currency THEN
        RAISE EXCEPTION 'Transaction currency (%) must match account currency (%) for account %',
            NEW.currency, account_currency, NEW.account_id
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transactions_currency_matches_account ON public.transactions;
CREATE TRIGGER trg_transactions_currency_matches_account
    BEFORE INSERT OR UPDATE OF account_id, currency, amount
    ON public.transactions
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_transaction_currency_matches_account();

CREATE INDEX IF NOT EXISTS idx_transactions_user_currency_date
    ON public.transactions(user_id, currency, transaction_date DESC);

-- ------------------------------------------------------------------------------
-- 6) Transfers overhaul
-- ------------------------------------------------------------------------------
ALTER TABLE public.transfers
    ADD COLUMN IF NOT EXISTS fee_currency CHAR(3),
    ADD COLUMN IF NOT EXISTS exchange_rate_as_of TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS exchange_rate_source TEXT,
    ADD COLUMN IF NOT EXISTS amount_base NUMERIC,
    ADD COLUMN IF NOT EXISTS net_amount_base NUMERIC,
    ADD COLUMN IF NOT EXISTS fee_amount_base NUMERIC,
    ADD COLUMN IF NOT EXISTS rate_locked_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

UPDATE public.transfers
SET
    from_currency = public.normalize_currency_code(from_currency),
    to_currency = public.normalize_currency_code(to_currency),
    fee_currency = COALESCE(public.normalize_currency_code(fee_currency), public.normalize_currency_code(from_currency)),
    fee_amount = COALESCE(fee_amount, 0),
    fee_mode = COALESCE(NULLIF(btrim(fee_mode), ''), 'added_to_source'),
    exchange_rate_used = COALESCE(NULLIF(exchange_rate_used, 0), 1),
    net_amount = COALESCE(net_amount, amount * COALESCE(NULLIF(exchange_rate_used, 0), 1))
WHERE TRUE;

-- Safety backfill for any pathological rows where net_amount is zero but amount > 0.
UPDATE public.transfers
SET net_amount = amount * COALESCE(NULLIF(exchange_rate_used, 0), 1)
WHERE (net_amount IS NULL OR net_amount = 0) AND amount > 0;

ALTER TABLE public.transfers
    ALTER COLUMN fee_currency SET DEFAULT 'IDR', -- overwritten by trigger; default keeps legacy inserts safer
    ALTER COLUMN net_amount SET NOT NULL,
    ALTER COLUMN updated_at SET DEFAULT now();

UPDATE public.transfers
SET updated_at = COALESCE(updated_at, created_at, now())
WHERE updated_at IS NULL;

ALTER TABLE public.transfers
    ALTER COLUMN updated_at SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'transfers_exchange_rate_positive_check' AND conrelid = 'public.transfers'::regclass
    ) THEN
        ALTER TABLE public.transfers
            ADD CONSTRAINT transfers_exchange_rate_positive_check CHECK (exchange_rate_used > 0);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'transfers_fee_amount_non_negative_check' AND conrelid = 'public.transfers'::regclass
    ) THEN
        ALTER TABLE public.transfers
            ADD CONSTRAINT transfers_fee_amount_non_negative_check CHECK (fee_amount >= 0);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'transfers_net_amount_non_negative_check' AND conrelid = 'public.transfers'::regclass
    ) THEN
        ALTER TABLE public.transfers
            ADD CONSTRAINT transfers_net_amount_non_negative_check CHECK (net_amount >= 0);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'transfers_amount_positive_check' AND conrelid = 'public.transfers'::regclass
    ) THEN
        ALTER TABLE public.transfers
            ADD CONSTRAINT transfers_amount_positive_check CHECK (amount > 0);
    END IF;
END $$;

-- Keep 022 same-account guard (defensive re-add if missing under expected name).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'transfers_distinct_accounts_check' AND conrelid = 'public.transfers'::regclass
    ) THEN
        ALTER TABLE public.transfers
            ADD CONSTRAINT transfers_distinct_accounts_check CHECK (from_account_id <> to_account_id);
    END IF;
END $$;

-- Enforce safe fee mode. Current app/data use added_to_source only.
DO $$
DECLARE
    bad_mode_count BIGINT;
BEGIN
    SELECT COUNT(*) INTO bad_mode_count
    FROM public.transfers
    WHERE fee_mode IS DISTINCT FROM 'added_to_source';

    IF bad_mode_count > 0 THEN
        RAISE EXCEPTION 'Cannot enforce fee_mode=added_to_source: % transfer rows have other modes', bad_mode_count;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'transfers_fee_mode_added_only_check' AND conrelid = 'public.transfers'::regclass
    ) THEN
        ALTER TABLE public.transfers
            ADD CONSTRAINT transfers_fee_mode_added_only_check CHECK (fee_mode = 'added_to_source');
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transfers_from_currency_fk' AND conrelid = 'public.transfers'::regclass) THEN
        ALTER TABLE public.transfers ADD CONSTRAINT transfers_from_currency_fk FOREIGN KEY (from_currency) REFERENCES public.currencies(code) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transfers_to_currency_fk' AND conrelid = 'public.transfers'::regclass) THEN
        ALTER TABLE public.transfers ADD CONSTRAINT transfers_to_currency_fk FOREIGN KEY (to_currency) REFERENCES public.currencies(code) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transfers_fee_currency_fk' AND conrelid = 'public.transfers'::regclass) THEN
        ALTER TABLE public.transfers ADD CONSTRAINT transfers_fee_currency_fk FOREIGN KEY (fee_currency) REFERENCES public.currencies(code) NOT VALID;
    END IF;
END $$;

ALTER TABLE public.transfers VALIDATE CONSTRAINT transfers_from_currency_fk;
ALTER TABLE public.transfers VALIDATE CONSTRAINT transfers_to_currency_fk;
ALTER TABLE public.transfers VALIDATE CONSTRAINT transfers_fee_currency_fk;

CREATE OR REPLACE FUNCTION public.validate_and_normalize_transfer()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    from_acc RECORD;
    to_acc RECORD;
BEGIN
    NEW.from_currency := public.normalize_currency_code(NEW.from_currency);
    NEW.to_currency := public.normalize_currency_code(NEW.to_currency);
    NEW.fee_currency := COALESCE(public.normalize_currency_code(NEW.fee_currency), NEW.from_currency);
    NEW.fee_amount := COALESCE(NEW.fee_amount, 0);
    NEW.fee_mode := COALESCE(NULLIF(btrim(NEW.fee_mode), ''), 'added_to_source');
    NEW.exchange_rate_used := COALESCE(NEW.exchange_rate_used, 1);
    NEW.updated_at := now();

    IF NEW.from_account_id = NEW.to_account_id THEN
        RAISE EXCEPTION 'Transfer source and destination accounts must differ'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.amount IS NULL OR NEW.amount <= 0 THEN
        RAISE EXCEPTION 'Transfer amount must be > 0' USING ERRCODE = '23514';
    END IF;
    IF NEW.fee_amount < 0 THEN
        RAISE EXCEPTION 'Transfer fee_amount must be >= 0' USING ERRCODE = '23514';
    END IF;
    IF NEW.exchange_rate_used IS NULL OR NEW.exchange_rate_used <= 0 THEN
        RAISE EXCEPTION 'Transfer exchange_rate_used must be > 0' USING ERRCODE = '23514';
    END IF;
    IF NEW.fee_mode <> 'added_to_source' THEN
        RAISE EXCEPTION 'Unsupported fee_mode: %. Only added_to_source is allowed.', NEW.fee_mode
            USING ERRCODE = '23514';
    END IF;

    SELECT id, user_id, currency INTO from_acc
    FROM public.accounts WHERE id = NEW.from_account_id;
    SELECT id, user_id, currency INTO to_acc
    FROM public.accounts WHERE id = NEW.to_account_id;

    IF from_acc.id IS NULL OR to_acc.id IS NULL THEN
        RAISE EXCEPTION 'Transfer accounts not found' USING ERRCODE = '23503';
    END IF;
    IF from_acc.user_id IS DISTINCT FROM NEW.user_id OR to_acc.user_id IS DISTINCT FROM NEW.user_id THEN
        RAISE EXCEPTION 'Transfer accounts must belong to transfer user' USING ERRCODE = '23514';
    END IF;

    IF NEW.from_currency IS DISTINCT FROM from_acc.currency THEN
        RAISE EXCEPTION 'from_currency (%) must match source account currency (%)', NEW.from_currency, from_acc.currency
            USING ERRCODE = '23514';
    END IF;
    IF NEW.to_currency IS DISTINCT FROM to_acc.currency THEN
        RAISE EXCEPTION 'to_currency (%) must match destination account currency (%)', NEW.to_currency, to_acc.currency
            USING ERRCODE = '23514';
    END IF;

    IF NEW.from_currency = NEW.to_currency AND NEW.exchange_rate_used <> 1 THEN
        RAISE EXCEPTION 'Same-currency transfer must use exchange_rate_used = 1'
            USING ERRCODE = '23514';
    END IF;

    -- For added_to_source, destination receives converted amount; fee is tracked
    -- separately as a linked expense transaction and must not be double-debited.
    NEW.net_amount := COALESCE(NEW.net_amount, NEW.amount * NEW.exchange_rate_used);
    IF NEW.net_amount < 0 THEN
        RAISE EXCEPTION 'Transfer net_amount must be >= 0' USING ERRCODE = '23514';
    END IF;

    -- Canonical IDR/base snapshots are optional at DB layer because FX lookup can
    -- be app/service controlled. If provided, they must be non-negative.
    IF NEW.amount_base IS NOT NULL AND NEW.amount_base < 0 THEN
        RAISE EXCEPTION 'amount_base must be >= 0' USING ERRCODE = '23514';
    END IF;
    IF NEW.net_amount_base IS NOT NULL AND NEW.net_amount_base < 0 THEN
        RAISE EXCEPTION 'net_amount_base must be >= 0' USING ERRCODE = '23514';
    END IF;
    IF NEW.fee_amount_base IS NOT NULL AND NEW.fee_amount_base < 0 THEN
        RAISE EXCEPTION 'fee_amount_base must be >= 0' USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transfer_validate ON public.transfers;
CREATE TRIGGER trg_transfer_validate
    BEFORE INSERT OR UPDATE ON public.transfers
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_and_normalize_transfer();

-- Replace transfer balance trigger. IMPORTANT: do not debit fee_amount here.
-- Fees are represented by linked expense transactions (transactions.transfer_id)
-- and debited by the transaction balance trigger.
CREATE OR REPLACE FUNCTION public.handle_transfer_balance_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    old_dest_credit NUMERIC;
    new_dest_credit NUMERIC;
    old_source_debit NUMERIC;
    new_source_debit NUMERIC;
BEGIN
    IF TG_OP = 'INSERT' THEN
        new_dest_credit := COALESCE(NEW.net_amount, NEW.amount * NEW.exchange_rate_used);
        new_source_debit := NEW.amount; -- fee handled by linked expense transaction
        UPDATE public.accounts
        SET current_balance = current_balance - new_source_debit
        WHERE id = NEW.from_account_id;
        UPDATE public.accounts
        SET current_balance = current_balance + new_dest_credit
        WHERE id = NEW.to_account_id;
        RETURN NEW;

    ELSIF TG_OP = 'DELETE' THEN
        old_dest_credit := COALESCE(OLD.net_amount, OLD.amount * OLD.exchange_rate_used);
        old_source_debit := OLD.amount;
        UPDATE public.accounts
        SET current_balance = current_balance + old_source_debit
        WHERE id = OLD.from_account_id;
        UPDATE public.accounts
        SET current_balance = current_balance - old_dest_credit
        WHERE id = OLD.to_account_id;
        RETURN OLD;

    ELSIF TG_OP = 'UPDATE' THEN
        old_dest_credit := COALESCE(OLD.net_amount, OLD.amount * OLD.exchange_rate_used);
        old_source_debit := OLD.amount;
        new_dest_credit := COALESCE(NEW.net_amount, NEW.amount * NEW.exchange_rate_used);
        new_source_debit := NEW.amount;

        -- Reverse old effect
        UPDATE public.accounts
        SET current_balance = current_balance + old_source_debit
        WHERE id = OLD.from_account_id;
        UPDATE public.accounts
        SET current_balance = current_balance - old_dest_credit
        WHERE id = OLD.to_account_id;

        -- Apply new effect
        UPDATE public.accounts
        SET current_balance = current_balance - new_source_debit
        WHERE id = NEW.from_account_id;
        UPDATE public.accounts
        SET current_balance = current_balance + new_dest_credit
        WHERE id = NEW.to_account_id;

        RETURN NEW;
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_transfer_balance ON public.transfers;
CREATE TRIGGER trg_transfer_balance
    AFTER INSERT OR UPDATE OR DELETE ON public.transfers
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_transfer_balance_change();

CREATE INDEX IF NOT EXISTS idx_transfers_user_transfer_date
    ON public.transfers(user_id, transfer_date DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_from_account ON public.transfers(from_account_id);
CREATE INDEX IF NOT EXISTS idx_transfers_to_account ON public.transfers(to_account_id);

-- ------------------------------------------------------------------------------
-- 7) Exchange rates hardening
-- ------------------------------------------------------------------------------
ALTER TABLE public.exchange_rates
    ADD COLUMN IF NOT EXISTS as_of TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS source TEXT;

UPDATE public.exchange_rates
SET
    base_currency = public.normalize_currency_code(base_currency),
    target_currency = public.normalize_currency_code(target_currency),
    as_of = COALESCE(as_of, fetched_at, now()),
    source = COALESCE(NULLIF(btrim(source), ''), 'open.er-api')
WHERE TRUE;

ALTER TABLE public.exchange_rates
    ALTER COLUMN as_of SET DEFAULT now(),
    ALTER COLUMN source SET DEFAULT 'open.er-api';

ALTER TABLE public.exchange_rates
    ALTER COLUMN as_of SET NOT NULL,
    ALTER COLUMN source SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'exchange_rates_rate_positive_check' AND conrelid = 'public.exchange_rates'::regclass
    ) THEN
        ALTER TABLE public.exchange_rates
            ADD CONSTRAINT exchange_rates_rate_positive_check CHECK (rate > 0);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'exchange_rates_base_currency_format_check' AND conrelid = 'public.exchange_rates'::regclass
    ) THEN
        ALTER TABLE public.exchange_rates
            ADD CONSTRAINT exchange_rates_base_currency_format_check CHECK (base_currency ~ '^[A-Z]{3}$');
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'exchange_rates_target_currency_format_check' AND conrelid = 'public.exchange_rates'::regclass
    ) THEN
        ALTER TABLE public.exchange_rates
            ADD CONSTRAINT exchange_rates_target_currency_format_check CHECK (target_currency ~ '^[A-Z]{3}$');
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'exchange_rates_currencies_not_blank_check' AND conrelid = 'public.exchange_rates'::regclass
    ) THEN
        ALTER TABLE public.exchange_rates
            ADD CONSTRAINT exchange_rates_currencies_not_blank_check CHECK (length(btrim(base_currency)) = 3 AND length(btrim(target_currency)) = 3);
    END IF;
END $$;

-- Remove permissive writes. Service role bypasses RLS and remains the single writer.
DROP POLICY IF EXISTS "Service or authenticated can insert exchange rates" ON public.exchange_rates;
DROP POLICY IF EXISTS "Anyone can view exchange rates" ON public.exchange_rates;
DROP POLICY IF EXISTS "exchange_rates_select" ON public.exchange_rates;
DROP POLICY IF EXISTS "Authenticated can view exchange rates" ON public.exchange_rates;

CREATE POLICY "Exchange rates are readable"
    ON public.exchange_rates
    FOR SELECT
    USING (true);

-- Dedupe before adding uniqueness. Keep most recent fetched_at/id.
WITH ranked AS (
    SELECT
        id,
        ROW_NUMBER() OVER (
            PARTITION BY base_currency, target_currency, as_of, source
            ORDER BY fetched_at DESC NULLS LAST, id DESC
        ) AS rn
    FROM public.exchange_rates
)
DELETE FROM public.exchange_rates er
USING ranked r
WHERE er.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_exchange_rates_pair_asof_source
    ON public.exchange_rates(base_currency, target_currency, as_of, source);

CREATE INDEX IF NOT EXISTS idx_exchange_rates_asof
    ON public.exchange_rates(base_currency, target_currency, as_of DESC);

-- ------------------------------------------------------------------------------
-- 8) Debt payments currency metadata
-- ------------------------------------------------------------------------------
ALTER TABLE public.debt_payments
    ADD COLUMN IF NOT EXISTS currency CHAR(3),
    ADD COLUMN IF NOT EXISTS amount_base NUMERIC,
    ADD COLUMN IF NOT EXISTS exchange_rate_used NUMERIC,
    ADD COLUMN IF NOT EXISTS exchange_rate_as_of TIMESTAMPTZ;

UPDATE public.debt_payments dp
SET currency = public.normalize_currency_code(d.currency)
FROM public.debts d
WHERE dp.debt_id = d.id
  AND (dp.currency IS NULL OR btrim(dp.currency) = '');

UPDATE public.debt_payments
SET currency = public.normalize_currency_code(currency)
WHERE currency IS NOT NULL AND currency IS DISTINCT FROM public.normalize_currency_code(currency);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'debt_payments_currency_fk' AND conrelid = 'public.debt_payments'::regclass
    ) THEN
        ALTER TABLE public.debt_payments
            ADD CONSTRAINT debt_payments_currency_fk
            FOREIGN KEY (currency) REFERENCES public.currencies(code)
            NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'debt_payments_exchange_rate_positive_check' AND conrelid = 'public.debt_payments'::regclass
    ) THEN
        ALTER TABLE public.debt_payments
            ADD CONSTRAINT debt_payments_exchange_rate_positive_check
            CHECK (exchange_rate_used IS NULL OR exchange_rate_used > 0);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'debt_payments_amount_base_non_negative_check' AND conrelid = 'public.debt_payments'::regclass
    ) THEN
        ALTER TABLE public.debt_payments
            ADD CONSTRAINT debt_payments_amount_base_non_negative_check
            CHECK (amount_base IS NULL OR amount_base >= 0);
    END IF;
END $$;

ALTER TABLE public.debt_payments VALIDATE CONSTRAINT debt_payments_currency_fk;

CREATE INDEX IF NOT EXISTS idx_debt_payments_currency
    ON public.debt_payments(currency);

-- ------------------------------------------------------------------------------
-- 9) Budgets: remove legacy unique constraint missed by 003
-- ------------------------------------------------------------------------------
ALTER TABLE public.budgets
    DROP CONSTRAINT IF EXISTS uq_budget_user_cat_period;

-- Keep/ensure currency-aware unique constraint (003 created this name).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'budgets_user_category_currency_period_unique'
          AND conrelid = 'public.budgets'::regclass
    ) THEN
        ALTER TABLE public.budgets
            ADD CONSTRAINT budgets_user_category_currency_period_unique
            UNIQUE (user_id, category_id, currency, period_start_date);
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'budgets_currency_fk' AND conrelid = 'public.budgets'::regclass
    ) THEN
        ALTER TABLE public.budgets
            ADD CONSTRAINT budgets_currency_fk
            FOREIGN KEY (currency) REFERENCES public.currencies(code)
            NOT VALID;
    END IF;
END $$;
ALTER TABLE public.budgets VALIDATE CONSTRAINT budgets_currency_fk;

-- ------------------------------------------------------------------------------
-- 10) Recompute helper (no non-negative DB CHECK on current_balance)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recompute_account_balance(p_account_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_initial NUMERIC := 0;
    v_tx NUMERIC := 0;
    v_out NUMERIC := 0;
    v_in NUMERIC := 0;
    v_result NUMERIC := 0;
BEGIN
    SELECT COALESCE(a.initial_balance, 0)
    INTO v_initial
    FROM public.accounts a
    WHERE a.id = p_account_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found: %', p_account_id USING ERRCODE = '23503';
    END IF;

    SELECT COALESCE(SUM(
        CASE
            WHEN t.type = 'income' THEN t.amount
            WHEN t.type = 'expense' THEN -t.amount
            ELSE 0
        END
    ), 0)
    INTO v_tx
    FROM public.transactions t
    WHERE t.account_id = p_account_id;

    SELECT COALESCE(SUM(tr.amount), 0)
    INTO v_out
    FROM public.transfers tr
    WHERE tr.from_account_id = p_account_id;

    SELECT COALESCE(SUM(COALESCE(tr.net_amount, tr.amount * tr.exchange_rate_used)), 0)
    INTO v_in
    FROM public.transfers tr
    WHERE tr.to_account_id = p_account_id;

    -- Note: this recomputes from initial + transactions + transfers.
    -- It assumes fee debits are represented as expense transactions (current app
    -- behavior). Manual/other balance adjustments not represented by tx/transfer
    -- rows are not included; inspect account_balance_events for audit trail.
    v_result := v_initial + v_tx - v_out + v_in;

    UPDATE public.accounts
    SET current_balance = v_result
    WHERE id = p_account_id;

    RETURN v_result;
END;
$$;

COMMENT ON FUNCTION public.recompute_account_balance(UUID) IS
    'Recomputes accounts.current_balance from initial_balance, transactions, and transfers. Assumes transfer fees are stored as expense transactions; does not add non-negative constraints.';

COMMIT;