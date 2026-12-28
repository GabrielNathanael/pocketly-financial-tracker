-- 101: Harden generic investment asset event field constraints
-- No existing generic-asset users/data expected (per product decision), but keep
-- normalization idempotent and safe.

-- Normalize any stray values before constraints.
UPDATE public.investment_asset_events
SET fee_amount = 0
WHERE event_type IN ('income', 'revalue', 'rollover') AND fee_amount <> 0;

UPDATE public.investment_asset_events
SET tax_amount = 0
WHERE event_type IN ('buy', 'sell', 'revalue') AND tax_amount <> 0;

-- Rollover is deposit-only by business rule; tax on rollover is only meaningful when
-- capitalized interest is recorded (tax_amount >= 0 already enforced globally).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_asset_events_fee_event_type_check') THEN
    ALTER TABLE public.investment_asset_events
      ADD CONSTRAINT investment_asset_events_fee_event_type_check
      CHECK (
        (event_type IN ('buy', 'sell') AND fee_amount >= 0)
        OR (event_type IN ('income', 'revalue', 'rollover') AND fee_amount = 0)
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_asset_events_tax_event_type_check') THEN
    ALTER TABLE public.investment_asset_events
      ADD CONSTRAINT investment_asset_events_tax_event_type_check
      CHECK (
        (event_type IN ('income', 'rollover') AND tax_amount >= 0)
        OR (event_type IN ('buy', 'sell', 'revalue') AND tax_amount = 0)
      );
  END IF;
END $$;

COMMENT ON CONSTRAINT investment_asset_events_fee_event_type_check ON public.investment_asset_events IS
  'Fee is only valid for buy/sell events; income/revalue/rollover must store fee_amount = 0.';
COMMENT ON CONSTRAINT investment_asset_events_tax_event_type_check ON public.investment_asset_events IS
  'Tax is only valid for income (and rollover capitalized-interest cases) events; buy/sell/revalue must store tax_amount = 0.';
