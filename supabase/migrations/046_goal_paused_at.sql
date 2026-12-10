-- 046: Pause timestamp on goals (freeze challenge schedules while paused)
-- Pausing a savings challenge previously only flipped `status`: the
-- calendar kept running from `challenge_start_date`, so every week spent
-- paused became overdue and resume landed one giant catch-up deposit.
-- `paused_at` records when the goal was paused; on resume (transition out
-- of `paused`) the server shifts `challenge_start_date` and `target_date`
-- forward by the paused duration and clears the column, and UIs evaluate
-- the schedule as-of `paused_at` while paused. NULL unless currently paused.

ALTER TABLE public.savings_goals
    ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ;

-- Best-effort backfill for goals already paused: their last update is the
-- closest available approximation of the pause moment.
UPDATE public.savings_goals
SET paused_at = updated_at
WHERE status = 'paused' AND paused_at IS NULL;

COMMENT ON COLUMN public.savings_goals.paused_at IS 'When the goal was paused (migration 046); used to freeze/shift challenge schedules on resume. NULL unless currently paused.';
