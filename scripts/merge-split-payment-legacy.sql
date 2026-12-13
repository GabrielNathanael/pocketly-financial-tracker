-- ==============================================================================
-- merge-split-payment-legacy.sql
-- One-off data cleanup for the owner's manually recorded split payments.
--
-- Run ONLY after supabase/migrations/056_transaction_splits.sql has been
-- applied AND the separate backfill query has given every legacy transaction
-- its single leg, in the Supabase SQL editor (whole file, one execution).
-- Everything runs in a single transaction: either all five pairs merge or
-- none do.
--
-- Each pair below was recorded as two ordinary transactions (one per paying
-- account) with a cross-reference memo in the description. This script keeps
-- the first leg's row as the surviving transaction, retotals it, rewrites its
-- single backfilled leg to the first amount, and moves the second row's leg
-- onto it. Because the split balance trigger reverses/applies effects inside
-- the same transaction, every account balance is unchanged when it commits:
-- only the grouping changes (10 rows -> 5 transactions, so each pair renders
-- as ONE transaction card with two payment legs).
--
-- Safety: a pair only merges when both rows match the expected date, account,
-- amount, category, type, and currency exactly, and neither row carries items
-- or different tags. Any mismatch raises and rolls back everything.
-- v_user_id is already filled in below; just run the whole file as-is.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
    v_user_id UUID := '41d6a55e-7f65-4593-9a71-cf583236bad4';
    spec RECORD;
    keeper RECORD;
    other RECORD;
    v_total NUMERIC;
BEGIN
    FOR spec IN
        SELECT *
        FROM (VALUES
            -- tx_date, clean description, keeper account, keeper amount, other account, other amount
            (DATE '2026-06-04', 'Warung Hokky',        'Seabank',      10000, 'Cash',          2000),
            (DATE '2026-06-20', 'buku jurnal',         'Seabank',      40039, 'Tiktok Saldo', 22761),
            (DATE '2026-07-19', 'bensin',              'Seabank',      20000, 'Cash',         20000),
            (DATE '2026-08-16', 'persembahan',         'Krom',         10000, 'Cash',         10000),
            (DATE '2026-12-05', 'Intoface acne spot',  'Tiktok Saldo', 12900, 'Krom',         46900)
        ) AS s(tx_date, clean_desc, keeper_account, keeper_amount, other_account, other_amount)
    LOOP
        SELECT t.*
        INTO keeper
        FROM public.transactions t
        JOIN public.accounts a ON a.id = t.account_id
        WHERE t.user_id = v_user_id
          AND t.transaction_date::date = spec.tx_date
          AND a.name = spec.keeper_account
          AND t.amount = spec.keeper_amount
        FOR UPDATE OF t;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Keeper row not found for % on %', spec.clean_desc, spec.tx_date;
        END IF;

        SELECT t.*
        INTO other
        FROM public.transactions t
        JOIN public.accounts a ON a.id = t.account_id
        WHERE t.user_id = v_user_id
          AND t.transaction_date::date = spec.tx_date
          AND a.name = spec.other_account
          AND t.amount = spec.other_amount
        FOR UPDATE OF t;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Other leg row not found for % on %', spec.clean_desc, spec.tx_date;
        END IF;

        IF keeper.category_id IS DISTINCT FROM other.category_id
           OR keeper.type IS DISTINCT FROM other.type
           OR keeper.currency IS DISTINCT FROM other.currency
           OR keeper.type <> 'expense'
           OR keeper.items IS NOT NULL
           OR other.items IS NOT NULL
           OR keeper.tags IS DISTINCT FROM other.tags THEN
            RAISE EXCEPTION 'Pair for % on % does not match the expected merge shape; aborting',
                spec.clean_desc, spec.tx_date;
        END IF;

        v_total := keeper.amount + other.amount;

        -- Remove the other row first (its leg is refunded by trigger), then
        -- retotal the keeper (split sync trigger moves its sole leg to the
        -- total), shrink that leg back to the keeper amount, and finally
        -- attach the other account's leg to the keeper.
        DELETE FROM public.transactions WHERE id = other.id;

        UPDATE public.transactions
        SET amount = v_total,
            description = spec.clean_desc,
            updated_at = now()
        WHERE id = keeper.id;

        UPDATE public.transaction_splits
        SET amount = spec.keeper_amount
        WHERE transaction_id = keeper.id
          AND account_id = keeper.account_id;

        INSERT INTO public.transaction_splits (
            transaction_id, user_id, account_id, amount, currency,
            exchange_rate_used, transaction_type, sort_order
        )
        VALUES (
            keeper.id, v_user_id, other.account_id, spec.other_amount,
            keeper.currency, 1, keeper.type, 1
        );
    END LOOP;
END $$;

COMMIT;
