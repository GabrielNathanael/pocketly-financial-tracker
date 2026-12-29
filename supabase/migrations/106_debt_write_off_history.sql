-- Per-event write-off history for debts/receivables.
-- Write-offs were previously only accumulated into debt_installments.written_off_*,
-- so there was no per-action history (date/amount). This table stores one row per
-- write-off action for the debt history UI.

CREATE TABLE IF NOT EXISTS public.debt_write_offs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  debt_id uuid NOT NULL REFERENCES public.debts(id) ON DELETE CASCADE,
  amount numeric NOT NULL CHECK (amount > 0),
  principal_amount numeric NOT NULL DEFAULT 0 CHECK (principal_amount >= 0),
  interest_amount numeric NOT NULL DEFAULT 0 CHECK (interest_amount >= 0),
  fee_amount numeric NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  currency text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS debt_write_offs_debt_id_created_at_idx
  ON public.debt_write_offs (debt_id, created_at DESC);

ALTER TABLE public.debt_write_offs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own debt write-offs" ON public.debt_write_offs;
CREATE POLICY "Users can view own debt write-offs"
  ON public.debt_write_offs FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own debt write-offs" ON public.debt_write_offs;
CREATE POLICY "Users can insert own debt write-offs"
  ON public.debt_write_offs FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own debt write-offs" ON public.debt_write_offs;
CREATE POLICY "Users can delete own debt write-offs"
  ON public.debt_write_offs FOR DELETE
  USING (auth.uid() = user_id);
