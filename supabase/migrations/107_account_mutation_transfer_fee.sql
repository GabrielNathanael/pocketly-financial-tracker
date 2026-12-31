-- ==============================================================================
-- 107_ACCOUNT_MUTATION_TRANSFER_FEE.SQL
-- The transfer detail sheet could not show the transfer fee: the ledger RPC
-- did not return fee_amount/fee_currency for transfer rows. Add both columns
-- so the detail view can render the fee charged to the source account.
-- Adding columns changes the function's return type, so the function is
-- dropped and recreated (CREATE OR REPLACE cannot change RETURNS TABLE).
-- ==============================================================================

DROP FUNCTION IF EXISTS public.get_account_mutations(
  UUID, TIMESTAMPTZ, TIMESTAMPTZ, INT, INT
);

CREATE FUNCTION public.get_account_mutations(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ,
  p_offset INT,
  p_limit INT
)
RETURNS TABLE (
  id UUID,
  mutation_date TIMESTAMPTZ,
  mutation_created_at TIMESTAMPTZ,
  type TEXT,
  amount NUMERIC,
  currency TEXT,
  description TEXT,
  category_name TEXT,
  category_icon TEXT,
  counterparty_name TEXT,
  exchange_rate_used NUMERIC,
  counterparty_currency TEXT,
  fee_amount NUMERIC,
  fee_currency TEXT,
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
      t.created_at AS mutation_created_at,
      t.type::TEXT AS type,
      s.amount AS amount,
      s.currency::TEXT AS currency,
      t.description AS description,
      c.name AS category_name,
      c.icon AS category_icon,
      NULL::TEXT AS counterparty_name,
      NULL::NUMERIC AS exchange_rate_used,
      NULL::TEXT AS counterparty_currency,
      NULL::NUMERIC AS fee_amount,
      NULL::TEXT AS fee_currency
    FROM public.transactions t
    JOIN public.transaction_splits s ON s.transaction_id = t.id
    LEFT JOIN public.categories c ON c.id = t.category_id
    WHERE t.user_id = auth.uid()
      AND s.account_id = p_account_id
      AND (p_start IS NULL OR t.transaction_date >= p_start)
      AND (p_end IS NULL OR t.transaction_date < p_end)

    UNION ALL

    SELECT
      tr.id,
      tr.transfer_date,
      tr.created_at,
      'transfer_out'::TEXT,
      tr.amount,
      tr.from_currency::TEXT,
      tr.description,
      NULL::TEXT,
      NULL::TEXT,
      a.name,
      tr.exchange_rate_used,
      tr.to_currency::TEXT,
      tr.fee_amount,
      tr.fee_currency::TEXT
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
      tr.created_at,
      'transfer_in'::TEXT,
      tr.amount * COALESCE(tr.exchange_rate_used, 1),
      tr.to_currency::TEXT,
      tr.description,
      NULL::TEXT,
      NULL::TEXT,
      a.name,
      tr.exchange_rate_used,
      tr.from_currency::TEXT,
      tr.fee_amount,
      tr.fee_currency::TEXT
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
    p.mutation_created_at,
    p.type,
    p.amount,
    p.currency,
    p.description,
    p.category_name,
    p.category_icon,
    p.counterparty_name,
    p.exchange_rate_used,
    p.counterparty_currency,
    p.fee_amount,
    p.fee_currency,
    counted.total AS total_count
  FROM counted
  LEFT JOIN page p ON TRUE
  ORDER BY p.mutation_date DESC NULLS LAST;
$$;

GRANT EXECUTE ON FUNCTION public.get_account_mutations(
  UUID, TIMESTAMPTZ, TIMESTAMPTZ, INT, INT
) TO authenticated;
