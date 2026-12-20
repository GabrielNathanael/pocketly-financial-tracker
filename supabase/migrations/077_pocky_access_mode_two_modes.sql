-- 077: Pocky access mode drops "auto"
--
-- "auto" (safe creates only) added little over "full" once every destructive
-- kind got an exact-Undo receipt, and the product decision is two modes:
--   ask  - every draft waits for a tap (default)
--   full - creates, exact-Undo destructive actions and price refresh run
-- Existing "auto" rows become "ask" (the safe default): nobody is silently
-- upgraded to unattended destructive actions.

UPDATE public.user_settings
SET pocky_access_mode = 'ask'
WHERE pocky_access_mode = 'auto';

ALTER TABLE public.user_settings
    DROP CONSTRAINT IF EXISTS user_settings_pocky_access_mode_check;

ALTER TABLE public.user_settings
    ADD CONSTRAINT user_settings_pocky_access_mode_check
    CHECK (pocky_access_mode IN ('ask', 'full'));

COMMENT ON COLUMN public.user_settings.pocky_access_mode IS
    'Pocky action access mode: ask (confirm every draft) or full (run creates, exact-Undo destructive actions and price refresh) - migration 077.';
