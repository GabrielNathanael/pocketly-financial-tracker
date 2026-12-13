-- ==============================================================================
-- 058_MOST_USED_CATEGORIES.SQL
-- Leg-aware most-used-category lookup for split payments (056).
--
-- The pre-056 version (if any) grouped by transactions.account_id, i.e.
-- only the primary leg's account saw the category. Grouping through
-- transaction_splits credits EVERY paying account with the transaction's
-- category/type pair, matching the leg-driven ledger.
-- ==============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.get_most_used_categories_by_account(p_user_id UUID)
RETURNS TABLE(account_id UUID, type TEXT, category_id UUID)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
    SELECT DISTINCT ON (s.account_id, t.type)
        s.account_id,
        t.type,
        t.category_id
    FROM public.transactions t
    JOIN public.transaction_splits s ON s.transaction_id = t.id
    WHERE s.user_id = p_user_id
    GROUP BY s.account_id, t.type, t.category_id
    ORDER BY s.account_id, t.type, COUNT(*) DESC, t.category_id;
$$;

REVOKE ALL ON FUNCTION public.get_most_used_categories_by_account(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_most_used_categories_by_account(UUID) TO authenticated, service_role;

COMMIT;
