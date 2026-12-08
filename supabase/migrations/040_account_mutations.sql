-- ==============================================================================
-- 040_ACCOUNT_MUTATIONS.SQL
-- Unified, DB-paginated account ledger for getAccountMutations().
--
-- Previously the server fetched the top (offset+limit) rows from EACH of
-- three tables (transactions, transfers-out, transfers-in), merged and
-- sorted them in memory, then sliced the requested page — fetching up to
-- 3x(offset+limit) rows to return `limit` of them. This function performs
-- the UNION ALL, ordering, pagination, and total count in the database and
-- returns exactly one page. Raw fields are returned unmodified; title /
-- description cleanup stays in the TypeScript mapper, identical to before.
--
-- The counted CTE + LEFT JOIN guarantees total_count is present even when
-- the requested page slice is empty (offset beyond the end), which the
--caller's out-of-range page clamp depends on.
-- SECURITY INVOKER (default) + explicit auth.uid() filters: RLS applies
-- and a caller can only ever read their own rows. Application code falls
-- back to the previous per-table queries if this function is absent.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.get_account_mutations(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ,
  p_offset INT,
  p_limit INT
)
RETURNS TABLE (
  id UUID,
  mutation_date TIMESTAMPTZ,
  type TEXT,
  amount NUMERIC,
  currency TEXT,
  description TEXT,
  category_name TEXT,
  category_icon TEXT,
  counterparty_name TEXT,
  exchange_rate_used NUMERIC,
  counterparty_currency TEXT,
  total_count BIGINT
)
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH combined AS (
    SELECT
      t.id AS id,
      t.transaction_date AS mutation_date,
      t.type::TEXT AS type,
      t.amount AS amount,
      t.currency::TEXT AS currency,
      t.description AS description,
      c.name AS category_name,
      c.icon AS category_icon,
      NULL::TEXT AS counterparty_name,
      NULL::NUMERIC AS exchange_rate_used,
      NULL::TEXT AS counterparty_currency
    FROM public.transactions t
    LEFT JOIN public.categories c ON c.id = t.category_id
    WHERE t.user_id = auth.uid()
      AND t.account_id = p_account_id
      AND (p_start IS NULL OR t.transaction_date >= p_start)
      AND (p_end IS NULL OR t.transaction_date < p_end)

    UNION ALL

    SELECT
      tr.id,
      tr.transfer_date,
      'transfer_out'::TEXT,
      tr.amount,
      tr.from_currency::TEXT,
      tr.description,
      NULL::TEXT,
      NULL::TEXT,
      a.name,
      tr.exchange_rate_used,
      tr.to_currency::TEXT
    FROM public.transfers tr
    LEFT JOIN public.accounts a ON a.id = tr.to_account_id
    WHERE tr.user_id = auth.uid()
      AND tr.from_account_id = p_account_id
      AND (p_start IS NULL OR tr.transfer_date >= p_start)
      AND (p_end IS NULL OR tr.transfer_date < p_end)

    UNION ALL

    SELECT
      tr.id,
      tr.transfer_date,
      'transfer_in'::TEXT,
      tr.amount * COALESCE(tr.exchange_rate_used, 1),
      tr.to_currency::TEXT,
      tr.description,
      NULL::TEXT,
      NULL::TEXT,
      a.name,
      tr.exchange_rate_used,
      tr.from_currency::TEXT
    FROM public.transfers tr
    LEFT JOIN public.accounts a ON a.id = tr.from_account_id
    WHERE tr.user_id = auth.uid()
      AND tr.to_account_id = p_account_id
      AND (p_start IS NULL OR tr.transfer_date >= p_start)
      AND (p_end IS NULL OR tr.transfer_date < p_end)
  ),
  counted AS (
    SELECT COUNT(*)::BIGINT AS total FROM combined
  ),
  page AS (
    SELECT * FROM combined ORDER BY mutation_date DESC LIMIT p_limit OFFSET p_offset
  )
  SELECT
    p.id,
    p.mutation_date,
    p.type,
    p.amount,
    p.currency,
    p.description,
    p.category_name,
    p.category_icon,
    p.counterparty_name,
    p.exchange_rate_used,
    p.counterparty_currency,
    counted.total AS total_count
  FROM counted
  LEFT JOIN page p ON TRUE
  ORDER BY p.mutation_date DESC NULLS LAST;
$$;
