-- 098: Harden stock trade update RPC (P2: #11 TOCTOU stamp duty, #12 orphan stamp duty/balance guard, #14 fee tx ownership binding)
-- Replaces atomic_update_stock_trade with atomic fee-balance guarding and optional day-window stamp-duty validation.

DROP FUNCTION IF EXISTS public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,TEXT);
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
  p_realized_pnl NUMERIC DEFAULT NULL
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

  -- Lock/resolve old fee tx (must belong to this trade/user). #14
  IF p_old_fee_tx_id IS NOT NULL THEN
    SELECT amount, account_id INTO v_old_fee_amount, v_old_fee_account_id
    FROM public.transactions
    WHERE id = p_old_fee_tx_id AND user_id = p_user_id AND stock_trade_id = p_trade_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Linked fee transaction not found';
    END IF;
  END IF;

  -- #11: when day bounds are provided, recompute stamp duty atomically.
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

  -- Keep realized_pnl consistent when stamp duty is recomputed atomically (#11/#16).
  IF p_day_start_utc IS NOT NULL AND p_day_end_utc IS NOT NULL AND p_realized_pnl IS NOT NULL THEN
    IF v_trade_type = 'sell' THEN
      v_final_realized := COALESCE(p_net_amount,0) - COALESCE(p_buy_cost,0) - v_stamp;
    ELSE
      v_final_realized := 0;
    END IF;
  END IF;

  -- Gross balance effects + fee trigger effects. #12
  IF p_new_account_id = p_old_account_id THEN
    -- manual gross delta; old fee deletion trigger credits v_old_fee_amount; new fee insert trigger debits v_stamp
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect + COALESCE(v_old_fee_amount,0) - v_stamp;
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    -- apply gross delta only; triggers handle fee credit/debit
    UPDATE public.accounts
    SET current_balance = v_old_balance - p_old_gross_effect + p_new_gross_effect,
        updated_at = now()
    WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    v_old_next := v_old_balance - p_old_gross_effect + COALESCE(v_old_fee_amount,0); -- old fee trigger credits back
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect - v_stamp; -- new fee trigger debits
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

REVOKE ALL ON FUNCTION public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,NUMERIC,NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_update_stock_trade(UUID,UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,NUMERIC,NUMERIC) TO authenticated;


-- Also harden create_stock_trade for #11 TOCTOU (day-bounds stamp duty recompute).
DROP FUNCTION IF EXISTS public.atomic_create_stock_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT);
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
  p_day_end_utc TIMESTAMPTZ DEFAULT NULL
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
BEGIN
  IF p_type NOT IN ('buy','sell') THEN RAISE EXCEPTION 'Invalid trade type'; END IF;
  IF v_gross <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'Fee must be non-negative'; END IF;

  SELECT current_balance INTO v_balance
  FROM public.accounts
  WHERE id = p_account_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;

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

  INSERT INTO public.stock_trades (
    user_id, account_id, holding_id, ticker, currency, type,
    net_amount, buy_cost, realized_pnl, lots, shares, price_per_share,
    stamp_duty, notes, trade_date
  ) VALUES (
    p_user_id, p_account_id, NULL, upper(trim(p_ticker)), upper(COALESCE(p_currency,'IDR')), p_type,
    v_gross, COALESCE(p_buy_cost,0), COALESCE(p_realized_pnl,0), p_lots, p_shares, p_price_per_share,
    v_fee, p_notes, p_trade_date
  ) RETURNING id INTO v_trade_id;

  IF v_fee > 0 THEN
    INSERT INTO public.transactions (
      user_id, account_id, category_id, stock_trade_id, type, amount, currency, description, transaction_date
    ) VALUES (
      p_user_id, p_account_id, p_fee_category_id, v_trade_id, 'expense', v_fee, upper(COALESCE(p_currency,'IDR')), p_fee_description, p_trade_date
    );
  END IF;

  RETURN v_trade_id;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_create_stock_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,TIMESTAMPTZ,TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_create_stock_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT,TIMESTAMPTZ,TIMESTAMPTZ) TO authenticated;
