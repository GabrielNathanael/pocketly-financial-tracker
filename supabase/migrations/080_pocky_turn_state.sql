-- 080: Pocky turn state and turn telemetry
--
-- pocky_turn_state keeps the running task of one conversation between
-- messages: the sticky intent, the slots already filled and the draft message
-- they produced. A short follow-up ("10rb dari BCA", "yang kedua") can then
-- continue the previous request instead of starting over. One row per
-- conversation, with expires_at so a stale task never hijacks a later chat.
--
-- pocky_turn_log is one operational row per finished turn: which models
-- answered, how many model HTTP requests were spent, which tools ran, the
-- outcome and how long it took. It powers RPD accounting and evaluation and
-- stores no message content.
--
-- Audit policy (same rationale as 052/066/067): both tables are high-volume
-- operational rows, not financial records - intentionally not audited, like
-- pocky_messages and pocky_usage.

CREATE TABLE IF NOT EXISTS public.pocky_turn_state (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES public.pocky_conversations(id) ON DELETE CASCADE,
    intent TEXT,
    slots JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- pocky_messages.id of the draft this task produced. Deliberately no FK:
    -- a deleted message must only leave a stale pointer, and the row expires.
    draft_message_id UUID,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- One running task per conversation; the app upserts on conversation_id.
    UNIQUE (conversation_id)
);

CREATE TABLE IF NOT EXISTS public.pocky_turn_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    -- Assistant message this turn stored; NULL when the turn stored nothing.
    message_id UUID REFERENCES public.pocky_messages(id) ON DELETE SET NULL,
    -- Model ids that actually answered, in call order.
    models TEXT[] NOT NULL DEFAULT '{}',
    -- Model HTTP calls spent: parser/amount-extractor usage + 1 or 2 LLM calls.
    request_count INTEGER NOT NULL DEFAULT 0,
    tool_names TEXT[] NOT NULL DEFAULT '{}',
    -- deterministic | llm | fallback | draft
    outcome TEXT,
    duration_ms INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pocky_turn_state_user_conversation
    ON public.pocky_turn_state (user_id, conversation_id);
CREATE INDEX IF NOT EXISTS idx_pocky_turn_state_user_created
    ON public.pocky_turn_state (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pocky_turn_log_user_created
    ON public.pocky_turn_log (user_id, created_at DESC);

ALTER TABLE public.pocky_turn_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pocky_turn_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own pocky turn state" ON public.pocky_turn_state;
CREATE POLICY "Users can manage own pocky turn state"
    ON public.pocky_turn_state FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own pocky turn log" ON public.pocky_turn_log;
CREATE POLICY "Users can manage own pocky turn log"
    ON public.pocky_turn_log FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.pocky_turn_state IS
    'Running Pocky task per conversation (intent, slots, draft message); expires so stale state is ignored (migration 080).';
COMMENT ON TABLE public.pocky_turn_log IS
    'Per-turn Pocky telemetry: models used, model request count, tools, outcome, duration (migration 080).';
COMMENT ON COLUMN public.pocky_turn_state.draft_message_id IS
    'pocky_messages.id of the draft the task produced; no FK because the row only expires.';
COMMENT ON COLUMN public.pocky_turn_log.request_count IS
    'Model HTTP calls in the turn: parser/amount-extractor usage + 1 or 2 LLM calls.';
