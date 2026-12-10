-- 044: Savings challenge configuration on goals
-- A savings challenge (e.g. 52-week / daily plan, backlog item 8) is a goal
-- with a structured deposit schedule: a starting amount per period and a
-- signed step added each period. The schedule config is stored as JSONB
-- (`challenge_config`, shape `GoalChallengeConfig` in
-- src/lib/goals/challenge.ts); `null` means a plain, non-challenge goal.
-- `target_amount` remains the total of all challenge periods and is still
-- set by the client/form at creation time -- this column only carries the
-- schedule the form derived it from, so progress can be shown against the
-- expected cumulative amount per period.

ALTER TABLE public.savings_goals
    ADD COLUMN IF NOT EXISTS challenge_config JSONB;

COMMENT ON COLUMN public.savings_goals.challenge_config IS 'Savings-challenge schedule config (migration 044): {frequency: weekly|daily, startAmount, stepAmount (signed), periods}. NULL for non-challenge goals.';
