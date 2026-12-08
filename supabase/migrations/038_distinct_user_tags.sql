-- ==============================================================================
-- 038_DISTINCT_USER_TAGS.SQL
-- Distinct tags for the current user, computed in the database.
--
-- Previously getAllUserTags() selected (tags, description) for EVERY
-- transaction the user had ever created and deduped in the serverless
-- function. That scan ran on every (main) layout render (BottomNav props),
-- on the tags/transactions pages, and on every QuickAdd open — its cost
-- grew linearly with the user's lifetime transaction count. This function
-- returns the same candidate set (explicit tags + hashtags parsed from
-- descriptions) already deduped by the database; the caller still applies
-- normalizeTag() in TS, so the resulting tag list is identical.
--
-- SECURITY INVOKER (the default) + explicit auth.uid() filter: RLS on
-- public.transactions still applies, and a caller can only ever receive
-- their own tags.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.get_distinct_user_tags()
RETURNS TABLE (tag TEXT)
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH candidates AS (
    -- Explicit tags stored in the tags array.
    SELECT t.tag AS candidate
    FROM public.transactions AS tx,
         unnest(tx.tags) AS t(tag)
    WHERE tx.user_id = auth.uid()
      AND tx.tags IS NOT NULL

    UNION

    -- Legacy hashtags still embedded in free-text descriptions.
    SELECT lower((regexp_matches(tx.description, '#([A-Za-z0-9_-]+)', 'g'))[1]) AS candidate
    FROM public.transactions AS tx
    WHERE tx.user_id = auth.uid()
      AND tx.description LIKE '%#%'
  )
  SELECT candidate AS tag
  FROM candidates
  WHERE candidate IS NOT NULL AND candidate <> ''
  GROUP BY candidate
  ORDER BY candidate;
$$;
