-- 069: Pocky access mode per user
--
-- How much Pocky may do without asking:
--   ask  - every action draft waits for the user's confirmation (default)
--   auto - create drafts are executed right away by the chat route
--   full - accepted for the same behavior as auto; reserved for destructive
--          (update/delete) drafts once they exist
-- Enforced server-side in POST /api/pocky/chat (the client never sends it).

ALTER TABLE public.user_settings
    ADD COLUMN IF NOT EXISTS pocky_access_mode TEXT NOT NULL DEFAULT 'ask';

ALTER TABLE public.user_settings
    DROP CONSTRAINT IF EXISTS user_settings_pocky_access_mode_check;

ALTER TABLE public.user_settings
    ADD CONSTRAINT user_settings_pocky_access_mode_check
    CHECK (pocky_access_mode IN ('ask', 'auto', 'full'));

COMMENT ON COLUMN public.user_settings.pocky_access_mode IS
    'Pocky action access mode: ask (confirm every draft), auto (execute create drafts), full (same as auto until destructive drafts exist).';
