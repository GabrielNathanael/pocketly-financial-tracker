-- ==============================================================================
-- 041_EXCHANGE_RATES_LATEST_ONLY.SQL
-- Collapse exchange_rates from append-only history to a latest-only cache:
-- one row per (base_currency, target_currency), upserted on every sync.
--
-- Rationale: every reader orders by fetched_at DESC and takes the first row
-- per currency (latest batch only); nothing reads a historical row.
-- Transaction-time truth already lives in per-record snapshots
-- (transfers.exchange_rate_used/as_of/source and
-- net_worth_snapshots.rates), so exchange_rates history is unused weight.
-- Writers now upsert the full provider bundle (onConflict
-- base_currency,target_currency); this keeps the table at ~one row per
-- currency regardless of sync frequency.
-- ==============================================================================

-- Keep only the most recent row per pair before adding pair uniqueness.
WITH ranked AS (
    SELECT
        id,
        ROW_NUMBER() OVER (
            PARTITION BY base_currency, target_currency
            ORDER BY fetched_at DESC NULLS LAST, as_of DESC NULLS LAST, id DESC
        ) AS rn
    FROM public.exchange_rates
)
DELETE FROM public.exchange_rates er
USING ranked r
WHERE er.id = r.id AND r.rn > 1;

DROP INDEX IF EXISTS public.uq_exchange_rates_pair_asof_source;

CREATE UNIQUE INDEX IF NOT EXISTS uq_exchange_rates_pair_latest
    ON public.exchange_rates(base_currency, target_currency);
