-- 082: Pocky cross-invocation model cooldowns
--
-- Gemini answers 429 when a model's quota is used up. The app already keeps a
-- process-local cooldown map (src/lib/ocr/gemini.ts), but a serverless
-- invocation starts with an empty map and re-spends the exhausted model on
-- every cold start. pocky_model_limits remembers "this model is limited until
-- X" per user so later invocations can rotate away from it.
--
-- IMPORTANT: Gemini quota is actually per PROJECT, not per user. This table is
-- therefore a per-user OPTIMIZATION layer (hints) and never a hard block:
--   - a row only ever ADDS a hint, the in-memory chain always keeps the last
--     remaining candidate (a model is never skipped when it is the only one);
--   - exhausted_until is clamped to at most 24h ahead by the app;
--   - rows past exhausted_until are ignored on read and overwritten/deleted
--     as soon as the model answers again.
--
-- Audit policy (same rationale as 052/066/067/080): an operational hint row,
-- not a financial record - intentionally not audited.

CREATE TABLE IF NOT EXISTS public.pocky_model_limits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    -- Gemini model id, e.g. gemini-3.5-flash-lite or gemma-4-31b-it.
    model TEXT NOT NULL,
    -- When the cooldown ends; past rows are ignored and cleaned up lazily.
    exhausted_until TIMESTAMPTZ NOT NULL,
    -- Short diagnostic from the 429 body (never a full provider payload).
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- One hint per user and model; the app upserts on this key.
    UNIQUE (user_id, model)
);

CREATE INDEX IF NOT EXISTS idx_pocky_model_limits_user_until
    ON public.pocky_model_limits (user_id, exhausted_until);

ALTER TABLE public.pocky_model_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own pocky model limits" ON public.pocky_model_limits;
CREATE POLICY "Users can manage own pocky model limits"
    ON public.pocky_model_limits FOR ALL TO authenticated
    USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.pocky_model_limits IS
    'Per-user Gemini model cooldown hints so a 429 survives serverless invocations. Quota is per project, so this is an optimization layer, never a hard block (migration 082).';
COMMENT ON COLUMN public.pocky_model_limits.exhausted_until IS
    'End of the cooldown hint; rows in the past are ignored. Clamped to at most 24h ahead by the app.';
COMMENT ON COLUMN public.pocky_model_limits.reason IS
    'Short redacted diagnostic from the 429 response, capped by the app.';
