-- 078: Pocky action cards are claimed atomically (confirm / cancel / edit)
--
-- The app used to read a card's lifecycle status and then write it back, so
-- two concurrent confirms (a double tap, a reload, or a full-mode auto-confirm
-- racing the sheet) could both see "pending" and run the same domain action
-- twice - a real duplicate money write. These functions do the whole
-- transition in ONE UPDATE, so exactly one caller can win:
--
--   claim_pocky_action        pending    -> confirmed  (before executing)
--   release_pocky_action      confirmed  -> pending    (only for an error that
--                                                      guarantees no write)
--   cancel_pocky_action       pending    -> cancelled
--   update_pocky_action_card  pending    -> pending, actionCard replaced
--
-- The undo receipt gets the same treatment in the app: its undone_at column is
-- claimed with a single conditional UPDATE, so an action is never undone twice.
--
-- SECURITY INVOKER: RLS on pocky_messages stays the authority and auth.uid()
-- scopes every row; no privilege escalation and no dynamic SQL. Each function
-- returns the updated tool_calls JSON (NULL when nothing matched, i.e. the card
-- was already processed or belongs to someone else).

CREATE OR REPLACE FUNCTION public.claim_pocky_action(p_message_id UUID)
RETURNS JSONB
LANGUAGE SQL
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    WITH claimed AS (
        UPDATE public.pocky_messages
           SET tool_calls = jsonb_set(tool_calls, '{actionStatus}', '"confirmed"'::jsonb)
         WHERE id = p_message_id
           AND user_id = auth.uid()
           AND tool_calls->>'actionStatus' = 'pending'
        RETURNING tool_calls
    )
    SELECT tool_calls FROM claimed;
$$;

CREATE OR REPLACE FUNCTION public.release_pocky_action(p_message_id UUID)
RETURNS JSONB
LANGUAGE SQL
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    WITH released AS (
        UPDATE public.pocky_messages
           SET tool_calls = jsonb_set(tool_calls, '{actionStatus}', '"pending"'::jsonb)
         WHERE id = p_message_id
           AND user_id = auth.uid()
           AND tool_calls->>'actionStatus' = 'confirmed'
        RETURNING tool_calls
    )
    SELECT tool_calls FROM released;
$$;

CREATE OR REPLACE FUNCTION public.cancel_pocky_action(p_message_id UUID)
RETURNS JSONB
LANGUAGE SQL
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    WITH cancelled AS (
        UPDATE public.pocky_messages
           SET tool_calls = jsonb_set(tool_calls, '{actionStatus}', '"cancelled"'::jsonb)
         WHERE id = p_message_id
           AND user_id = auth.uid()
           AND tool_calls->>'actionStatus' = 'pending'
        RETURNING tool_calls
    )
    SELECT tool_calls FROM cancelled;
$$;

-- Inline edits are persisted into the stored card before Confirm, so Confirm
-- can execute exactly what was stored and a reload shows the edited draft.
-- Bounds mirror the app whitelist (src/lib/pocky/ai/types.ts): the card must be
-- an object with an object payload and a known-shape kind, under 20 KB.
CREATE OR REPLACE FUNCTION public.update_pocky_action_card(p_message_id UUID, p_card JSONB)
RETURNS JSONB
LANGUAGE SQL
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    WITH updated AS (
        UPDATE public.pocky_messages
           SET tool_calls = jsonb_set(tool_calls, '{actionCard}', p_card)
         WHERE id = p_message_id
           AND user_id = auth.uid()
           AND tool_calls->>'actionStatus' = 'pending'
           AND jsonb_typeof(p_card) = 'object'
           AND jsonb_typeof(p_card->'payload') = 'object'
           AND length(p_card->>'kind') BETWEEN 1 AND 40
           AND length(p_card->>'title') BETWEEN 1 AND 255
           AND length(p_card::text) <= 20000
        RETURNING tool_calls
    )
    SELECT tool_calls FROM updated;
$$;

-- Executable only by signed-in users: the functions act as the caller (RLS),
-- and anonymous callers have nothing to claim anyway.
REVOKE ALL ON FUNCTION public.claim_pocky_action(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.release_pocky_action(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_pocky_action(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_pocky_action_card(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_pocky_action(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.release_pocky_action(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_pocky_action(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_pocky_action_card(UUID, JSONB) TO authenticated;

COMMENT ON FUNCTION public.claim_pocky_action(UUID) IS
    'Atomically moves one Pocky draft card pending -> confirmed and returns its tool_calls; NULL when already processed or not owned (migration 078).';
COMMENT ON FUNCTION public.release_pocky_action(UUID) IS
    'Moves a claimed Pocky card confirmed -> pending again, only for an execution error that guarantees no write (migration 078).';
COMMENT ON FUNCTION public.cancel_pocky_action(UUID) IS
    'Atomically moves one Pocky draft card pending -> cancelled; NULL when already processed or not owned (migration 078).';
COMMENT ON FUNCTION public.update_pocky_action_card(UUID, JSONB) IS
    'Replaces the stored actionCard of a still-pending Pocky draft (inline edit), bounded to 20 KB (migration 078).';
