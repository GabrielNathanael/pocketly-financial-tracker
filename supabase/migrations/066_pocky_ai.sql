-- 066: Pocky AI companion chat
--
--    - pocky_conversations / pocky_messages: persisted chat history so Pocky's
--      conversations survive a refresh and can be deleted by the user.
--    - pocky_memories: compact long-term facts (10-20 short entries) injected
--      into the prompt instead of the whole history.
--    - pocky_usage: per-user daily counters for the free-tier rate limit.
--
-- Audit policy (same rationale as 052): conversations and memories are
-- audited; messages and usage are high-volume child/telemetry rows and are
-- intentionally not audited (messages cascade with their conversation).

CREATE TABLE IF NOT EXISTS public.pocky_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    archived_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.pocky_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.pocky_conversations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
    content TEXT NOT NULL DEFAULT '',
    tool_calls JSONB,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pocky_memories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'chat',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, key)
);

CREATE TABLE IF NOT EXISTS public.pocky_usage (
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    usage_date DATE NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
    requests INTEGER NOT NULL DEFAULT 0,
    tokens_in BIGINT NOT NULL DEFAULT 0,
    tokens_out BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, usage_date)
);

CREATE INDEX IF NOT EXISTS idx_pocky_conversations_user_updated
    ON public.pocky_conversations (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pocky_messages_conversation_created
    ON public.pocky_messages (conversation_id, created_at ASC);

ALTER TABLE public.pocky_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pocky_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pocky_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pocky_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own pocky conversations" ON public.pocky_conversations;
CREATE POLICY "Users can manage own pocky conversations"
    ON public.pocky_conversations FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own pocky messages" ON public.pocky_messages;
CREATE POLICY "Users can manage own pocky messages"
    ON public.pocky_messages FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own pocky memories" ON public.pocky_memories;
CREATE POLICY "Users can manage own pocky memories"
    ON public.pocky_memories FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own pocky usage" ON public.pocky_usage;
CREATE POLICY "Users can manage own pocky usage"
    ON public.pocky_usage FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_pocky_conversations_audit ON public.pocky_conversations;
CREATE TRIGGER trg_pocky_conversations_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.pocky_conversations
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

DROP TRIGGER IF EXISTS trg_pocky_memories_audit ON public.pocky_memories;
CREATE TRIGGER trg_pocky_memories_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.pocky_memories
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.pocky_conversations IS 'Pocky AI chat conversations (migration 066).';
COMMENT ON TABLE public.pocky_messages IS 'Pocky AI chat messages; cascades with the conversation (migration 066).';
COMMENT ON TABLE public.pocky_memories IS 'Compact long-term Pocky facts injected into prompts (migration 066).';
COMMENT ON TABLE public.pocky_usage IS 'Per-user daily Pocky AI request/token counters for free-tier limits (migration 066).';
