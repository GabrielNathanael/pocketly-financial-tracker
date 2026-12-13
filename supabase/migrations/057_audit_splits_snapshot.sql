-- ==============================================================================
-- 057_AUDIT_SPLITS_SNAPSHOT.SQL
-- Audit trail for split payments (056).
--
-- Parent audit trigger still snapshots only the transactions row, so
-- leg-only edits (same total, amounts moved between accounts) were
-- invisible and deletes lost the leg breakdown. This migration:
--
--   * embeds a `splits` array (account_id, amount, currency, sort_order,
--     account_name) into transaction audit snapshots where legs are final,
--   * moves DELETE auditing to a BEFORE DELETE trigger so legs (cascade
--     children) still exist when the snapshot is taken,
--   * makes the split-aware RPCs write ONE audit row per operation with
--     final old/new legs (parent trigger suppressed via
--     app.skip_transaction_audit inside the RPCs),
--   * guards the update RPC against managed rows (transfers, recurring,
--     investment trades, goal/debt payments, split-bill portions) whose
--     legs must stay single-account.
--
-- Ordering note: AFTER triggers on transactions fire alphabetically, so
-- trg_transaction_audit runs BEFORE trg_transactions_default_split on
-- INSERT — direct-insert snapshots therefore have no legs yet. That is
-- acceptable: the humanizer synthesizes a single leg from the parent
-- fields (account_id/amount/currency) when `splits` is missing/empty.
-- ==============================================================================
BEGIN;

-- ------------------------------------------------------------------------------
-- 1) Helper: write a transactions audit row with splits merged in.
--    SECURITY DEFINER so the SECURITY INVOKER RPCs can audit even though
--    audit_logs inserts are otherwise trigger-owned.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.write_transaction_audit_with_splits(
    p_user_id UUID,
    p_transaction_id UUID,
    p_action TEXT,
    p_old_values JSONB,
    p_new_values JSONB,
    p_old_splits JSONB,
    p_new_splits JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_old JSONB := p_old_values;
    v_new JSONB := p_new_values;
BEGIN
    IF p_old_splits IS NOT NULL THEN
        v_old := COALESCE(v_old, '{}'::jsonb) || jsonb_build_object('splits', p_old_splits);
    END IF;
    IF p_new_splits IS NOT NULL THEN
        v_new := COALESCE(v_new, '{}'::jsonb) || jsonb_build_object('splits', p_new_splits);
    END IF;

    INSERT INTO public.audit_logs (user_id, table_name, record_id, action, old_values, new_values, changed_at)
    VALUES (p_user_id, 'transactions', p_transaction_id, p_action, v_old, v_new, now());
END;
$$;

REVOKE ALL ON FUNCTION public.write_transaction_audit_with_splits(UUID, UUID, TEXT, JSONB, JSONB, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.write_transaction_audit_with_splits(UUID, UUID, TEXT, JSONB, JSONB, JSONB, JSONB) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2) Parent audit trigger: INSERT/UPDATE only; DELETE handled in (3).
--    UPDATE embeds the CURRENT legs — still the old legs at trigger time
--    (trg_transaction_audit sorts before trg_transactions_sync_splits).
--    INSERT embeds nothing: legs are not final yet (see header note).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_transaction_audit_log()
RETURNS TRIGGER AS $$
DECLARE
    v_old_splits JSONB;
BEGIN
    IF coalesce(current_setting('app.skip_transaction_audit', true), '') = '1' THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values, changed_at)
        VALUES (NEW.user_id, 'transactions', NEW.id, 'INSERT', to_jsonb(NEW), now());
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
        SELECT coalesce(jsonb_agg(
            jsonb_build_object(
                'account_id', s.account_id,
                'amount', s.amount,
                'currency', s.currency,
                'sort_order', s.sort_order,
                'account_name', a.name
            ) ORDER BY s.sort_order
        ), '[]'::jsonb)
        INTO v_old_splits
        FROM public.transaction_splits s
        LEFT JOIN public.accounts a ON a.id = s.account_id
        WHERE s.transaction_id = OLD.id;

        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, old_values, new_values, changed_at)
        VALUES (
            NEW.user_id, 'transactions', NEW.id, 'UPDATE',
            to_jsonb(OLD) || jsonb_build_object('splits', v_old_splits),
            to_jsonb(NEW),
            now()
        );
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        -- Unreachable while trg_transaction_audit is INSERT/UPDATE-only;
        -- kept so the function stays correct if the trigger is widened.
        SELECT coalesce(jsonb_agg(
            jsonb_build_object(
                'account_id', s.account_id,
                'amount', s.amount,
                'currency', s.currency,
                'sort_order', s.sort_order,
                'account_name', a.name
            ) ORDER BY s.sort_order
        ), '[]'::jsonb)
        INTO v_old_splits
        FROM public.transaction_splits s
        LEFT JOIN public.accounts a ON a.id = s.account_id
        WHERE s.transaction_id = OLD.id;

        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, old_values, changed_at)
        VALUES (
            OLD.user_id, 'transactions', OLD.id, 'DELETE',
            to_jsonb(OLD) || jsonb_build_object('splits', v_old_splits),
            now()
        );
        RETURN OLD;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_transaction_audit ON public.transactions;
CREATE TRIGGER trg_transaction_audit
    AFTER INSERT OR UPDATE ON public.transactions
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_transaction_audit_log();

-- ------------------------------------------------------------------------------
-- 3) BEFORE DELETE audit: legs still exist here (cascade children are
--    removed only after the parent row delete executes).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_transaction_audit_before_delete()
RETURNS TRIGGER AS $$
DECLARE
    v_old_splits JSONB;
BEGIN
    IF coalesce(current_setting('app.skip_transaction_audit', true), '') = '1' THEN
        RETURN OLD;
    END IF;

    SELECT coalesce(jsonb_agg(
        jsonb_build_object(
            'account_id', s.account_id,
            'amount', s.amount,
            'currency', s.currency,
            'sort_order', s.sort_order,
            'account_name', a.name
        ) ORDER BY s.sort_order
    ), '[]'::jsonb)
    INTO v_old_splits
    FROM public.transaction_splits s
    LEFT JOIN public.accounts a ON a.id = s.account_id
    WHERE s.transaction_id = OLD.id;

    INSERT INTO public.audit_logs (user_id, table_name, record_id, action, old_values, changed_at)
    VALUES (
        OLD.user_id, 'transactions', OLD.id, 'DELETE',
        to_jsonb(OLD) || jsonb_build_object('splits', v_old_splits),
        now()
    );
    RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_transaction_audit_before_delete ON public.transactions;
CREATE TRIGGER trg_transaction_audit_before_delete
    BEFORE DELETE ON public.transactions
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_transaction_audit_before_delete();

-- ------------------------------------------------------------------------------
-- 4) create_transaction_with_splits: 056 body + audit.
--    Parent trigger suppressed; ONE audit row written after legs exist.
-- ------------------------------------------------------------------------------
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
    v_new_parent JSONB;
    v_new_splits JSONB;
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
    -- Suppress the default-split leg and the parent audit trigger; the RPC
    -- writes one audit row with the final legs below.
    PERFORM set_config('app.skip_default_transaction_split', '1', true);
    PERFORM set_config('app.skip_transaction_audit', '1', true);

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

    SELECT to_jsonb(t) INTO v_new_parent
    FROM public.transactions t
    WHERE t.id = v_transaction_id;

    SELECT coalesce(jsonb_agg(
        jsonb_build_object(
            'account_id', s.account_id,
            'amount', s.amount,
            'currency', s.currency,
            'sort_order', s.sort_order,
            'account_name', a.name
        ) ORDER BY s.sort_order
    ), '[]'::jsonb)
    INTO v_new_splits
    FROM public.transaction_splits s
    LEFT JOIN public.accounts a ON a.id = s.account_id
    WHERE s.transaction_id = v_transaction_id;

    PERFORM public.write_transaction_audit_with_splits(
        p_user_id, v_transaction_id, 'INSERT', NULL, v_new_parent, NULL, v_new_splits
    );

    -- Clear the skip flags so later plain inserts in the same DB transaction
    -- still auto-create their default leg and audit row.
    PERFORM set_config('app.skip_default_transaction_split', '', true);
    PERFORM set_config('app.skip_transaction_audit', '', true);

    RETURN v_transaction_id;
END;
$$;

-- ------------------------------------------------------------------------------
-- 5) update_transaction_with_splits: 056 body + managed-row guard + audit.
--    Old parent/splits captured BEFORE the rewrite; audit row suppressed
--    when nothing actually changed (excluding updated_at).
-- ------------------------------------------------------------------------------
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
    v_old_parent JSONB;
    v_new_parent JSONB;
    v_old_splits JSONB;
    v_new_splits JSONB;
    v_description TEXT;
    v_transfer_id UUID;
    v_recurring_id UUID;
    v_stock_trade_id UUID;
    v_crypto_trade_id UUID;
    v_etf_trade_id UUID;
    v_is_managed BOOLEAN := FALSE;
    rec RECORD;
BEGIN
    IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'p_user_id must match the authenticated user' USING ERRCODE = '42501';
    END IF;
    IF p_type NOT IN ('income', 'expense') THEN
        RAISE EXCEPTION 'Invalid transaction type: %', p_type USING ERRCODE = '23514';
    END IF;

    SELECT t.transfer_id, t.recurring_id, t.stock_trade_id, t.crypto_trade_id,
           t.etf_trade_id, t.description
    INTO v_transfer_id, v_recurring_id, v_stock_trade_id, v_crypto_trade_id,
         v_etf_trade_id, v_description
    FROM public.transactions t
    WHERE t.id = p_transaction_id AND t.user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Transaction % not found for user %', p_transaction_id, p_user_id
            USING ERRCODE = '23503';
    END IF;

    -- Managed rows (system-generated counterparts) must stay single-leg:
    -- their balances/links are driven by other flows, not user splits.
    v_is_managed :=
        v_transfer_id IS NOT NULL
        OR v_recurring_id IS NOT NULL
        OR v_stock_trade_id IS NOT NULL
        OR v_crypto_trade_id IS NOT NULL
        OR v_etf_trade_id IS NOT NULL
        OR v_description LIKE '%[Ref:goal-%'
        OR v_description LIKE '%[Ref:debt-%'
        OR EXISTS (SELECT 1 FROM public.debt_payments dp WHERE dp.linked_transaction_id = p_transaction_id)
        OR EXISTS (SELECT 1 FROM public.split_bills sb WHERE sb.my_recorded_transaction_id = p_transaction_id);
    IF v_is_managed THEN
        RAISE EXCEPTION 'Transaction % is managed by another flow and cannot be split-edited', p_transaction_id
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id = p_category_id AND c.user_id = p_user_id) THEN
        RAISE EXCEPTION 'Category % does not belong to user %', p_category_id, p_user_id USING ERRCODE = '23514';
    END IF;

    SELECT to_jsonb(t) INTO v_old_parent
    FROM public.transactions t
    WHERE t.id = p_transaction_id AND t.user_id = p_user_id;

    SELECT coalesce(jsonb_agg(
        jsonb_build_object(
            'account_id', s.account_id,
            'amount', s.amount,
            'currency', s.currency,
            'sort_order', s.sort_order,
            'account_name', a.name
        ) ORDER BY s.sort_order
    ), '[]'::jsonb)
    INTO v_old_splits
    FROM public.transaction_splits s
    LEFT JOIN public.accounts a ON a.id = s.account_id
    WHERE s.transaction_id = p_transaction_id;

    PERFORM set_config('app.skip_transaction_audit', '1', true);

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

    SELECT to_jsonb(t) INTO v_new_parent
    FROM public.transactions t
    WHERE t.id = p_transaction_id AND t.user_id = p_user_id;

    SELECT coalesce(jsonb_agg(
        jsonb_build_object(
            'account_id', s.account_id,
            'amount', s.amount,
            'currency', s.currency,
            'sort_order', s.sort_order,
            'account_name', a.name
        ) ORDER BY s.sort_order
    ), '[]'::jsonb)
    INTO v_new_splits
    FROM public.transaction_splits s
    LEFT JOIN public.accounts a ON a.id = s.account_id
    WHERE s.transaction_id = p_transaction_id;

    IF (v_old_parent - 'updated_at') IS DISTINCT FROM (v_new_parent - 'updated_at')
       OR v_old_splits IS DISTINCT FROM v_new_splits THEN
        PERFORM public.write_transaction_audit_with_splits(
            p_user_id, p_transaction_id, 'UPDATE',
            v_old_parent, v_new_parent, v_old_splits, v_new_splits
        );
    END IF;

    PERFORM set_config('app.skip_default_transaction_split', '', true);
    PERFORM set_config('app.skip_transaction_audit', '', true);

    RETURN p_transaction_id;
END;
$$;

-- Re-assert execute grants (CREATE OR REPLACE keeps them, but be explicit).
REVOKE ALL ON FUNCTION public.create_transaction_with_splits(UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT[], JSONB, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_transaction_with_splits(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT[], JSONB, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_transaction_with_splits(UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT[], JSONB, TIMESTAMPTZ, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_transaction_with_splits(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT[], JSONB, TIMESTAMPTZ, JSONB) TO authenticated, service_role;

COMMIT;
