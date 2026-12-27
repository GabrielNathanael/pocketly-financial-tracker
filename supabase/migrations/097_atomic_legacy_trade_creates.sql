-- 097: Atomic create/record for legacy trades (W1/W2 decision 2B)
-- Money + trade row + fee tx are atomic in one DB transaction.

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
  p_fee_description TEXT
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
BEGIN
  IF p_type NOT IN ('buy','sell') THEN RAISE EXCEPTION 'Invalid trade type'; END IF;
  IF v_gross <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'Fee must be non-negative'; END IF;

  SELECT current_balance INTO v_balance
  FROM public.accounts
  WHERE id = p_account_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;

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
  p_fee_description TEXT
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
BEGIN
  IF p_type NOT IN ('buy','sell') THEN RAISE EXCEPTION 'Invalid trade type'; END IF;
  IF v_gross <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'Fee must be non-negative'; END IF;
  IF p_type = 'sell' AND v_fee > v_gross + 0.0000001 THEN RAISE EXCEPTION 'Fee exceeds gross'; END IF;

  SELECT current_balance INTO v_balance
  FROM public.accounts
  WHERE id = p_account_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;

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

  INSERT INTO public.etf_trades (
    user_id, account_id, ticker, currency, type, quantity, price_per_unit,
    gross_amount, fee_amount, buy_cost, realized_pnl, notes, trade_date
  ) VALUES (
    p_user_id, p_account_id, upper(trim(p_ticker)), upper(COALESCE(p_currency,'IDR')), p_type, p_quantity, p_price_per_unit,
    v_gross, v_fee, COALESCE(p_buy_cost,0), COALESCE(p_realized_pnl,0), p_notes, p_trade_date
  ) RETURNING id INTO v_trade_id;

  IF v_fee > 0 THEN
    INSERT INTO public.transactions (
      user_id, account_id, category_id, etf_trade_id, type, amount, currency, description, transaction_date
    ) VALUES (
      p_user_id, p_account_id, p_fee_category_id, v_trade_id, 'expense', v_fee, upper(COALESCE(p_currency,'IDR')), p_fee_description, p_trade_date
    );
  END IF;

  RETURN v_trade_id;
END;
$$;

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
  p_fee_description TEXT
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
BEGIN
  IF p_type NOT IN ('buy','sell') THEN RAISE EXCEPTION 'Invalid trade type'; END IF;
  IF v_gross <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF v_fee < 0 THEN RAISE EXCEPTION 'Fee must be non-negative'; END IF;
  IF p_type = 'sell' AND v_fee > v_gross + 0.0000001 THEN RAISE EXCEPTION 'Fee exceeds gross'; END IF;

  SELECT current_balance INTO v_balance
  FROM public.accounts
  WHERE id = p_account_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;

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

  INSERT INTO public.crypto_trades (
    user_id, account_id, holding_id, symbol, type, quantity, requested_amount,
    gross_amount, fee_amount, fee_currency, currency, price_per_unit, cost_basis, realized_pnl,
    notes, trade_date
  ) VALUES (
    p_user_id, p_account_id, NULL, upper(trim(p_symbol)), p_type, p_quantity, p_requested_amount,
    v_gross, v_fee, upper(COALESCE(p_fee_currency, p_currency, 'IDR')), upper(COALESCE(p_currency,'IDR')), p_price_per_unit, COALESCE(p_cost_basis,0), COALESCE(p_realized_pnl,0),
    p_notes, p_trade_date
  ) RETURNING id INTO v_trade_id;

  IF v_fee > 0 THEN
    INSERT INTO public.transactions (
      user_id, account_id, category_id, crypto_trade_id, type, amount, currency, description, transaction_date
    ) VALUES (
      p_user_id, p_account_id, p_fee_category_id, v_trade_id, 'expense', v_fee, upper(COALESCE(p_fee_currency, p_currency, 'IDR')), p_fee_description, p_trade_date
    );
  END IF;

  RETURN v_trade_id;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_create_stock_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_create_etf_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_create_crypto_trade(UUID,UUID,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_create_stock_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_create_etf_trade(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_create_crypto_trade(UUID,UUID,TEXT,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TIMESTAMPTZ,UUID,TEXT) TO authenticated;
