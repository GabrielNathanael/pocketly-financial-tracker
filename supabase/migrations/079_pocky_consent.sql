-- 079: Pocky AI consent is stored per account
--
-- The one-time consent card ("data is sent to and processed by Google
-- Gemini") used to live only in the browser's localStorage, so it was per
-- device and the API never knew about it. Recording when the user accepted it
-- on user_settings makes the consent follow the account.
--
-- user_settings is already owner-scoped by RLS (user_id = auth.uid()), so no
-- policy change is needed. pocky_access_mode (ask/full) is unrelated.
--
-- NULL = never accepted. The app only ever fills a NULL (first acceptance is
-- kept), and the chat route does not enforce it yet: legacy clients still
-- carry only the localStorage flag, so the gate ships after they are gone.

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS pocky_consent_at TIMESTAMPTZ;

COMMENT ON COLUMN public.user_settings.pocky_consent_at IS
  'When the user accepted the Pocky AI data-processing consent; NULL = not accepted yet (migration 079).';
