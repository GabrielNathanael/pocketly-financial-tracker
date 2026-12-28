-- 104: Allow skip-cash legacy trades without account (null account_id bucket)
-- Makes sync_*_holding functions null-safe and removes account-required guard
-- from create RPCs when skip_cash_impact is true.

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
  IF p_account_id IS NOT NULL THEN
    SELECT currency INTO v_currency FROM public.accounts WHERE id = p_account_id AND user_id = p_user_id;
  END IF;
  IF v_currency IS NULL THEN
    SELECT currency INTO v_currency FROM public.stock_trades
    WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(ticker) = v_ticker
    ORDER BY trade_date DESC, created_at DESC LIMIT 1;
  END IF;
  IF v_currency IS NULL THEN v_currency := 'IDR'; END IF;

  FOR r IN
    SELECT id, type, lots, shares, net_amount, price_per_share, buy_cost, realized_pnl, stamp_duty
    FROM public.stock_trades
    WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(ticker) = v_ticker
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
      v_realized := COALESCE(r.net_amount, 0) - v_buy_cost - COALESCE(r.stamp_duty, 0);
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
  WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(ticker) = v_ticker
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
    INSERT INTO public.stock_holdings (user_id, account_id, ticker, currency, lots, total_shares, total_cost, avg_buy_price, notes, updated_at)
    VALUES (p_user_id, p_account_id, v_ticker, v_currency, v_lots, v_shares, v_cost, CASE WHEN v_shares > 0 THEN v_cost / v_shares ELSE 0 END, NULL, now());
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
  IF p_account_id IS NOT NULL THEN
    SELECT currency INTO v_currency FROM public.accounts WHERE id = p_account_id AND user_id = p_user_id;
  END IF;
  IF v_currency IS NULL THEN
    SELECT currency INTO v_currency FROM public.crypto_trades
    WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(symbol) = v_symbol
    ORDER BY trade_date DESC, created_at DESC LIMIT 1;
  END IF;
  IF v_currency IS NULL THEN v_currency := 'IDR'; END IF;

  FOR r IN
    SELECT id, type, quantity, gross_amount, fee_amount, cost_basis, realized_pnl
    FROM public.crypto_trades
    WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(symbol) = v_symbol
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
  WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(symbol) = v_symbol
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
        updated_at = now()
    WHERE id = v_holding_id AND user_id = p_user_id;
  ELSE
    INSERT INTO public.crypto_holdings (user_id, account_id, symbol, name, quantity, cost_basis, average_buy_price, price_currency, notes, updated_at)
    VALUES (p_user_id, p_account_id, v_symbol, v_holding_name, v_qty, v_cost, CASE WHEN v_qty > 0 THEN v_cost / v_qty ELSE 0 END, v_currency, NULL, now());
  END IF;
END;
$$;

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
  IF p_account_id IS NOT NULL THEN
    SELECT currency INTO v_currency FROM public.accounts WHERE id = p_account_id AND user_id = p_user_id;
  END IF;
  IF v_currency IS NULL THEN
    SELECT currency INTO v_currency FROM public.etf_trades
    WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(ticker) = v_ticker
    ORDER BY trade_date DESC, created_at DESC LIMIT 1;
  END IF;
  IF v_currency IS NULL THEN v_currency := 'IDR'; END IF;

  FOR r IN
    SELECT id, type, quantity, gross_amount, fee_amount, buy_cost, realized_pnl
    FROM public.etf_trades
    WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(ticker) = v_ticker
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
  WHERE user_id = p_user_id AND account_id IS NOT DISTINCT FROM p_account_id AND upper(ticker) = v_ticker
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
