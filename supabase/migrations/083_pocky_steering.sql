-- 083: Pocky steering (input queue for a running turn)
--
-- While one Pocky turn is streaming, the composer stays usable. A message sent
-- then is stored here as a steering row (plus a normal pocky_messages row so it
-- shows in the thread and survives a reload) and is only injected between the
-- agent rounds of the RUNNING turn - it is never a new request and never adds a
-- round by itself. If the turn has no round left, the row stays unconsumed and
-- the client sends it as the next message instead.
--
-- Audit policy (same rationale as 052/066/067/080/082): an operational,
-- high-volume row tied to a running turn, not a financial record - intentionally
-- not audited, like pocky_messages and pocky_usage. It cascades with its
-- conversation.

CREATE TABLE IF NOT EXISTS public.pocky_steering (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES public.pocky_conversations(id) ON DELETE CASCADE,
    -- The user message row this steering text was also stored as. SET NULL:
    -- a deleted message must only leave the steering row orphaned, never
    -- block the delete.
    message_id UUID REFERENCES public.pocky_messages(id) ON DELETE SET NULL,
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 1000),
    -- Set exactly once, atomically, when a round picks the row up. NULL means
    -- still waiting.
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pocky_steering_conversation_created
    ON public.pocky_steering (conversation_id, created_at);

ALTER TABLE public.pocky_steering ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own pocky steering" ON public.pocky_steering;
CREATE POLICY "Users can manage own pocky steering"
    ON public.pocky_steering FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.pocky_steering IS
    'Queued user steering for a running Pocky turn; consumed between agent rounds at most once (migration 083).';
COMMENT ON COLUMN public.pocky_steering.message_id IS
    'pocky_messages row storing the same text in the thread; SET NULL when that message is deleted.';
COMMENT ON COLUMN public.pocky_steering.consumed_at IS
    'When a round injected the text; NULL while still queued. Set with a compare-and-set so it is injected once.';
