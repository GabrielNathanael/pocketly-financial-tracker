-- 049: Recurring month-end anchor + challenge target alignment
-- 1. `recurring_transactions.anchor_day`: the day-of-month a monthly/yearly
--    rule is anchored to. Sequential addMonths from the previous due date
--    permanently drifts after February (Jan 31 -> Feb 28 -> Mar 28 ...);
--    the processor now clamps to min(anchor_day, days in month) so the
--    anchor recovers in longer months. Backfilled from start_date (the
--    original anchor) falling back to next_due_date for drifted rows.
-- 2. Challenge goals: `target_amount` was stored as sent by the client
--    while the server rounded per-period amounts, so totals could drift
--    from the stored schedule sum. The server now recomputes the target
--    from the rounded schedule; align existing active challenge goals to
--    their schedule totals (IDR rounds to whole units, others to 2dp).

ALTER TABLE public.recurring_transactions
    ADD COLUMN IF NOT EXISTS anchor_day INT;

UPDATE public.recurring_transactions
SET anchor_day = EXTRACT(DAY FROM COALESCE(start_date::date, next_due_date::date))::int
WHERE anchor_day IS NULL;

ALTER TABLE public.recurring_transactions DROP CONSTRAINT IF EXISTS recurring_anchor_day_check;
ALTER TABLE public.recurring_transactions ADD CONSTRAINT recurring_anchor_day_check
    CHECK (anchor_day IS NULL OR anchor_day BETWEEN 1 AND 31);

COMMENT ON COLUMN public.recurring_transactions.anchor_day IS 'Day-of-month anchor for monthly/yearly schedules (migration 049); next occurrences clamp to min(anchor_day, days in month).';

WITH aligned AS (
    SELECT
        id,
        ROUND(
            (challenge_config->>'periods')::numeric * (challenge_config->>'startAmount')::numeric
            + (challenge_config->>'stepAmount')::numeric
              * (challenge_config->>'periods')::numeric * ((challenge_config->>'periods')::numeric - 1) / 2,
            CASE WHEN currency = 'IDR' THEN 0 ELSE 2 END
        ) AS new_target
    FROM public.savings_goals
    WHERE challenge_config IS NOT NULL
      AND status IN ('in_progress', 'paused')
      AND (challenge_config->>'periods') ~ '^[0-9]+$'
)
UPDATE public.savings_goals g
SET target_amount = a.new_target,
    status = CASE
        WHEN g.status = 'in_progress' AND g.current_amount >= a.new_target THEN 'completed'
        ELSE g.status
    END,
    updated_at = now()
FROM aligned a
WHERE g.id = a.id
  AND a.new_target > 0
  AND g.target_amount <> a.new_target;
