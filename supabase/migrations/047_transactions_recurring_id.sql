-- 047: Link generated transactions back to their recurring template
-- Transactions produced by recurring processing previously carried no
-- reference to their template (description was just the template name), so
-- they could not be told apart from manual transactions: editing/deleting
-- them from the Transactions module moved the account balance without
-- rewinding the schedule (`next_due_date` / `last_processed_date`), and
-- renaming a template orphaned its history (matched by name).
-- `recurring_id` is set at insert time by recurring processing; generated
-- rows can then be guarded from transaction edit/delete like goal rows
-- ([Ref:goal-…]) already are. Existing rows stay NULL (legacy, unguarded).

ALTER TABLE public.transactions
    ADD COLUMN IF NOT EXISTS recurring_id UUID
        REFERENCES public.recurring_transactions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_recurring_id
    ON public.transactions(recurring_id);

COMMENT ON COLUMN public.transactions.recurring_id IS 'Recurring template that generated this transaction (migration 047), set by recurring processing; NULL for manual transactions.';
