-- 075: Pocky debt / debt-payment delete undo (exact snapshot restore)
--
-- The debt domain derives `debts.remaining_amount`/`status`/`written_off_amount`
-- and the installments' paid_* columns from `debt_payment_allocations`
-- (`recomputeDebt` in src/actions/debts.ts is the source of truth after every
-- payment change). Replaying a debt or payment delete through the normal
-- actions can therefore never guarantee the same numbers again, and the
-- authenticated user cannot safely re-insert those derived rows through
-- PostgREST (RLS would allow it, but a partial replay would corrupt the
-- contract). Pocky captures an exact snapshot BEFORE deleting; Undo restores it
-- through this SECURITY DEFINER function.
--
-- The function restores the exact rows: original ids, installment paid/written-
-- off columns, payment metadata, allocations and the debt's derived columns.
-- It does NOT move account balances: the linked ledger transactions are
-- re-created separately through `createTransaction` (new ids) and their new
-- ids are passed in p_linked_transactions (old transaction id -> new id); the
-- restored payments are pointed at them. Every restored parent row is checked
-- against auth.uid(), and the final derived state is recomputed and compared
-- with the snapshot before the function returns.
--
-- Idempotency: when the parent row already exists the call is a retry. It is
-- accepted only when every parent column equals the snapshot and the children
-- still add up (counts + the same derived sums); the function then reports
-- "already_restored" instead of inserting anything. Anything else is a
-- POCKY_RESTORE_CONFLICT.
--
-- Failure modes are stable message codes:
--   POCKY_RESTORE_UNAUTHORIZED     (42501) caller is anonymous / not the owner
--   POCKY_RESTORE_INVALID_KIND     (PC002) p_kind is not a whitelisted kind
--   POCKY_RESTORE_INVALID_SNAPSHOT (PC002) malformed JSON shape / over a cap
--   POCKY_RESTORE_INVALID_FIELD    (PC002) a field has the wrong type or range
--   POCKY_RESTORE_CONFLICT         (PC003) the row exists with different values
--   POCKY_RESTORE_DEBT_MISSING     (PC004) the target debt no longer exists
--   POCKY_RESTORE_LINK_MISSING     (PC004) a payment link has no new transaction
--   POCKY_RESTORE_LINK_INVALID     (PC004) the linked transaction is not owned
--   POCKY_RESTORE_VERIFY_FAILED    (PC005) the restored sums disagree with the
--                                         snapshot's derived columns
--
-- REVOKE/GRANT: executable only by authenticated users. No dynamic SQL, no
-- table name or column name ever comes from the input.

CREATE OR REPLACE FUNCTION public.restore_pocky_debt_snapshot(
    p_kind TEXT,
    p_snapshot JSONB,
    p_linked_transactions JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user UUID := auth.uid();
    v_kind TEXT := btrim(coalesce(p_kind, ''));
    v_debt JSONB;
    v_payment JSONB;
    v_derived JSONB;
    v_item JSONB;
    v_debt_id UUID;
    v_payment_id UUID;
    v_installment_id UUID;
    v_old_link UUID;
    v_new_link UUID;
    v_row public.debts%ROWTYPE;
    v_pay public.debt_payments%ROWTYPE;
    v_already BOOLEAN := FALSE;
    v_count INT;
    v_bad INT;
    v_initial NUMERIC;
    v_stored_remaining NUMERIC;
    v_stored_written NUMERIC;
    v_stored_status TEXT;
    v_alloc_p NUMERIC;
    v_alloc_i NUMERIC;
    v_alloc_f NUMERIC;
    v_written_p NUMERIC;
    v_written_i NUMERIC;
    v_written_f NUMERIC;
    v_rem_i NUMERIC;
    v_rem_f NUMERIC;
    v_expected NUMERIC;
    v_expected_status TEXT;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;
    IF v_kind NOT IN ('debtDelete', 'debtPaymentDelete') THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_KIND' USING ERRCODE = 'PC002';
    END IF;
    IF p_linked_transactions IS NULL OR jsonb_typeof(p_linked_transactions) <> 'object' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;

    -- ------------------------------------------------------------------
    -- Debt delete: restore the debt, its schedule, payments, allocations
    -- ------------------------------------------------------------------
    IF v_kind = 'debtDelete' THEN
        v_debt := p_snapshot->'debt';
        IF v_debt IS NULL OR jsonb_typeof(v_debt) <> 'object' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;
        IF jsonb_typeof(p_snapshot->'installments') IS DISTINCT FROM 'array'
            OR jsonb_typeof(p_snapshot->'payments') IS DISTINCT FROM 'array'
            OR jsonb_typeof(p_snapshot->'allocations') IS DISTINCT FROM 'array'
            OR jsonb_typeof(p_snapshot->'transactions') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;
        -- Same caps as DEBT_SNAPSHOT_MAX_* in entity-snapshots.ts.
        IF jsonb_array_length(p_snapshot->'installments') < 1
            OR jsonb_array_length(p_snapshot->'installments') > 600
            OR jsonb_array_length(p_snapshot->'payments') > 500
            OR jsonb_array_length(p_snapshot->'allocations') > 2000
            OR jsonb_array_length(p_snapshot->'transactions') > 500 THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;

        v_debt_id := (v_debt->>'id')::uuid;
        IF v_debt_id IS NULL THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
        END IF;

        SELECT * INTO v_row FROM public.debts WHERE id = v_debt_id;
        IF FOUND THEN
            -- Ownership first: another user's row is never a "conflict".
            IF v_row.user_id IS DISTINCT FROM v_user THEN
                RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
            END IF;
            IF v_row.type IS DISTINCT FROM (v_debt->>'type')
                OR v_row.counterparty_name IS DISTINCT FROM (v_debt->>'counterpartyName')
                OR v_row.initial_amount IS DISTINCT FROM (v_debt->>'initialAmount')::numeric
                OR v_row.remaining_amount IS DISTINCT FROM (v_debt->>'remainingAmount')::numeric
                OR v_row.currency IS DISTINCT FROM (v_debt->>'currency')
                OR v_row.status IS DISTINCT FROM (v_debt->>'status')
                OR v_row.due_date IS DISTINCT FROM (v_debt->>'dueDate')::date
                OR v_row.notes IS DISTINCT FROM (v_debt->>'notes')
                OR v_row.created_at IS DISTINCT FROM (v_debt->>'createdAt')::timestamptz
                OR v_row.start_date IS DISTINCT FROM (v_debt->>'startDate')::date
                OR v_row.interest_rate_percent IS DISTINCT FROM (v_debt->>'interestRatePercent')::numeric
                OR v_row.upfront_fee_amount IS DISTINCT FROM (v_debt->>'upfrontFeeAmount')::numeric
                OR v_row.written_off_amount IS DISTINCT FROM (v_debt->>'writtenOffAmount')::numeric
                OR v_row.schedule_frequency IS DISTINCT FROM (v_debt->>'scheduleFrequency')
                OR v_row.schedule_interval_count IS DISTINCT FROM (v_debt->>'scheduleIntervalCount')::int
                OR v_row.schedule_interval_unit IS DISTINCT FROM (v_debt->>'scheduleIntervalUnit')
                OR v_row.planned_payment_amount IS DISTINCT FROM (v_debt->>'plannedPaymentAmount')::numeric
            THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            -- Children must exist exactly as snapshotted (counts + derived
            -- sums below); an extra or missing child is a conflict.
            SELECT count(*) INTO v_count FROM public.debt_installments WHERE debt_id = v_debt_id;
            IF v_count <> jsonb_array_length(p_snapshot->'installments') THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            SELECT count(*) INTO v_count FROM public.debt_payments WHERE debt_id = v_debt_id;
            IF v_count <> jsonb_array_length(p_snapshot->'payments') THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            SELECT count(*) INTO v_count FROM public.debt_payment_allocations WHERE debt_id = v_debt_id;
            IF v_count <> jsonb_array_length(p_snapshot->'allocations') THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            -- Every restored payment link still points at an owned ledger row.
            FOR v_old_link IN
                SELECT linked_transaction_id
                FROM public.debt_payments
                WHERE debt_id = v_debt_id AND linked_transaction_id IS NOT NULL
            LOOP
                IF NOT EXISTS (
                    SELECT 1 FROM public.transactions t
                    WHERE t.id = v_old_link AND t.user_id = v_user
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_LINK_INVALID' USING ERRCODE = 'PC004';
                END IF;
            END LOOP;
            v_already := TRUE;
        ELSE
            INSERT INTO public.debts (
                id, user_id, type, counterparty_name, initial_amount,
                remaining_amount, currency, status, due_date, notes, created_at,
                start_date, interest_rate_percent, upfront_fee_amount,
                written_off_amount, schedule_frequency, schedule_interval_count,
                schedule_interval_unit, planned_payment_amount
            ) VALUES (
                v_debt_id, v_user, v_debt->>'type', v_debt->>'counterpartyName',
                (v_debt->>'initialAmount')::numeric,
                (v_debt->>'remainingAmount')::numeric,
                v_debt->>'currency', v_debt->>'status',
                (v_debt->>'dueDate')::date, v_debt->>'notes',
                (v_debt->>'createdAt')::timestamptz,
                (v_debt->>'startDate')::date,
                (v_debt->>'interestRatePercent')::numeric,
                (v_debt->>'upfrontFeeAmount')::numeric,
                (v_debt->>'writtenOffAmount')::numeric,
                v_debt->>'scheduleFrequency',
                (v_debt->>'scheduleIntervalCount')::int,
                v_debt->>'scheduleIntervalUnit',
                (v_debt->>'plannedPaymentAmount')::numeric
            );

            FOR v_item IN SELECT value FROM jsonb_array_elements(p_snapshot->'installments')
            LOOP
                IF jsonb_typeof(v_item) <> 'object' THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
                END IF;
                INSERT INTO public.debt_installments (
                    id, debt_id, user_id, sequence, due_date, principal_amount,
                    interest_amount, fee_amount, paid_principal_amount,
                    paid_interest_amount, paid_fee_amount,
                    written_off_principal_amount, written_off_interest_amount,
                    written_off_fee_amount, currency, created_at, updated_at
                ) VALUES (
                    (v_item->>'id')::uuid, v_debt_id, v_user,
                    (v_item->>'sequence')::int, (v_item->>'dueDate')::date,
                    (v_item->>'principalAmount')::numeric,
                    (v_item->>'interestAmount')::numeric,
                    (v_item->>'feeAmount')::numeric,
                    (v_item->>'paidPrincipalAmount')::numeric,
                    (v_item->>'paidInterestAmount')::numeric,
                    (v_item->>'paidFeeAmount')::numeric,
                    (v_item->>'writtenOffPrincipalAmount')::numeric,
                    (v_item->>'writtenOffInterestAmount')::numeric,
                    (v_item->>'writtenOffFeeAmount')::numeric,
                    v_item->>'currency',
                    (v_item->>'createdAt')::timestamptz,
                    (v_item->>'updatedAt')::timestamptz
                );
            END LOOP;

            FOR v_item IN SELECT value FROM jsonb_array_elements(p_snapshot->'payments')
            LOOP
                IF jsonb_typeof(v_item) <> 'object' THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
                END IF;
                v_old_link := (v_item->>'linkedTransactionId')::uuid;
                IF v_old_link IS NULL THEN
                    v_new_link := NULL;
                ELSE
                    IF p_linked_transactions->>v_old_link::text IS NULL THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_LINK_MISSING' USING ERRCODE = 'PC004';
                    END IF;
                    v_new_link := (p_linked_transactions->>v_old_link::text)::uuid;
                    IF NOT EXISTS (
                        SELECT 1 FROM public.transactions t
                        WHERE t.id = v_new_link AND t.user_id = v_user
                    ) THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_LINK_INVALID' USING ERRCODE = 'PC004';
                    END IF;
                END IF;
                INSERT INTO public.debt_payments (
                    id, debt_id, amount, payment_date, linked_transaction_id,
                    created_at, currency, amount_base, exchange_rate_used,
                    exchange_rate_as_of
                ) VALUES (
                    (v_item->>'id')::uuid, v_debt_id,
                    (v_item->>'amount')::numeric,
                    (v_item->>'paymentDate')::date, v_new_link,
                    (v_item->>'createdAt')::timestamptz,
                    nullif(btrim(v_item->>'currency'), '')::char(3),
                    (v_item->>'amountBase')::numeric,
                    (v_item->>'exchangeRateUsed')::numeric,
                    (v_item->>'exchangeRateAsOf')::timestamptz
                );
            END LOOP;

            FOR v_item IN SELECT value FROM jsonb_array_elements(p_snapshot->'allocations')
            LOOP
                IF jsonb_typeof(v_item) <> 'object' THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
                END IF;
                -- Both references must belong to the restored debt: a
                -- tampered id could otherwise point at another user's row.
                IF NOT EXISTS (
                    SELECT 1 FROM public.debt_payments dp
                    WHERE dp.id = (v_item->>'paymentId')::uuid AND dp.debt_id = v_debt_id
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                IF NOT EXISTS (
                    SELECT 1 FROM public.debt_installments di
                    WHERE di.id = (v_item->>'installmentId')::uuid AND di.debt_id = v_debt_id
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                INSERT INTO public.debt_payment_allocations (
                    id, payment_id, installment_id, debt_id, user_id,
                    principal_amount, interest_amount, fee_amount, created_at
                ) VALUES (
                    (v_item->>'id')::uuid, (v_item->>'paymentId')::uuid,
                    (v_item->>'installmentId')::uuid, v_debt_id, v_user,
                    (v_item->>'principalAmount')::numeric,
                    (v_item->>'interestAmount')::numeric,
                    (v_item->>'feeAmount')::numeric,
                    (v_item->>'createdAt')::timestamptz
                );
            END LOOP;
        END IF;

        v_stored_remaining := (v_debt->>'remainingAmount')::numeric;
        v_stored_written := (v_debt->>'writtenOffAmount')::numeric;
        v_stored_status := v_debt->>'status';
    ELSE
        -- --------------------------------------------------------------
        -- Debt payment delete: restore one payment + its allocations
        -- --------------------------------------------------------------
        v_payment := p_snapshot->'payment';
        v_derived := p_snapshot->'debt';
        IF v_payment IS NULL OR jsonb_typeof(v_payment) <> 'object'
            OR v_derived IS NULL OR jsonb_typeof(v_derived) <> 'object' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;
        IF jsonb_typeof(p_snapshot->'allocations') IS DISTINCT FROM 'array'
            OR jsonb_typeof(p_snapshot->'installments') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;
        IF jsonb_array_length(p_snapshot->'allocations') > 2000
            OR jsonb_array_length(p_snapshot->'installments') > 600 THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;

        v_debt_id := (p_snapshot->>'debtId')::uuid;
        v_payment_id := (v_payment->>'id')::uuid;
        IF v_debt_id IS NULL OR v_payment_id IS NULL THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
        END IF;

        SELECT * INTO v_row FROM public.debts WHERE id = v_debt_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'POCKY_RESTORE_DEBT_MISSING' USING ERRCODE = 'PC004';
        END IF;
        IF v_row.user_id IS DISTINCT FROM v_user THEN
            RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
        END IF;

        v_old_link := (v_payment->>'linkedTransactionId')::uuid;
        IF v_old_link IS NOT NULL THEN
            IF p_linked_transactions->>v_old_link::text IS NULL THEN
                RAISE EXCEPTION 'POCKY_RESTORE_LINK_MISSING' USING ERRCODE = 'PC004';
            END IF;
            v_new_link := (p_linked_transactions->>v_old_link::text)::uuid;
            IF NOT EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = v_new_link AND t.user_id = v_user
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_LINK_INVALID' USING ERRCODE = 'PC004';
            END IF;
        END IF;

        SELECT * INTO v_pay FROM public.debt_payments WHERE id = v_payment_id;
        IF FOUND THEN
            IF v_pay.debt_id IS DISTINCT FROM v_debt_id THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            IF v_pay.amount IS DISTINCT FROM (v_payment->>'amount')::numeric
                OR v_pay.payment_date IS DISTINCT FROM (v_payment->>'paymentDate')::date
                OR v_pay.created_at IS DISTINCT FROM (v_payment->>'createdAt')::timestamptz
                OR v_pay.currency IS DISTINCT FROM nullif(btrim(v_payment->>'currency'), '')::char(3)
                OR v_pay.amount_base IS DISTINCT FROM (v_payment->>'amountBase')::numeric
                OR v_pay.exchange_rate_used IS DISTINCT FROM (v_payment->>'exchangeRateUsed')::numeric
                OR v_pay.exchange_rate_as_of IS DISTINCT FROM (v_payment->>'exchangeRateAsOf')::timestamptz
            THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            IF v_old_link IS NOT NULL THEN
                IF v_pay.linked_transaction_id IS NULL THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                IF v_new_link IS NOT NULL
                    AND v_pay.linked_transaction_id IS DISTINCT FROM v_new_link THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                IF NOT EXISTS (
                    SELECT 1 FROM public.transactions t
                    WHERE t.id = v_pay.linked_transaction_id AND t.user_id = v_user
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_LINK_INVALID' USING ERRCODE = 'PC004';
                END IF;
            ELSIF v_pay.linked_transaction_id IS NOT NULL THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            SELECT count(*) INTO v_count
            FROM public.debt_payment_allocations WHERE payment_id = v_payment_id;
            IF v_count <> jsonb_array_length(p_snapshot->'allocations') THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            IF v_row.remaining_amount IS DISTINCT FROM (v_derived->>'remainingAmount')::numeric
                OR v_row.written_off_amount IS DISTINCT FROM (v_derived->>'writtenOffAmount')::numeric
                OR v_row.status IS DISTINCT FROM (v_derived->>'status')
                OR v_row.due_date IS DISTINCT FROM (v_derived->>'dueDate')::date
            THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            v_already := TRUE;
        ELSE
            INSERT INTO public.debt_payments (
                id, debt_id, amount, payment_date, linked_transaction_id,
                created_at, currency, amount_base, exchange_rate_used,
                exchange_rate_as_of
            ) VALUES (
                v_payment_id, v_debt_id, (v_payment->>'amount')::numeric,
                (v_payment->>'paymentDate')::date, v_new_link,
                (v_payment->>'createdAt')::timestamptz,
                nullif(btrim(v_payment->>'currency'), '')::char(3),
                (v_payment->>'amountBase')::numeric,
                (v_payment->>'exchangeRateUsed')::numeric,
                (v_payment->>'exchangeRateAsOf')::timestamptz
            );

            FOR v_item IN SELECT value FROM jsonb_array_elements(p_snapshot->'allocations')
            LOOP
                IF jsonb_typeof(v_item) <> 'object' THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
                END IF;
                IF (v_item->>'paymentId')::uuid IS DISTINCT FROM v_payment_id THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                v_installment_id := (v_item->>'installmentId')::uuid;
                IF NOT EXISTS (
                    SELECT 1 FROM public.debt_installments di
                    WHERE di.id = v_installment_id AND di.debt_id = v_debt_id
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                INSERT INTO public.debt_payment_allocations (
                    id, payment_id, installment_id, debt_id, user_id,
                    principal_amount, interest_amount, fee_amount, created_at
                ) VALUES (
                    (v_item->>'id')::uuid, v_payment_id, v_installment_id,
                    v_debt_id, v_user,
                    (v_item->>'principalAmount')::numeric,
                    (v_item->>'interestAmount')::numeric,
                    (v_item->>'feeAmount')::numeric,
                    (v_item->>'createdAt')::timestamptz
                );
            END LOOP;

            -- The paid columns the payment delete reset, back to their
            -- captured values (the derived sums below prove them).
            FOR v_item IN SELECT value FROM jsonb_array_elements(p_snapshot->'installments')
            LOOP
                IF jsonb_typeof(v_item) <> 'object' THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
                END IF;
                v_installment_id := (v_item->>'id')::uuid;
                IF NOT EXISTS (
                    SELECT 1 FROM public.debt_installments di
                    WHERE di.id = v_installment_id AND di.debt_id = v_debt_id
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                UPDATE public.debt_installments
                SET paid_principal_amount = (v_item->>'paidPrincipalAmount')::numeric,
                    paid_interest_amount = (v_item->>'paidInterestAmount')::numeric,
                    paid_fee_amount = (v_item->>'paidFeeAmount')::numeric,
                    updated_at = now()
                WHERE id = v_installment_id AND debt_id = v_debt_id;
            END LOOP;

            -- recomputeDebt's derived columns, back to their captured values.
            UPDATE public.debts
            SET remaining_amount = (v_derived->>'remainingAmount')::numeric,
                written_off_amount = (v_derived->>'writtenOffAmount')::numeric,
                status = v_derived->>'status',
                due_date = (v_derived->>'dueDate')::date
            WHERE id = v_debt_id AND user_id = v_user;
        END IF;

        v_stored_remaining := (v_derived->>'remainingAmount')::numeric;
        v_stored_written := (v_derived->>'writtenOffAmount')::numeric;
        v_stored_status := v_derived->>'status';
    END IF;

    -- ------------------------------------------------------------------
    -- Verification: the same formula recomputeDebt applies must land on
    -- the snapshot's derived columns.
    -- ------------------------------------------------------------------
    -- Every installment's paid_* column is exactly its allocation sums.
    SELECT count(*) INTO v_bad
    FROM public.debt_installments i
    LEFT JOIN (
        SELECT installment_id,
               sum(principal_amount) AS p,
               sum(interest_amount) AS i,
               sum(fee_amount) AS f
        FROM public.debt_payment_allocations
        WHERE debt_id = v_debt_id
        GROUP BY installment_id
    ) a ON a.installment_id = i.id
    WHERE i.debt_id = v_debt_id
      AND (abs(i.paid_principal_amount - coalesce(a.p, 0)) > 0.005
        OR abs(i.paid_interest_amount - coalesce(a.i, 0)) > 0.005
        OR abs(i.paid_fee_amount - coalesce(a.f, 0)) > 0.005);
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
    END IF;

    SELECT initial_amount INTO v_initial FROM public.debts WHERE id = v_debt_id;
    SELECT coalesce(sum(principal_amount), 0),
           coalesce(sum(interest_amount), 0),
           coalesce(sum(fee_amount), 0)
      INTO v_alloc_p, v_alloc_i, v_alloc_f
      FROM public.debt_payment_allocations
      WHERE debt_id = v_debt_id;
    SELECT coalesce(sum(written_off_principal_amount), 0),
           coalesce(sum(written_off_interest_amount), 0),
           coalesce(sum(written_off_fee_amount), 0)
      INTO v_written_p, v_written_i, v_written_f
      FROM public.debt_installments
      WHERE debt_id = v_debt_id;
    SELECT coalesce(sum(greatest(0, i.interest_amount - coalesce(a.i, 0) - i.written_off_interest_amount)), 0),
           coalesce(sum(greatest(0, i.fee_amount - coalesce(a.f, 0) - i.written_off_fee_amount)), 0)
      INTO v_rem_i, v_rem_f
      FROM public.debt_installments i
      LEFT JOIN (
          SELECT installment_id, sum(interest_amount) AS i, sum(fee_amount) AS f
          FROM public.debt_payment_allocations
          WHERE debt_id = v_debt_id
          GROUP BY installment_id
      ) a ON a.installment_id = i.id
      WHERE i.debt_id = v_debt_id;

    v_expected := greatest(0, v_initial - v_alloc_p - v_written_p);
    IF abs(v_expected - v_stored_remaining) > 0.005 THEN
        RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
    END IF;
    IF abs(v_written_p - v_stored_written) > 0.005 THEN
        RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
    END IF;
    IF v_stored_status IS DISTINCT FROM 'cancelled' THEN
        IF v_expected <= 0.005 AND v_rem_i <= 0.005 AND v_rem_f <= 0.005 THEN
            v_expected_status := CASE
                WHEN (v_written_p + v_written_i + v_written_f) > 0.005 THEN 'written_off'
                ELSE 'paid'
            END;
        ELSE
            v_expected_status := 'active';
        END IF;
        IF v_stored_status IS DISTINCT FROM v_expected_status THEN
            RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'status', CASE WHEN v_already THEN 'already_restored' ELSE 'restored' END,
        'kind', v_kind,
        'id', v_debt_id
    );
EXCEPTION
    -- A cast or constraint failure means the snapshot payload was malformed
    -- (the function's own codes are outside classes 22/23 and pass through).
    WHEN data_exception OR integrity_constraint_violation THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
END;
$$;

REVOKE ALL ON FUNCTION public.restore_pocky_debt_snapshot(TEXT, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_pocky_debt_snapshot(TEXT, JSONB, JSONB) TO authenticated;

COMMENT ON FUNCTION public.restore_pocky_debt_snapshot(TEXT, JSONB, JSONB) IS
    'Restores the exact pre-delete debt or debt-payment snapshot captured by Pocky (migration 075). Linked ledger transactions are re-created by the app and passed as old id -> new id; the function re-verifies the derived debt columns before returning.';
