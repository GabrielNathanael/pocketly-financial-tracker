-- 096: Atomic legacy investment income update/delete (W2)
CREATE OR REPLACE FUNCTION public.atomic_delete_legacy_investment_income(
  p_user_id UUID,
  p_income_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_row RECORD;
BEGIN
  SELECT * INTO v_row
  FROM public.legacy_investment_incomes
  WHERE id = p_income_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Income not found'; END IF;

  IF v_row.transaction_id IS NOT NULL THEN
    DELETE FROM public.transactions WHERE id = v_row.transaction_id AND user_id = p_user_id;
  END IF;

  DELETE FROM public.legacy_investment_incomes WHERE id = p_income_id AND user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.atomic_update_legacy_investment_income(
  p_user_id UUID,
  p_income_id UUID,
  p_account_id UUID,
  p_asset_kind TEXT,
  p_symbol TEXT,
  p_amount NUMERIC,
  p_currency TEXT,
  p_income_date TIMESTAMPTZ,
  p_notes TEXT,
  p_skip_cash_impact BOOLEAN,
  p_category_id UUID,
  p_description TEXT
) RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_row RECORD;
  v_new_tx_id UUID;
BEGIN
  SELECT * INTO v_row
  FROM public.legacy_investment_incomes
  WHERE id = p_income_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Income not found'; END IF;

  -- Reverse old cash impact (trigger reverses balance on tx delete)
  IF v_row.transaction_id IS NOT NULL THEN
    DELETE FROM public.transactions WHERE id = v_row.transaction_id AND user_id = p_user_id;
  END IF;

  IF COALESCE(p_skip_cash_impact,false) = false AND p_account_id IS NOT NULL THEN
    INSERT INTO public.transactions (user_id, account_id, category_id, type, amount, currency, description, transaction_date)
    VALUES (p_user_id, p_account_id, p_category_id, 'income', p_amount, p_currency, p_description, p_income_date)
    RETURNING id INTO v_new_tx_id;
  END IF;

  UPDATE public.legacy_investment_incomes
  SET account_id = p_account_id,
      asset_kind = p_asset_kind,
      symbol = p_symbol,
      amount = p_amount,
      currency = p_currency,
      income_date = p_income_date,
      notes = p_notes,
      transaction_id = v_new_tx_id,
      updated_at = now()
  WHERE id = p_income_id AND user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_delete_legacy_investment_income(UUID,UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_update_legacy_investment_income(UUID,UUID,UUID,TEXT,TEXT,NUMERIC,TEXT,TIMESTAMPTZ,TEXT,BOOLEAN,UUID,TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_delete_legacy_investment_income(UUID,UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_update_legacy_investment_income(UUID,UUID,UUID,TEXT,TEXT,NUMERIC,TEXT,TIMESTAMPTZ,TEXT,BOOLEAN,UUID,TEXT) TO authenticated;
