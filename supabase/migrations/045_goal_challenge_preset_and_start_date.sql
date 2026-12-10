-- 045: Authoritative challenge preset + explicit start date on goals
-- Migration 044 stored only the schedule math (`challenge_config` JSONB).
-- The preset kind (52-week up/down, daily-365, fixed weekly, custom) was
-- re-derived by matching config values, which mislabels custom configs that
-- happen to share a preset's shape, and the schedule anchor was the row's
-- `created_at`, which cannot express a future/backdated start.
-- `challenge_preset` records the pattern chosen at creation time;
-- `challenge_start_date` is the calendar date period 0 starts on (the
-- creation date for rows created before this migration). Both stay NULL for
-- plain, non-challenge goals. Writers omit the columns entirely for plain
-- goals so creation keeps working before this migration is applied --
-- the same graceful-degradation pattern as 044.

ALTER TABLE public.savings_goals
    ADD COLUMN IF NOT EXISTS challenge_preset TEXT,
    ADD COLUMN IF NOT EXISTS challenge_start_date DATE;

ALTER TABLE public.savings_goals
    DROP CONSTRAINT IF EXISTS savings_goals_challenge_preset_check;

ALTER TABLE public.savings_goals
    ADD CONSTRAINT savings_goals_challenge_preset_check
    CHECK (
        challenge_preset IN (
            'weekly52Up',
            'weekly52Down',
            'daily365',
            'weeklyFlat',
            'custom'
        )
    );

-- Backfill provenance from the stored schedule, replicating
-- classifyChallengePattern in src/lib/goals/challenge.ts (daily first,
-- then flat/up/down), and anchor the schedule on the creation date (UTC
-- date part, preserving the period dates UI code already derives).
UPDATE public.savings_goals
SET
    challenge_preset = CASE
        WHEN challenge_config ->> 'frequency' = 'daily'
            AND (challenge_config ->> 'periods')::int = 365
            AND (challenge_config ->> 'startAmount')::numeric
                = (challenge_config ->> 'stepAmount')::numeric
            THEN 'daily365'
        WHEN challenge_config ->> 'frequency' = 'weekly'
            AND (challenge_config ->> 'periods')::int = 52
            AND (challenge_config ->> 'stepAmount')::numeric = 0
            THEN 'weeklyFlat'
        WHEN challenge_config ->> 'frequency' = 'weekly'
            AND (challenge_config ->> 'periods')::int = 52
            AND (challenge_config ->> 'stepAmount')::numeric > 0
            AND (challenge_config ->> 'startAmount')::numeric
                = (challenge_config ->> 'stepAmount')::numeric
            THEN 'weekly52Up'
        WHEN challenge_config ->> 'frequency' = 'weekly'
            AND (challenge_config ->> 'periods')::int = 52
            AND (challenge_config ->> 'stepAmount')::numeric < 0
            AND (challenge_config ->> 'startAmount')::numeric
                = -52 * (challenge_config ->> 'stepAmount')::numeric
            THEN 'weekly52Down'
        ELSE 'custom'
    END,
    challenge_start_date = (created_at AT TIME ZONE 'UTC')::date
WHERE challenge_config IS NOT NULL
    AND (challenge_preset IS NULL OR challenge_start_date IS NULL);

COMMENT ON COLUMN public.savings_goals.challenge_preset IS 'Savings-challenge preset chosen at creation (migration 045): weekly52Up | weekly52Down | daily365 | weeklyFlat | custom. NULL for non-challenge goals.';
COMMENT ON COLUMN public.savings_goals.challenge_start_date IS 'Calendar date period 0 of the savings challenge starts on (migration 045). NULL for non-challenge goals.';
