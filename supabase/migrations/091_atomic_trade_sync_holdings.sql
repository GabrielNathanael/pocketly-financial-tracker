-- 091: Make holding sync atomic with legacy trade updates
-- Adds SQL holding-replay functions and replaces atomic_update_* RPCs to sync holdings
-- inside the same DB transaction.

CREATE OR REPLACE FUNCTION public.sync_etf_holding(p_user_id UUID, p_account_id UUID, p_ticker TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_ticker TEXT := upper(trim(p_ticker));
  v_currency TEXT := 'IDR';
  v_qty NUMERIC := 0;
  v_cost NUMERIC := 0;
  v_cur_cost NUMERIC := 0;
  v_replay_realized NUMERIC := 0;
  v_holding_id UUID;
  v_holding_broker TEXT;
  v_holding_notes TEXT;
  r RECORD;
BEGIN
  SELECT currency INTO v_currency FROM public.accounts WHERE id = p_account_id AND user_id = p_user_id;
  IF v_currency IS NULL THEN v_currency := 'IDR'; END IF;

  FOR r IN
    SELECT id, type, quantity, gross_amount, fee_amount, buy_cost, realized_pnl
    FROM public.etf_trades
    WHERE user_id = p_user_id AND account_id = p_account_id AND upper(ticker) = v_ticker
    ORDER BY trade_date ASC, created_at ASC, id ASC
  LOOP
    IF r.type = 'buy' THEN
      v_qty := v_qty + COALESCE(r.quantity, 0);
      v_cost := v_cost + COALESCE(r.buy_cost, 0);
    ELSE
      IF v_qty > 0 THEN
        v_cur_cost := (COALESCE(r.quantity, 0) / v_qty) * v_cost;
      ELSE
        v_cur_cost := 0;
      END IF;
      v_replay_realized := COALESCE(r.gross_amount, 0) - COALESCE(r.fee_amount, 0) - v_cur_cost;
      IF ABS(COALESCE(r.buy_cost, 0) - v_cur_cost) > 0.005 OR ABS(COALESCE(r.realized_pnl, 0) - v_replay_realized) > 0.005 THEN
        UPDATE public.etf_trades
        SET buy_cost = v_cur_cost, realized_pnl = v_replay_realized
        WHERE id = r.id AND user_id = p_user_id;
      END IF;
      v_qty := GREATEST(0, v_qty - COALESCE(r.quantity, 0));
      v_cost := GREATEST(0, v_cost - v_cur_cost);
    END IF;
  END LOOP;

  SELECT id, broker_name, notes INTO v_holding_id, v_holding_broker, v_holding_notes
  FROM public.etf_holdings
  WHERE user_id = p_user_id AND account_id = p_account_id AND upper(ticker) = v_ticker
  LIMIT 1;

  IF v_qty <= 0.000001 THEN
    IF v_holding_id IS NOT NULL THEN
      DELETE FROM public.etf_holdings WHERE id = v_holding_id AND user_id = p_user_id;
    END IF;
    RETURN;
  END IF;

  IF v_holding_id IS NOT NULL THEN
    UPDATE public.etf_holdings
    SET currency = v_currency,
        quantity = v_qty,
        total_cost = v_cost,
        avg_buy_price = CASE WHEN v_qty > 0 THEN v_cost / v_qty ELSE 0 END,
        updated_at = now()
    WHERE id = v_holding_id AND user_id = p_user_id;
  ELSE
    INSERT INTO public.etf_holdings (user_id, account_id, ticker, currency, quantity, total_cost, avg_buy_price, broker_name, notes, updated_at)
    VALUES (p_user_id, p_account_id, v_ticker, v_currency, v_qty, v_cost, CASE WHEN v_qty > 0 THEN v_cost / v_qty ELSE 0 END, NULL, NULL, now());
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_crypto_holding(p_user_id UUID, p_account_id UUID, p_symbol TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_symbol TEXT := upper(trim(p_symbol));
  v_currency TEXT := 'IDR';
  v_qty NUMERIC := 0;
  v_cost NUMERIC := 0;
  v_cur_cost NUMERIC := 0;
  v_replay_realized NUMERIC := 0;
  v_holding_id UUID;
  v_holding_name TEXT;
  v_holding_notes TEXT;
  r RECORD;
BEGIN
  SELECT currency INTO v_currency FROM public.accounts WHERE id = p_account_id AND user_id = p_user_id;
  IF v_currency IS NULL THEN v_currency := 'IDR'; END IF;

  FOR r IN
    SELECT id, type, quantity, gross_amount, fee_amount, cost_basis, realized_pnl
    FROM public.crypto_trades
    WHERE user_id = p_user_id AND account_id = p_account_id AND upper(symbol) = v_symbol
    ORDER BY trade_date ASC, created_at ASC, id ASC
  LOOP
    IF r.type = 'buy' THEN
      v_qty := v_qty + COALESCE(r.quantity, 0);
      v_cost := v_cost + COALESCE(r.cost_basis, 0);
    ELSE
      IF v_qty > 0 THEN
        v_cur_cost := (COALESCE(r.quantity, 0) / v_qty) * v_cost;
      ELSE
        v_cur_cost := 0;
      END IF;
      v_replay_realized := COALESCE(r.gross_amount, 0) - COALESCE(r.fee_amount, 0) - v_cur_cost;
      IF ABS(COALESCE(r.cost_basis, 0) - v_cur_cost) > 0.005 OR ABS(COALESCE(r.realized_pnl, 0) - v_replay_realized) > 0.005 THEN
        UPDATE public.crypto_trades
        SET cost_basis = v_cur_cost, realized_pnl = v_replay_realized
        WHERE id = r.id AND user_id = p_user_id;
      END IF;
      v_qty := GREATEST(0, v_qty - COALESCE(r.quantity, 0));
      v_cost := GREATEST(0, v_cost - v_cur_cost);
    END IF;
  END LOOP;

  SELECT id, name, notes INTO v_holding_id, v_holding_name, v_holding_notes
  FROM public.crypto_holdings
  WHERE user_id = p_user_id AND account_id = p_account_id AND upper(symbol) = v_symbol
  LIMIT 1;

  IF v_qty <= 0.000000000001 THEN
    IF v_holding_id IS NOT NULL THEN
      DELETE FROM public.crypto_holdings WHERE id = v_holding_id AND user_id = p_user_id;
    END IF;
    RETURN;
  END IF;

  IF v_holding_id IS NOT NULL THEN
    UPDATE public.crypto_holdings
    SET quantity = v_qty,
        cost_basis = v_cost,
        average_buy_price = CASE WHEN v_qty > 0 THEN v_cost / v_qty ELSE 0 END,
        price_currency = v_currency,
        updated_at = now()
    WHERE id = v_holding_id AND user_id = p_user_id;
  ELSE
    INSERT INTO public.crypto_holdings (user_id, account_id, symbol, name, quantity, cost_basis, average_buy_price, price_currency, notes, updated_at)
    VALUES (p_user_id, p_account_id, v_symbol, COALESCE(v_holding_name, v_symbol), v_qty, v_cost, CASE WHEN v_qty > 0 THEN v_cost / v_qty ELSE 0 END, v_currency, NULL, now());
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_stock_holding(p_user_id UUID, p_account_id UUID, p_ticker TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_ticker TEXT := upper(trim(p_ticker));
  v_currency TEXT := 'IDR';
  v_lots NUMERIC := 0;
  v_shares NUMERIC := 0;
  v_cost NUMERIC := 0;
  v_trade_lots NUMERIC := 0;
  v_trade_shares NUMERIC := 0;
  v_buy_cost NUMERIC := 0;
  v_realized NUMERIC := 0;
  v_holding_id UUID;
  v_has_trade BOOLEAN := FALSE;
  r RECORD;
BEGIN
  SELECT currency INTO v_currency FROM public.accounts WHERE id = p_account_id AND user_id = p_user_id;
  IF v_currency IS NULL THEN v_currency := 'IDR'; END IF;

  FOR r IN
    SELECT id, type, lots, shares, net_amount, price_per_share, buy_cost, realized_pnl
    FROM public.stock_trades
    WHERE user_id = p_user_id AND account_id = p_account_id AND upper(ticker) = v_ticker
    ORDER BY trade_date ASC, created_at ASC, id ASC
  LOOP
    v_has_trade := TRUE;
    v_trade_lots := COALESCE(NULLIF(r.lots, 0), NULLIF(r.shares, 0) / 100.0, 0);
    v_trade_shares := COALESCE(NULLIF(r.shares, 0), ROUND(v_trade_lots * 100));
    IF v_trade_lots <= 0 AND v_trade_shares <= 0 AND COALESCE(r.net_amount, 0) > 0 THEN
      IF COALESCE(r.price_per_share, 0) > 0 THEN
        v_trade_shares := ROUND(COALESCE(r.net_amount, 0) / r.price_per_share);
        v_trade_lots := v_trade_shares / 100.0;
      ELSE
        v_trade_lots := GREATEST(1, ROUND(COALESCE(r.net_amount, 0) / 1000000.0));
        v_trade_shares := v_trade_lots * 100;
      END IF;
    END IF;

    IF r.type = 'buy' THEN
      v_lots := v_lots + v_trade_lots;
      v_shares := v_shares + v_trade_shares;
      v_cost := v_cost + COALESCE(r.net_amount, 0);
    ELSE
      IF v_lots > 0 THEN
        v_buy_cost := LEAST(v_cost, (v_trade_lots / v_lots) * v_cost);
      ELSE
        v_buy_cost := 0;
      END IF;
      v_realized := COALESCE(r.net_amount, 0) - v_buy_cost;
      IF ABS(COALESCE(r.buy_cost, 0) - v_buy_cost) > 0.005 OR ABS(COALESCE(r.realized_pnl, 0) - v_realized) > 0.005 THEN
        UPDATE public.stock_trades
        SET buy_cost = v_buy_cost, realized_pnl = v_realized
        WHERE id = r.id AND user_id = p_user_id;
      END IF;
      v_lots := GREATEST(0, v_lots - v_trade_lots);
      v_shares := GREATEST(0, v_shares - v_trade_shares);
      v_cost := GREATEST(0, v_cost - v_buy_cost);
    END IF;
  END LOOP;

  SELECT id INTO v_holding_id
  FROM public.stock_holdings
  WHERE user_id = p_user_id AND account_id = p_account_id AND upper(ticker) = v_ticker
  LIMIT 1;

  IF NOT v_has_trade OR v_lots <= 0 OR v_cost <= 0 THEN
    IF v_holding_id IS NOT NULL THEN
      DELETE FROM public.stock_holdings WHERE id = v_holding_id AND user_id = p_user_id;
    END IF;
    RETURN;
  END IF;

  IF v_holding_id IS NOT NULL THEN
    UPDATE public.stock_holdings
    SET currency = v_currency,
        lots = v_lots,
        total_shares = v_shares,
        total_cost = v_cost,
        avg_buy_price = CASE WHEN v_shares > 0 THEN v_cost / v_shares ELSE 0 END,
        updated_at = now()
    WHERE id = v_holding_id AND user_id = p_user_id;
  ELSE
    INSERT INTO public.stock_holdings (user_id, account_id, ticker, currency, lots, total_shares, total_cost, avg_buy_price, updated_at)
    VALUES (p_user_id, p_account_id, v_ticker, v_currency, v_lots, v_shares, v_cost, CASE WHEN v_shares > 0 THEN v_cost / v_shares ELSE 0 END, now());
  END IF;
END;
$$;

-- Replace atomic update RPCs to sync holdings inside the same transaction.
DROP FUNCTION IF EXISTS public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT);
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
  p_new_fee_description TEXT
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
BEGIN
  SELECT upper(ticker) INTO v_ticker FROM public.etf_trades WHERE id = p_trade_id AND user_id = p_user_id;
  IF v_ticker IS NULL THEN RAISE EXCEPTION 'Trade not found'; END IF;

  SELECT current_balance INTO v_old_balance FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect;
    IF v_old_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    SELECT current_balance INTO v_new_balance FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    v_old_next := v_old_balance - p_old_gross_effect;
    IF v_old_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect;
    IF v_new_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
    UPDATE public.accounts SET current_balance = v_new_next, updated_at = now() WHERE id = p_new_account_id AND user_id = p_user_id;
  END IF;

  IF p_old_fee_tx_id IS NOT NULL THEN
    DELETE FROM public.transactions WHERE id = p_old_fee_tx_id AND user_id = p_user_id;
  END IF;
  IF p_fee_amount > 0 THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, etf_trade_id)
    VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', p_fee_amount, p_currency, p_new_fee_description, p_trade_date, p_trade_id);
  END IF;

  UPDATE public.etf_trades
  SET account_id = p_new_account_id,
      currency = p_currency,
      quantity = p_quantity,
      price_per_unit = p_price_per_unit,
      gross_amount = p_gross_amount,
      fee_amount = p_fee_amount,
      buy_cost = p_buy_cost,
      realized_pnl = p_realized_pnl,
      notes = p_notes,
      trade_date = p_trade_date
  WHERE id = p_trade_id AND user_id = p_user_id;

  PERFORM public.sync_etf_holding(p_user_id, p_old_account_id, v_ticker);
  IF p_new_account_id <> p_old_account_id THEN
    PERFORM public.sync_etf_holding(p_user_id, p_new_account_id, v_ticker);
  END IF;
END;
$$;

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
  p_new_fee_description TEXT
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
BEGIN
  SELECT upper(symbol) INTO v_symbol FROM public.crypto_trades WHERE id = p_trade_id AND user_id = p_user_id;
  IF v_symbol IS NULL THEN RAISE EXCEPTION 'Trade not found'; END IF;

  SELECT current_balance INTO v_old_balance FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect;
    IF v_old_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    SELECT current_balance INTO v_new_balance FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    v_old_next := v_old_balance - p_old_gross_effect;
    IF v_old_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect;
    IF v_new_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
    UPDATE public.accounts SET current_balance = v_new_next, updated_at = now() WHERE id = p_new_account_id AND user_id = p_user_id;
  END IF;

  IF p_has_old_fee_tx THEN
    DELETE FROM public.transactions WHERE crypto_trade_id = p_trade_id AND user_id = p_user_id;
  END IF;
  IF p_fee_amount > 0 THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, crypto_trade_id)
    VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', p_fee_amount, COALESCE(p_fee_currency, p_currency), p_new_fee_description, p_trade_date, p_trade_id);
  END IF;

  UPDATE public.crypto_trades
  SET account_id = p_new_account_id,
      currency = p_currency,
      quantity = p_quantity,
      requested_amount = p_requested_amount,
      gross_amount = p_gross_amount,
      fee_amount = p_fee_amount,
      price_per_unit = p_price_per_unit,
      cost_basis = p_cost_basis,
      realized_pnl = p_realized_pnl,
      notes = p_notes,
      trade_date = p_trade_date
  WHERE id = p_trade_id AND user_id = p_user_id;

  PERFORM public.sync_crypto_holding(p_user_id, p_old_account_id, v_symbol);
  IF p_new_account_id <> p_old_account_id THEN
    PERFORM public.sync_crypto_holding(p_user_id, p_new_account_id, v_symbol);
  END IF;
END;
$$;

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
  p_old_ticker TEXT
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
BEGIN
  SELECT current_balance INTO v_old_balance FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect;
    IF v_old_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    SELECT current_balance INTO v_new_balance FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    v_old_next := v_old_balance - p_old_gross_effect;
    IF v_old_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect;
    IF v_new_next < 0 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
    UPDATE public.accounts SET current_balance = v_new_next, updated_at = now() WHERE id = p_new_account_id AND user_id = p_user_id;
  END IF;

  IF p_old_fee_tx_id IS NOT NULL THEN
    DELETE FROM public.transactions WHERE id = p_old_fee_tx_id AND user_id = p_user_id;
  END IF;
  IF p_stamp_duty > 0 THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date, stock_trade_id)
    VALUES (p_user_id, p_new_account_id, p_new_fee_category_id, 'expense', p_stamp_duty, p_currency, p_new_fee_description, p_trade_date, p_trade_id);
  END IF;

  UPDATE public.stock_trades
  SET account_id = p_new_account_id,
      ticker = v_new_ticker,
      currency = p_currency,
      lots = p_lots,
      shares = p_shares,
      price_per_share = p_price_per_share,
      net_amount = p_net_amount,
      stamp_duty = p_stamp_duty,
      notes = p_notes,
      trade_date = p_trade_date
  WHERE id = p_trade_id AND user_id = p_user_id;

  PERFORM public.sync_stock_holding(p_user_id, p_old_account_id, v_old_ticker);
  IF p_new_account_id <> p_old_account_id OR v_new_ticker <> v_old_ticker THEN
    PERFORM public.sync_stock_holding(p_user_id, p_new_account_id, v_new_ticker);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_etf_holding(UUID,UUID,TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sync_crypto_holding(UUID,UUID,TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sync_stock_holding(UUID,UUID,TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_etf_holding(UUID,UUID,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_crypto_holding(UUID,UUID,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_stock_holding(UUID,UUID,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,TEXT) TO authenticated;
-- existing ETF/crypto function signatures unchanged; grants from 090 remain valid.
