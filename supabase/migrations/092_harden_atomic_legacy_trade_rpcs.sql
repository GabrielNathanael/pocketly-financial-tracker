-- 092: Harden atomic legacy trade RPCs
-- Fixes P0 audit findings:
-- - stock RPC missing trade-exists/ownership guard before balance mutation
-- - validate p_old_account_id matches actual trade account
-- - validate target/source account currency and investment type
-- - raise on no-op trade update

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
  v_trade_account_id UUID;
  v_old_currency TEXT;
  v_new_currency TEXT;
  v_old_type TEXT;
  v_new_type TEXT;
BEGIN
  SELECT upper(ticker), account_id INTO v_ticker, v_trade_account_id
  FROM public.etf_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF v_ticker IS NULL THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF v_trade_account_id IS DISTINCT FROM p_old_account_id THEN
    RAISE EXCEPTION 'Trade account mismatch';
  END IF;

  SELECT current_balance, currency, type INTO v_old_balance, v_old_currency, v_old_type
  FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
  IF v_old_type <> 'investment' THEN RAISE EXCEPTION 'Source account must be investment account'; END IF;
  IF upper(COALESCE(v_old_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
    RAISE EXCEPTION 'Source account currency mismatch';
  END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect;
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
    FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    IF v_new_type <> 'investment' THEN RAISE EXCEPTION 'Target account must be investment account'; END IF;
    IF upper(COALESCE(v_new_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
      RAISE EXCEPTION 'Target account currency mismatch';
    END IF;
    v_old_next := v_old_balance - p_old_gross_effect;
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect;
    IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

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
  v_trade_account_id UUID;
  v_old_currency TEXT;
  v_new_currency TEXT;
  v_old_type TEXT;
  v_new_type TEXT;
BEGIN
  SELECT upper(symbol), account_id INTO v_symbol, v_trade_account_id
  FROM public.crypto_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF v_symbol IS NULL THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF v_trade_account_id IS DISTINCT FROM p_old_account_id THEN
    RAISE EXCEPTION 'Trade account mismatch';
  END IF;

  SELECT current_balance, currency, type INTO v_old_balance, v_old_currency, v_old_type
  FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
  IF v_old_type <> 'investment' THEN RAISE EXCEPTION 'Source account must be investment account'; END IF;
  IF upper(COALESCE(v_old_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
    RAISE EXCEPTION 'Source account currency mismatch';
  END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect;
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
    FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    IF v_new_type <> 'investment' THEN RAISE EXCEPTION 'Target account must be investment account'; END IF;
    IF upper(COALESCE(v_new_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
      RAISE EXCEPTION 'Target account currency mismatch';
    END IF;
    v_old_next := v_old_balance - p_old_gross_effect;
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect;
    IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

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
  v_trade_account_id UUID;
  v_trade_ticker TEXT;
  v_old_currency TEXT;
  v_new_currency TEXT;
  v_old_type TEXT;
  v_new_type TEXT;
BEGIN
  SELECT account_id, upper(ticker) INTO v_trade_account_id, v_trade_ticker
  FROM public.stock_trades
  WHERE id = p_trade_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF v_trade_account_id IS DISTINCT FROM p_old_account_id THEN
    RAISE EXCEPTION 'Trade account mismatch';
  END IF;
  -- keep old ticker aligned with actual row when caller passes stale value
  v_old_ticker := COALESCE(v_trade_ticker, v_old_ticker);

  SELECT current_balance, currency, type INTO v_old_balance, v_old_currency, v_old_type
  FROM public.accounts WHERE id = p_old_account_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
  IF v_old_type <> 'investment' THEN RAISE EXCEPTION 'Source account must be investment account'; END IF;
  IF upper(COALESCE(v_old_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
    RAISE EXCEPTION 'Source account currency mismatch';
  END IF;

  IF p_new_account_id = p_old_account_id THEN
    v_old_next := v_old_balance - p_old_gross_effect + p_new_gross_effect;
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = p_old_account_id AND user_id = p_user_id;
  ELSE
    SELECT current_balance, currency, type INTO v_new_balance, v_new_currency, v_new_type
    FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target account not found'; END IF;
    IF v_new_type <> 'investment' THEN RAISE EXCEPTION 'Target account must be investment account'; END IF;
    IF upper(COALESCE(v_new_currency, 'IDR')) <> upper(COALESCE(p_currency, 'IDR')) THEN
      RAISE EXCEPTION 'Target account currency mismatch';
    END IF;
    v_old_next := v_old_balance - p_old_gross_effect;
    IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on source account'; END IF;
    v_new_next := v_new_balance + p_new_gross_effect;
    IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance on target account'; END IF;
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;

  PERFORM public.sync_stock_holding(p_user_id, p_old_account_id, v_old_ticker);
  IF p_new_account_id <> p_old_account_id OR v_new_ticker <> v_old_ticker THEN
    PERFORM public.sync_stock_holding(p_user_id, p_new_account_id, v_new_ticker);
  END IF;
END;
$$;
