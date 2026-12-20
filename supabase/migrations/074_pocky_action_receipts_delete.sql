-- 074: Pocky action receipts can undo a DELETE by restoring a snapshot
--
-- 073 let a receipt undo an UPDATE: the receipt remembers the pre-update
-- values and Undo replays them through the same domain update action. A
-- DELETE needs the same idea in the other direction: the receipt remembers the
-- deleted row (JSON whitelist) and Undo re-creates it through the module's
-- domain create action. `action = 'delete'` tells that apart from 'create'
-- (Undo deletes the made row) and 'update' (Undo restores values).
--
-- Only modules with no children keyed by their id and with trigger-driven
-- ledger effects qualify (pinned templates, tag rules, budgets, recurring
-- schedules, transfers). The snapshot never carries user_id or other
-- auth-bearing columns, has no FK of its own, and still cascades with its
-- pocky message (migration 070).

ALTER TABLE public.pocky_action_receipts
    DROP CONSTRAINT IF EXISTS pocky_action_receipts_action_check;

ALTER TABLE public.pocky_action_receipts
    ADD CONSTRAINT pocky_action_receipts_action_check
    CHECK (action IN ('create', 'update', 'delete'));

COMMENT ON COLUMN public.pocky_action_receipts.action IS
    'create = Undo deletes the created row; update = Undo restores snapshot through the domain update action (073); delete = Undo re-creates the row from snapshot through the domain create action (074).';

COMMENT ON COLUMN public.pocky_action_receipts.snapshot IS
    'JSON whitelist restored by Undo for update/delete receipts; NULL for create receipts.';
