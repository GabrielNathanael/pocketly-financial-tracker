-- 093: Atomic money+row mutations for generalized investment asset events
-- Keeps replay/sync in app code (post-commit), but makes balance + linked tx + event row atomic.

CREATE OR REPLACE FUNCTION public.atomic_delete_investment_asset_event(
  p_user_id UUID,
  p_event_id UUID
) RETURNS TABLE(asset_id UUID, event_type TEXT)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_ev RECORD;
  v_balance NUMERIC;
  v_next NUMERIC;
  v_delta NUMERIC;
BEGIN
  SELECT * INTO v_ev
  FROM public.investment_asset_events
  WHERE id = p_event_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found'; END IF;

  IF COALESCE(v_ev.skip_cash_impact, false) = false AND v_ev.account_id IS NOT NULL THEN
    SELECT current_balance INTO v_balance
    FROM public.accounts
    WHERE id = v_ev.account_id AND user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;

    IF v_ev.event_type = 'sell' AND v_balance < COALESCE(v_ev.gross_amount, 0) THEN
      RAISE EXCEPTION 'Insufficient balance to reverse sell';
    END IF;
    IF v_ev.event_type = 'income' AND v_balance < COALESCE(v_ev.net_amount, 0) THEN
      RAISE EXCEPTION 'Insufficient balance to reverse income';
    END IF;

    IF v_ev.event_type = 'buy' OR v_ev.event_type = 'sell' THEN
      v_delta := CASE WHEN v_ev.event_type = 'buy' THEN COALESCE(v_ev.gross_amount, 0) ELSE -COALESCE(v_ev.gross_amount, 0) END;
      v_next := v_balance + v_delta;
      IF v_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      UPDATE public.accounts SET current_balance = v_next, updated_at = now()
      WHERE id = v_ev.account_id AND user_id = p_user_id;
    END IF;
    -- income reversal is handled by deleting linked income transaction (trigger)
  END IF;

  DELETE FROM public.transactions
  WHERE investment_asset_event_id = p_event_id AND user_id = p_user_id;

  DELETE FROM public.investment_asset_events
  WHERE id = p_event_id AND user_id = p_user_id;

  asset_id := v_ev.asset_id;
  event_type := v_ev.event_type;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.atomic_update_investment_asset_event(
  p_user_id UUID,
  p_event_id UUID,
  p_new_account_id UUID,
  p_new_skip_cash_impact BOOLEAN,
  p_quantity_delta NUMERIC,
  p_unit_price NUMERIC,
  p_gross_amount NUMERIC,
  p_fee_amount NUMERIC,
  p_tax_amount NUMERIC,
  p_net_amount NUMERIC,
  p_event_date TIMESTAMPTZ,
  p_notes TEXT,
  p_metadata JSONB,
  p_fee_category_id UUID,
  p_income_category_id UUID,
  p_linked_currency TEXT,
  p_linked_description TEXT,
  p_income_description TEXT
) RETURNS TABLE(asset_id UUID, event_type TEXT, old_account_id UUID)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_ev RECORD;
  v_old_balance NUMERIC;
  v_new_balance NUMERIC;
  v_old_next NUMERIC;
  v_new_next NUMERIC;
  v_old_gross_impact NUMERIC := 0;
  v_new_gross_impact NUMERIC := 0;
BEGIN
  SELECT * INTO v_ev
  FROM public.investment_asset_events
  WHERE id = p_event_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found'; END IF;

  IF v_ev.event_type = 'buy' OR v_ev.event_type = 'sell' THEN
    IF COALESCE(v_ev.skip_cash_impact,false) = false AND v_ev.account_id IS NOT NULL THEN
      v_old_gross_impact := CASE WHEN v_ev.event_type='buy' THEN -COALESCE(v_ev.gross_amount,0) ELSE COALESCE(v_ev.gross_amount,0) END;
    END IF;
    IF COALESCE(p_new_skip_cash_impact,false) = false AND p_new_account_id IS NOT NULL THEN
      v_new_gross_impact := CASE WHEN v_ev.event_type='buy' THEN -COALESCE(p_gross_amount,0) ELSE COALESCE(p_gross_amount,0) END;
    END IF;

    IF v_ev.account_id IS NOT NULL AND p_new_account_id IS NOT NULL AND v_ev.account_id = p_new_account_id THEN
      SELECT current_balance INTO v_old_balance FROM public.accounts WHERE id = v_ev.account_id AND user_id = p_user_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
      v_old_next := v_old_balance + (v_new_gross_impact - v_old_gross_impact);
      IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
      UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = v_ev.account_id AND user_id = p_user_id;
    ELSE
      IF v_ev.account_id IS NOT NULL AND v_old_gross_impact <> 0 THEN
        SELECT current_balance INTO v_old_balance FROM public.accounts WHERE id = v_ev.account_id AND user_id = p_user_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
        v_old_next := v_old_balance - v_old_gross_impact;
        IF v_old_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
        UPDATE public.accounts SET current_balance = v_old_next, updated_at = now() WHERE id = v_ev.account_id AND user_id = p_user_id;
      END IF;
      IF p_new_account_id IS NOT NULL AND v_new_gross_impact <> 0 THEN
        SELECT current_balance INTO v_new_balance FROM public.accounts WHERE id = p_new_account_id AND user_id = p_user_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
        v_new_next := v_new_balance + v_new_gross_impact;
        IF v_new_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
        UPDATE public.accounts SET current_balance = v_new_next, updated_at = now() WHERE id = p_new_account_id AND user_id = p_user_id;
      END IF;
    END IF;
  END IF;

  -- linked tx swap (delete+recreate). triggers handle tx balance effects.
  DELETE FROM public.transactions WHERE investment_asset_event_id = p_event_id AND user_id = p_user_id;

  IF (v_ev.event_type = 'buy' OR v_ev.event_type = 'sell') AND COALESCE(p_new_skip_cash_impact,false) = false AND p_fee_amount > 0 AND p_new_account_id IS NOT NULL THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, investment_asset_event_id, type, amount, currency, description, transaction_date)
    VALUES (p_user_id, p_new_account_id, p_fee_category_id, p_event_id, 'expense', p_fee_amount, p_linked_currency, p_linked_description, p_event_date);
  END IF;

  IF v_ev.event_type = 'income' AND COALESCE(p_new_skip_cash_impact,false) = false AND p_net_amount > 0 AND p_new_account_id IS NOT NULL THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, investment_asset_event_id, type, amount, currency, description, transaction_date)
    VALUES (p_user_id, p_new_account_id, p_income_category_id, p_event_id, 'income', p_net_amount, p_linked_currency, p_income_description, p_event_date);
  END IF;

  UPDATE public.investment_asset_events
  SET account_id = p_new_account_id,
      skip_cash_impact = p_new_skip_cash_impact,
      quantity_delta = p_quantity_delta,
      unit_price = p_unit_price,
      gross_amount = p_gross_amount,
      fee_amount = p_fee_amount,
      tax_amount = p_tax_amount,
      net_amount = p_net_amount,
      event_date = p_event_date,
      notes = p_notes,
      metadata = COALESCE(p_metadata, metadata)
  WHERE id = p_event_id AND user_id = p_user_id;

  asset_id := v_ev.asset_id;
  event_type := v_ev.event_type;
  old_account_id := v_ev.account_id;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_delete_investment_asset_event(UUID,UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_update_investment_asset_event(UUID,UUID,UUID,BOOLEAN,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TIMESTAMPTZ,TEXT,JSONB,UUID,UUID,TEXT,TEXT,TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_delete_investment_asset_event(UUID,UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_update_investment_asset_event(UUID,UUID,UUID,BOOLEAN,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TIMESTAMPTZ,TEXT,JSONB,UUID,UUID,TEXT,TEXT,TEXT) TO authenticated;


CREATE OR REPLACE FUNCTION public.atomic_delete_investment_asset(
  p_user_id UUID,
  p_asset_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_ev RECORD;
  v_balance NUMERIC;
  v_next NUMERIC;
  v_delta NUMERIC;
BEGIN
  PERFORM 1 FROM public.investment_assets WHERE id = p_asset_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Asset not found'; END IF;

  FOR v_ev IN
    SELECT * FROM public.investment_asset_events
    WHERE asset_id = p_asset_id AND user_id = p_user_id
    ORDER BY event_date DESC, created_at DESC
    FOR UPDATE
  LOOP
    IF COALESCE(v_ev.skip_cash_impact,false) = false AND v_ev.account_id IS NOT NULL THEN
      SELECT current_balance INTO v_balance FROM public.accounts WHERE id = v_ev.account_id AND user_id = p_user_id FOR UPDATE;
      IF FOUND THEN
        IF v_ev.event_type = 'sell' AND v_balance < COALESCE(v_ev.gross_amount,0) THEN
          RAISE EXCEPTION 'Insufficient balance to reverse sell';
        END IF;
        IF v_ev.event_type = 'income' AND v_balance < COALESCE(v_ev.net_amount,0) THEN
          RAISE EXCEPTION 'Insufficient balance to reverse income';
        END IF;
        IF v_ev.event_type = 'buy' OR v_ev.event_type = 'sell' THEN
          v_delta := CASE WHEN v_ev.event_type='buy' THEN COALESCE(v_ev.gross_amount,0) ELSE -COALESCE(v_ev.gross_amount,0) END;
          v_next := v_balance + v_delta;
          IF v_next < -0.0000001 THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
          UPDATE public.accounts SET current_balance = v_next, updated_at = now() WHERE id = v_ev.account_id AND user_id = p_user_id;
        END IF;
      END IF;
    END IF;
    DELETE FROM public.transactions WHERE investment_asset_event_id = v_ev.id AND user_id = p_user_id;
    DELETE FROM public.investment_asset_events WHERE id = v_ev.id AND user_id = p_user_id;
  END LOOP;

  DELETE FROM public.investment_assets WHERE id = p_asset_id AND user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_delete_investment_asset(UUID,UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_delete_investment_asset(UUID,UUID) TO authenticated;
