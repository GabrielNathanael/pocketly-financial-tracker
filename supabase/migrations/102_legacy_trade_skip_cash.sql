-- 102: Allow skip-cash (no balance impact) for legacy stock/crypto/ETF trades.
-- Mirrors generalized investment events (088) and legacy investment income RPC behavior (096).

ALTER TABLE public.stock_trades
  ADD COLUMN IF NOT EXISTS skip_cash_impact BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.stock_trades
  ALTER COLUMN account_id DROP NOT NULL;

ALTER TABLE public.crypto_trades
  ADD COLUMN IF NOT EXISTS skip_cash_impact BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.crypto_trades
  ALTER COLUMN account_id DROP NOT NULL;

ALTER TABLE public.etf_trades
  ADD COLUMN IF NOT EXISTS skip_cash_impact BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.etf_trades
  ALTER COLUMN account_id DROP NOT NULL;

-- Guard: either skip_cash_impact is true, or an account is required.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_trades_skip_cash_account_check'
  ) THEN
    ALTER TABLE public.stock_trades
      ADD CONSTRAINT stock_trades_skip_cash_account_check
      CHECK (skip_cash_impact = true OR account_id IS NOT NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'crypto_trades_skip_cash_account_check'
  ) THEN
    ALTER TABLE public.crypto_trades
      ADD CONSTRAINT crypto_trades_skip_cash_account_check
      CHECK (skip_cash_impact = true OR account_id IS NOT NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'etf_trades_skip_cash_account_check'
  ) THEN
    ALTER TABLE public.etf_trades
      ADD CONSTRAINT etf_trades_skip_cash_account_check
      CHECK (skip_cash_impact = true OR account_id IS NOT NULL);
  END IF;
END $$;
