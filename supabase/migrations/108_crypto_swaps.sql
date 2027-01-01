-- 108: Atomic crypto-to-crypto swaps
-- One logical swap row, backed by source/destination crypto_trades.

CREATE TABLE IF NOT EXISTS public.crypto_swaps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  source_symbol TEXT NOT NULL,
  destination_symbol TEXT NOT NULL,
  source_quantity NUMERIC NOT NULL CHECK (source_quantity > 0),
  destination_quantity NUMERIC NOT NULL CHECK (destination_quantity > 0),
  execution_rate NUMERIC NOT NULL CHECK (execution_rate > 0),
  quote_amount NUMERIC NOT NULL CHECK (quote_amount > 0),
  quote_currency TEXT NOT NULL,
  realized_pnl NUMERIC,
  cost_basis NUMERIC,
  pnl_currency TEXT,
  realized_pnl_idr NUMERIC,
  pnl_status TEXT NOT NULL DEFAULT 'calculated'
    CHECK (pnl_status IN ('calculated','missing_basis','missing_quote')),
  fee_asset_kind TEXT NOT NULL DEFAULT 'none'
    CHECK (fee_asset_kind IN ('none','source','destination','crypto','cash')),
  fee_asset_symbol TEXT,
  fee_quantity NUMERIC NOT NULL DEFAULT 0 CHECK (fee_quantity >= 0),
  fee_quote_amount NUMERIC NOT NULL DEFAULT 0 CHECK (fee_quote_amount >= 0),
  fee_cash_amount NUMERIC NOT NULL DEFAULT 0 CHECK (fee_cash_amount >= 0),
  fee_currency TEXT,
  platform TEXT,
  reference TEXT,
  tx_hash TEXT,
  notes TEXT,
  source_trade_id UUID,
  destination_trade_id UUID,
  trade_date TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT crypto_swaps_source_destination_distinct
    CHECK (upper(source_symbol) <> upper(destination_symbol))
);

ALTER TABLE public.crypto_trades
  ADD COLUMN IF NOT EXISTS swap_id UUID REFERENCES public.crypto_swaps(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS swap_side TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'crypto_trades_swap_side_check'
  ) THEN
    ALTER TABLE public.crypto_trades
      ADD CONSTRAINT crypto_trades_swap_side_check
      CHECK (swap_side IS NULL OR swap_side IN ('source','destination','fee'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_crypto_trades_swap ON public.crypto_trades(swap_id);

ALTER TABLE public.crypto_swaps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own crypto swaps" ON public.crypto_swaps;
CREATE POLICY "Users can manage own crypto swaps"
  ON public.crypto_swaps FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_crypto_swaps_user_date
  ON public.crypto_swaps(user_id, trade_date DESC);

DROP TRIGGER IF EXISTS trg_audit_crypto_swaps ON public.crypto_swaps;
CREATE TRIGGER trg_audit_crypto_swaps
  AFTER INSERT OR UPDATE OR DELETE ON public.crypto_swaps
  FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

CREATE OR REPLACE FUNCTION public.atomic_create_crypto_swap(
  p_user_id UUID,
  p_account_id UUID,
  p_source_symbol TEXT,
  p_destination_symbol TEXT,
  p_source_quantity NUMERIC,
  p_destination_quantity NUMERIC,
  p_execution_rate NUMERIC,
  p_quote_amount NUMERIC,
  p_quote_currency TEXT,
  p_fee_asset_kind TEXT,
  p_fee_asset_symbol TEXT,
  p_fee_quantity NUMERIC,
  p_fee_quote_amount NUMERIC,
  p_fee_cash_amount NUMERIC,
  p_fee_currency TEXT,
  p_platform TEXT,
  p_reference TEXT,
  p_tx_hash TEXT,
  p_notes TEXT,
  p_trade_date TIMESTAMPTZ
) RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_account RECORD;
  v_source_holding RECORD;
  v_fee_holding RECORD;
  v_source_symbol TEXT := upper(trim(p_source_symbol));
  v_destination_symbol TEXT := upper(trim(p_destination_symbol));
  v_fee_symbol TEXT := upper(trim(COALESCE(p_fee_asset_symbol,'')));
  v_fee_kind TEXT := coalesce(p_fee_asset_kind,'none');
  v_fee_qty NUMERIC := coalesce(p_fee_quantity,0);
  v_fee_quote NUMERIC := coalesce(p_fee_quote_amount,0);
  v_fee_cash NUMERIC := coalesce(p_fee_cash_amount,0);
  v_quote_currency TEXT := upper(coalesce(p_quote_currency,'IDR'));
  v_fee_currency TEXT := upper(coalesce(p_fee_currency,v_quote_currency));
  v_source_sell_qty NUMERIC;
  v_destination_net_qty NUMERIC;
  v_destination_gross NUMERIC;
  v_swap_id UUID;
  v_source_trade_id UUID;
  v_destination_trade_id UUID;
  v_qty NUMERIC := 0;
  v_cost NUMERIC := 0;
  v_cost_out NUMERIC := 0;
  v_realized NUMERIC;
  v_fee_cost_out NUMERIC := 0;
  r RECORD;
BEGIN
  IF v_source_symbol = '' OR v_destination_symbol = '' THEN RAISE EXCEPTION 'Source and destination symbols are required'; END IF;
  IF v_source_symbol = v_destination_symbol THEN RAISE EXCEPTION 'Crypto-to-crypto swap requires different symbols'; END IF;
  IF coalesce(p_source_quantity,0) <= 0 OR coalesce(p_destination_quantity,0) <= 0 THEN RAISE EXCEPTION 'Swap quantities must be positive'; END IF;
  IF coalesce(p_execution_rate,0) <= 0 OR coalesce(p_quote_amount,0) <= 0 THEN RAISE EXCEPTION 'Quote amount and execution rate are required for truthful P/L'; END IF;
  IF v_fee_qty < 0 OR v_fee_cash < 0 OR v_fee_quote < 0 THEN RAISE EXCEPTION 'Fee values must be non-negative'; END IF;
  IF v_fee_kind NOT IN ('none','source','destination','crypto','cash') THEN RAISE EXCEPTION 'Invalid fee asset kind'; END IF;
  IF v_fee_kind = 'source' AND v_fee_qty <= 0 THEN RAISE EXCEPTION 'Source fee quantity is required'; END IF;
  IF v_fee_kind = 'destination' AND v_fee_qty <= 0 THEN RAISE EXCEPTION 'Destination fee quantity is required'; END IF;
  IF v_fee_kind = 'crypto' AND (v_fee_symbol = '' OR v_fee_qty <= 0 OR v_fee_quote <= 0) THEN RAISE EXCEPTION 'Crypto fee symbol, quantity, and quote value are required'; END IF;
  IF v_fee_kind = 'cash' AND v_fee_cash <= 0 THEN RAISE EXCEPTION 'Cash fee amount is required'; END IF;

  SELECT * INTO v_account
  FROM public.accounts
  WHERE id = p_account_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF coalesce(v_account.is_active,true) = false THEN RAISE EXCEPTION 'Account is inactive'; END IF;
  IF v_account.type <> 'investment' THEN RAISE EXCEPTION 'Crypto swaps require an investment account'; END IF;
  IF upper(coalesce(v_account.currency,'IDR')) <> v_quote_currency THEN
    RAISE EXCEPTION 'Quote currency must match the investment account currency';
  END IF;

  SELECT * INTO v_source_holding
  FROM public.crypto_holdings
  WHERE user_id = p_user_id AND account_id = p_account_id AND upper(symbol) = v_source_symbol
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source crypto holding not found'; END IF;

  v_source_sell_qty := p_source_quantity + CASE WHEN v_fee_kind = 'source' THEN v_fee_qty ELSE 0 END;
  IF coalesce(v_source_holding.quantity,0) + 0.000000000001 < v_source_sell_qty THEN
    RAISE EXCEPTION 'Source quantity exceeds holding';
  END IF;

  IF v_fee_kind = 'destination' THEN
    v_destination_net_qty := p_destination_quantity - v_fee_qty;
  ELSE
    v_destination_net_qty := p_destination_quantity;
  END IF;
  IF v_destination_net_qty <= 0 THEN RAISE EXCEPTION 'Destination quantity after fee must be positive'; END IF;

  IF v_fee_kind = 'crypto' THEN
    IF v_fee_symbol = v_source_symbol OR v_fee_symbol = v_destination_symbol THEN
      RAISE EXCEPTION 'Separate crypto fee must use an asset outside source/destination';
    END IF;
    SELECT * INTO v_fee_holding
    FROM public.crypto_holdings
    WHERE user_id = p_user_id AND account_id = p_account_id AND upper(symbol) = v_fee_symbol
    FOR UPDATE;
    IF NOT FOUND OR coalesce(v_fee_holding.quantity,0) + 0.000000000001 < v_fee_qty THEN
      RAISE EXCEPTION 'Crypto fee quantity exceeds holding';
    END IF;
  END IF;

  IF v_fee_kind = 'cash' THEN
    IF coalesce(v_account.current_balance,0) + 0.000000000001 < v_fee_cash THEN
      RAISE EXCEPTION 'Insufficient cash balance for swap fee';
    END IF;
  END IF;

  -- Existing repository convention: proportional FIFO-like cost basis replay.
  FOR r IN
    SELECT id, type, quantity, gross_amount, fee_amount, cost_basis
    FROM public.crypto_trades
    WHERE user_id = p_user_id
      AND account_id IS NOT DISTINCT FROM p_account_id
      AND upper(symbol) = v_source_symbol
      AND trade_date <= p_trade_date
    ORDER BY trade_date ASC, created_at ASC, id ASC
  LOOP
    IF r.type = 'buy' THEN
      v_qty := v_qty + coalesce(r.quantity,0);
      v_cost := v_cost + coalesce(r.cost_basis,0);
    ELSE
      IF v_qty > 0 THEN
        v_cost_out := (coalesce(r.quantity,0) / v_qty) * v_cost;
      ELSE
        v_cost_out := 0;
      END IF;
      v_qty := greatest(0,v_qty-coalesce(r.quantity,0));
      v_cost := greatest(0,v_cost-v_cost_out);
    END IF;
  END LOOP;
  IF v_qty + 0.000000000001 < v_source_sell_qty THEN
    RAISE EXCEPTION 'Historical position does not cover swap at the trade date';
  END IF;
  v_cost_out := case when v_qty > 0 then (v_source_sell_qty/v_qty)*v_cost else 0 end;

  v_destination_gross := p_quote_amount - case when v_fee_kind='cash' then v_fee_cash else 0 end;
  IF v_destination_gross <= 0 THEN RAISE EXCEPTION 'Destination gross value must be positive'; END IF;
  v_realized := p_quote_amount - v_fee_cash - v_cost_out;

  INSERT INTO public.crypto_swaps (
    user_id, account_id, source_symbol, destination_symbol,
    source_quantity, destination_quantity, execution_rate,
    quote_amount, quote_currency, realized_pnl, cost_basis, pnl_currency,
    pnl_status, fee_asset_kind, fee_asset_symbol, fee_quantity,
    fee_quote_amount, fee_cash_amount, fee_currency,
    platform, reference, tx_hash, notes, trade_date
  ) VALUES (
    p_user_id, p_account_id, v_source_symbol, v_destination_symbol,
    p_source_quantity, p_destination_quantity, p_execution_rate,
    p_quote_amount, v_quote_currency, v_realized, v_cost_out, v_quote_currency,
    'calculated', v_fee_kind, nullif(v_fee_symbol,''), v_fee_qty,
    v_fee_quote, v_fee_cash, v_fee_currency,
    nullif(trim(coalesce(p_platform, '')), ''),
    nullif(trim(coalesce(p_reference, '')), ''),
    nullif(trim(coalesce(p_tx_hash, '')), ''),
    nullif(trim(coalesce(p_notes, '')), ''),
    p_trade_date
  ) RETURNING id INTO v_swap_id;

  INSERT INTO public.crypto_trades (
    user_id, account_id, symbol, type, quantity, requested_amount, gross_amount,
    fee_amount, fee_currency, currency, price_per_unit, cost_basis, realized_pnl,
    skip_cash_impact, notes, trade_date, swap_id, swap_side
  ) VALUES (
    p_user_id, p_account_id, v_source_symbol, 'sell', v_source_sell_qty, p_source_quantity,
    p_quote_amount, case when v_fee_kind='cash' then v_fee_cash else 0 end,
    v_fee_currency, v_quote_currency,
    case when p_source_quantity > 0 then p_quote_amount/p_source_quantity else 0 end,
    v_cost_out, v_realized, true,
    'Crypto swap source: ' || v_source_symbol || ' -> ' || v_destination_symbol,
    p_trade_date, v_swap_id, 'source'
  ) RETURNING id INTO v_source_trade_id;

  INSERT INTO public.crypto_trades (
    user_id, account_id, symbol, type, quantity, requested_amount, gross_amount,
    fee_amount, fee_currency, currency, price_per_unit, cost_basis, realized_pnl,
    skip_cash_impact, notes, trade_date, swap_id, swap_side
  ) VALUES (
    p_user_id, p_account_id, v_destination_symbol, 'buy', v_destination_net_qty, p_destination_quantity,
    v_destination_gross, 0, v_fee_currency, v_quote_currency,
    case when v_destination_net_qty > 0 then v_destination_gross/v_destination_net_qty else 0 end,
    v_destination_gross, 0, true,
    'Crypto swap destination: ' || v_source_symbol || ' -> ' || v_destination_symbol,
    p_trade_date, v_swap_id, 'destination'
  ) RETURNING id INTO v_destination_trade_id;

  IF v_fee_kind='crypto' THEN
    -- Replay fee-asset cost and record fee reduction as a linked sell, not a budget transaction.
    v_qty := 0;
    v_cost := 0;
    v_cost_out := 0;
    FOR r IN
      SELECT id, type, quantity, gross_amount, fee_amount, cost_basis
      FROM public.crypto_trades
      WHERE user_id=p_user_id AND account_id IS NOT DISTINCT FROM p_account_id
        AND upper(symbol)=v_fee_symbol AND trade_date <= p_trade_date
      ORDER BY trade_date ASC, created_at ASC, id ASC
    LOOP
      IF r.type='buy' THEN
        v_qty := v_qty+coalesce(r.quantity,0);
        v_cost := v_cost+coalesce(r.cost_basis,0);
      ELSE
        IF v_qty > 0 THEN v_cost_out := (coalesce(r.quantity,0)/v_qty)*v_cost; ELSE v_cost_out:=0; END IF;
        v_qty:=greatest(0,v_qty-coalesce(r.quantity,0));
        v_cost:=greatest(0,v_cost-v_cost_out);
      END IF;
    END LOOP;
    IF v_qty + 0.000000000001 < v_fee_qty THEN RAISE EXCEPTION 'Historical fee-asset position does not cover fee'; END IF;
    v_cost_out := case when v_qty>0 then (v_fee_qty/v_qty)*v_cost else 0 end;
    INSERT INTO public.crypto_trades (
      user_id, account_id, symbol, type, quantity, requested_amount, gross_amount,
      fee_amount, fee_currency, currency, price_per_unit, cost_basis, realized_pnl,
      skip_cash_impact, notes, trade_date, swap_id, swap_side
    ) VALUES (
      p_user_id,p_account_id,v_fee_symbol,'sell',v_fee_qty,v_fee_qty,v_fee_quote,
      0,v_fee_currency,v_quote_currency,
      case when v_fee_qty>0 then v_fee_quote/v_fee_qty else 0 end,
      v_cost_out,v_fee_quote-v_cost_out,true,
      'Crypto swap fee: '||v_fee_symbol,p_trade_date,v_swap_id,'fee'
    );
  END IF;

  IF v_fee_kind='cash' THEN
    UPDATE public.accounts
    SET current_balance = greatest(0, coalesce(current_balance,0)-v_fee_cash), updated_at=now()
    WHERE id=p_account_id AND user_id=p_user_id;
  END IF;

  UPDATE public.crypto_swaps
  SET source_trade_id=v_source_trade_id,destination_trade_id=v_destination_trade_id,updated_at=now()
  WHERE id=v_swap_id AND user_id=p_user_id;

  PERFORM public.sync_crypto_holding(p_user_id,p_account_id,v_source_symbol);
  PERFORM public.sync_crypto_holding(p_user_id,p_account_id,v_destination_symbol);
  IF v_fee_kind='crypto' THEN
    PERFORM public.sync_crypto_holding(p_user_id,p_account_id,v_fee_symbol);
  END IF;

  RETURN v_swap_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.atomic_delete_crypto_swap(
  p_user_id UUID,
  p_swap_id UUID
) RETURNS TABLE(account_id UUID, source_symbol TEXT, destination_symbol TEXT)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_swap RECORD;
  v_fee_kind TEXT;
  v_fee_cash NUMERIC;
  v_fee_symbol TEXT;
BEGIN
  SELECT * INTO v_swap FROM public.crypto_swaps
  WHERE id=p_swap_id AND user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Crypto swap not found'; END IF;

  v_fee_kind := v_swap.fee_asset_kind;
  v_fee_cash := coalesce(v_swap.fee_cash_amount,0);
  v_fee_symbol := upper(coalesce(v_swap.fee_asset_symbol,''));

  DELETE FROM public.crypto_trades
  WHERE swap_id=p_swap_id AND user_id=p_user_id;

  IF v_fee_kind='cash' AND v_fee_cash>0 THEN
    UPDATE public.accounts
    SET current_balance=coalesce(current_balance,0)+v_fee_cash,updated_at=now()
    WHERE id=v_swap.account_id AND user_id=p_user_id;
  END IF;

  DELETE FROM public.crypto_swaps
  WHERE id=p_swap_id AND user_id=p_user_id;

  PERFORM public.sync_crypto_holding(p_user_id,v_swap.account_id,v_swap.source_symbol);
  PERFORM public.sync_crypto_holding(p_user_id,v_swap.account_id,v_swap.destination_symbol);
  IF v_fee_kind='crypto' AND v_fee_symbol<>'' THEN
    PERFORM public.sync_crypto_holding(p_user_id,v_swap.account_id,v_fee_symbol);
  END IF;

  account_id:=v_swap.account_id;
  source_symbol:=v_swap.source_symbol;
  destination_symbol:=v_swap.destination_symbol;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.atomic_update_crypto_swap(
  p_user_id UUID,
  p_swap_id UUID,
  p_account_id UUID,
  p_source_symbol TEXT,
  p_destination_symbol TEXT,
  p_source_quantity NUMERIC,
  p_destination_quantity NUMERIC,
  p_execution_rate NUMERIC,
  p_quote_amount NUMERIC,
  p_quote_currency TEXT,
  p_fee_asset_kind TEXT,
  p_fee_asset_symbol TEXT,
  p_fee_quantity NUMERIC,
  p_fee_quote_amount NUMERIC,
  p_fee_cash_amount NUMERIC,
  p_fee_currency TEXT,
  p_platform TEXT,
  p_reference TEXT,
  p_tx_hash TEXT,
  p_notes TEXT,
  p_trade_date TIMESTAMPTZ
) RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_old_account UUID;
BEGIN
  SELECT account_id INTO v_old_account FROM public.crypto_swaps
  WHERE id=p_swap_id AND user_id=p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Crypto swap not found'; END IF;
  IF v_old_account IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'Crypto swap account cannot be changed; delete and create it again';
  END IF;

  PERFORM public.atomic_delete_crypto_swap(p_user_id,p_swap_id);
  RETURN public.atomic_create_crypto_swap(
    p_user_id,p_account_id,p_source_symbol,p_destination_symbol,
    p_source_quantity,p_destination_quantity,p_execution_rate,p_quote_amount,p_quote_currency,
    p_fee_asset_kind,p_fee_asset_symbol,p_fee_quantity,p_fee_quote_amount,p_fee_cash_amount,p_fee_currency,
    p_platform,p_reference,p_tx_hash,p_notes,p_trade_date
  );
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_create_crypto_swap(UUID,UUID,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_delete_crypto_swap(UUID,UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.atomic_update_crypto_swap(UUID,UUID,UUID,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atomic_create_crypto_swap(UUID,UUID,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_delete_crypto_swap(UUID,UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_update_crypto_swap(UUID,UUID,UUID,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,NUMERIC,NUMERIC,NUMERIC,TEXT,TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ) TO authenticated;
