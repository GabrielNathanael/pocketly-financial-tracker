-- ==============================================================================
-- 071_AUDIT_POCKY_SOURCE.SQL
-- Pocky attribution on audit rows.
--
-- Every audit row is written by a trigger function that snapshots a table
-- row; none of them know who initiated the write. Instead of duplicating the
-- audit trigger functions (019 universal, 057 transaction pair + the
-- split-aware helper), the two new columns carry DEFAULTs that read the
-- per-request PostgREST headers:
--
--   x-pocky-source    'pocky' while a confirmed Pocky action executes
--   x-pocky-action-id pocky_messages.id of that action card (optional)
--
-- PostgREST runs each HTTP request in its own transaction and exposes its
-- headers as the `request.headers` GUC, so headers set on the Supabase calls
-- made during one Pocky action (src/lib/pocky/audit-source.ts +
-- src/lib/supabase/server.ts) fill these columns exactly for the rows that
-- action wrote. A session-level GUC set by a previous request would leak
-- across requests and is deliberately NOT used.
--
-- The helpers are exception-safe: outside PostgREST (direct SQL, cron,
-- migrations, tests) `request.headers` is unset, and any malformed value
-- simply yields NULL, so manual writes keep source = NULL. x-pocky-source is
-- whitelisted to 'pocky'; anything else is ignored.
--
-- pocky_action_id intentionally has NO foreign key: audit history must
-- survive Pocky conversation deletion and audit retention cleanup.
-- RLS on audit_logs is unchanged.
--
-- Scope note: a signed-in user can send the same headers on their own
-- PostgREST requests, so source is a provenance marker, not a security
-- boundary - it never changes which rows are audited or who can read them.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1) Helpers: read one request header, never raise.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_request_header(p_header TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog
AS $$
DECLARE
    v_headers JSONB;
BEGIN
    -- PostgREST sets request.headers per request. Empty/unset outside it.
    v_headers := NULLIF(current_setting('request.headers', true), '')::jsonb;
    RETURN NULLIF(v_headers ->> p_header, '');
EXCEPTION
    WHEN OTHERS THEN
        -- Malformed GUC (or a non-JSON value): treat as "no header".
        RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.audit_pocky_source()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
    SELECT CASE
        WHEN public.audit_request_header('x-pocky-source') = 'pocky' THEN 'pocky'
        ELSE NULL
    END;
$$;

CREATE OR REPLACE FUNCTION public.audit_pocky_action_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_raw TEXT := public.audit_request_header('x-pocky-action-id');
BEGIN
    IF v_raw IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN v_raw::uuid;
EXCEPTION
    WHEN OTHERS THEN
        -- Invalid UUID header: keep the audit row, drop the bad id.
        RETURN NULL;
END;
$$;

-- ------------------------------------------------------------------------------
-- 2) Columns + defaults. Existing audit writers list their columns
--    explicitly, so the defaults apply on every trigger/RPC insert without
--    touching their function bodies.
-- ------------------------------------------------------------------------------
ALTER TABLE public.audit_logs
    ADD COLUMN IF NOT EXISTS source TEXT,
    ADD COLUMN IF NOT EXISTS pocky_action_id UUID;

ALTER TABLE public.audit_logs
    ALTER COLUMN source SET DEFAULT public.audit_pocky_source(),
    ALTER COLUMN pocky_action_id SET DEFAULT public.audit_pocky_action_id();

-- Global audit can filter/mark by source later; cheap partial index.
CREATE INDEX IF NOT EXISTS idx_audit_logs_pocky_action
    ON public.audit_logs (user_id, changed_at DESC)
    WHERE source = 'pocky';

-- ------------------------------------------------------------------------------
-- 3) Documentation.
-- ------------------------------------------------------------------------------
COMMENT ON COLUMN public.audit_logs.source IS
    'Origin of the audited write: ''pocky'' when a confirmed Pocky action executed it, NULL for manual/cron/background writes (migration 071).';
COMMENT ON COLUMN public.audit_logs.pocky_action_id IS
    'pocky_messages.id of the Pocky action card behind the audited write, when known. No FK on purpose: audit history survives conversation deletion (migration 071).';
COMMENT ON FUNCTION public.audit_request_header(TEXT) IS
    'Reads one PostgREST request header from the request.headers GUC; NULL outside PostgREST or on malformed headers (migration 071).';
COMMENT ON FUNCTION public.audit_pocky_source() IS
    'audit_logs.source DEFAULT: ''pocky'' only when x-pocky-source says so, else NULL (migration 071).';
COMMENT ON FUNCTION public.audit_pocky_action_id() IS
    'audit_logs.pocky_action_id DEFAULT: x-pocky-action-id as UUID when valid, else NULL (migration 071).';

COMMIT;
