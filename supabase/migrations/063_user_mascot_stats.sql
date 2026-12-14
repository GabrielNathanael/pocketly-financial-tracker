-- 063: Pocky closeness stats, durable per user.
--
-- LocalStorage remains the instant/offline cache; this table is the durable
-- source of truth for the aggregate "closeness" counters so clearing site
-- data, switching devices or removing the installed PWA does not reset the
-- relationship.
--
-- Only aggregates are stored, never per-click/per-pet events:
--   - first_seen   : earliest moment Pocky was seen (min-merged by the app)
--   - pet_days     : unique days Pocky was hold-petted (max-merged)
--   - last_pet_day : latest petted day in the user's effective timezone
--   - pets         : cumulative hold-pet episodes (max-merged)
--
-- The app writes at most once per new petted day (plus an idle flush), so a
-- user's row changes a handful of times per day at most. The closeness level
-- and titles are derived at render time and never stored.

CREATE TABLE IF NOT EXISTS public.user_mascot_stats (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    pet_days INTEGER NOT NULL DEFAULT 0,
    last_pet_day DATE,
    pets INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT user_mascot_stats_pet_days_non_negative CHECK (pet_days >= 0),
    CONSTRAINT user_mascot_stats_pets_non_negative CHECK (pets >= 0)
);

ALTER TABLE public.user_mascot_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own mascot stats" ON public.user_mascot_stats;
CREATE POLICY "Users can view their own mascot stats"
    ON public.user_mascot_stats
    FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own mascot stats" ON public.user_mascot_stats;
CREATE POLICY "Users can insert their own mascot stats"
    ON public.user_mascot_stats
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own mascot stats" ON public.user_mascot_stats;
CREATE POLICY "Users can update their own mascot stats"
    ON public.user_mascot_stats
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.handle_user_mascot_stats_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_mascot_stats_updated_at ON public.user_mascot_stats;
CREATE TRIGGER trg_user_mascot_stats_updated_at
    BEFORE UPDATE ON public.user_mascot_stats
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_user_mascot_stats_updated_at();

COMMENT ON TABLE public.user_mascot_stats IS
    'Aggregate Pocky closeness counters per user (migration 063); level is derived, never stored.';
