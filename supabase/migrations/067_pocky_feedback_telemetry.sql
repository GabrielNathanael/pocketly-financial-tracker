-- 067: Pocky feedback + lightweight per-message telemetry
--
--   - pocky_messages gains telemetry columns filled when a reply is persisted:
--     which path answered (source), which tool ran (tool_name) and how long the
--     turn took (duration_ms). No message text or user data is duplicated.
--   - pocky_feedback stores one thumbs rating (with an optional short reason)
--     per user and message, so quality can be reviewed without touching the
--     model. It cascades with the message/conversation.
--
-- Audit policy (same rationale as 052/066): feedback and telemetry are
-- high-volume child rows and are intentionally not audited.

ALTER TABLE public.pocky_messages
    ADD COLUMN IF NOT EXISTS source TEXT,
    ADD COLUMN IF NOT EXISTS tool_name TEXT,
    ADD COLUMN IF NOT EXISTS duration_ms INTEGER;

CREATE TABLE IF NOT EXISTS public.pocky_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES public.pocky_messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    rating SMALLINT NOT NULL CHECK (rating IN (-1, 1)),
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_pocky_feedback_user_created
    ON public.pocky_feedback (user_id, created_at DESC);

ALTER TABLE public.pocky_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own pocky feedback" ON public.pocky_feedback;
CREATE POLICY "Users can manage own pocky feedback"
    ON public.pocky_feedback FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.pocky_feedback IS 'Pocky AI thumbs feedback per message (migration 067).';
COMMENT ON COLUMN public.pocky_messages.source IS 'Which path answered: deterministic | llm | fallback (migration 067).';
COMMENT ON COLUMN public.pocky_messages.tool_name IS 'First tool executed for this reply, when any (migration 067).';
COMMENT ON COLUMN public.pocky_messages.duration_ms IS 'Server-side turn duration in milliseconds (migration 067).';
