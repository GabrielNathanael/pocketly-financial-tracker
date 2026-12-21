-- 081: Pocky conversation working memory + automatic memory extraction
--
-- context_summary / context_summary_through / context_summary_updated_at are
-- CONVERSATION-SCOPED working memory: a rolling summary of the older messages
-- of ONE conversation (plus the timestamp it covers up to), used to keep the
-- prompt small. They are deleted with the conversation and are NOT long-term
-- user memory - that is pocky_memories, which survives a conversation.
--
-- memory_extraction_at is the cadence anchor of the automatic memory
-- extraction: the last time a background extraction ran for this conversation
-- (at most once per few new user messages and per 10 minutes).
--
-- No new tables or policies: owner RLS on pocky_conversations already applies.

ALTER TABLE public.pocky_conversations
    ADD COLUMN IF NOT EXISTS context_summary TEXT,
    ADD COLUMN IF NOT EXISTS context_summary_through TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS context_summary_updated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS memory_extraction_at TIMESTAMPTZ;

COMMENT ON COLUMN public.pocky_conversations.context_summary IS
    'Rolling summary of older messages of THIS conversation (conversation working memory, deleted with it; not long-term user memory - pocky_memories is) (migration 081).';
COMMENT ON COLUMN public.pocky_conversations.context_summary_through IS
    'Exclusive cursor of context_summary: messages created before it are already summarized (migration 081).';
COMMENT ON COLUMN public.pocky_conversations.context_summary_updated_at IS
    'When context_summary was last rewritten (migration 081).';
COMMENT ON COLUMN public.pocky_conversations.memory_extraction_at IS
    'Last automatic long-term memory extraction for this conversation, used for its cadence (migration 081).';
