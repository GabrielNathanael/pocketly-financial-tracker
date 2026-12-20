-- 070: Pocky action receipts (undo bookkeeping)
--
-- One row per executed Pocky action card. The receipt remembers what a
-- confirmed CREATE draft produced (kind + entity_table + entity_id) so the
-- chat can offer Undo later, even after a reload, and it can never undo the
-- same action twice: undone_at is set once the domain delete succeeded.
--
-- Audit policy (same rationale as 052/066/067): receipts are high-volume
-- action bookkeeping, not financial records - intentionally not audited.

CREATE TABLE IF NOT EXISTS public.pocky_action_receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    message_id UUID NOT NULL REFERENCES public.pocky_messages(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    entity_id TEXT,
    entity_table TEXT,
    undone_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pocky_action_receipts_user_created
    ON public.pocky_action_receipts (user_id, created_at DESC);
-- Reloading a conversation looks receipts up by message id.
CREATE INDEX IF NOT EXISTS idx_pocky_action_receipts_message
    ON public.pocky_action_receipts (message_id);

ALTER TABLE public.pocky_action_receipts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own pocky action receipts" ON public.pocky_action_receipts;
CREATE POLICY "Users can manage own pocky action receipts"
    ON public.pocky_action_receipts FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.pocky_action_receipts IS 'Undo bookkeeping for executed Pocky action cards; cascades with the message (migration 070).';
