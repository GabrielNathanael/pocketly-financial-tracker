-- Remove unused color column from savings_goals.
-- Goal UI now uses neutral styling; color is no longer stored or sent.

ALTER TABLE public.savings_goals
  DROP COLUMN IF EXISTS color;
