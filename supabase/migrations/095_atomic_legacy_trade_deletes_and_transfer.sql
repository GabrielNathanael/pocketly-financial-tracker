-- 095: Atomic/CAS-safe deletes for legacy trades + atomic cash transfer
-- Addresses W1/W2: no snapshot-restore rollbacks; money + rows mutate in one DB tx.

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

  DELETE FROM public.transactions
  WHERE stock_trade_id = p_trade_id AND user_id = p_user_id;

  DELETE FROM public.stock_trades
  WHERE id = p_trade_id AND user_id = p_user_id;

  account_id := v_trade.account_id;
  ticker := upper(trim(COALESCE(v_trade.ticker,'')));
  RETURN NEXT;
END;
$$;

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

  DELETE FROM public.transactions
  WHERE etf_trade_id = p_trade_id AND user_id = p_user_id;

  DELETE FROM public.etf_trades
  WHERE id = p_trade_id AND user_id = p_user_id;

  account_id := v_trade.account_id;
  ticker := upper(trim(COALESCE(v_trade.ticker,'')));
  RETURN NEXT;
END;
$$;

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

  DELETE FROM public.transactions
  WHERE crypto_trade_id = p_trade_id AND user_id = p_user_id;

  DELETE FROM public.crypto_trades
  WHERE id = p_trade_id AND user_id = p_user_id;

  account_id := v_trade.account_id;
  symbol := upper(trim(COALESCE(v_trade.symbol,'')));
  RETURN NEXT;
END;
$$;

-- Atomic cash transfer between investment accounts (W2 race fix)
-- Locks source/dest rows and validates balance, then inserts transfer.
-- Balance movement is handled by the existing transfers trigger (relative, atomic).
CREATE OR REPLACE FUNCTION public.atomic_create_investment_cash_transfer(
  p_user_id UUID,
  p_from_account_id UUID,
  p_to_account_id UUID,
  p_amount NUMERIC,
  p_fee_amount NUMERIC,
  p_currency TEXT,
  p_description TEXT,
  p_transfer_date TIMESTAMPTZ
) RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_from RECORD;
  v_to RECORD;
  v_transfer_id UUID;
  v_total_debit NUMERIC;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_fee_amount IS NULL OR p_fee_amount < 0 THEN RAISE EXCEPTION 'Fee must be non-negative'; END IF;
  IF p_fee_amount >= p_amount THEN RAISE EXCEPTION 'Fee must be less than amount'; END IF;
  IF p_from_account_id = p_to_account_id THEN RAISE EXCEPTION 'Accounts must differ'; END IF;

  -- Lock in stable order to avoid deadlocks.
  IF p_from_account_id < p_to_account_id THEN
    SELECT id, current_balance, currency, type, is_active INTO v_from FROM public.accounts WHERE id = p_from_account_id AND user_id = p_user_id FOR UPDATE;
    SELECT id, current_balance, currency, type, is_active INTO v_to FROM public.accounts WHERE id = p_to_account_id AND user_id = p_user_id FOR UPDATE;
  ELSE
    SELECT id, current_balance, currency, type, is_active INTO v_to FROM public.accounts WHERE id = p_to_account_id AND user_id = p_user_id FOR UPDATE;
    SELECT id, current_balance, currency, type, is_active INTO v_from FROM public.accounts WHERE id = p_from_account_id AND user_id = p_user_id FOR UPDATE;
  END IF;

  IF v_from.id IS NULL OR v_to.id IS NULL THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF COALESCE(v_from.is_active,true) = false OR COALESCE(v_to.is_active,true) = false THEN RAISE EXCEPTION 'Account is inactive'; END IF;
  IF v_from.type <> 'investment' THEN RAISE EXCEPTION 'Source must be investment account'; END IF;
  IF upper(COALESCE(v_from.currency,'IDR')) <> upper(COALESCE(p_currency,'IDR'))
     OR upper(COALESCE(v_to.currency,'IDR')) <> upper(COALESCE(p_currency,'IDR')) THEN
    RAISE EXCEPTION 'Currency mismatch';
  END IF;

  v_total_debit := p_amount + p_fee_amount;
  IF COALESCE(v_from.current_balance,0) < v_total_debit THEN RAISE EXCEPTION 'Insufficient balance'; END IF;

  INSERT INTO public.transfers (
    user_id, from_account_id, to_account_id,
    amount, from_currency, to_currency, exchange_rate_used,
    fee_amount, fee_mode, net_amount,
    description, transfer_date
  ) VALUES (
    p_user_id, p_from_account_id, p_to_account_id,
    p_amount, upper(COALESCE(p_currency,'IDR')), upper(COALESCE(p_currency,'IDR')), 1,
    p_fee_amount, 'added_to_source', p_amount,
    p_description, p_transfer_date
  )
  RETURNING id INTO v_transfer_id;

  RETURN v_transfer_id;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_delete_stock_trade(UUID,UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_delete_etf_trade(UUID,UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_delete_crypto_trade(UUID,UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_create_investment_cash_transfer(UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_delete_stock_trade(UUID,UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_delete_etf_trade(UUID,UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_delete_crypto_trade(UUID,UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_create_investment_cash_transfer(UUID,UUID,UUID,NUMERIC,NUMERIC,TEXT,TEXT,TIMESTAMPTZ) TO authenticated;

