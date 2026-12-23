-- 086: which short path answered a Pocky turn (telemetry, no content)
--
-- pocky_turn_log (migration 080) stores the models, the request count, the
-- tools, the outcome and the duration of a turn. This adds the decision path
-- so the share of turns answered by a deterministic template - and the share
-- that needed the model - can actually be measured instead of estimated.
--
-- Operational row, not a financial record: not audited, same policy as 080.

ALTER TABLE public.pocky_turn_log
  ADD COLUMN IF NOT EXISTS answer_path TEXT;

COMMENT ON COLUMN public.pocky_turn_log.answer_path IS
  'Which path answered: control | card | faq | template | planner | model | fallback (migration 086).';
