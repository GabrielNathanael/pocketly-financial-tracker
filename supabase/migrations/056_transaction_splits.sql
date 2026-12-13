-- ==============================================================================
-- 056_TRANSACTION_SPLITS.SQL
-- Split payment: one transaction paid from multiple accounts.
--
-- Model: `transactions` stays the logical transaction (total amount,
-- category, date, description, items). `account_id` on the parent remains the
-- PRIMARY account (first leg) for backward compatibility with the many reads
-- that join a single account. The new child table `transaction_splits` stores
-- one row per paying account and becomes the source of truth for ledger
-- effects:
--
--   * balances move in the split trigger (not the old parent trigger, which
--     is dropped below, so nothing is double-counted),
--   * every legacy transaction is backfilled with exactly one split, and any
--     direct insert into `transactions` (recurring cron, debts, goals,
--     investment fees, seed data, ...) auto-creates its single default split,
--     so all pre-existing write paths keep working unchanged,
--   * each split carries a denormalized `transaction_type` snapshot so the
--     balance trigger can reverse a leg even when the parent row is already
--     gone (ON DELETE CASCADE) or its type has since changed.
--
-- Phase 1 invariant (enforced by the snapshot trigger + RPCs): every leg uses
-- the transaction currency (`expense` legs and `income` legs are both
-- supported by the schema/triggers; the UI initially exposes the toggle for
-- expense only). Cross-currency legs later only need to relax the same-currency
-- checks and store the conversion on the leg (`exchange_rate_used` is already
-- present).
--
-- Audit: child splits are intentionally NOT given universal audit triggers,
-- following 052: the update RPC deletes and re-inserts legs on every save, so
-- per-row audit entries would be meaningless DELETE/INSERT pairs. The parent
-- transaction audit trigger still captures header changes.
--
-- Rollback: re-apply 001's handle_transaction_balance_change trigger and
-- 032's recompute_account_balance, drop the split triggers/RPCs, then drop
-- transaction_splits. Balances are preserved by the legs either way.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1) transaction_splits table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.transaction_splits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    amount NUMERIC NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL,
    exchange_rate_used NUMERIC NOT NULL DEFAULT 1 CHECK (exchange_rate_used > 0),
    transaction_type TEXT NOT NULL CHECK (transaction_type IN ('income', 'expense')),
    sort_order INT NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT transaction_splits_unique_account_per_tx UNIQUE (transaction_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_transaction_splits_transaction
    ON public.transaction_splits(transaction_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_transaction_splits_account
    ON public.transaction_splits(account_id, user_id);
CREATE INDEX IF NOT EXISTS idx_transaction_splits_user
    ON public.transaction_splits(user_id);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'transaction_splits_currency_fk'
          AND conrelid = 'public.transaction_splits'::regclass
    ) THEN
        ALTER TABLE public.transaction_splits
            ADD CONSTRAINT transaction_splits_currency_fk
            FOREIGN KEY (currency) REFERENCES public.currencies(code)
            NOT VALID;
    END IF;
END $$;
ALTER TABLE public.transaction_splits VALIDATE CONSTRAINT transaction_splits_currency_fk;

ALTER TABLE public.transaction_splits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own transaction splits" ON public.transaction_splits;
CREATE POLICY "Users can manage own transaction splits"
    ON public.transaction_splits FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = transaction_id AND t.user_id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = transaction_id AND t.user_id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    );

-- ------------------------------------------------------------------------------
-- 2) Backfill: exactly one split per existing transaction (no balance effect:
--    the balance trigger is only created below, after this insert).
-- ------------------------------------------------------------------------------
INSERT INTO public.transaction_splits (
    transaction_id, user_id, account_id, amount, currency,
    exchange_rate_used, transaction_type, sort_order
)
SELECT
    t.id, t.user_id, t.account_id, t.amount, t.currency,
    1, t.type, 0
FROM public.transactions t
ON CONFLICT (transaction_id, account_id) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 3) Split snapshot/validation trigger functions
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_transaction_split_snapshot()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tx_type TEXT;
    v_tx_user_id UUID;
    v_tx_currency TEXT;
    v_account_currency TEXT;
    v_account_user_id UUID;
BEGIN
    NEW.currency := public.normalize_currency_code(NEW.currency);

    SELECT t.type, t.user_id, t.currency
    INTO v_tx_type, v_tx_user_id, v_tx_currency
    FROM public.transactions t
    WHERE t.id = NEW.transaction_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Transaction not found for split: %', NEW.transaction_id
            USING ERRCODE = '23503';
    END IF;

    SELECT a.currency, a.user_id
    INTO v_account_currency, v_account_user_id
    FROM public.accounts a
    WHERE a.id = NEW.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found for split: %', NEW.account_id
            USING ERRCODE = '23503';
    END IF;

    -- Owner checks (the service-role/cron path bypasses RLS, so the rows the
    -- leg points at must belong to the leg owner -- same hardening as 035).
    IF v_tx_user_id IS DISTINCT FROM NEW.user_id
       OR v_account_user_id IS DISTINCT FROM NEW.user_id THEN
        RAISE EXCEPTION 'Split transaction/account do not belong to user %', NEW.user_id
            USING ERRCODE = '23514';
    END IF;

    -- Phase 1: one currency per transaction. The leg currency must match both
    -- its account and the parent transaction.
    IF NEW.currency IS DISTINCT FROM v_account_currency THEN
        RAISE EXCEPTION 'Split currency (%) must match account currency (%) for account %',
            NEW.currency, v_account_currency, NEW.account_id
            USING ERRCODE = '23514';
    END IF;
    IF NEW.currency IS DISTINCT FROM v_tx_currency THEN
        RAISE EXCEPTION 'Split currency (%) must match transaction currency (%) for transaction %',
            NEW.currency, v_tx_currency, NEW.transaction_id
            USING ERRCODE = '23514';
    END IF;

    NEW.transaction_type := v_tx_type;
    IF TG_OP = 'UPDATE' THEN
        NEW.updated_at := now();
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_transaction_split_balance_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.accounts
        SET current_balance = current_balance +
            CASE WHEN NEW.transaction_type = 'income' THEN NEW.amount ELSE -NEW.amount END
        WHERE id = NEW.account_id;
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.accounts
        SET current_balance = current_balance -
            CASE WHEN OLD.transaction_type = 'income' THEN OLD.amount ELSE -OLD.amount END
        WHERE id = OLD.account_id;
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        UPDATE public.accounts
        SET current_balance = current_balance -
            CASE WHEN OLD.transaction_type = 'income' THEN OLD.amount ELSE -OLD.amount END
        WHERE id = OLD.account_id;
        UPDATE public.accounts
        SET current_balance = current_balance +
            CASE WHEN NEW.transaction_type = 'income' THEN NEW.amount ELSE -NEW.amount END
        WHERE id = NEW.account_id;
        RETURN NEW;
    END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_default_transaction_split()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- The split-aware RPCs insert the real legs themselves in the same
    -- transaction and set this flag so the default leg is not created first.
    IF coalesce(current_setting('app.skip_default_transaction_split', true), '') = '1' THEN
        RETURN NEW;
    END IF;

    INSERT INTO public.transaction_splits (
        transaction_id, user_id, account_id, amount, currency,
        exchange_rate_used, transaction_type, sort_order
    )
    VALUES (
        NEW.id, NEW.user_id, NEW.account_id, NEW.amount, NEW.currency,
        1, NEW.type, 0
    )
    ON CONFLICT (transaction_id, account_id) DO NOTHING;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_transaction_splits_from_parent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_split_count INT;
BEGIN
    -- Type flips must reach every leg (the split balance trigger reverses
    -- with the OLD snapshot type and applies with the NEW one).
    UPDATE public.transaction_splits
    SET transaction_type = NEW.type
    WHERE transaction_id = NEW.id
      AND transaction_type IS DISTINCT FROM NEW.type;

    -- Legacy single-leg transactions keep their only leg in sync with the
    -- parent. Multi-leg transactions are managed explicitly by the update
    -- RPC (it replaces all legs), so their amounts are never overwritten here.
    SELECT COUNT(*) INTO v_split_count
    FROM public.transaction_splits
    WHERE transaction_id = NEW.id;

    IF v_split_count = 1
       AND ROW(OLD.account_id, OLD.amount, OLD.currency)
           IS DISTINCT FROM ROW(NEW.account_id, NEW.amount, NEW.currency) THEN
        UPDATE public.transaction_splits
        SET account_id = NEW.account_id,
            amount = NEW.amount,
            currency = NEW.currency
        WHERE transaction_id = NEW.id;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transaction_splits_snapshot ON public.transaction_splits;
CREATE TRIGGER trg_transaction_splits_snapshot
    BEFORE INSERT OR UPDATE ON public.transaction_splits
    FOR EACH ROW EXECUTE FUNCTION public.set_transaction_split_snapshot();

DROP TRIGGER IF EXISTS trg_transaction_splits_balance ON public.transaction_splits;
CREATE TRIGGER trg_transaction_splits_balance
    AFTER INSERT OR UPDATE OR DELETE ON public.transaction_splits
    FOR EACH ROW EXECUTE FUNCTION public.handle_transaction_split_balance_change();

DROP TRIGGER IF EXISTS trg_transactions_default_split ON public.transactions;
CREATE TRIGGER trg_transactions_default_split
    AFTER INSERT ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.create_default_transaction_split();

DROP TRIGGER IF EXISTS trg_transactions_sync_splits ON public.transactions;
CREATE TRIGGER trg_transactions_sync_splits
    AFTER UPDATE OF account_id, amount, currency, type ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.sync_transaction_splits_from_parent();

-- The old parent-level balance trigger is replaced by the split trigger
-- above (balances now move exactly once, per leg).
DROP TRIGGER IF EXISTS trg_transaction_balance ON public.transactions;
DROP FUNCTION IF EXISTS public.handle_transaction_balance_change();

-- ------------------------------------------------------------------------------
-- 4) recompute_account_balance: ledger effect now comes from splits
--    (body copied from 032:755-810 with the v_tx source swapped).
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
            WHEN s.transaction_type = 'income' THEN s.amount
            WHEN s.transaction_type = 'expense' THEN -s.amount
            ELSE 0
        END
    ), 0)
    INTO v_tx
    FROM public.transaction_splits s
    WHERE s.account_id = p_account_id;

    SELECT COALESCE(SUM(tr.amount), 0)
    INTO v_out
    FROM public.transfers tr
    WHERE tr.from_account_id = p_account_id;

    SELECT COALESCE(SUM(COALESCE(tr.net_amount, tr.amount * tr.exchange_rate_used)), 0)
    INTO v_in
    FROM public.transfers tr
    WHERE tr.to_account_id = p_account_id;

    -- Note: this recomputes from initial + transaction splits + transfers.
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
    'Recomputes accounts.current_balance from initial_balance, transaction_splits, and transfers. Assumes transfer fees are stored as expense transactions; does not add non-negative constraints.';

-- ------------------------------------------------------------------------------
-- 5) get_account_mutations: per-account amount is now the leg amount
--    (body copied from 040 with the transactions branch joined to splits).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_account_mutations(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ,
  p_offset INT,
  p_limit INT
)
RETURNS TABLE (
  id UUID,
  mutation_date TIMESTAMPTZ,
  type TEXT,
  amount NUMERIC,
  currency TEXT,
  description TEXT,
  category_name TEXT,
  category_icon TEXT,
  counterparty_name TEXT,
  exchange_rate_used NUMERIC,
  counterparty_currency TEXT,
  total_count BIGINT
)
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH combined AS (
    SELECT
      t.id AS id,
      t.transaction_date AS mutation_date,
      t.type::TEXT AS type,
      s.amount AS amount,
      s.currency::TEXT AS currency,
      t.description AS description,
      c.name AS category_name,
      c.icon AS category_icon,
      NULL::TEXT AS counterparty_name,
      NULL::NUMERIC AS exchange_rate_used,
      NULL::TEXT AS counterparty_currency
    FROM public.transactions t
    JOIN public.transaction_splits s ON s.transaction_id = t.id
    LEFT JOIN public.categories c ON c.id = t.category_id
    WHERE t.user_id = auth.uid()
      AND s.account_id = p_account_id
      AND (p_start IS NULL OR t.transaction_date >= p_start)
      AND (p_end IS NULL OR t.transaction_date < p_end)

    UNION ALL

    SELECT
      tr.id,
      tr.transfer_date,
      'transfer_out'::TEXT,
      tr.amount,
      tr.from_currency::TEXT,
      tr.description,
      NULL::TEXT,
      NULL::TEXT,
      a.name,
      tr.exchange_rate_used,
      tr.to_currency::TEXT
    FROM public.transfers tr
    LEFT JOIN public.accounts a ON a.id = tr.to_account_id
    WHERE tr.user_id = auth.uid()
      AND tr.from_account_id = p_account_id
      AND (p_start IS NULL OR tr.transfer_date >= p_start)
      AND (p_end IS NULL OR tr.transfer_date < p_end)

    UNION ALL

    SELECT
      tr.id,
      tr.transfer_date,
      'transfer_in'::TEXT,
      tr.amount * COALESCE(tr.exchange_rate_used, 1),
      tr.to_currency::TEXT,
      tr.description,
      NULL::TEXT,
      NULL::TEXT,
      a.name,
      tr.exchange_rate_used,
      tr.from_currency::TEXT
    FROM public.transfers tr
    LEFT JOIN public.accounts a ON a.id = tr.from_account_id
    WHERE tr.user_id = auth.uid()
      AND tr.to_account_id = p_account_id
      AND (p_start IS NULL OR tr.transfer_date >= p_start)
      AND (p_end IS NULL OR tr.transfer_date < p_end)
  ),
  counted AS (
    SELECT COUNT(*)::BIGINT AS total FROM combined
  ),
  page AS (
    SELECT * FROM combined ORDER BY mutation_date DESC LIMIT p_limit OFFSET p_offset
  )
  SELECT
    p.id,
    p.mutation_date,
    p.type,
    p.amount,
    p.currency,
    p.description,
    p.category_name,
    p.category_icon,
    p.counterparty_name,
    p.exchange_rate_used,
    p.counterparty_currency,
    counted.total AS total_count
  FROM counted
  LEFT JOIN page p ON TRUE
  ORDER BY p.mutation_date DESC NULLS LAST;
$$;

-- ------------------------------------------------------------------------------
-- 6) Atomic split-aware create/update RPCs.
--    Server actions pre-validate for friendly messages and balance guards;
--    these functions re-validate ownership/currency/sum inside the database
--    and insert parent + legs in ONE transaction so a failure can never leave
--    a transaction whose legs do not add up to its total.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_transaction_split_payments(
    p_user_id UUID,
    p_amount NUMERIC,
    p_currency TEXT,
    p_payments JSONB
)
RETURNS TABLE (out_account_id UUID, out_amount NUMERIC, out_sort_order INT)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_currency TEXT := public.normalize_currency_code(p_currency);
    v_seen UUID[] := '{}';
    v_total NUMERIC := 0;
    rec RECORD;
    v_account_currency TEXT;
    v_account_user_id UUID;
    v_leg_amount NUMERIC;
BEGIN
    IF p_payments IS NULL OR jsonb_typeof(p_payments) <> 'array' THEN
        RAISE EXCEPTION 'Split payments must be a JSON array' USING ERRCODE = '23514';
    END IF;
    IF jsonb_array_length(p_payments) < 1 OR jsonb_array_length(p_payments) > 20 THEN
        RAISE EXCEPTION 'Split payments must contain between 1 and 20 legs' USING ERRCODE = '23514';
    END IF;

    FOR rec IN
        SELECT
            NULLIF(elem.value ->> 'accountId', '')::UUID AS account_id,
            NULLIF(elem.value ->> 'amount', '')::NUMERIC AS amount,
            (elem.ord - 1)::INT AS sort_order
        FROM jsonb_array_elements(p_payments) WITH ORDINALITY AS elem(value, ord)
    LOOP
        IF rec.account_id IS NULL OR rec.amount IS NULL OR rec.amount <= 0 THEN
            RAISE EXCEPTION 'Each split leg needs an account and an amount > 0' USING ERRCODE = '23514';
        END IF;
        IF rec.account_id = ANY (v_seen) THEN
            RAISE EXCEPTION 'Duplicate account in split payments: %', rec.account_id USING ERRCODE = '23514';
        END IF;
        v_seen := v_seen || rec.account_id;

        SELECT a.currency, a.user_id INTO v_account_currency, v_account_user_id
        FROM public.accounts a
        WHERE a.id = rec.account_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Split payment account not found: %', rec.account_id USING ERRCODE = '23503';
        END IF;
        IF v_account_user_id IS DISTINCT FROM p_user_id THEN
            RAISE EXCEPTION 'Split payment account % does not belong to user %', rec.account_id, p_user_id
                USING ERRCODE = '23514';
        END IF;
        IF public.normalize_currency_code(v_account_currency) IS DISTINCT FROM v_currency THEN
            RAISE EXCEPTION 'Split payment currency (%) must match transaction currency (%) for account %',
                v_account_currency, v_currency, rec.account_id
                USING ERRCODE = '23514';
        END IF;

        v_leg_amount := public.round_money(rec.amount, v_currency);
        IF v_leg_amount <= 0 THEN
            RAISE EXCEPTION 'Split leg amount must be > 0 after rounding' USING ERRCODE = '23514';
        END IF;

        v_total := v_total + v_leg_amount;
        out_account_id := rec.account_id;
        out_amount := v_leg_amount;
        out_sort_order := rec.sort_order;
        RETURN NEXT;
    END LOOP;

    IF public.round_money(v_total, v_currency) IS DISTINCT FROM public.round_money(p_amount, v_currency) THEN
        RAISE EXCEPTION 'Split payments total (%) must equal transaction amount (%)',
            v_total, p_amount
            USING ERRCODE = '23514';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_transaction_with_splits(
    p_user_id UUID,
    p_account_id UUID,
    p_category_id UUID,
    p_type TEXT,
    p_amount NUMERIC,
    p_currency TEXT,
    p_description TEXT,
    p_tags TEXT[],
    p_items JSONB,
    p_transaction_date TIMESTAMPTZ,
    p_payments JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_currency TEXT := public.normalize_currency_code(p_currency);
    v_transaction_id UUID;
    rec RECORD;
BEGIN
    IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'p_user_id must match the authenticated user' USING ERRCODE = '42501';
    END IF;
    IF p_type NOT IN ('income', 'expense') THEN
        RAISE EXCEPTION 'Invalid transaction type: %', p_type USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id = p_category_id AND c.user_id = p_user_id) THEN
        RAISE EXCEPTION 'Category % does not belong to user %', p_category_id, p_user_id USING ERRCODE = '23514';
    END IF;

    -- Validates every leg (ownership, currency, uniqueness, sum) and yields
    -- the legs in entry order; the first leg must be the primary account.
    PERFORM set_config('app.skip_default_transaction_split', '1', true);

    INSERT INTO public.transactions (
        user_id, account_id, category_id, type, amount, currency,
        description, tags, items, transaction_date
    )
    VALUES (
        p_user_id, p_account_id, p_category_id, p_type, p_amount, v_currency,
        p_description, COALESCE(p_tags, '{}'), p_items, p_transaction_date
    )
    RETURNING id INTO v_transaction_id;

    FOR rec IN
        SELECT * FROM public.validate_transaction_split_payments(p_user_id, p_amount, v_currency, p_payments)
    LOOP
        IF rec.out_sort_order = 0 AND rec.out_account_id IS DISTINCT FROM p_account_id THEN
            RAISE EXCEPTION 'First split leg must be the primary account %', p_account_id USING ERRCODE = '23514';
        END IF;
        INSERT INTO public.transaction_splits (
            transaction_id, user_id, account_id, amount, currency,
            exchange_rate_used, transaction_type, sort_order
        )
        VALUES (
            v_transaction_id, p_user_id, rec.out_account_id, rec.out_amount, v_currency,
            1, p_type, rec.out_sort_order
        );
    END LOOP;

    -- Clear the skip flag so later plain inserts in the same DB transaction
    -- still auto-create their default leg.
    PERFORM set_config('app.skip_default_transaction_split', '', true);

    RETURN v_transaction_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_transaction_with_splits(
    p_transaction_id UUID,
    p_user_id UUID,
    p_account_id UUID,
    p_category_id UUID,
    p_type TEXT,
    p_amount NUMERIC,
    p_currency TEXT,
    p_description TEXT,
    p_tags TEXT[],
    p_items JSONB,
    p_transaction_date TIMESTAMPTZ,
    p_payments JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_currency TEXT := public.normalize_currency_code(p_currency);
    rec RECORD;
BEGIN
    IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'p_user_id must match the authenticated user' USING ERRCODE = '42501';
    END IF;
    IF p_type NOT IN ('income', 'expense') THEN
        RAISE EXCEPTION 'Invalid transaction type: %', p_type USING ERRCODE = '23514';
    END IF;

    PERFORM 1
    FROM public.transactions t
    WHERE t.id = p_transaction_id AND t.user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Transaction % not found for user %', p_transaction_id, p_user_id
            USING ERRCODE = '23503';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id = p_category_id AND c.user_id = p_user_id) THEN
        RAISE EXCEPTION 'Category % does not belong to user %', p_category_id, p_user_id USING ERRCODE = '23514';
    END IF;

    UPDATE public.transactions
    SET account_id = p_account_id,
        category_id = p_category_id,
        type = p_type,
        amount = p_amount,
        currency = v_currency,
        description = p_description,
        tags = COALESCE(p_tags, '{}'),
        items = p_items,
        transaction_date = p_transaction_date,
        updated_at = now()
    WHERE id = p_transaction_id AND user_id = p_user_id;

    DELETE FROM public.transaction_splits WHERE transaction_id = p_transaction_id;

    FOR rec IN
        SELECT * FROM public.validate_transaction_split_payments(p_user_id, p_amount, v_currency, p_payments)
    LOOP
        IF rec.out_sort_order = 0 AND rec.out_account_id IS DISTINCT FROM p_account_id THEN
            RAISE EXCEPTION 'First split leg must be the primary account %', p_account_id USING ERRCODE = '23514';
        END IF;
        INSERT INTO public.transaction_splits (
            transaction_id, user_id, account_id, amount, currency,
            exchange_rate_used, transaction_type, sort_order
        )
        VALUES (
            p_transaction_id, p_user_id, rec.out_account_id, rec.out_amount, v_currency,
            1, p_type, rec.out_sort_order
        );
    END LOOP;

    PERFORM set_config('app.skip_default_transaction_split', '', true);

    RETURN p_transaction_id;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_transaction_split_payments(UUID, NUMERIC, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_transaction_with_splits(UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT[], JSONB, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_transaction_with_splits(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT[], JSONB, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.validate_transaction_split_payments(UUID, NUMERIC, TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_transaction_with_splits(UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT[], JSONB, TIMESTAMPTZ, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_transaction_with_splits(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT[], JSONB, TIMESTAMPTZ, JSONB) TO authenticated, service_role;

COMMIT;
