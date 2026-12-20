-- 073: Pocky action receipts can undo an UPDATE, not only a CREATE
--
-- A create receipt points at the row it made, so Undo deletes it through the
-- matching domain delete action. An update cannot be undone by deleting:
-- the receipt remembers the pre-update values (snapshot) and Undo replays
-- them through the same domain update action. `action` tells the two apart;
-- rows written before this migration default to 'create'.
--
-- snapshot is a JSON-safe whitelist of the domain fields updateTransaction
-- consumes (id, type, amount, currency, category, account, date, description,
-- tags, items and the payment legs of a split row) - never the whole row,
-- which would carry user_id and other auth-bearing columns. It has no FK of
-- its own, and the receipt still cascades with its pocky message (migration
-- 070), so a snapshot never outlives the chat that produced it.
--
-- RLS is unchanged: users can only read and write their own receipts.

ALTER TABLE public.pocky_action_receipts
    ADD COLUMN IF NOT EXISTS action TEXT NOT NULL DEFAULT 'create';

ALTER TABLE public.pocky_action_receipts
    DROP CONSTRAINT IF EXISTS pocky_action_receipts_action_check;
ALTER TABLE public.pocky_action_receipts
    ADD CONSTRAINT pocky_action_receipts_action_check
    CHECK (action IN ('create', 'update'));

ALTER TABLE public.pocky_action_receipts
    ADD COLUMN IF NOT EXISTS snapshot JSONB;

COMMENT ON COLUMN public.pocky_action_receipts.action IS
    'create = Undo deletes the created row; update = Undo restores snapshot through the domain update action (migration 073).';
COMMENT ON COLUMN public.pocky_action_receipts.snapshot IS
    'Pre-update values (JSON whitelist) restored by Undo; NULL for create receipts.';
