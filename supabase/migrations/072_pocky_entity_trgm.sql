-- 072: Pocky entity name search (pg_trgm)
--
-- Entity resolution used to load every account/category and match in memory.
-- These trigram indexes plus one user-scoped lookup let Pocky ask the database
-- for typo-tolerant name candidates ("mandri" -> "Mandiri"); the in-memory
-- resolver (src/lib/pocky/ai/entities.ts) stays the final judge. pg_trgm is
-- already enabled by 068 - IF NOT EXISTS keeps this migration idempotent.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_accounts_name_trgm
    ON public.accounts USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_categories_name_trgm
    ON public.categories USING gin (name gin_trgm_ops);

-- One name lookup for both entity kinds. SECURITY INVOKER (the default) plus
-- the explicit auth.uid() filter: RLS applies and a caller only ever sees
-- their own rows. An unknown p_kind returns no rows instead of raising, and
-- p_limit is clamped to 1..50, so a bad argument is harmless.
CREATE OR REPLACE FUNCTION public.search_pocky_entity_names(
  p_kind TEXT,
  p_query TEXT,
  p_limit INT DEFAULT 20
)
RETURNS TABLE (id UUID, name TEXT, similarity REAL)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH params AS (
    SELECT
      lower(btrim(coalesce(p_kind, ''))) AS kind,
      btrim(coalesce(p_query, '')) AS query
  ),
  hits AS (
    SELECT a.id AS id, a.name AS name, similarity(a.name, params.query) AS score
    FROM params
    JOIN public.accounts a
      ON params.kind = 'account'
     AND a.user_id = auth.uid()
     AND similarity(a.name, params.query) > 0.2
    UNION ALL
    SELECT c.id, c.name, similarity(c.name, params.query)
    FROM params
    JOIN public.categories c
      ON params.kind = 'category'
     AND c.user_id = auth.uid()
     AND similarity(c.name, params.query) > 0.2
  )
  SELECT hits.id, hits.name, hits.score
  FROM hits
  ORDER BY hits.score DESC, hits.name ASC
  LIMIT least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

REVOKE ALL ON FUNCTION public.search_pocky_entity_names(TEXT, TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_pocky_entity_names(TEXT, TEXT, INT) TO authenticated, service_role;

COMMENT ON FUNCTION public.search_pocky_entity_names(TEXT, TEXT, INT)
    IS 'Typo-tolerant account/category name lookup for Pocky, scoped to auth.uid() (migration 072).';
