-- 048: Drop the debt/receivable promise-to-pay date
-- `debts.promise_date` (added in migration 037) duplicated the role of
-- `due_date` while driving different signals: it never entered overdue
-- totals, aging buckets, the due center, or schedule generation, went
-- stale on scheduled installments (it never rolled forward after a
-- payment), and could be stored on payables through the edit form where
-- it was never displayed. The feature was never adopted, so the column
-- is removed entirely — `due_date` is the single date source of truth
-- for every obligation, including informal "pay me by X" receivables
-- (leave the due date empty for truly undated contracts).
-- The application no longer reads or writes this column, so deploying
-- the code before or after this migration is equally safe.

ALTER TABLE public.debts
    DROP COLUMN IF EXISTS promise_date;
