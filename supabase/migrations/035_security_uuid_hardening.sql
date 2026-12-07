-- ==============================================================================
-- 035_security_uuid_hardening.sql
-- Pocketly security hardening: lock down privileged RPC helpers, enforce
-- referenced-row ownership inside the transaction/recurring validators
-- (service-role path), and add owner EXISTS checks to child-table RLS policies.
--
-- IMPORTANT: Migrations 001-034 are immutable history and are NOT modified by
-- this file. Everything here is additive: CREATE OR REPLACE of two validator
-- functions (bodies copied from 032/033 plus owner checks), a search_path
-- pin for cleanup_old_audit_logs, privilege revokes/grants, and
-- DROP POLICY IF EXISTS + CREATE POLICY replacements that preserve the
-- original policy names (and TO clauses) from their source migrations.
-- Rollback: re-apply the policy/function definitions from 001/007/010/011/
-- 012/017/019/024/032/033.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1) Lock down privileged RPC helpers
-- ------------------------------------------------------------------------------
-- cleanup_old_audit_logs (019_audit_fixes.sql:126-145) deletes audit rows in
-- batches; recompute_account_balance (032_multi_currency_overhaul.sql:755-810)
-- rewrites accounts.current_balance. Both are SECURITY DEFINER helpers meant
-- for manual/dashboard use, pg_cron (runs as postgres, unaffected by these
-- revokes), or the service role -- never for anon/authenticated clients.
--
-- cleanup_old_audit_logs is re-created ONLY to pin a safe search_path
-- (originally unset in 019); the body is otherwise identical to 019:126-145.
-- recompute_account_balance already declares SET search_path = public
-- (032:759), so its definition is left untouched.

CREATE OR REPLACE FUNCTION public.cleanup_old_audit_logs(retention_months INT DEFAULT 12)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    deleted_count BIGINT := 0;
    batch_count INT;
BEGIN
    LOOP
        DELETE FROM public.audit_logs
        WHERE id IN (
            SELECT id FROM public.audit_logs
            WHERE changed_at < now() - make_interval(months => retention_months)
            LIMIT 1000
        );
        GET DIAGNOSTICS batch_count = ROW_COUNT;
        deleted_count := deleted_count + batch_count;
        EXIT WHEN batch_count = 0;
    END LOOP;
    RETURN deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_audit_logs(INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recompute_account_balance(UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.cleanup_old_audit_logs(INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.recompute_account_balance(UUID) TO service_role;

-- ------------------------------------------------------------------------------
-- 2) Owner checks inside validators (closes the service-role path)
-- ------------------------------------------------------------------------------
-- RLS does not apply to service-role writes, so ownership of referenced rows
-- must be enforced in the BEFORE triggers themselves: the referenced account
-- (and category, when set) must belong to NEW.user_id. Bodies and currency
-- behaviour below are copied verbatim from 032/033; only the owner checks and
-- the UPDATE OF column lists on the recreated triggers are new. The AFTER
-- balance/audit triggers are untouched and still fire as before.

-- 2a) Transactions -- validate_transaction_currency_matches_account (032:254-297)
CREATE OR REPLACE FUNCTION public.validate_transaction_currency_matches_account()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    account_currency TEXT;
    account_user_id UUID;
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

    SELECT a.currency, a.user_id INTO account_currency, account_user_id
    FROM public.accounts a
    WHERE a.id = NEW.account_id;

    IF account_currency IS NULL THEN
        RAISE EXCEPTION 'Transaction account not found: %', NEW.account_id
            USING ERRCODE = '23503';
    END IF;

    -- 035: account must belong to the transaction owner (service-role path).
    IF account_user_id IS DISTINCT FROM NEW.user_id THEN
        RAISE EXCEPTION 'Transaction account % does not belong to user %',
            NEW.account_id, NEW.user_id
            USING ERRCODE = '23514';
    END IF;

    -- 035: category, when set, must belong to the transaction owner.
    IF NEW.category_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.categories c
        WHERE c.id = NEW.category_id AND c.user_id = NEW.user_id
    ) THEN
        RAISE EXCEPTION 'Transaction category % does not belong to user %',
            NEW.category_id, NEW.user_id
            USING ERRCODE = '23514';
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
    BEFORE INSERT OR UPDATE OF account_id, category_id, user_id, currency, amount
    ON public.transactions
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_transaction_currency_matches_account();

-- 2b) Recurring transactions -- validate_recurring_transaction_currency (033:138-179)
CREATE OR REPLACE FUNCTION public.validate_recurring_transaction_currency()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  acct_currency TEXT;
  acct_user_id UUID;
BEGIN
  IF NEW.currency IS NOT NULL THEN
    NEW.currency := public.normalize_currency_code(NEW.currency);
  END IF;

  IF NEW.account_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT public.normalize_currency_code(a.currency), a.user_id
  INTO acct_currency, acct_user_id
  FROM public.accounts a
  WHERE a.id = NEW.account_id;

  IF acct_currency IS NULL THEN
    RAISE EXCEPTION 'Account % not found for recurring transaction', NEW.account_id;
  END IF;

  -- 035: account must belong to the recurring row owner (service-role path).
  IF acct_user_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'Recurring account % does not belong to user %', NEW.account_id, NEW.user_id;
  END IF;

  -- 035: category, when set, must belong to the recurring row owner.
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.id = NEW.category_id AND c.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Recurring category % does not belong to user %', NEW.category_id, NEW.user_id;
  END IF;

  IF NEW.currency IS NULL OR length(btrim(NEW.currency)) = 0 THEN
    NEW.currency := acct_currency;
  END IF;

  IF NEW.currency <> acct_currency THEN
    RAISE EXCEPTION 'Recurring currency (%) must match account currency (%)', NEW.currency, acct_currency;
  END IF;

  NEW.amount := public.round_money(NEW.amount, NEW.currency);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_recurring_transaction_currency ON public.recurring_transactions;
CREATE TRIGGER trg_validate_recurring_transaction_currency
  BEFORE INSERT OR UPDATE OF account_id, category_id, user_id, currency, amount
  ON public.recurring_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_recurring_transaction_currency();

-- ------------------------------------------------------------------------------
-- 3) Owner EXISTS checks on child-table RLS policies
-- ------------------------------------------------------------------------------
-- Each policy keeps auth.uid() = user_id AND adds EXISTS ownership of the
-- referenced parent row(s). Recursion safety: every EXISTS target below is a
-- table whose own policy is either the simple auth.uid() = user_id form
-- (accounts, categories, split_bills, savings_goals -- 001/024/007) or, for
-- trades -> holdings, holdings -> accounts. The reference chains always
-- terminate at accounts/categories/split_bills and never cycle back to the
-- policy's own table (assignments -> items/participants -> bills is acyclic).
-- Policy names and TO clauses are preserved exactly from source migrations.

-- 3a) Split bill children -- source: 024_split_bill.sql:74,111,133,154,176.
--     Parent split_bills policy is auth.uid() = user_id only (024:53-55).
DROP POLICY IF EXISTS "Users can manage own split bill participants" ON public.split_bill_participants;
CREATE POLICY "Users can manage own split bill participants"
    ON public.split_bill_participants FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can manage own split bill items" ON public.split_bill_items;
CREATE POLICY "Users can manage own split bill items"
    ON public.split_bill_items FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can manage own split bill charges" ON public.split_bill_charges;
CREATE POLICY "Users can manage own split bill charges"
    ON public.split_bill_charges FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can manage own split bill images" ON public.split_bill_images;
CREATE POLICY "Users can manage own split bill images"
    ON public.split_bill_images FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
    );

-- Assignments reference bill + item + participant; all three must belong to
-- the caller and to the same bill (024 schema:116-125).
DROP POLICY IF EXISTS "Users can manage own split bill assignments" ON public.split_bill_item_assignments;
CREATE POLICY "Users can manage own split bill assignments"
    ON public.split_bill_item_assignments FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.split_bill_items i WHERE i.id = item_id AND i.split_bill_id = split_bill_id AND i.user_id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.split_bill_participants p WHERE p.id = participant_id AND p.split_bill_id = split_bill_id AND p.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.id = split_bill_id AND sb.user_id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.split_bill_items i WHERE i.id = item_id AND i.split_bill_id = split_bill_id AND i.user_id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.split_bill_participants p WHERE p.id = participant_id AND p.split_bill_id = split_bill_id AND p.user_id = auth.uid())
    );

-- 3b) Investment holdings -- account-owner EXISTS.
--     Sources: 010_investments_support.sql:50, 012_crypto...sql:65, 017_etf_support.sql:43.
DROP POLICY IF EXISTS "Users can manage own stock holdings" ON public.stock_holdings;
CREATE POLICY "Users can manage own stock holdings"
    ON public.stock_holdings FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can manage own crypto holdings" ON public.crypto_holdings;
CREATE POLICY "Users can manage own crypto holdings"
    ON public.crypto_holdings FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can manage own etf holdings" ON public.etf_holdings;
CREATE POLICY "Users can manage own etf holdings"
    ON public.etf_holdings FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    );

-- 3c) Investment trades -- holding-owner EXISTS when holding_id is set, plus
--     account-owner EXISTS (account_id is NOT NULL on all three trade tables).
--     Sources: 010:57, 012:69, 017:44. NOTE: etf_trades has NO holding_id
--     column (017:19-34), so its holding check cannot apply; the account
--     check is the strongest available without a schema change.
DROP POLICY IF EXISTS "Users can manage own stock trades" ON public.stock_trades;
CREATE POLICY "Users can manage own stock trades"
    ON public.stock_trades FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
        AND (holding_id IS NULL OR EXISTS (SELECT 1 FROM public.stock_holdings h WHERE h.id = holding_id AND h.user_id = auth.uid()))
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
        AND (holding_id IS NULL OR EXISTS (SELECT 1 FROM public.stock_holdings h WHERE h.id = holding_id AND h.user_id = auth.uid()))
    );

DROP POLICY IF EXISTS "Users can manage own crypto trades" ON public.crypto_trades;
CREATE POLICY "Users can manage own crypto trades"
    ON public.crypto_trades FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
        AND (holding_id IS NULL OR EXISTS (SELECT 1 FROM public.crypto_holdings h WHERE h.id = holding_id AND h.user_id = auth.uid()))
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
        AND (holding_id IS NULL OR EXISTS (SELECT 1 FROM public.crypto_holdings h WHERE h.id = holding_id AND h.user_id = auth.uid()))
    );

DROP POLICY IF EXISTS "Users can manage own etf trades" ON public.etf_trades;
CREATE POLICY "Users can manage own etf trades"
    ON public.etf_trades FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid())
    );

-- 3d) Savings goal deposits -- goal-owner EXISTS, plus account-owner EXISTS
--     when account_id is set. Sources: 007_savings_goals.sql:72-89 (no TO
--     clause originally; preserved). UPDATE gains an explicit WITH CHECK
--     (007 relied on USING-as-check) without changing semantics for owners.
DROP POLICY IF EXISTS "Users can view their own goal deposits" ON public.savings_goal_deposits;
CREATE POLICY "Users can view their own goal deposits"
    ON public.savings_goal_deposits FOR SELECT
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.savings_goals g WHERE g.id = goal_id AND g.user_id = auth.uid())
        AND (account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid()))
    );

DROP POLICY IF EXISTS "Users can insert their own goal deposits" ON public.savings_goal_deposits;
CREATE POLICY "Users can insert their own goal deposits"
    ON public.savings_goal_deposits FOR INSERT
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.savings_goals g WHERE g.id = goal_id AND g.user_id = auth.uid())
        AND (account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid()))
    );

DROP POLICY IF EXISTS "Users can update their own goal deposits" ON public.savings_goal_deposits;
CREATE POLICY "Users can update their own goal deposits"
    ON public.savings_goal_deposits FOR UPDATE
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.savings_goals g WHERE g.id = goal_id AND g.user_id = auth.uid())
        AND (account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid()))
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.savings_goals g WHERE g.id = goal_id AND g.user_id = auth.uid())
        AND (account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid()))
    );

DROP POLICY IF EXISTS "Users can delete their own goal deposits" ON public.savings_goal_deposits;
CREATE POLICY "Users can delete their own goal deposits"
    ON public.savings_goal_deposits FOR DELETE
    USING (
        auth.uid() = user_id
        AND EXISTS (SELECT 1 FROM public.savings_goals g WHERE g.id = goal_id AND g.user_id = auth.uid())
        AND (account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid()))
    );

-- 3e) Pinned templates -- account/category-owner EXISTS when set.
--     Source: 011_pinned_templates.sql:24 (account_id/category_id nullable).
DROP POLICY IF EXISTS "Users can manage own pinned templates" ON public.pinned_templates;
CREATE POLICY "Users can manage own pinned templates"
    ON public.pinned_templates FOR ALL TO authenticated
    USING (
        auth.uid() = user_id
        AND (account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid()))
        AND (category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id = category_id AND c.user_id = auth.uid()))
    )
    WITH CHECK (
        auth.uid() = user_id
        AND (account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = account_id AND a.user_id = auth.uid()))
        AND (category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id = category_id AND c.user_id = auth.uid()))
    );

-- 3f) Budgets -- category-owner EXISTS when set.
--     Sources: 001_initial_schema.sql:185-188 (no TO clause originally;
--     preserved). category_id is NOT NULL in schema; the IS NULL branch is
--     defensive only.
DROP POLICY IF EXISTS "Users can view their own budgets" ON public.budgets;
CREATE POLICY "Users can view their own budgets"
    ON public.budgets FOR SELECT
    USING (
        auth.uid() = user_id
        AND (category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id = category_id AND c.user_id = auth.uid()))
    );

DROP POLICY IF EXISTS "Users can insert their own budgets" ON public.budgets;
CREATE POLICY "Users can insert their own budgets"
    ON public.budgets FOR INSERT
    WITH CHECK (
        auth.uid() = user_id
        AND (category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id = category_id AND c.user_id = auth.uid()))
    );

DROP POLICY IF EXISTS "Users can update their own budgets" ON public.budgets;
CREATE POLICY "Users can update their own budgets"
    ON public.budgets FOR UPDATE
    USING (
        auth.uid() = user_id
        AND (category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id = category_id AND c.user_id = auth.uid()))
    )
    WITH CHECK (
        auth.uid() = user_id
        AND (category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id = category_id AND c.user_id = auth.uid()))
    );

DROP POLICY IF EXISTS "Users can delete their own budgets" ON public.budgets;
CREATE POLICY "Users can delete their own budgets"
    ON public.budgets FOR DELETE
    USING (
        auth.uid() = user_id
        AND (category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id = category_id AND c.user_id = auth.uid()))
    );

COMMIT;
