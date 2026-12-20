-- 076: Pocky stock/crypto/ETF SELL delete undo (exact snapshot restore)
--
-- Deleting a sell re-derives the holding from the remaining trade history
-- (syncStockHolding / syncCryptoHolding / syncEtfHolding recompute cost basis and
-- realized P&L, and may delete or re-create the holding row) and manually
-- reverses the cash movement on the investment account. Replaying the delete
-- through the normal sell action can therefore never guarantee the same
-- numbers. Pocky captures an exact snapshot BEFORE deleting; Undo re-creates
-- the linked fee expense through `createTransaction` (new id) and then calls
-- this SECURITY DEFINER function with that new id.
--
-- The function restores the trade row and the holding row with their ORIGINAL
-- ids, re-links the re-created fee transaction to the trade and puts the cash
-- account balance back to its captured value. The balance write is a
-- compare-and-set: it only applies when the account still sits exactly where
-- the delete left it (captured balance - the trade's cash proceeds, with the
-- fee already re-applied by the re-created transaction). Any other account
-- activity since the delete makes Undo refuse instead of overwriting it.
--
-- Only SELL trades are restorable here: a deleted buy is already restored
-- exactly by re-creating it through the buy action, so Pocky never captures it.
--
-- Idempotency: when the trade row already exists the call is a retry. It is
-- accepted only when the trade, the holding, the fee link and the fee amount
-- all equal the snapshot; the function then reports "already_restored" and
-- moves no balance. Anything else is a POCKY_RESTORE_CONFLICT.
--
-- Failure modes are stable message codes (same scheme as migration 075):
--   POCKY_RESTORE_UNAUTHORIZED     (42501) caller is anonymous / not the owner
--   POCKY_RESTORE_INVALID_KIND     (PC002) p_kind is not a whitelisted kind
--   POCKY_RESTORE_INVALID_SNAPSHOT (PC002) malformed JSON shape / unknown key
--   POCKY_RESTORE_INVALID_FIELD    (PC002) a field has the wrong type or range
--   POCKY_RESTORE_CONFLICT         (PC003) the row or account changed since
--   POCKY_RESTORE_LINK_MISSING     (PC004) the snapshot has a fee transaction
--                                         but no re-created id was passed
--   POCKY_RESTORE_LINK_INVALID     (PC004) the fee transaction is not the
--                                         caller's / does not match the snapshot
--   POCKY_RESTORE_VERIFY_FAILED    (PC005) the restored rows disagree with the
--                                         snapshot after the restore
--
-- REVOKE/GRANT: executable only by authenticated users. No dynamic SQL, no
-- table name or column name ever comes from the input.

CREATE OR REPLACE FUNCTION public.restore_pocky_trade_snapshot(
    p_kind TEXT,
    p_snapshot JSONB,
    p_fee_transaction_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user UUID := auth.uid();
    v_kind TEXT := btrim(coalesce(p_kind, ''));
    v_trade JSONB;
    v_holding JSONB;
    v_account_json JSONB;
    v_fee JSONB;
    v_trade_id UUID;
    v_account_id UUID;
    v_holding_id UUID;
    v_symbol TEXT;
    v_cash_effect NUMERIC;
    v_balance_before NUMERIC;
    v_expected NUMERIC;
    v_account public.accounts%ROWTYPE;
    v_stock_trade public.stock_trades%ROWTYPE;
    v_crypto_trade public.crypto_trades%ROWTYPE;
    v_etf_trade public.etf_trades%ROWTYPE;
    v_stock_holding public.stock_holdings%ROWTYPE;
    v_crypto_holding public.crypto_holdings%ROWTYPE;
    v_etf_holding public.etf_holdings%ROWTYPE;
    v_trade_keys TEXT[];
    v_holding_keys TEXT[];
    v_trade_found BOOLEAN := FALSE;
    v_already BOOLEAN := FALSE;
    v_trade_matches BOOLEAN := FALSE;
    v_holding_matches BOOLEAN := FALSE;
    v_count INT;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;
    IF v_kind NOT IN ('stockTradeDelete', 'cryptoTradeDelete', 'etfTradeDelete') THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_KIND' USING ERRCODE = 'PC002';
    END IF;
    IF p_snapshot->>'module' IS DISTINCT FROM v_kind THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;

    v_trade := p_snapshot->'trade';
    -- A stored JSON null is a jsonb 'null' value, not SQL NULL: normalize it.
    v_holding := nullif(p_snapshot->'holding', 'null'::jsonb);
    v_account_json := p_snapshot->'account';
    v_fee := nullif(p_snapshot->'feeTransaction', 'null'::jsonb);
    IF v_trade IS NULL OR jsonb_typeof(v_trade) <> 'object' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;
    IF v_holding IS NOT NULL AND jsonb_typeof(v_holding) <> 'object' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;
    IF v_account_json IS NULL OR jsonb_typeof(v_account_json) <> 'object' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;
    IF v_fee IS NOT NULL AND jsonb_typeof(v_fee) <> 'object' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;

    -- Every stored key must be one of the whitelisted ones, and none may be
    -- missing: the snapshot is always written complete.
    v_trade_keys := CASE v_kind
        WHEN 'stockTradeDelete' THEN ARRAY[
            'id', 'accountId', 'holdingId', 'ticker', 'currency', 'type',
            'netAmount', 'buyCost', 'realizedPnl', 'lots', 'shares',
            'pricePerShare', 'stampDuty', 'notes', 'tradeDate', 'createdAt'
        ]
        WHEN 'cryptoTradeDelete' THEN ARRAY[
            'id', 'accountId', 'holdingId', 'symbol', 'type', 'currency',
            'quantity', 'requestedAmount', 'grossAmount', 'feeAmount',
            'feeCurrency', 'pricePerUnit', 'costBasis', 'realizedPnl', 'notes',
            'tradeDate', 'createdAt'
        ]
        ELSE ARRAY[
            'id', 'accountId', 'ticker', 'currency', 'type', 'quantity',
            'pricePerUnit', 'grossAmount', 'feeAmount', 'buyCost',
            'realizedPnl', 'notes', 'tradeDate', 'createdAt'
        ]
    END;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_trade) AS k WHERE k <> ALL (v_trade_keys)) THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;
    IF NOT (v_trade ?& v_trade_keys) THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;

    IF v_holding IS NOT NULL THEN
        v_holding_keys := CASE v_kind
            WHEN 'stockTradeDelete' THEN ARRAY[
                'id', 'accountId', 'ticker', 'currency', 'lots', 'totalShares',
                'totalCost', 'avgBuyPrice', 'notes', 'createdAt', 'updatedAt'
            ]
            WHEN 'cryptoTradeDelete' THEN ARRAY[
                'id', 'accountId', 'symbol', 'name', 'quantity', 'costBasis',
                'averageBuyPrice', 'priceCurrency', 'notes', 'createdAt',
                'updatedAt'
            ]
            ELSE ARRAY[
                'id', 'accountId', 'ticker', 'currency', 'quantity',
                'totalCost', 'avgBuyPrice', 'brokerName', 'notes', 'createdAt',
                'updatedAt'
            ]
        END;
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_holding) AS k WHERE k <> ALL (v_holding_keys)) THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;
        IF NOT (v_holding ?& v_holding_keys) THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;
    END IF;

    IF EXISTS (
        SELECT 1 FROM jsonb_object_keys(v_account_json) AS k
        WHERE k <> ALL (ARRAY['id', 'balanceBefore'])
    ) THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;
    IF NOT (v_account_json ?& ARRAY['id', 'balanceBefore']) THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
    END IF;

    -- Critical fields: the values that drive ownership and the balance math
    -- are type-checked here; every other cast is guarded by the exception
    -- handler below (a bad cast can only mean a malformed snapshot).
    IF jsonb_typeof(v_trade->'id') <> 'string'
        OR jsonb_typeof(v_trade->'type') <> 'string'
        OR jsonb_typeof(v_trade->'accountId') <> 'string' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
    END IF;
    IF v_kind = 'stockTradeDelete' THEN
        IF jsonb_typeof(v_trade->'ticker') <> 'string'
            OR jsonb_typeof(v_trade->'netAmount') <> 'number' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
        END IF;
    ELSIF v_kind = 'cryptoTradeDelete' THEN
        IF jsonb_typeof(v_trade->'symbol') <> 'string'
            OR jsonb_typeof(v_trade->'grossAmount') <> 'number' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
        END IF;
    ELSE
        IF jsonb_typeof(v_trade->'ticker') <> 'string'
            OR jsonb_typeof(v_trade->'grossAmount') <> 'number' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
        END IF;
    END IF;
    IF jsonb_typeof(v_account_json->'id') <> 'string'
        OR jsonb_typeof(v_account_json->'balanceBefore') <> 'number' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
    END IF;

    v_trade_id := (v_trade->>'id')::uuid;
    v_account_id := (v_account_json->>'id')::uuid;
    IF v_trade_id IS NULL OR v_account_id IS NULL THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
    END IF;
    IF (v_trade->>'accountId')::uuid IS DISTINCT FROM v_account_id THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
    END IF;
    -- Only a sell is restorable through this receipt (see the header).
    IF v_trade->>'type' IS DISTINCT FROM 'sell' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
    END IF;

    IF v_kind = 'stockTradeDelete' THEN
        v_cash_effect := (v_trade->>'netAmount')::numeric;
        v_symbol := upper(btrim(v_trade->>'ticker'));
    ELSIF v_kind = 'cryptoTradeDelete' THEN
        v_cash_effect := (v_trade->>'grossAmount')::numeric;
        v_symbol := upper(btrim(v_trade->>'symbol'));
    ELSE
        v_cash_effect := (v_trade->>'grossAmount')::numeric;
        v_symbol := upper(btrim(v_trade->>'ticker'));
    END IF;
    IF v_cash_effect IS NULL OR v_cash_effect <= 0 OR v_symbol = '' THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
    END IF;
    v_balance_before := (v_account_json->>'balanceBefore')::numeric;

    IF v_holding IS NOT NULL THEN
        IF jsonb_typeof(v_holding->'id') <> 'string'
            OR jsonb_typeof(v_holding->'accountId') <> 'string' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
        END IF;
        v_holding_id := (v_holding->>'id')::uuid;
        IF v_holding_id IS NULL
            OR (v_holding->>'accountId')::uuid IS DISTINCT FROM v_account_id THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
        END IF;
        IF v_kind = 'cryptoTradeDelete' THEN
            IF jsonb_typeof(v_holding->'symbol') <> 'string'
                OR upper(btrim(v_holding->>'symbol')) IS DISTINCT FROM v_symbol THEN
                RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
            END IF;
        ELSE
            IF jsonb_typeof(v_holding->'ticker') <> 'string'
                OR upper(btrim(v_holding->>'ticker')) IS DISTINCT FROM v_symbol THEN
                RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
            END IF;
        END IF;
    ELSE
        v_holding_id := NULL;
    END IF;
    -- The trade's holding link must line up with the captured holding row:
    -- a dangling or redirected reference could never be restored exactly.
    IF v_holding IS NULL THEN
        IF v_trade->>'holdingId' IS NOT NULL THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
        END IF;
    ELSIF v_trade->>'holdingId' IS NOT NULL
        AND (v_trade->>'holdingId')::uuid IS DISTINCT FROM v_holding_id THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
    END IF;

    -- The cash account is the parent every operation is scoped to. Ownership
    -- is checked before anything else can report a "conflict".
    SELECT * INTO v_account FROM public.accounts WHERE id = v_account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
    END IF;
    IF v_account.user_id IS DISTINCT FROM v_user THEN
        RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    -- The fee transaction was re-created by the app: it must exist, belong to
    -- the caller and still be the same expense the snapshot captured.
    IF v_fee IS NULL AND p_fee_transaction_id IS NOT NULL THEN
        RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
    END IF;
    IF v_fee IS NOT NULL THEN
        IF jsonb_typeof(v_fee->'type') <> 'string'
            OR jsonb_typeof(v_fee->'accountId') <> 'string'
            OR jsonb_typeof(v_fee->'amount') <> 'number' THEN
            RAISE EXCEPTION 'POCKY_RESTORE_INVALID_SNAPSHOT' USING ERRCODE = 'PC002';
        END IF;
        IF p_fee_transaction_id IS NULL THEN
            RAISE EXCEPTION 'POCKY_RESTORE_LINK_MISSING' USING ERRCODE = 'PC004';
        END IF;
        SELECT count(*) INTO v_count
        FROM public.transactions t
        WHERE t.id = p_fee_transaction_id
          AND t.user_id = v_user
          AND t.type = v_fee->>'type'
          AND t.account_id = (v_fee->>'accountId')::uuid
          AND abs(t.amount - (v_fee->>'amount')::numeric) <= 0.005;
        IF v_count <> 1 THEN
            RAISE EXCEPTION 'POCKY_RESTORE_LINK_INVALID' USING ERRCODE = 'PC004';
        END IF;
    END IF;

    -- ------------------------------------------------------------------
    -- Parent trade row: exists = retry, missing = restore
    -- ------------------------------------------------------------------
    IF v_kind = 'stockTradeDelete' THEN
        SELECT * INTO v_stock_trade FROM public.stock_trades WHERE id = v_trade_id;
        v_trade_found := FOUND;
        IF v_trade_found THEN
            IF v_stock_trade.user_id IS DISTINCT FROM v_user THEN
                RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
            END IF;
            v_trade_matches := (
                v_stock_trade.account_id IS NOT DISTINCT FROM v_account_id
                AND v_stock_trade.holding_id IS NOT DISTINCT FROM (v_trade->>'holdingId')::uuid
                AND v_stock_trade.ticker IS NOT DISTINCT FROM v_trade->>'ticker'
                AND v_stock_trade.currency IS NOT DISTINCT FROM v_trade->>'currency'
                AND v_stock_trade.type IS NOT DISTINCT FROM v_trade->>'type'
                AND v_stock_trade.net_amount IS NOT DISTINCT FROM (v_trade->>'netAmount')::numeric
                AND v_stock_trade.buy_cost IS NOT DISTINCT FROM (v_trade->>'buyCost')::numeric
                AND v_stock_trade.realized_pnl IS NOT DISTINCT FROM (v_trade->>'realizedPnl')::numeric
                AND v_stock_trade.lots IS NOT DISTINCT FROM (v_trade->>'lots')::numeric
                AND v_stock_trade.shares IS NOT DISTINCT FROM (v_trade->>'shares')::numeric
                AND v_stock_trade.price_per_share IS NOT DISTINCT FROM (v_trade->>'pricePerShare')::numeric
                AND v_stock_trade.stamp_duty IS NOT DISTINCT FROM (v_trade->>'stampDuty')::numeric
                AND v_stock_trade.notes IS NOT DISTINCT FROM v_trade->>'notes'
                AND v_stock_trade.trade_date IS NOT DISTINCT FROM (v_trade->>'tradeDate')::timestamptz
                AND v_stock_trade.created_at IS NOT DISTINCT FROM (v_trade->>'createdAt')::timestamptz
            );
            IF NOT v_trade_matches THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
        END IF;
    ELSIF v_kind = 'cryptoTradeDelete' THEN
        SELECT * INTO v_crypto_trade FROM public.crypto_trades WHERE id = v_trade_id;
        v_trade_found := FOUND;
        IF v_trade_found THEN
            IF v_crypto_trade.user_id IS DISTINCT FROM v_user THEN
                RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
            END IF;
            v_trade_matches := (
                v_crypto_trade.account_id IS NOT DISTINCT FROM v_account_id
                AND v_crypto_trade.holding_id IS NOT DISTINCT FROM (v_trade->>'holdingId')::uuid
                AND v_crypto_trade.symbol IS NOT DISTINCT FROM v_trade->>'symbol'
                AND v_crypto_trade.type IS NOT DISTINCT FROM v_trade->>'type'
                AND v_crypto_trade.currency IS NOT DISTINCT FROM v_trade->>'currency'
                AND v_crypto_trade.quantity IS NOT DISTINCT FROM (v_trade->>'quantity')::numeric
                AND v_crypto_trade.requested_amount IS NOT DISTINCT FROM (v_trade->>'requestedAmount')::numeric
                AND v_crypto_trade.gross_amount IS NOT DISTINCT FROM (v_trade->>'grossAmount')::numeric
                AND v_crypto_trade.fee_amount IS NOT DISTINCT FROM (v_trade->>'feeAmount')::numeric
                AND v_crypto_trade.fee_currency IS NOT DISTINCT FROM v_trade->>'feeCurrency'
                AND v_crypto_trade.price_per_unit IS NOT DISTINCT FROM (v_trade->>'pricePerUnit')::numeric
                AND v_crypto_trade.cost_basis IS NOT DISTINCT FROM (v_trade->>'costBasis')::numeric
                AND v_crypto_trade.realized_pnl IS NOT DISTINCT FROM (v_trade->>'realizedPnl')::numeric
                AND v_crypto_trade.notes IS NOT DISTINCT FROM v_trade->>'notes'
                AND v_crypto_trade.trade_date IS NOT DISTINCT FROM (v_trade->>'tradeDate')::timestamptz
                AND v_crypto_trade.created_at IS NOT DISTINCT FROM (v_trade->>'createdAt')::timestamptz
            );
            IF NOT v_trade_matches THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
        END IF;
    ELSE
        SELECT * INTO v_etf_trade FROM public.etf_trades WHERE id = v_trade_id;
        v_trade_found := FOUND;
        IF v_trade_found THEN
            IF v_etf_trade.user_id IS DISTINCT FROM v_user THEN
                RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
            END IF;
            v_trade_matches := (
                v_etf_trade.account_id IS NOT DISTINCT FROM v_account_id
                AND v_etf_trade.ticker IS NOT DISTINCT FROM v_trade->>'ticker'
                AND v_etf_trade.currency IS NOT DISTINCT FROM v_trade->>'currency'
                AND v_etf_trade.type IS NOT DISTINCT FROM v_trade->>'type'
                AND v_etf_trade.quantity IS NOT DISTINCT FROM (v_trade->>'quantity')::numeric
                AND v_etf_trade.price_per_unit IS NOT DISTINCT FROM (v_trade->>'pricePerUnit')::numeric
                AND v_etf_trade.gross_amount IS NOT DISTINCT FROM (v_trade->>'grossAmount')::numeric
                AND v_etf_trade.fee_amount IS NOT DISTINCT FROM (v_trade->>'feeAmount')::numeric
                AND v_etf_trade.buy_cost IS NOT DISTINCT FROM (v_trade->>'buyCost')::numeric
                AND v_etf_trade.realized_pnl IS NOT DISTINCT FROM (v_trade->>'realizedPnl')::numeric
                AND v_etf_trade.notes IS NOT DISTINCT FROM v_trade->>'notes'
                AND v_etf_trade.trade_date IS NOT DISTINCT FROM (v_trade->>'tradeDate')::timestamptz
                AND v_etf_trade.created_at IS NOT DISTINCT FROM (v_trade->>'createdAt')::timestamptz
            );
            IF NOT v_trade_matches THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
        END IF;
    END IF;

    IF v_trade_found THEN
        v_already := TRUE;

        -- The holding must already be exactly what the snapshot captured.
        IF v_kind = 'stockTradeDelete' THEN
            IF v_holding IS NULL THEN
                IF EXISTS (
                    SELECT 1 FROM public.stock_holdings h
                    WHERE h.user_id = v_user AND h.account_id = v_account_id
                      AND upper(h.ticker) = v_symbol
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            ELSE
                SELECT * INTO v_stock_holding FROM public.stock_holdings WHERE id = v_holding_id;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                IF v_stock_holding.user_id IS DISTINCT FROM v_user THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
                END IF;
                v_holding_matches := (
                    v_stock_holding.account_id IS NOT DISTINCT FROM v_account_id
                    AND v_stock_holding.ticker IS NOT DISTINCT FROM v_holding->>'ticker'
                    AND v_stock_holding.currency IS NOT DISTINCT FROM v_holding->>'currency'
                    AND v_stock_holding.lots IS NOT DISTINCT FROM (v_holding->>'lots')::numeric
                    AND v_stock_holding.total_shares IS NOT DISTINCT FROM (v_holding->>'totalShares')::numeric
                    AND v_stock_holding.total_cost IS NOT DISTINCT FROM (v_holding->>'totalCost')::numeric
                    AND v_stock_holding.avg_buy_price IS NOT DISTINCT FROM (v_holding->>'avgBuyPrice')::numeric
                    AND v_stock_holding.notes IS NOT DISTINCT FROM v_holding->>'notes'
                    AND v_stock_holding.created_at IS NOT DISTINCT FROM (v_holding->>'createdAt')::timestamptz
                    AND v_stock_holding.updated_at IS NOT DISTINCT FROM (v_holding->>'updatedAt')::timestamptz
                );
                IF NOT v_holding_matches THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            END IF;
        ELSIF v_kind = 'cryptoTradeDelete' THEN
            IF v_holding IS NULL THEN
                IF EXISTS (
                    SELECT 1 FROM public.crypto_holdings h
                    WHERE h.user_id = v_user AND h.account_id = v_account_id
                      AND upper(h.symbol) = v_symbol
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            ELSE
                SELECT * INTO v_crypto_holding FROM public.crypto_holdings WHERE id = v_holding_id;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                IF v_crypto_holding.user_id IS DISTINCT FROM v_user THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
                END IF;
                v_holding_matches := (
                    v_crypto_holding.account_id IS NOT DISTINCT FROM v_account_id
                    AND v_crypto_holding.symbol IS NOT DISTINCT FROM v_holding->>'symbol'
                    AND v_crypto_holding.name IS NOT DISTINCT FROM v_holding->>'name'
                    AND v_crypto_holding.quantity IS NOT DISTINCT FROM (v_holding->>'quantity')::numeric
                    AND v_crypto_holding.cost_basis IS NOT DISTINCT FROM (v_holding->>'costBasis')::numeric
                    AND v_crypto_holding.average_buy_price IS NOT DISTINCT FROM (v_holding->>'averageBuyPrice')::numeric
                    AND v_crypto_holding.price_currency IS NOT DISTINCT FROM v_holding->>'priceCurrency'
                    AND v_crypto_holding.notes IS NOT DISTINCT FROM v_holding->>'notes'
                    AND v_crypto_holding.created_at IS NOT DISTINCT FROM (v_holding->>'createdAt')::timestamptz
                    AND v_crypto_holding.updated_at IS NOT DISTINCT FROM (v_holding->>'updatedAt')::timestamptz
                );
                IF NOT v_holding_matches THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            END IF;
        ELSE
            IF v_holding IS NULL THEN
                IF EXISTS (
                    SELECT 1 FROM public.etf_holdings h
                    WHERE h.user_id = v_user AND h.account_id = v_account_id
                      AND upper(h.ticker) = v_symbol
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            ELSE
                SELECT * INTO v_etf_holding FROM public.etf_holdings WHERE id = v_holding_id;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
                IF v_etf_holding.user_id IS DISTINCT FROM v_user THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
                END IF;
                v_holding_matches := (
                    v_etf_holding.account_id IS NOT DISTINCT FROM v_account_id
                    AND v_etf_holding.ticker IS NOT DISTINCT FROM v_holding->>'ticker'
                    AND v_etf_holding.currency IS NOT DISTINCT FROM v_holding->>'currency'
                    AND v_etf_holding.quantity IS NOT DISTINCT FROM (v_holding->>'quantity')::numeric
                    AND v_etf_holding.total_cost IS NOT DISTINCT FROM (v_holding->>'totalCost')::numeric
                    AND v_etf_holding.avg_buy_price IS NOT DISTINCT FROM (v_holding->>'avgBuyPrice')::numeric
                    AND v_etf_holding.broker_name IS NOT DISTINCT FROM v_holding->>'brokerName'
                    AND v_etf_holding.notes IS NOT DISTINCT FROM v_holding->>'notes'
                    AND v_etf_holding.created_at IS NOT DISTINCT FROM (v_holding->>'createdAt')::timestamptz
                    AND v_etf_holding.updated_at IS NOT DISTINCT FROM (v_holding->>'updatedAt')::timestamptz
                );
                IF NOT v_holding_matches THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            END IF;
        END IF;

        -- The fee link must already be restored exactly once.
        IF v_kind = 'stockTradeDelete' THEN
            SELECT count(*) INTO v_count FROM public.transactions t
            WHERE t.stock_trade_id = v_trade_id AND t.user_id = v_user;
        ELSIF v_kind = 'cryptoTradeDelete' THEN
            SELECT count(*) INTO v_count FROM public.transactions t
            WHERE t.crypto_trade_id = v_trade_id AND t.user_id = v_user;
        ELSE
            SELECT count(*) INTO v_count FROM public.transactions t
            WHERE t.etf_trade_id = v_trade_id AND t.user_id = v_user;
        END IF;
        IF v_fee IS NULL THEN
            IF v_count <> 0 THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
        ELSE
            IF v_count <> 1 THEN
                RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
            END IF;
            IF v_kind = 'stockTradeDelete' THEN
                IF NOT EXISTS (
                    SELECT 1 FROM public.transactions t
                    WHERE t.id = p_fee_transaction_id AND t.stock_trade_id = v_trade_id
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            ELSIF v_kind = 'cryptoTradeDelete' THEN
                IF NOT EXISTS (
                    SELECT 1 FROM public.transactions t
                    WHERE t.id = p_fee_transaction_id AND t.crypto_trade_id = v_trade_id
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            ELSE
                IF NOT EXISTS (
                    SELECT 1 FROM public.transactions t
                    WHERE t.id = p_fee_transaction_id AND t.etf_trade_id = v_trade_id
                ) THEN
                    RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                END IF;
            END IF;
        END IF;
    ELSE

        -- Balance first: only applies when the account still sits exactly
        -- where the delete left it (fee already re-applied by the re-created
        -- transaction). Anything else refuses instead of overwriting.
        v_expected := v_balance_before - v_cash_effect;
        UPDATE public.accounts a
        SET current_balance = v_balance_before
        WHERE a.id = v_account_id
          AND a.user_id = v_user
          AND abs(a.current_balance - v_expected) <= 0.005;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
        END IF;

        -- Holding row back to its captured state (original id).
        IF v_kind = 'stockTradeDelete' THEN
            IF v_holding IS NULL THEN
                DELETE FROM public.stock_holdings h
                WHERE h.user_id = v_user AND h.account_id = v_account_id
                  AND upper(h.ticker) = v_symbol;
            ELSE
                SELECT * INTO v_stock_holding FROM public.stock_holdings WHERE id = v_holding_id;
                IF FOUND THEN
                    IF v_stock_holding.user_id IS DISTINCT FROM v_user THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
                    END IF;
                    IF v_stock_holding.account_id IS DISTINCT FROM v_account_id
                        OR upper(v_stock_holding.ticker) IS DISTINCT FROM v_symbol THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                    END IF;
                    UPDATE public.stock_holdings SET
                        account_id = v_account_id,
                        ticker = v_holding->>'ticker',
                        currency = v_holding->>'currency',
                        lots = (v_holding->>'lots')::numeric,
                        total_shares = (v_holding->>'totalShares')::numeric,
                        total_cost = (v_holding->>'totalCost')::numeric,
                        avg_buy_price = (v_holding->>'avgBuyPrice')::numeric,
                        notes = v_holding->>'notes',
                        created_at = (v_holding->>'createdAt')::timestamptz,
                        updated_at = (v_holding->>'updatedAt')::timestamptz
                    WHERE id = v_holding_id AND user_id = v_user;
                ELSE
                    IF EXISTS (
                        SELECT 1 FROM public.stock_holdings h
                        WHERE h.user_id = v_user AND h.account_id = v_account_id
                          AND upper(h.ticker) = v_symbol
                    ) THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                    END IF;
                    INSERT INTO public.stock_holdings (
                        id, user_id, account_id, ticker, currency, lots,
                        total_shares, total_cost, avg_buy_price, notes,
                        created_at, updated_at
                    ) VALUES (
                        v_holding_id, v_user, v_account_id, v_holding->>'ticker',
                        v_holding->>'currency', (v_holding->>'lots')::numeric,
                        (v_holding->>'totalShares')::numeric,
                        (v_holding->>'totalCost')::numeric,
                        (v_holding->>'avgBuyPrice')::numeric, v_holding->>'notes',
                        (v_holding->>'createdAt')::timestamptz,
                        (v_holding->>'updatedAt')::timestamptz
                    );
                END IF;
            END IF;
        ELSIF v_kind = 'cryptoTradeDelete' THEN
            IF v_holding IS NULL THEN
                DELETE FROM public.crypto_holdings h
                WHERE h.user_id = v_user AND h.account_id = v_account_id
                  AND upper(h.symbol) = v_symbol;
            ELSE
                SELECT * INTO v_crypto_holding FROM public.crypto_holdings WHERE id = v_holding_id;
                IF FOUND THEN
                    IF v_crypto_holding.user_id IS DISTINCT FROM v_user THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
                    END IF;
                    IF v_crypto_holding.account_id IS DISTINCT FROM v_account_id
                        OR upper(v_crypto_holding.symbol) IS DISTINCT FROM v_symbol THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                    END IF;
                    UPDATE public.crypto_holdings SET
                        account_id = v_account_id,
                        symbol = v_holding->>'symbol',
                        name = v_holding->>'name',
                        quantity = (v_holding->>'quantity')::numeric,
                        cost_basis = (v_holding->>'costBasis')::numeric,
                        average_buy_price = (v_holding->>'averageBuyPrice')::numeric,
                        price_currency = v_holding->>'priceCurrency',
                        notes = v_holding->>'notes',
                        created_at = (v_holding->>'createdAt')::timestamptz,
                        updated_at = (v_holding->>'updatedAt')::timestamptz
                    WHERE id = v_holding_id AND user_id = v_user;
                ELSE
                    IF EXISTS (
                        SELECT 1 FROM public.crypto_holdings h
                        WHERE h.user_id = v_user AND h.account_id = v_account_id
                          AND upper(h.symbol) = v_symbol
                    ) THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                    END IF;
                    INSERT INTO public.crypto_holdings (
                        id, user_id, account_id, symbol, name, quantity,
                        cost_basis, average_buy_price, price_currency, notes,
                        created_at, updated_at
                    ) VALUES (
                        v_holding_id, v_user, v_account_id, v_holding->>'symbol',
                        v_holding->>'name', (v_holding->>'quantity')::numeric,
                        (v_holding->>'costBasis')::numeric,
                        (v_holding->>'averageBuyPrice')::numeric,
                        v_holding->>'priceCurrency', v_holding->>'notes',
                        (v_holding->>'createdAt')::timestamptz,
                        (v_holding->>'updatedAt')::timestamptz
                    );
                END IF;
            END IF;
        ELSE
            IF v_holding IS NULL THEN
                DELETE FROM public.etf_holdings h
                WHERE h.user_id = v_user AND h.account_id = v_account_id
                  AND upper(h.ticker) = v_symbol;
            ELSE
                SELECT * INTO v_etf_holding FROM public.etf_holdings WHERE id = v_holding_id;
                IF FOUND THEN
                    IF v_etf_holding.user_id IS DISTINCT FROM v_user THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_UNAUTHORIZED' USING ERRCODE = '42501';
                    END IF;
                    IF v_etf_holding.account_id IS DISTINCT FROM v_account_id
                        OR upper(v_etf_holding.ticker) IS DISTINCT FROM v_symbol THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                    END IF;
                    UPDATE public.etf_holdings SET
                        account_id = v_account_id,
                        ticker = v_holding->>'ticker',
                        currency = v_holding->>'currency',
                        quantity = (v_holding->>'quantity')::numeric,
                        total_cost = (v_holding->>'totalCost')::numeric,
                        avg_buy_price = (v_holding->>'avgBuyPrice')::numeric,
                        broker_name = v_holding->>'brokerName',
                        notes = v_holding->>'notes',
                        created_at = (v_holding->>'createdAt')::timestamptz,
                        updated_at = (v_holding->>'updatedAt')::timestamptz
                    WHERE id = v_holding_id AND user_id = v_user;
                ELSE
                    IF EXISTS (
                        SELECT 1 FROM public.etf_holdings h
                        WHERE h.user_id = v_user AND h.account_id = v_account_id
                          AND upper(h.ticker) = v_symbol
                    ) THEN
                        RAISE EXCEPTION 'POCKY_RESTORE_CONFLICT' USING ERRCODE = 'PC003';
                    END IF;
                    INSERT INTO public.etf_holdings (
                        id, user_id, account_id, ticker, currency, quantity,
                        total_cost, avg_buy_price, broker_name, notes,
                        created_at, updated_at
                    ) VALUES (
                        v_holding_id, v_user, v_account_id, v_holding->>'ticker',
                        v_holding->>'currency', (v_holding->>'quantity')::numeric,
                        (v_holding->>'totalCost')::numeric,
                        (v_holding->>'avgBuyPrice')::numeric,
                        v_holding->>'brokerName', v_holding->>'notes',
                        (v_holding->>'createdAt')::timestamptz,
                        (v_holding->>'updatedAt')::timestamptz
                    );
                END IF;
            END IF;
        END IF;

        -- Trade row back with its original id.
        IF v_kind = 'stockTradeDelete' THEN
            INSERT INTO public.stock_trades (
                id, user_id, account_id, holding_id, ticker, currency, type,
                net_amount, buy_cost, realized_pnl, lots, shares,
                price_per_share, stamp_duty, notes, trade_date, created_at
            ) VALUES (
                v_trade_id, v_user, v_account_id, (v_trade->>'holdingId')::uuid,
                v_trade->>'ticker', v_trade->>'currency', v_trade->>'type',
                (v_trade->>'netAmount')::numeric, (v_trade->>'buyCost')::numeric,
                (v_trade->>'realizedPnl')::numeric, (v_trade->>'lots')::numeric,
                (v_trade->>'shares')::numeric, (v_trade->>'pricePerShare')::numeric,
                (v_trade->>'stampDuty')::numeric, v_trade->>'notes',
                (v_trade->>'tradeDate')::timestamptz,
                (v_trade->>'createdAt')::timestamptz
            );
        ELSIF v_kind = 'cryptoTradeDelete' THEN
            INSERT INTO public.crypto_trades (
                id, user_id, account_id, holding_id, symbol, type, currency,
                quantity, requested_amount, gross_amount, fee_amount,
                fee_currency, price_per_unit, cost_basis, realized_pnl, notes,
                trade_date, created_at
            ) VALUES (
                v_trade_id, v_user, v_account_id, (v_trade->>'holdingId')::uuid,
                v_trade->>'symbol', v_trade->>'type', v_trade->>'currency',
                (v_trade->>'quantity')::numeric, (v_trade->>'requestedAmount')::numeric,
                (v_trade->>'grossAmount')::numeric, (v_trade->>'feeAmount')::numeric,
                v_trade->>'feeCurrency', (v_trade->>'pricePerUnit')::numeric,
                (v_trade->>'costBasis')::numeric, (v_trade->>'realizedPnl')::numeric,
                v_trade->>'notes', (v_trade->>'tradeDate')::timestamptz,
                (v_trade->>'createdAt')::timestamptz
            );
        ELSE
            INSERT INTO public.etf_trades (
                id, user_id, account_id, ticker, currency, type, quantity,
                price_per_unit, gross_amount, fee_amount, buy_cost,
                realized_pnl, notes, trade_date, created_at
            ) VALUES (
                v_trade_id, v_user, v_account_id, v_trade->>'ticker',
                v_trade->>'currency', v_trade->>'type',
                (v_trade->>'quantity')::numeric, (v_trade->>'pricePerUnit')::numeric,
                (v_trade->>'grossAmount')::numeric, (v_trade->>'feeAmount')::numeric,
                (v_trade->>'buyCost')::numeric, (v_trade->>'realizedPnl')::numeric,
                v_trade->>'notes', (v_trade->>'tradeDate')::timestamptz,
                (v_trade->>'createdAt')::timestamptz
            );
        END IF;

        -- Re-link the re-created fee transaction to the restored trade.
        IF p_fee_transaction_id IS NOT NULL THEN
            IF v_kind = 'stockTradeDelete' THEN
                UPDATE public.transactions SET stock_trade_id = v_trade_id
                WHERE id = p_fee_transaction_id AND user_id = v_user;
            ELSIF v_kind = 'cryptoTradeDelete' THEN
                UPDATE public.transactions SET crypto_trade_id = v_trade_id
                WHERE id = p_fee_transaction_id AND user_id = v_user;
            ELSE
                UPDATE public.transactions SET etf_trade_id = v_trade_id
                WHERE id = p_fee_transaction_id AND user_id = v_user;
            END IF;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'POCKY_RESTORE_LINK_INVALID' USING ERRCODE = 'PC004';
            END IF;
        END IF;
    END IF;

    -- ------------------------------------------------------------------
    -- Verification: the restored state must equal the snapshot before the
    -- function commits; a bad receipt rolls everything back.
    -- ------------------------------------------------------------------
    IF v_kind = 'stockTradeDelete' THEN
        SELECT * INTO v_stock_trade FROM public.stock_trades
        WHERE id = v_trade_id AND user_id = v_user;
        IF NOT FOUND
            OR v_stock_trade.account_id IS DISTINCT FROM v_account_id
            OR v_stock_trade.type IS DISTINCT FROM 'sell'
            OR v_stock_trade.ticker IS DISTINCT FROM v_trade->>'ticker'
            OR v_stock_trade.net_amount IS DISTINCT FROM v_cash_effect THEN
            RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
        END IF;
        IF v_holding IS NULL THEN
            IF EXISTS (
                SELECT 1 FROM public.stock_holdings h
                WHERE h.user_id = v_user AND h.account_id = v_account_id
                  AND upper(h.ticker) = v_symbol
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        ELSE
            SELECT * INTO v_stock_holding FROM public.stock_holdings
            WHERE id = v_holding_id AND user_id = v_user;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
            v_holding_matches := (
                v_stock_holding.account_id IS NOT DISTINCT FROM v_account_id
                AND v_stock_holding.ticker IS NOT DISTINCT FROM v_holding->>'ticker'
                AND v_stock_holding.currency IS NOT DISTINCT FROM v_holding->>'currency'
                AND v_stock_holding.lots IS NOT DISTINCT FROM (v_holding->>'lots')::numeric
                AND v_stock_holding.total_shares IS NOT DISTINCT FROM (v_holding->>'totalShares')::numeric
                AND v_stock_holding.total_cost IS NOT DISTINCT FROM (v_holding->>'totalCost')::numeric
                AND v_stock_holding.avg_buy_price IS NOT DISTINCT FROM (v_holding->>'avgBuyPrice')::numeric
                AND v_stock_holding.notes IS NOT DISTINCT FROM v_holding->>'notes'
                AND v_stock_holding.created_at IS NOT DISTINCT FROM (v_holding->>'createdAt')::timestamptz
                AND v_stock_holding.updated_at IS NOT DISTINCT FROM (v_holding->>'updatedAt')::timestamptz
            );
            IF NOT v_holding_matches THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        END IF;
    ELSIF v_kind = 'cryptoTradeDelete' THEN
        SELECT * INTO v_crypto_trade FROM public.crypto_trades
        WHERE id = v_trade_id AND user_id = v_user;
        IF NOT FOUND
            OR v_crypto_trade.account_id IS DISTINCT FROM v_account_id
            OR v_crypto_trade.type IS DISTINCT FROM 'sell'
            OR v_crypto_trade.symbol IS DISTINCT FROM v_trade->>'symbol'
            OR v_crypto_trade.gross_amount IS DISTINCT FROM v_cash_effect THEN
            RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
        END IF;
        IF v_holding IS NULL THEN
            IF EXISTS (
                SELECT 1 FROM public.crypto_holdings h
                WHERE h.user_id = v_user AND h.account_id = v_account_id
                  AND upper(h.symbol) = v_symbol
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        ELSE
            SELECT * INTO v_crypto_holding FROM public.crypto_holdings
            WHERE id = v_holding_id AND user_id = v_user;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
            v_holding_matches := (
                v_crypto_holding.account_id IS NOT DISTINCT FROM v_account_id
                AND v_crypto_holding.symbol IS NOT DISTINCT FROM v_holding->>'symbol'
                AND v_crypto_holding.name IS NOT DISTINCT FROM v_holding->>'name'
                AND v_crypto_holding.quantity IS NOT DISTINCT FROM (v_holding->>'quantity')::numeric
                AND v_crypto_holding.cost_basis IS NOT DISTINCT FROM (v_holding->>'costBasis')::numeric
                AND v_crypto_holding.average_buy_price IS NOT DISTINCT FROM (v_holding->>'averageBuyPrice')::numeric
                AND v_crypto_holding.price_currency IS NOT DISTINCT FROM v_holding->>'priceCurrency'
                AND v_crypto_holding.notes IS NOT DISTINCT FROM v_holding->>'notes'
                AND v_crypto_holding.created_at IS NOT DISTINCT FROM (v_holding->>'createdAt')::timestamptz
                AND v_crypto_holding.updated_at IS NOT DISTINCT FROM (v_holding->>'updatedAt')::timestamptz
            );
            IF NOT v_holding_matches THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        END IF;
    ELSE
        SELECT * INTO v_etf_trade FROM public.etf_trades
        WHERE id = v_trade_id AND user_id = v_user;
        IF NOT FOUND
            OR v_etf_trade.account_id IS DISTINCT FROM v_account_id
            OR v_etf_trade.type IS DISTINCT FROM 'sell'
            OR v_etf_trade.ticker IS DISTINCT FROM v_trade->>'ticker'
            OR v_etf_trade.gross_amount IS DISTINCT FROM v_cash_effect THEN
            RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
        END IF;
        IF v_holding IS NULL THEN
            IF EXISTS (
                SELECT 1 FROM public.etf_holdings h
                WHERE h.user_id = v_user AND h.account_id = v_account_id
                  AND upper(h.ticker) = v_symbol
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        ELSE
            SELECT * INTO v_etf_holding FROM public.etf_holdings
            WHERE id = v_holding_id AND user_id = v_user;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
            v_holding_matches := (
                v_etf_holding.account_id IS NOT DISTINCT FROM v_account_id
                AND v_etf_holding.ticker IS NOT DISTINCT FROM v_holding->>'ticker'
                AND v_etf_holding.currency IS NOT DISTINCT FROM v_holding->>'currency'
                AND v_etf_holding.quantity IS NOT DISTINCT FROM (v_holding->>'quantity')::numeric
                AND v_etf_holding.total_cost IS NOT DISTINCT FROM (v_holding->>'totalCost')::numeric
                AND v_etf_holding.avg_buy_price IS NOT DISTINCT FROM (v_holding->>'avgBuyPrice')::numeric
                AND v_etf_holding.broker_name IS NOT DISTINCT FROM v_holding->>'brokerName'
                AND v_etf_holding.notes IS NOT DISTINCT FROM v_holding->>'notes'
                AND v_etf_holding.created_at IS NOT DISTINCT FROM (v_holding->>'createdAt')::timestamptz
                AND v_etf_holding.updated_at IS NOT DISTINCT FROM (v_holding->>'updatedAt')::timestamptz
            );
            IF NOT v_holding_matches THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        END IF;
    END IF;

    -- The fee link is either exactly the re-created transaction or absent.
    IF v_fee IS NOT NULL THEN
        IF p_fee_transaction_id IS NULL THEN
            RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
        END IF;
        IF v_kind = 'stockTradeDelete' THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = p_fee_transaction_id AND t.user_id = v_user
                  AND t.stock_trade_id = v_trade_id
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        ELSIF v_kind = 'cryptoTradeDelete' THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = p_fee_transaction_id AND t.user_id = v_user
                  AND t.crypto_trade_id = v_trade_id
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        ELSE
            IF NOT EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = p_fee_transaction_id AND t.user_id = v_user
                  AND t.etf_trade_id = v_trade_id
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        END IF;
    ELSE
        IF v_kind = 'stockTradeDelete' THEN
            IF EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.user_id = v_user AND t.stock_trade_id = v_trade_id
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        ELSIF v_kind = 'cryptoTradeDelete' THEN
            IF EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.user_id = v_user AND t.crypto_trade_id = v_trade_id
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        ELSE
            IF EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.user_id = v_user AND t.etf_trade_id = v_trade_id
            ) THEN
                RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
            END IF;
        END IF;
    END IF;

    -- The balance was written by this call only when it restored the trade.
    IF NOT v_already THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.accounts a
            WHERE a.id = v_account_id AND a.user_id = v_user
              AND abs(a.current_balance - v_balance_before) <= 0.005
        ) THEN
            RAISE EXCEPTION 'POCKY_RESTORE_VERIFY_FAILED' USING ERRCODE = 'PC005';
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'status', CASE WHEN v_already THEN 'already_restored' ELSE 'restored' END,
        'kind', v_kind,
        'id', v_trade_id
    );
EXCEPTION
    -- A cast or constraint failure means the snapshot payload was malformed
    -- (the function's own codes are outside classes 22/23 and pass through).
    WHEN data_exception OR integrity_constraint_violation THEN
        RAISE EXCEPTION 'POCKY_RESTORE_INVALID_FIELD' USING ERRCODE = 'PC002';
END;
$$;

REVOKE ALL ON FUNCTION public.restore_pocky_trade_snapshot(TEXT, JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_pocky_trade_snapshot(TEXT, JSONB, UUID) TO authenticated;

COMMENT ON FUNCTION public.restore_pocky_trade_snapshot(TEXT, JSONB, UUID) IS
    'Restores the exact pre-delete stock/crypto/ETF sell snapshot captured by Pocky (migration 076). The linked fee transaction is re-created by the app and passed as its new id; the function re-verifies the trade, holding, fee link and cash balance before returning.';
