-- 061: Per-user UI language, so server-side features (push notification
-- copy) follow the language the user last picked in the app.
-- Numbered 061 to avoid colliding with the birth-date migration that
-- user-settings.ts refers to as "060" in deployed databases.

ALTER TABLE public.user_settings
    ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en';

ALTER TABLE public.user_settings
    DROP CONSTRAINT IF EXISTS user_settings_language_check;

ALTER TABLE public.user_settings
    ADD CONSTRAINT user_settings_language_check
    CHECK (language IN ('id', 'en'));

COMMENT ON COLUMN public.user_settings.language IS
    'UI language chosen by the user (id/en); read by the notification cron to localize push copy. Defaults to en for users who never changed it.';
