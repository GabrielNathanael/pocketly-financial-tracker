-- 060: optional birth date for Pocky's birthday greeting.
--
--    - Stored per user in `user_settings` (RLS already scopes the row to its
--      owner from migration 032).
--    - `birth_date` is a calendar date (DATE, no time, no timezone): the
--      birthday is matched against the user's effective timezone at runtime,
--      not against this stored value.
--    - NULL means "not set": no birthday greeting, everything else behaves
--      as before.

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS birth_date DATE;

COMMENT ON COLUMN public.user_settings.birth_date IS
  'Optional birth date (calendar date) used by Pocky''s birthday greeting; NULL = unset (migration 060).';
