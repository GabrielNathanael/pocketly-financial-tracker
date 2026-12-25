-- 087: Bank mutation import dedupe registry.
-- One row per imported mutation line, keyed by a deterministic hash of
-- (account, date, amount, kind, description, reference) computed in
-- src/lib/import/mutation-csv.ts. Re-importing the same statement file is
-- then a no-op for lines that already landed as transactions/transfers.
-- This is an operational dedupe table (like the Pocky telemetry tables):
-- the financial records themselves are audited via transactions/transfers,
-- so no universal audit trigger is attached here.

CREATE TABLE IF NOT EXISTS public.mutation_import_refs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    row_key TEXT NOT NULL,
    account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    record_kind TEXT NOT NULL CHECK (record_kind IN ('expense', 'income', 'transfer')),
    record_id UUID NOT NULL,
    tx_date DATE NOT NULL,
    amount NUMERIC NOT NULL CHECK (amount >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, row_key)
);

CREATE INDEX IF NOT EXISTS idx_mutation_import_refs_user_account_date
    ON public.mutation_import_refs (user_id, account_id, tx_date ASC);

ALTER TABLE public.mutation_import_refs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own mutation import refs" ON public.mutation_import_refs;
CREATE POLICY "Users can manage own mutation import refs"
    ON public.mutation_import_refs
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.mutation_import_refs IS 'Dedupe registry for bank/e-wallet mutation CSV imports (migration 087); record_kind/record_id point at the created transaction or transfer.';
