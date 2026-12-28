-- 103: Wire skip_cash_impact through legacy stock/crypto/ETF trade RPCs.
-- Schema added in 102. Keep existing behavior when p_skip_cash_impact is false.
-- NOTE: for legacy trades, account is still required for holding identity/sync;
-- skip_cash_impact means no account balance / no fee-transaction side effects.

-- CREATE STOCK (overrides 098)
DROP FUNCTION IF EXISTS public.atomic_create_stock_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,TIMESTAMPTZ,TIMESTAMPTZ);
CREATE OR REPLACE FUNCTION public.atomic_create_stock_trade(
  p_user_id UUID,
  p_account_id UUID,
  p_ticker TEXT,
  p_currency TEXT,
  p_type TEXT,
  p_lots NUMERIC,
  p_shares NUMERIC,
  p_price_per_share NUMERIC,
  p_net_amount NUMERIC,
  p_buy_cost NUMERIC,
  p_realized_pnl NUMERIC,
  p_stamp_duty NUMERIC,
  p_notes TEXT,
  p_trade_date TIMESTAMPTZ,
  p_fee_category_id UUID,
  p_fee_description TEXT,
  p_day_start_utc TIMESTAMPTZ DEFAULT NULL,
  p_day_end_utc TIMESTAMPTZ DEFAULT NULL,
  p_skip_cash_impact BOOLEAN DEFAULT false
) RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_balance NUMERIC;
  v_next NUMERIC;
  v_trade_id UUID;
  v_fee NUMERIC := COALESCE(p_stamp_duty,0);
  v_gross NUMERIC := COALESCE(p_net_amount,0);
  v_same_day_volume NUMERIC := 0;
  v_stamp_already_charged BOOLEAN := FALSE;
  v_skip BOOLEAN := COALESCE(p_skip_cash_impact,false);
BEGIN
  IF p_type NOT IN ('buy','sell') THEN RAISE EXCEPTION 'Invalid trade type'; END IF;
  IF v_gross <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'Fee must be non-negative'; END IF;
  IF (NOT v_skip) AND p_account_id IS NULL THEN RAISE EXCEPTION 'Account is required for legacy trade'; END IF;

  IF p_account_id IS NOT NULL THEN
    SELECT current_balance INTO v_balance
    FROM public.accounts
    WHERE id = p_account_id AND user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
  END IF;

  IF v_skip THEN
    v_fee := 0;
  ELSE
    -- #11: recompute stamp duty atomically when bounds provided.
    IF p_day_start_utc IS NOT NULL AND p_day_end_utc IS NOT NULL THEN
      SELECT
        COALESCE(SUM(net_amount), 0),
        COALESCE(BOOL_OR(COALESCE(stamp_duty,0) > 0), FALSE)
      INTO v_same_day_volume, v_stamp_already_charged
      FROM public.stock_trades
      WHERE user_id = p_user_id
        AND account_id = p_account_id
        AND trade_date >= p_day_start_utc
        AND trade_date < p_day_end_utc;
      v_fee := CASE
        WHEN upper(COALESCE(p_currency,'IDR')) = 'IDR'
          AND (NOT v_stamp_already_charged)
          AND ((v_same_day_volume + v_gross) > 10000000)
        THEN 10000 ELSE 0 END;
    END IF;

    IF p_type = 'buy' THEN
      v_next := v_balance - v_gross;
      IF v_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      IF (v_next - v_fee) < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      UPDATE public.accounts SET current_balance = v_next, updated_at = now() WHERE id = p_account_id AND user_id = p_user_id;
    ELSE
      -- sell: credit gross now; fee tx trigger will debit stamp duty
      v_next := v_balance + v_gross;
      IF (v_next - v_fee) < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      UPDATE public.accounts SET current_balance = v_next, updated_at = now() WHERE id = p_account_id AND user_id = p_user_id;
    END IF;
  END IF;

  INSERT INTO public.stock_trades (
    user_id, account_id, holding_id, ticker, currency, type,
    net_amount, buy_cost, realized_pnl, lots, shares, price_per_share,
    stamp_duty, skip_cash_impact, notes, trade_date
  ) VALUES (
    p_user_id, p_account_id, NULL, upper(trim(p_ticker)), upper(COALESCE(p_currency,'IDR')), p_type,
    v_gross, COALESCE(p_buy_cost,0), COALESCE(p_realized_pnl,0), p_lots, p_shares, p_price_per_share,
    v_fee, v_skip, p_notes, p_trade_date
  ) RETURNING id INTO v_trade_id;

  IF (NOT v_skip) AND v_fee > 0 THEN
    INSERT INTO public.transactions (
      user_id, account_id, category_id, stock_trade_id, type, amount, currency, description, transaction_date
    ) VALUES (
      p_user_id, p_account_id, p_fee_category_id, v_trade_id, 'expense', v_fee, upper(COALESCE(p_currency,'IDR')), p_fee_description, p_trade_date
    );
  END IF;

  RETURN v_trade_id;
END;
$$;

-- CREATE ETF (overrides 097)
DROP FUNCTION IF EXISTS public.atomic_create_etf_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT);
CREATE OR REPLACE FUNCTION public.atomic_create_etf_trade(
  p_user_id UUID,
  p_account_id UUID,
  p_ticker TEXT,
  p_currency TEXT,
  p_type TEXT,
  p_quantity NUMERIC,
  p_price_per_unit NUMERIC,
  p_gross_amount NUMERIC,
  p_fee_amount NUMERIC,
  p_buy_cost NUMERIC,
  p_realized_pnl NUMERIC,
  p_notes TEXT,
  p_trade_date TIMESTAMPTZ,
  p_fee_category_id UUID,
  p_fee_description TEXT,
  p_skip_cash_impact BOOLEAN DEFAULT false
) RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_balance NUMERIC;
  v_next NUMERIC;
  v_trade_id UUID;
  v_fee NUMERIC := COALESCE(p_fee_amount,0);
  v_gross NUMERIC := COALESCE(p_gross_amount,0);
  v_skip BOOLEAN := COALESCE(p_skip_cash_impact,false);
BEGIN
  IF p_type NOT IN ('buy','sell') THEN RAISE EXCEPTION 'Invalid trade type'; END IF;
  IF v_gross <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'Fee must be non-negative'; END IF;
  IF p_type = 'sell' AND v_fee > v_gross + 0.0000001 THEN RAISE EXCEPTION 'Fee exceeds gross'; END IF;
  IF (NOT v_skip) AND p_account_id IS NULL THEN RAISE EXCEPTION 'Account is required for legacy trade'; END IF;

  IF p_account_id IS NOT NULL THEN
    SELECT current_balance INTO v_balance
    FROM public.accounts
    WHERE id = p_account_id AND user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
  END IF;

  IF v_skip THEN
    v_fee := 0;
  ELSE
    IF p_type = 'buy' THEN
      v_next := v_balance - v_gross;
      IF v_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      IF (v_next - v_fee) < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      UPDATE public.accounts SET current_balance = v_next, updated_at = now() WHERE id = p_account_id AND user_id = p_user_id;
    ELSE
      v_next := v_balance + v_gross;
      IF (v_next - v_fee) < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      UPDATE public.accounts SET current_balance = v_next, updated_at = now() WHERE id = p_account_id AND user_id = p_user_id;
    END IF;
  END IF;

  INSERT INTO public.etf_trades (
    user_id, account_id, ticker, currency, type, quantity, price_per_unit,
    gross_amount, fee_amount, buy_cost, realized_pnl, skip_cash_impact, notes, trade_date
  ) VALUES (
    p_user_id, p_account_id, upper(trim(p_ticker)), upper(COALESCE(p_currency,'IDR')), p_type, p_quantity, p_price_per_unit,
    v_gross, v_fee, COALESCE(p_buy_cost,0), COALESCE(p_realized_pnl,0), v_skip, p_notes, p_trade_date
  ) RETURNING id INTO v_trade_id;

  IF (NOT v_skip) AND v_fee > 0 THEN
    INSERT INTO public.transactions (
      user_id, account_id, category_id, etf_trade_id, type, amount, currency, description, transaction_date
    ) VALUES (
      p_user_id, p_account_id, p_fee_category_id, v_trade_id, 'expense', v_fee, upper(COALESCE(p_currency,'IDR')), p_fee_description, p_trade_date
    );
  END IF;

  RETURN v_trade_id;
END;
$$;

-- CREATE CRYPTO (overrides 097)
DROP FUNCTION IF EXISTS public.atomic_create_crypto_trade(UUID,UUID,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT);
CREATE OR REPLACE FUNCTION public.atomic_create_crypto_trade(
  p_user_id UUID,
  p_account_id UUID,
  p_symbol TEXT,
  p_currency TEXT,
  p_fee_currency TEXT,
  p_type TEXT,
  p_quantity NUMERIC,
  p_requested_amount NUMERIC,
  p_gross_amount NUMERIC,
  p_fee_amount NUMERIC,
  p_price_per_unit NUMERIC,
  p_cost_basis NUMERIC,
  p_realized_pnl NUMERIC,
  p_notes TEXT,
  p_trade_date TIMESTAMPTZ,
  p_fee_category_id UUID,
  p_fee_description TEXT,
  p_skip_cash_impact BOOLEAN DEFAULT false
) RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_balance NUMERIC;
  v_next NUMERIC;
  v_trade_id UUID;
  v_fee NUMERIC := COALESCE(p_fee_amount,0);
  v_gross NUMERIC := COALESCE(p_gross_amount,0);
  v_skip BOOLEAN := COALESCE(p_skip_cash_impact,false);
BEGIN
  IF p_type NOT IN ('buy','sell') THEN RAISE EXCEPTION 'Invalid trade type'; END IF;
  IF v_gross <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'Fee must be non-negative'; END IF;
  IF p_type = 'sell' AND v_fee > v_gross + 0.0000001 THEN RAISE EXCEPTION 'Fee exceeds gross'; END IF;
  IF (NOT v_skip) AND p_account_id IS NULL THEN RAISE EXCEPTION 'Account is required for legacy trade'; END IF;

  IF p_account_id IS NOT NULL THEN
    SELECT current_balance INTO v_balance
    FROM public.accounts
    WHERE id = p_account_id AND user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
  END IF;

  IF v_skip THEN
    v_fee := 0;
  ELSE
    IF p_type = 'buy' THEN
      v_next := v_balance - v_gross;
      IF v_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      IF (v_next - v_fee) < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      UPDATE public.accounts SET current_balance = v_next, updated_at = now() WHERE id = p_account_id AND user_id = p_user_id;
    ELSE
      v_next := v_balance + v_gross;
      IF (v_next - v_fee) < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      UPDATE public.accounts SET current_balance = v_next, updated_at = now() WHERE id = p_account_id AND user_id = p_user_id;
    END IF;
  END IF;

  INSERT INTO public.crypto_trades (
    user_id, account_id, holding_id, symbol, type, quantity, requested_amount,
    gross_amount, fee_amount, fee_currency, currency, price_per_unit, cost_basis, realized_pnl,
    skip_cash_impact, notes, trade_date
  ) VALUES (
    p_user_id, p_account_id, NULL, upper(trim(p_symbol)), p_type, p_quantity, p_requested_amount,
    v_gross, v_fee, upper(COALESCE(p_fee_currency, p_currency, 'IDR')), upper(COALESCE(p_currency,'IDR')), p_price_per_unit, COALESCE(p_cost_basis,0), COALESCE(p_realized_pnl,0),
    v_skip, p_notes, p_trade_date
  ) RETURNING id INTO v_trade_id;

  IF (NOT v_skip) AND v_fee > 0 THEN
    INSERT INTO public.transactions (
      user_id, account_id, category_id, crypto_trade_id, type, amount, currency, description, transaction_date
    ) VALUES (
      p_user_id, p_account_id, p_fee_category_id, v_trade_id, 'expense', v_fee, upper(COALESCE(p_fee_currency, p_currency, 'IDR')), p_fee_description, p_trade_date
    );
  END IF;

  RETURN v_trade_id;
END;
$$;

-- DELETE STOCK (overrides 095) - respect skip_cash_impact from row
DROP FUNCTION IF EXISTS public.atomic_delete_stock_trade(UUID,UUID);
CREATE OR REPLACE FUNCTION public.atomic_delete_stock_trade(
  p_user_id UUID,
  p_trade_id UUID
) RETURNS TABLE(account_id UUID, ticker TEXT)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_trade RECORD;
  v_balance NUMERIC;
  v_next NUMERIC;
  v_gross_delta NUMERIC;
  v_final_projected NUMERIC;
BEGIN
  SELECT * INTO v_trade
  FROM public.stock_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

  IF COALESCE(v_trade.skip_cash_impact,false) = false AND v_trade.account_id IS NOT NULL THEN
    SELECT current_balance INTO v_balance
    FROM public.accounts
    WHERE id = v_trade.account_id AND user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;

    v_gross_delta := CASE WHEN v_trade.type = 'buy' THEN COALESCE(v_trade.net_amount,0) ELSE -COALESCE(v_trade.net_amount,0) END;
    v_next := v_balance + v_gross_delta;
    -- Stamp-duty expense tx deletion trigger will credit stamp_duty back.
    v_final_projected := v_next + COALESCE(v_trade.stamp_duty,0);
    IF v_next < -0.0000001 OR v_final_projected < -0.0000001 THEN
      RAISE EXCEPTION 'Insufficient balance to reverse trade';
    END IF;

    -- Gross reversal only; fee trigger handles stamp duty.
    UPDATE public.accounts
    SET current_balance = v_next, updated_at = now()
    WHERE id = v_trade.account_id AND user_id = p_user_id;
  END IF;

  DELETE FROM public.transactions
  WHERE stock_trade_id = p_trade_id AND user_id = p_user_id;

  DELETE FROM public.stock_trades
  WHERE id = p_trade_id AND user_id = p_user_id;

  account_id := v_trade.account_id;
  ticker := upper(trim(COALESCE(v_trade.ticker,'')));
  RETURN NEXT;
END;
$$;

-- DELETE ETF (overrides 095)
DROP FUNCTION IF EXISTS public.atomic_delete_etf_trade(UUID,UUID);
CREATE OR REPLACE FUNCTION public.atomic_delete_etf_trade(
  p_user_id UUID,
  p_trade_id UUID
) RETURNS TABLE(account_id UUID, ticker TEXT)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_trade RECORD;
  v_balance NUMERIC;
  v_next NUMERIC;
  v_gross_delta NUMERIC;
  v_fee NUMERIC := 0;
  v_final_projected NUMERIC;
BEGIN
  SELECT * INTO v_trade
  FROM public.etf_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

  SELECT COALESCE(SUM(amount),0) INTO v_fee
  FROM public.transactions
  WHERE etf_trade_id = p_trade_id AND user_id = p_user_id;

  IF COALESCE(v_trade.skip_cash_impact,false) = false AND v_trade.account_id IS NOT NULL THEN
    SELECT current_balance INTO v_balance
    FROM public.accounts
    WHERE id = v_trade.account_id AND user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;

    v_gross_delta := CASE WHEN v_trade.type = 'buy' THEN COALESCE(v_trade.gross_amount,0) ELSE -COALESCE(v_trade.gross_amount,0) END;
    v_next := v_balance + v_gross_delta;
    v_final_projected := v_next + v_fee; -- fee tx deletion trigger credits fee back
    IF v_next < -0.0000001 OR v_final_projected < -0.0000001 THEN
      RAISE EXCEPTION 'Insufficient balance to reverse trade';
    END IF;

    UPDATE public.accounts
    SET current_balance = v_next, updated_at = now()
    WHERE id = v_trade.account_id AND user_id = p_user_id;
  END IF;

  DELETE FROM public.transactions
  WHERE etf_trade_id = p_trade_id AND user_id = p_user_id;

  DELETE FROM public.etf_trades
  WHERE id = p_trade_id AND user_id = p_user_id;

  account_id := v_trade.account_id;
  ticker := upper(trim(COALESCE(v_trade.ticker,'')));
  RETURN NEXT;
END;
$$;

-- DELETE CRYPTO (overrides 095)
DROP FUNCTION IF EXISTS public.atomic_delete_crypto_trade(UUID,UUID);
CREATE OR REPLACE FUNCTION public.atomic_delete_crypto_trade(
  p_user_id UUID,
  p_trade_id UUID
) RETURNS TABLE(account_id UUID, symbol TEXT)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_trade RECORD;
  v_balance NUMERIC;
  v_next NUMERIC;
  v_gross_delta NUMERIC;
  v_fee NUMERIC := 0;
  v_final_projected NUMERIC;
BEGIN
  SELECT * INTO v_trade
  FROM public.crypto_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

  SELECT COALESCE(SUM(amount),0) INTO v_fee
  FROM public.transactions
  WHERE crypto_trade_id = p_trade_id AND user_id = p_user_id;

  IF COALESCE(v_trade.skip_cash_impact,false) = false AND v_trade.account_id IS NOT NULL THEN
    SELECT current_balance INTO v_balance
    FROM public.accounts
    WHERE id = v_trade.account_id AND user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;

    v_gross_delta := CASE WHEN v_trade.type = 'buy' THEN COALESCE(v_trade.gross_amount,0) ELSE -COALESCE(v_trade.gross_amount,0) END;
    v_next := v_balance + v_gross_delta;
    v_final_projected := v_next + v_fee; -- fee tx deletion trigger credits fee back
    IF v_next < -0.0000001 OR v_final_projected < -0.0000001 THEN
      RAISE EXCEPTION 'Insufficient balance to reverse trade';
    END IF;

    UPDATE public.accounts
    SET current_balance = v_next, updated_at = now()
    WHERE id = v_trade.account_id AND user_id = p_user_id;
  END IF;

  DELETE FROM public.transactions
  WHERE crypto_trade_id = p_trade_id AND user_id = p_user_id;

  DELETE FROM public.crypto_trades
  WHERE id = p_trade_id AND user_id = p_user_id;

  account_id := v_trade.account_id;
  symbol := upper(trim(COALESCE(v_trade.symbol,'')));
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_create_stock_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_create_stock_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.atomic_create_etf_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_create_etf_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.atomic_create_crypto_trade(UUID,UUID,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_create_crypto_trade(UUID,UUID,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.atomic_delete_stock_trade(UUID,UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_delete_stock_trade(UUID,UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.atomic_delete_etf_trade(UUID,UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_delete_etf_trade(UUID,UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.atomic_delete_crypto_trade(UUID,UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_delete_crypto_trade(UUID,UUID) TO authenticated;

-- UPDATE STOCK (overrides 098) - minimal skip_cash_impact support
DROP FUNCTION IF EXISTS public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,NUMERIC,NUMERIC);
CREATE OR REPLACE FUNCTION public.atomic_update_stock_trade(
  p_user_id UUID,
  p_trade_id UUID,
  p_old_account_id UUID,
  p_new_account_id UUID,
  p_old_gross_effect NUMERIC,
  p_new_gross_effect NUMERIC,
  p_currency TEXT,
  p_ticker TEXT,
  p_lots NUMERIC,
  p_shares NUMERIC,
  p_price_per_share NUMERIC,
  p_net_amount NUMERIC,
  p_stamp_duty NUMERIC,
  p_notes TEXT,
  p_trade_date TIMESTAMPTZ,
  p_old_fee_tx_id UUID,
  p_new_fee_category_id UUID,
  p_new_fee_description TEXT,
  p_old_ticker TEXT,
  p_day_start_utc TIMESTAMPTZ DEFAULT NULL,
  p_day_end_utc TIMESTAMPTZ DEFAULT NULL,
  p_buy_cost NUMERIC DEFAULT NULL,
  p_realized_pnl NUMERIC DEFAULT NULL,
  p_skip_cash_impact BOOLEAN DEFAULT false
) RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_old_balance NUMERIC;
  v_new_balance NUMERIC;
  v_old_next NUMERIC;
  v_new_next NUMERIC;
  v_old_ticker TEXT := upper(trim(COALESCE(p_old_ticker, p_ticker)));
  v_new_ticker TEXT := upper(trim(p_ticker));
  v_trade_account_id UUID;
  v_trade_ticker TEXT;
  v_old_currency TEXT;
  v_new_currency TEXT;
  v_old_type TEXT;
  v_new_type TEXT;
  v_old_fee_amount NUMERIC := 0;
  v_old_fee_account_id UUID;
  v_stamp NUMERIC := COALESCE(p_stamp_duty, 0);
  v_same_day_volume NUMERIC := 0;
  v_stamp_already_charged BOOLEAN := FALSE;
  v_stamp_should_apply BOOLEAN := FALSE;
  v_trade_type TEXT;
  v_final_realized NUMERIC := p_realized_pnl;
  v_skip BOOLEAN := COALESCE(p_skip_cash_impact,false);
  v_old_skip BOOLEAN := false;
BEGIN
  SELECT account_id, upper(ticker), type INTO v_trade_account_id, v_trade_ticker, v_trade_type
  FROM public.stock_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF v_trade_account_id IS DISTINCT FROM p_old_account_id THEN
    RAISE EXCEPTION 'Trade account mismatch';
  END IF;
  v_old_ticker := COALESCE(v_trade_ticker, v_old_ticker);

  SELECT COALESCE(skip_cash_impact,false) INTO v_old_skip
  FROM public.stock_trades WHERE id = p_trade_id AND user_id = p_user_id;

  IF v_skip OR v_old_skip THEN
    -- Transition-safe handling: reverse old cash effect when old was not skip; apply no new cash effect.
    IF NOT v_old_skip THEN
      -- reverse old gross + remove old fee (fee tx delete trigger credits fee)
      SELECT current_balance INTO v_old_balance
      FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
      v_old_next := v_old_balance - p_old_gross_effect;
      IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
      UPDATE public.accounts SET current_balance = v_old_next, updated_at = now()
      WHERE id = p_old_account_id AND user_id = p_user_id;
      -- old fee tx deletion trigger will credit stamp duty back; allow that by not pre-blocking except via trigger logic
      IF p_old_fee_tx_id IS NOT NULL THEN
        DELETE FROM public.transactions WHERE id = p_old_fee_tx_id AND user_id = p_user_id AND stock_trade_id = p_trade_id;
      END IF;
      DELETE FROM public.transactions WHERE stock_trade_id = p_trade_id AND user_id = p_user_id;
    ELSE
      -- old was skip: no old cash to reverse; just clean stray fee txs
      IF p_old_fee_tx_id IS NOT NULL THEN
        DELETE FROM public.transactions WHERE id = p_old_fee_tx_id AND user_id = p_user_id AND stock_trade_id = p_trade_id;
      END IF;
      DELETE FROM public.transactions WHERE stock_trade_id = p_trade_id AND user_id = p_user_id;
    END IF;

    IF NOT v_skip AND v_old_skip THEN
      -- switching skip -> cash: apply new gross/fee like a fresh apply on target
      SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
      FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
      IF v_new_type <> 'investment' THEN RAISE EXCEPTION 'Target account must be investment account'; END IF;
      IF upper(COALESCE(v_new_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
        RAISE EXCEPTION 'Target account currency mismatch';
      END IF;
      -- stamp duty recompute
      IF p_day_start_utc IS NOT NULL AND p_day_end_utc IS NOT NULL THEN
        SELECT COALESCE(SUM(net_amount), 0), COALESCE(BOOL_OR(COALESCE(stamp_duty,0) > 0), FALSE)
        INTO v_same_day_volume, v_stamp_already_charged
        FROM public.stock_trades
        WHERE user_id = p_user_id AND account_id = p_new_account_id AND id <> p_trade_id
          AND trade_date >= p_day_start_utc AND trade_date < p_day_end_utc;
        v_stamp_should_apply := (upper(COALESCE(p_currency,'IDR')) = 'IDR') AND (NOT v_stamp_already_charged) AND ((v_same_day_volume + COALESCE(p_net_amount,0)) > 10000000);
        v_stamp := CASE WHEN v_stamp_should_apply THEN 10000 ELSE 0 END;
      END IF;
      v_new_next := v_new_balance + p_new_gross_effect - v_stamp;
      IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
      UPDATE public.accounts SET current_balance = v_new_balance + p_new_gross_effect, updated_at = now()
      WHERE id = p_new_account_id AND user_id = p_user_id;
      IF v_stamp > 0 THEN
        INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, stock_trade_id)
        VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', v_stamp, upper(COALESCE(p_currency,'IDR')), p_new_fee_description, p_trade_date, p_trade_id);
      END IF;
    ELSE
      v_stamp := 0;
    END IF;

    UPDATE public.stock_trades
    SET account_id = p_new_account_id,
        ticker = v_new_ticker,
        currency = upper(COALESCE(p_currency,'IDR')),
        lots = p_lots,
        shares = p_shares,
        price_per_share = p_price_per_share,
        net_amount = p_net_amount,
        buy_cost = COALESCE(p_buy_cost, buy_cost),
        realized_pnl = COALESCE(v_final_realized, realized_pnl),
        stamp_duty = CASE WHEN (NOT v_skip AND v_old_skip) THEN v_stamp ELSE 0 END,
        skip_cash_impact = v_skip,
        notes = p_notes,
        trade_date = p_trade_date
    WHERE id = p_trade_id AND user_id = p_user_id;
    PERFORM public.sync_stock_holding(p_user_id, p_old_account_id, v_old_ticker);
    IF p_new_account_id IS DISTINCT FROM p_old_account_id OR v_new_ticker <> v_old_ticker THEN
      PERFORM public.sync_stock_holding(p_user_id, p_new_account_id, v_new_ticker);
    END IF;
    RETURN;
  END IF;

  SELECT current_balance, currency, type INTO v_old_balance, v_old_currency, v_old_type
  FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
  IF v_old_type <> 'investment' THEN RAISE EXCEPTION 'Source account must be investment account'; END IF;
  IF upper(COALESCE(v_old_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
    RAISE EXCEPTION 'Source account currency mismatch';
  END IF;

  IF p_new_account_id IS DISTINCT FROM p_old_account_id THEN
    SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
    FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    IF v_new_type <> 'investment' THEN RAISE EXCEPTION 'Target account must be investment account'; END IF;
    IF upper(COALESCE(v_new_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
      RAISE EXCEPTION 'Target account currency mismatch';
    END IF;
  ELSE
    v_new_balance := v_old_balance;
  END IF;

  IF p_old_fee_tx_id IS NOT NULL THEN
    SELECT amount, account_id INTO v_old_fee_amount, v_old_fee_account_id
    FROM public.transactions
    WHERE id = p_old_fee_tx_id AND user_id = p_user_id AND stock_trade_id = p_trade_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Linked fee transaction not found';
    END IF;
  END IF;

  IF p_day_start_utc IS NOT NULL AND p_day_end_utc IS NOT NULL THEN
    SELECT
      COALESCE(SUM(net_amount), 0),
      COALESCE(BOOL_OR(COALESCE(stamp_duty,0) > 0), FALSE)
    INTO v_same_day_volume, v_stamp_already_charged
    FROM public.stock_trades
    WHERE user_id = p_user_id
      AND account_id = p_new_account_id
      AND id <> p_trade_id
      AND trade_date >= p_day_start_utc
      AND trade_date < p_day_end_utc;

    v_stamp_should_apply := (upper(COALESCE(p_currency,'IDR')) = 'IDR')
      AND (NOT v_stamp_already_charged)
      AND ((v_same_day_volume + COALESCE(p_net_amount,0)) > 10000000);
    v_stamp := CASE WHEN v_stamp_should_apply THEN 10000 ELSE 0 END;
  END IF;

  IF v_stamp < 0 THEN RAISE EXCEPTION 'Stamp duty must be non-negative'; END IF;

  IF p_day_start_utc IS NOT NULL AND p_day_end_utc IS NOT NULL AND p_realized_pnl IS NOT NULL THEN
    IF v_trade_type = 'sell' THEN
      v_final_realized := COALESCE(p_net_amount,0) - COALESCE(p_buy_cost,0) - v_stamp;
    ELSE
      v_final_realized := 0;
    END IF;
  END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect + COALESCE(v_old_fee_amount,0) - v_stamp;
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts
    SET current_balance = v_old_balance - p_old_gross_effect + p_new_gross_effect,
        updated_at = now()
    WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    v_old_next := v_old_balance - p_old_gross_effect + COALESCE(v_old_fee_amount,0);
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect - v_stamp;
    IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
    UPDATE public.accounts
    SET current_balance = v_old_balance - p_old_gross_effect,
        updated_at = now()
    WHERE id = p_old_account_id AND user_id = p_user_id;
    UPDATE public.accounts
    SET current_balance = v_new_balance + p_new_gross_effect,
        updated_at = now()
    WHERE id = p_new_account_id AND user_id = p_user_id;
  END IF;

  IF p_old_fee_tx_id IS NOT NULL THEN
    DELETE FROM public.transactions WHERE id = p_old_fee_tx_id AND user_id = p_user_id AND stock_trade_id = p_trade_id;
  END IF;
  IF v_stamp > 0 THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, stock_trade_id)
    VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', v_stamp, upper(COALESCE(p_currency,'IDR')), p_new_fee_description, p_trade_date, p_trade_id);
  END IF;

  UPDATE public.stock_trades
  SET account_id = p_new_account_id,
      ticker = v_new_ticker,
      currency = upper(COALESCE(p_currency,'IDR')),
      lots = p_lots,
      shares = p_shares,
      price_per_share = p_price_per_share,
      net_amount = p_net_amount,
      buy_cost = COALESCE(p_buy_cost, buy_cost),
      realized_pnl = COALESCE(v_final_realized, realized_pnl),
      stamp_duty = v_stamp,
      skip_cash_impact = false,
      notes = p_notes,
      trade_date = p_trade_date
  WHERE id = p_trade_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

  PERFORM public.sync_stock_holding(p_user_id, p_old_account_id, v_old_ticker);
  IF p_new_account_id <> p_old_account_id OR v_new_ticker <> v_old_ticker THEN
    PERFORM public.sync_stock_holding(p_user_id, p_new_account_id, v_new_ticker);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,NUMERIC,NUMERIC,BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,NUMERIC,NUMERIC,BOOLEAN) TO authenticated;


-- UPDATE CRYPTO (overrides 092) - skip_cash_impact support (same-mode edits; transitions blocked in app)
DROP FUNCTION IF EXISTS public.atomic_update_crypto_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,BOOLEAN,UUID,TEXT);
CREATE OR REPLACE FUNCTION public.atomic_update_crypto_trade(
  p_user_id UUID,
  p_trade_id UUID,
  p_old_account_id UUID,
  p_new_account_id UUID,
  p_old_gross_effect NUMERIC,
  p_new_gross_effect NUMERIC,
  p_currency TEXT,
  p_fee_currency TEXT,
  p_quantity NUMERIC,
  p_requested_amount NUMERIC,
  p_gross_amount NUMERIC,
  p_fee_amount NUMERIC,
  p_price_per_unit NUMERIC,
  p_cost_basis NUMERIC,
  p_realized_pnl NUMERIC,
  p_notes TEXT,
  p_trade_date TIMESTAMPTZ,
  p_has_old_fee_tx BOOLEAN,
  p_new_fee_category_id UUID,
  p_new_fee_description TEXT,
  p_skip_cash_impact BOOLEAN DEFAULT false
) RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_old_balance NUMERIC;
  v_new_balance NUMERIC;
  v_old_next NUMERIC;
  v_new_next NUMERIC;
  v_symbol TEXT;
  v_trade_account_id UUID;
  v_old_currency TEXT;
  v_new_currency TEXT;
  v_old_type TEXT;
  v_new_type TEXT;
  v_old_fee_amount NUMERIC := 0;
  v_skip BOOLEAN := COALESCE(p_skip_cash_impact,false);
  v_old_skip BOOLEAN := false;
  v_fee NUMERIC := COALESCE(p_fee_amount,0);
BEGIN
  SELECT upper(symbol), account_id, COALESCE(skip_cash_impact,false) INTO v_symbol, v_trade_account_id, v_old_skip
  FROM public.crypto_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF v_symbol IS NULL THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF v_trade_account_id IS DISTINCT FROM p_old_account_id THEN RAISE EXCEPTION 'Trade account mismatch'; END IF;

  IF v_skip OR v_old_skip THEN
    -- no-cash path (app blocks mode transitions; keep safe)
    IF NOT v_old_skip THEN
      SELECT current_balance INTO v_old_balance FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
      v_old_next := v_old_balance - p_old_gross_effect;
      IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
      UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
    END IF;
    DELETE FROM public.transactions WHERE crypto_trade_id = p_trade_id AND user_id = p_user_id;

    IF (NOT v_skip) AND v_old_skip THEN
      -- skip -> cash (defensive): apply new effect on target
      SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
      FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
      v_new_next := v_new_balance + p_new_gross_effect - v_fee;
      IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
      UPDATE public.accounts SET current_balance = v_new_balance + p_new_gross_effect, updated_at = now() WHERE id = p_new_account_id AND user_id = p_user_id;
      IF v_fee > 0 THEN
        INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, crypto_trade_id)
        VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', v_fee, upper(COALESCE(p_fee_currency,p_currency,'IDR')), p_new_fee_description, p_trade_date, p_trade_id);
      END IF;
    ELSE
      v_fee := 0;
    END IF;

    UPDATE public.crypto_trades
    SET account_id = p_new_account_id,
        quantity = p_quantity,
        requested_amount = p_requested_amount,
        gross_amount = p_gross_amount,
        fee_amount = CASE WHEN (NOT v_skip AND v_old_skip) THEN v_fee ELSE 0 END,
        fee_currency = upper(COALESCE(p_fee_currency,p_currency,'IDR')),
        price_per_unit = p_price_per_unit,
        cost_basis = p_cost_basis,
        realized_pnl = p_realized_pnl,
        skip_cash_impact = v_skip,
        notes = p_notes,
        trade_date = p_trade_date
    WHERE id = p_trade_id AND user_id = p_user_id;
    PERFORM public.sync_crypto_holding(p_user_id, p_old_account_id, v_symbol);
    IF p_new_account_id IS DISTINCT FROM p_old_account_id THEN
      PERFORM public.sync_crypto_holding(p_user_id, p_new_account_id, v_symbol);
    END IF;
    RETURN;
  END IF;

  SELECT current_balance, currency, type INTO v_old_balance, v_old_currency, v_old_type
  FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
  IF v_old_type <> 'investment' THEN RAISE EXCEPTION 'Source account must be investment account'; END IF;
  IF upper(COALESCE(v_old_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN RAISE EXCEPTION 'Source account currency mismatch'; END IF;

  IF p_new_account_id IS DISTINCT FROM p_old_account_id THEN
    SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
    FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    IF v_new_type <> 'investment' THEN RAISE EXCEPTION 'Target account must be investment account'; END IF;
    IF upper(COALESCE(v_new_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN RAISE EXCEPTION 'Target account currency mismatch'; END IF;
  ELSE
    v_new_balance := v_old_balance;
  END IF;

  IF COALESCE(p_has_old_fee_tx, false) THEN
    SELECT COALESCE(SUM(amount), 0) INTO v_old_fee_amount
    FROM public.transactions
    WHERE crypto_trade_id = p_trade_id AND user_id = p_user_id;
  END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect + COALESCE(v_old_fee_amount,0) - COALESCE(p_fee_amount,0);
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts
    SET current_balance = v_old_balance - p_old_gross_effect + p_new_gross_effect,
        updated_at = now()
    WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    v_old_next := v_old_balance - p_old_gross_effect + COALESCE(v_old_fee_amount,0);
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect - COALESCE(p_fee_amount,0);
    IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
    UPDATE public.accounts
    SET current_balance = v_old_balance - p_old_gross_effect,
        updated_at = now()
    WHERE id = p_old_account_id AND user_id = p_user_id;
    UPDATE public.accounts
    SET current_balance = v_new_balance + p_new_gross_effect,
        updated_at = now()
    WHERE id = p_new_account_id AND user_id = p_user_id;
  END IF;

  DELETE FROM public.transactions WHERE crypto_trade_id = p_trade_id AND user_id = p_user_id;
  IF COALESCE(p_fee_amount,0) > 0 THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, crypto_trade_id)
    VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', p_fee_amount, upper(COALESCE(p_fee_currency,p_currency,'IDR')), p_new_fee_description, p_trade_date, p_trade_id);
  END IF;

  UPDATE public.crypto_trades
  SET account_id = p_new_account_id,
      quantity = p_quantity,
      requested_amount = p_requested_amount,
      gross_amount = p_gross_amount,
      fee_amount = p_fee_amount,
      fee_currency = upper(COALESCE(p_fee_currency,p_currency,'IDR')),
      price_per_unit = p_price_per_unit,
      cost_basis = p_cost_basis,
      realized_pnl = p_realized_pnl,
      skip_cash_impact = false,
      notes = p_notes,
      trade_date = p_trade_date
  WHERE id = p_trade_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

  PERFORM public.sync_crypto_holding(p_user_id, p_old_account_id, v_symbol);
  IF p_new_account_id IS DISTINCT FROM p_old_account_id THEN
    PERFORM public.sync_crypto_holding(p_user_id, p_new_account_id, v_symbol);
  END IF;
END;
$$;

-- UPDATE ETF (overrides 092) - skip_cash_impact support
DROP FUNCTION IF EXISTS public.atomic_update_etf_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT);
CREATE OR REPLACE FUNCTION public.atomic_update_etf_trade(
  p_user_id UUID,
  p_trade_id UUID,
  p_old_account_id UUID,
  p_new_account_id UUID,
  p_old_gross_effect NUMERIC,
  p_new_gross_effect NUMERIC,
  p_currency TEXT,
  p_quantity NUMERIC,
  p_price_per_unit NUMERIC,
  p_gross_amount NUMERIC,
  p_fee_amount NUMERIC,
  p_buy_cost NUMERIC,
  p_realized_pnl NUMERIC,
  p_notes TEXT,
  p_trade_date TIMESTAMPTZ,
  p_old_fee_tx_id UUID,
  p_new_fee_category_id UUID,
  p_new_fee_description TEXT,
  p_skip_cash_impact BOOLEAN DEFAULT false
) RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_old_balance NUMERIC;
  v_new_balance NUMERIC;
  v_old_next NUMERIC;
  v_new_next NUMERIC;
  v_ticker TEXT;
  v_trade_account_id UUID;
  v_old_currency TEXT;
  v_new_currency TEXT;
  v_old_type TEXT;
  v_new_type TEXT;
  v_old_fee_amount NUMERIC := 0;
  v_skip BOOLEAN := COALESCE(p_skip_cash_impact,false);
  v_old_skip BOOLEAN := false;
  v_fee NUMERIC := COALESCE(p_fee_amount,0);
BEGIN
  SELECT upper(ticker), account_id, COALESCE(skip_cash_impact,false) INTO v_ticker, v_trade_account_id, v_old_skip
  FROM public.etf_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF v_ticker IS NULL THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF v_trade_account_id IS DISTINCT FROM p_old_account_id THEN RAISE EXCEPTION 'Trade account mismatch'; END IF;

  IF v_skip OR v_old_skip THEN
    IF NOT v_old_skip THEN
      SELECT current_balance INTO v_old_balance FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
      v_old_next := v_old_balance - p_old_gross_effect;
      IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
      UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
    END IF;
    DELETE FROM public.transactions WHERE etf_trade_id = p_trade_id AND user_id = p_user_id;

    IF (NOT v_skip) AND v_old_skip THEN
      SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
      FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
      v_new_next := v_new_balance + p_new_gross_effect - v_fee;
      IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
      UPDATE public.accounts SET current_balance = v_new_balance + p_new_gross_effect, updated_at = now() WHERE id = p_new_account_id AND user_id = p_user_id;
      IF v_fee > 0 THEN
        INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, etf_trade_id)
        VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', v_fee, upper(COALESCE(p_currency,'IDR')), p_new_fee_description, p_trade_date, p_trade_id);
      END IF;
    ELSE
      v_fee := 0;
    END IF;

    UPDATE public.etf_trades
    SET account_id = p_new_account_id,
        quantity = p_quantity,
        price_per_unit = p_price_per_unit,
        gross_amount = p_gross_amount,
        fee_amount = CASE WHEN (NOT v_skip AND v_old_skip) THEN v_fee ELSE 0 END,
        buy_cost = p_buy_cost,
        realized_pnl = p_realized_pnl,
        skip_cash_impact = v_skip,
        notes = p_notes,
        trade_date = p_trade_date
    WHERE id = p_trade_id AND user_id = p_user_id;
    PERFORM public.sync_etf_holding(p_user_id, p_old_account_id, v_ticker);
    IF p_new_account_id IS DISTINCT FROM p_old_account_id THEN
      PERFORM public.sync_etf_holding(p_user_id, p_new_account_id, v_ticker);
    END IF;
    RETURN;
  END IF;

  SELECT current_balance, currency, type INTO v_old_balance, v_old_currency, v_old_type
  FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
  IF v_old_type <> 'investment' THEN RAISE EXCEPTION 'Source account must be investment account'; END IF;
  IF upper(COALESCE(v_old_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN RAISE EXCEPTION 'Source account currency mismatch'; END IF;

  IF p_new_account_id IS DISTINCT FROM p_old_account_id THEN
    SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
    FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    IF v_new_type <> 'investment' THEN RAISE EXCEPTION 'Target account must be investment account'; END IF;
    IF upper(COALESCE(v_new_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN RAISE EXCEPTION 'Target account currency mismatch'; END IF;
  ELSE
    v_new_balance := v_old_balance;
  END IF;

  IF p_old_fee_tx_id IS NOT NULL THEN
    SELECT COALESCE(amount,0) INTO v_old_fee_amount
    FROM public.transactions
    WHERE id = p_old_fee_tx_id AND user_id = p_user_id AND etf_trade_id = p_trade_id;
  END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect + COALESCE(v_old_fee_amount,0) - COALESCE(p_fee_amount,0);
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts
    SET current_balance = v_old_balance - p_old_gross_effect + p_new_gross_effect,
        updated_at = now()
    WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    v_old_next := v_old_balance - p_old_gross_effect + COALESCE(v_old_fee_amount,0);
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect - COALESCE(p_fee_amount,0);
    IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
    UPDATE public.accounts
    SET current_balance = v_old_balance - p_old_gross_effect,
        updated_at = now()
    WHERE id = p_old_account_id AND user_id = p_user_id;
    UPDATE public.accounts
    SET current_balance = v_new_balance + p_new_gross_effect,
        updated_at = now()
    WHERE id = p_new_account_id AND user_id = p_user_id;
  END IF;

  DELETE FROM public.transactions WHERE etf_trade_id = p_trade_id AND user_id = p_user_id;
  IF COALESCE(p_fee_amount,0) > 0 THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, etf_trade_id)
    VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', p_fee_amount, upper(COALESCE(p_currency,'IDR')), p_new_fee_description, p_trade_date, p_trade_id);
  END IF;

  UPDATE public.etf_trades
  SET account_id = p_new_account_id,
      quantity = p_quantity,
      price_per_unit = p_price_per_unit,
      gross_amount = p_gross_amount,
      fee_amount = p_fee_amount,
      buy_cost = p_buy_cost,
      realized_pnl = p_realized_pnl,
      skip_cash_impact = false,
      notes = p_notes,
      trade_date = p_trade_date
  WHERE id = p_trade_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

  PERFORM public.sync_etf_holding(p_user_id, p_old_account_id, v_ticker);
  IF p_new_account_id IS DISTINCT FROM p_old_account_id THEN
    PERFORM public.sync_etf_holding(p_user_id, p_new_account_id, v_ticker);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_update_crypto_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,BOOLEAN,UUID,TEXT,BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_update_crypto_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,BOOLEAN,UUID,TEXT,BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.atomic_update_etf_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_update_etf_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,BOOLEAN) TO authenticated;
