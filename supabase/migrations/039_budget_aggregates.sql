-- ==============================================================================
-- 039_BUDGET_AGGREGATES.SQL
-- DB-side aggregates for getBudgetsWithActuals().
--
-- Previously every budget page load (and dashboard load) transferred:
--   * EVERY expense transaction in the period, summed in the serverless
--     function, and
--   * EVERY prior budget row ever recorded (amount > 0), deduped in JS to
--     the latest per (category, currency).
-- These two functions return the same results already aggregated:
--   * get_budget_actuals          -> one row per (category, currency)
--   * get_latest_prior_budgets    -> one row per (category, currency)
-- SECURITY INVOKER + explicit auth.uid() filter: RLS still applies and a
-- caller can only ever receive their own rows. The application code falls
-- back to the previous queries if these functions are not present yet.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.get_budget_actuals(p_start TIMESTAMPTZ, p_end TIMESTAMPTZ)
RETURNS TABLE (category_id UUID, currency TEXT, total_amount NUMERIC)
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    t.category_id,
    t.currency::TEXT AS currency,
    SUM(t.amount) AS total_amount
  FROM public.transactions t
  WHERE t.user_id = auth.uid()
    AND t.type = 'expense'
    AND t.transaction_date >= p_start
    AND t.transaction_date < p_end
  GROUP BY t.category_id, t.currency;
$$;

CREATE OR REPLACE FUNCTION public.get_latest_prior_budgets(p_period_start DATE)
RETURNS TABLE (category_id UUID, currency TEXT, amount NUMERIC, created_at TIMESTAMPTZ)
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT ON (b.category_id, b.currency)
    b.category_id,
    b.currency::TEXT AS currency,
    b.amount,
    b.created_at
  FROM public.budgets b
  WHERE b.user_id = auth.uid()
    AND b.period_start_date < p_period_start
    AND b.amount > 0
  ORDER BY b.category_id, b.currency, b.period_start_date DESC;
$$;
