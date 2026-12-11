-- 050: Separate manual vs auto-detected timezone; payment_date becomes DATE
-- 1. `user_settings.timezone` conflated a manually chosen zone with the
--    last auto-detected device zone, so a second device could silently
--    overwrite the user's manual choice (and currency-only saves could
--    cement the 'UTC' default over a correct cookie). Split the model:
--    - `timezone_manual`: explicit choice from Settings (NULL = auto)
--    - `timezone_detected`: last device zone persisted by cookie sync
--    Effective resolution: manual -> detected -> cookie -> legacy
--    `timezone` column -> UTC. The legacy column is kept as a snapshot
--    of the effective zone for backward compatibility and backfilled
--    into `timezone_detected` (auto behavior for existing rows; users
--    who had picked manually can re-pick once).
-- 2. `debt_payments.payment_date` was TIMESTAMPTZ built from a picker
--    date plus the device's current time-of-day, so the same payment
--    could render on adjacent calendar days in different timezones.
--    A payment date is a calendar date: convert the column to DATE
--    (existing instants are read at their UTC calendar day; the app
--    writes plain YYYY-MM-DD from now on).

ALTER TABLE public.user_settings
    ADD COLUMN IF NOT EXISTS timezone_manual TEXT,
    ADD COLUMN IF NOT EXISTS timezone_detected TEXT;

UPDATE public.user_settings
SET timezone_detected = timezone
WHERE timezone_detected IS NULL
  AND timezone IS NOT NULL
  AND timezone <> '';

COMMENT ON COLUMN public.user_settings.timezone_manual IS 'Explicitly chosen IANA timezone from Settings; NULL means follow the device (migration 050).';
COMMENT ON COLUMN public.user_settings.timezone_detected IS 'Last auto-detected device IANA timezone persisted by cookie sync (migration 050).';

ALTER TABLE public.debt_payments
    ALTER COLUMN payment_date TYPE DATE
    USING (payment_date AT TIME ZONE 'UTC')::date;

COMMENT ON COLUMN public.debt_payments.payment_date IS 'Calendar date the payment was made (DATE since migration 050; was TIMESTAMPTZ).';
