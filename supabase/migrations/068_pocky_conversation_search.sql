-- 068: Pocky conversation search (pg_trgm)
--
-- Trigram indexes make the history search fast without any embedding API:
-- conversations are matched by title and by message content with ILIKE,
-- which pg_trgm can index. Free-tier friendly (Postgres only).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_pocky_conversations_title_trgm
    ON public.pocky_conversations USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_pocky_messages_content_trgm
    ON public.pocky_messages USING gin (content gin_trgm_ops);
