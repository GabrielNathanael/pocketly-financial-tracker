-- Legacy investment income (dividends/distributions/staking) for stock/crypto/etf.
-- Separate from trade tables to avoid changing buy/sell flows.
CREATE TABLE IF NOT EXISTS public.legacy_investment_incomes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  asset_kind text NOT NULL CHECK (asset_kind IN ('stock', 'crypto', 'etf')),
  holding_id uuid NULL,
  symbol text NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  income_date timestamptz NOT NULL DEFAULT now(),
  notes text NULL,
  transaction_id uuid NULL REFERENCES public.transactions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_legacy_investment_incomes_user_date
  ON public.legacy_investment_incomes(user_id, income_date DESC);

ALTER TABLE public.legacy_investment_incomes ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='legacy_investment_incomes' AND policyname='legacy_investment_incomes_select_own'
  ) THEN
    CREATE POLICY legacy_investment_incomes_select_own ON public.legacy_investment_incomes
      FOR SELECT USING (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='legacy_investment_incomes' AND policyname='legacy_investment_incomes_insert_own'
  ) THEN
    CREATE POLICY legacy_investment_incomes_insert_own ON public.legacy_investment_incomes
      FOR INSERT WITH CHECK (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='legacy_investment_incomes' AND policyname='legacy_investment_incomes_update_own'
  ) THEN
    CREATE POLICY legacy_investment_incomes_update_own ON public.legacy_investment_incomes
      FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='legacy_investment_incomes' AND policyname='legacy_investment_incomes_delete_own'
  ) THEN
    CREATE POLICY legacy_investment_incomes_delete_own ON public.legacy_investment_incomes
      FOR DELETE USING (auth.uid() = user_id);
  END IF;
END $$;
