-- 042: Debt schedule intervals & truly-optional due dates
-- 1. `debt_installments.due_date` becomes nullable: a "no schedule" (once)
--    obligation may have no deadline at all. Previously createDebt silently
--    substituted today's date, which made undated debts look due today.
--    Scheduled installments still always carry a date (enforced in the
--    server action), which the payoff simulator depends on.
-- 2. Custom schedule frequency: every-N-days/weeks/months. New columns
--    `debts.schedule_interval_count` + `schedule_interval_unit` carry the
--    interval; the legacy `schedule_frequency` column is kept (relaxed to
--    also allow 'custom') as a fallback for pre-migration reads. Existing
--    rows are backfilled from it (weekly = 1 week, biweekly = 2 weeks).
--    Materialized installment due dates are untouched — the interval only
--    matters when a schedule is generated and for payoff-simulation dates.

-- ---------------------------------------------------------------------------
-- 1. Optional due dates on schedule rows
-- ---------------------------------------------------------------------------
ALTER TABLE public.debt_installments
    ALTER COLUMN due_date DROP NOT NULL;

COMMENT ON COLUMN public.debt_installments.due_date IS 'Due date of this installment. NULL only for single-row ''no schedule'' obligations without a deadline; scheduled installments always have a date.';

-- ---------------------------------------------------------------------------
-- 2. Custom schedule interval on debts
-- ---------------------------------------------------------------------------
ALTER TABLE public.debts
    ADD COLUMN IF NOT EXISTS schedule_interval_count INT NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS schedule_interval_unit TEXT NOT NULL DEFAULT 'month';

ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_schedule_interval_count_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_schedule_interval_count_check
    CHECK (schedule_interval_count >= 1 AND schedule_interval_count <= 90);

ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_schedule_interval_unit_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_schedule_interval_unit_check
    CHECK (schedule_interval_unit IN ('day', 'week', 'month'));

-- Legacy column now also marks non-preset intervals as 'custom'; the real
-- interval lives in the columns above (server resolvers prefer them).
ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_schedule_frequency_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_schedule_frequency_check
    CHECK (schedule_frequency IN ('monthly', 'weekly', 'biweekly', 'custom'));

-- Backfill from the legacy presets (idempotent: 'custom' rows keep theirs).
UPDATE public.debts
SET schedule_interval_count = CASE schedule_frequency
        WHEN 'weekly' THEN 1
        WHEN 'biweekly' THEN 2
        ELSE schedule_interval_count
    END,
    schedule_interval_unit = CASE schedule_frequency
        WHEN 'weekly' THEN 'week'
        WHEN 'biweekly' THEN 'week'
        WHEN 'monthly' THEN 'month'
        ELSE schedule_interval_unit
    END;

COMMENT ON COLUMN public.debts.schedule_interval_count IS 'Schedule repeats every N units (migration 042). N in 1..90; unit-specific ranges are enforced by the debt actions/Zod.';
COMMENT ON COLUMN public.debts.schedule_interval_unit IS 'Schedule interval unit: day | week | month (migration 042).';
COMMENT ON COLUMN public.debts.schedule_frequency IS 'Legacy preset name (monthly/weekly/biweekly) or ''custom'' when the interval is not a preset. Resolvers prefer schedule_interval_* columns.';
