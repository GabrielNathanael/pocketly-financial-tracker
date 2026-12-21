-- 084: Pocky web search cache
--
-- One row per (user, normalized query hash): the Pocky `webSearch` tool reads
-- this cache before calling a provider, so repeating the same query costs
-- nothing for a week (the executor upserts on (user_id, query_hash) and
-- refreshes expires_at, TTL 7 days).
--
-- Privacy: a web search sends the query OUTSIDE the app to the search
-- provider (Tavily, or Wikipedia as the fallback). The query text is stored
-- here only to key/identify the cache entry; owner-only RLS keeps it readable
-- by the user who asked alone, and it cascades away with the account.
--
-- Audit policy (same rationale as 052/066/067/080/082/083): an operational
-- cache row, not a financial record - intentionally not audited.

CREATE TABLE IF NOT EXISTS public.pocky_web_search_cache (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    -- Hash of the lowercased normalized query (see webSearchCacheKey).
    query_hash TEXT NOT NULL CHECK (char_length(query_hash) BETWEEN 1 AND 80),
    -- The normalized query as the user asked it, kept for the cache bookkeeping.
    query TEXT NOT NULL CHECK (char_length(query) BETWEEN 1 AND 120),
    source TEXT NOT NULL CHECK (source IN ('tavily', 'wikipedia')),
    -- Shaped payload: { "results": [{ "title", "url", "snippet" }], "truncated": boolean }.
    results JSONB NOT NULL CHECK (jsonb_typeof(results) = 'object'),
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    UNIQUE (user_id, query_hash),
    CHECK (expires_at > fetched_at)
);

CREATE INDEX IF NOT EXISTS idx_pocky_web_search_cache_user_hash
    ON public.pocky_web_search_cache (user_id, query_hash);

ALTER TABLE public.pocky_web_search_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own pocky web search cache" ON public.pocky_web_search_cache;
CREATE POLICY "Users can manage own pocky web search cache"
    ON public.pocky_web_search_cache FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.pocky_web_search_cache IS
    'Owner-scoped cache of Pocky web search results (migration 084); the query left the app to Tavily or Wikipedia when fetched.';
COMMENT ON COLUMN public.pocky_web_search_cache.results IS
    'Shaped payload {results: [{title, url, snippet}], truncated}: capped at 5 results, 300-char snippets, 4k chars total.';
COMMENT ON COLUMN public.pocky_web_search_cache.expires_at IS
    'Cache expiry (7 days after the fetch); an expired row is a miss and is refreshed by the next successful search.';
