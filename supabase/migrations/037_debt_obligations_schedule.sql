-- 037: Debt/receivable obligations — installment schedules & payment allocations
-- Redesign: a debt/receivable becomes a contract ("obligation") with a schedule
-- of installments. Payments allocate FIFO across installments, split into
-- interest / fee / principal parts. `debts.remaining_amount` keeps its existing
-- meaning (remaining PRINCIPAL) so net-worth computation is unchanged; unpaid
-- interest/fee are derived from the schedule rows.
--
-- The legacy `trg_debt_payment` trigger (remaining -= full payment amount) is
-- dropped: remaining principal is now recomputed from allocations by the
-- server actions in src/actions/debts.ts, which are the only mutation boundary
-- for debt_payments. Installments/allocations intentionally have NO audit
-- trigger — the parent debt/payment rows are already audited.

-- ---------------------------------------------------------------------------
-- 1. Extend debts with contract terms
-- ---------------------------------------------------------------------------
ALTER TABLE public.debts
    ADD COLUMN IF NOT EXISTS start_date DATE,
    ADD COLUMN IF NOT EXISTS interest_rate_percent NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS upfront_fee_amount NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS written_off_amount NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS promise_date DATE,
    ADD COLUMN IF NOT EXISTS schedule_frequency TEXT NOT NULL DEFAULT 'monthly',
    ADD COLUMN IF NOT EXISTS planned_payment_amount NUMERIC;

ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_interest_rate_percent_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_interest_rate_percent_check
    CHECK (interest_rate_percent >= 0 AND interest_rate_percent <= 1000);

ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_upfront_fee_amount_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_upfront_fee_amount_check
    CHECK (upfront_fee_amount >= 0);

ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_written_off_amount_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_written_off_amount_check
    CHECK (written_off_amount >= 0);

ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_planned_payment_amount_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_planned_payment_amount_check
    CHECK (planned_payment_amount IS NULL OR planned_payment_amount > 0);

ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_schedule_frequency_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_schedule_frequency_check
    CHECK (schedule_frequency IN ('monthly', 'weekly', 'biweekly'));

ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_status_check;
ALTER TABLE public.debts ADD CONSTRAINT debts_status_check
    CHECK (status IN ('active', 'paid', 'written_off', 'cancelled'));

COMMENT ON COLUMN public.debts.interest_rate_percent IS 'Annual reducing-balance rate in percent (e.g. 12 = 12%/year). Applied when the schedule is generated.';
COMMENT ON COLUMN public.debts.written_off_amount IS 'Principal written off / forgiven. Remaining principal = initial - allocated principal - written_off_amount.';
COMMENT ON COLUMN public.debts.promise_date IS 'Receivable promise-to-pay date (janji bayar), shown in aging views.';

-- ---------------------------------------------------------------------------
-- 2. Installment schedule rows
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.debt_installments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    debt_id UUID NOT NULL REFERENCES public.debts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    sequence INT NOT NULL CHECK (sequence >= 1),
    due_date DATE NOT NULL,
    principal_amount NUMERIC NOT NULL CHECK (principal_amount >= 0),
    interest_amount NUMERIC NOT NULL DEFAULT 0 CHECK (interest_amount >= 0),
    fee_amount NUMERIC NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
    paid_principal_amount NUMERIC NOT NULL DEFAULT 0 CHECK (paid_principal_amount >= 0),
    paid_interest_amount NUMERIC NOT NULL DEFAULT 0 CHECK (paid_interest_amount >= 0),
    paid_fee_amount NUMERIC NOT NULL DEFAULT 0 CHECK (paid_fee_amount >= 0),
    written_off_principal_amount NUMERIC NOT NULL DEFAULT 0 CHECK (written_off_principal_amount >= 0),
    written_off_interest_amount NUMERIC NOT NULL DEFAULT 0 CHECK (written_off_interest_amount >= 0),
    written_off_fee_amount NUMERIC NOT NULL DEFAULT 0 CHECK (written_off_fee_amount >= 0),
    currency TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT debt_installments_sequence_unique UNIQUE (debt_id, sequence),
    CONSTRAINT debt_installments_paid_principal_cap
        CHECK (paid_principal_amount + written_off_principal_amount <= principal_amount),
    CONSTRAINT debt_installments_paid_interest_cap
        CHECK (paid_interest_amount + written_off_interest_amount <= interest_amount),
    CONSTRAINT debt_installments_paid_fee_cap
        CHECK (paid_fee_amount + written_off_fee_amount <= fee_amount)
);

CREATE INDEX IF NOT EXISTS idx_debt_installments_debt_due
    ON public.debt_installments (debt_id, due_date, sequence);
CREATE INDEX IF NOT EXISTS idx_debt_installments_user_due
    ON public.debt_installments (user_id, due_date);

ALTER TABLE public.debt_installments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own debt installments" ON public.debt_installments;
CREATE POLICY "Users can manage own debt installments"
    ON public.debt_installments
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.debt_installments IS 'Amortization schedule per debt/receivable contract. Paid/written-off columns are maintained from debt_payment_allocations by server actions.';

-- ---------------------------------------------------------------------------
-- 3. Payment allocations (one payment may cover many installments)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.debt_payment_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL REFERENCES public.debt_payments(id) ON DELETE CASCADE,
    installment_id UUID NOT NULL REFERENCES public.debt_installments(id) ON DELETE CASCADE,
    debt_id UUID NOT NULL REFERENCES public.debts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    principal_amount NUMERIC NOT NULL DEFAULT 0 CHECK (principal_amount >= 0),
    interest_amount NUMERIC NOT NULL DEFAULT 0 CHECK (interest_amount >= 0),
    fee_amount NUMERIC NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT debt_payment_allocations_unique_payment_installment UNIQUE (payment_id, installment_id),
    CONSTRAINT debt_payment_allocations_positive_check
        CHECK (principal_amount + interest_amount + fee_amount > 0)
);

CREATE INDEX IF NOT EXISTS idx_debt_payment_allocations_payment
    ON public.debt_payment_allocations (payment_id);
CREATE INDEX IF NOT EXISTS idx_debt_payment_allocations_installment
    ON public.debt_payment_allocations (installment_id);
CREATE INDEX IF NOT EXISTS idx_debt_payment_allocations_debt
    ON public.debt_payment_allocations (debt_id);

ALTER TABLE public.debt_payment_allocations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own debt payment allocations" ON public.debt_payment_allocations;
CREATE POLICY "Users can manage own debt payment allocations"
    ON public.debt_payment_allocations
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.debt_payment_allocations IS 'FIFO split of a debt payment across installments (interest/fee/principal parts).';

-- ---------------------------------------------------------------------------
-- 4. Backfill: one legacy installment per existing debt + its allocations
-- ---------------------------------------------------------------------------
INSERT INTO public.debt_installments (
    debt_id, user_id, sequence, due_date,
    principal_amount, interest_amount, fee_amount,
    paid_principal_amount, currency
)
SELECT
    d.id,
    d.user_id,
    1,
    COALESCE(d.due_date, d.created_at::date),
    d.initial_amount,
    0,
    0,
    LEAST(d.initial_amount, GREATEST(0, d.initial_amount - d.remaining_amount)),
    d.currency
FROM public.debts d
WHERE NOT EXISTS (
    SELECT 1 FROM public.debt_installments di WHERE di.debt_id = d.id
);

INSERT INTO public.debt_payment_allocations (
    payment_id, installment_id, debt_id, user_id, principal_amount
)
SELECT
    p.id,
    di.id,
    p.debt_id,
    di.user_id,
    GREATEST(0, LEAST(p.amount, di.principal_amount - COALESCE(prev.prev_sum, 0)))
FROM public.debt_payments p
JOIN public.debt_installments di
    ON di.debt_id = p.debt_id AND di.sequence = 1
LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(p2.amount), 0) AS prev_sum
    FROM public.debt_payments p2
    WHERE p2.debt_id = p.debt_id
      AND (p2.payment_date, p2.created_at, p2.id) < (p.payment_date, p.created_at, p.id)
) prev ON true
WHERE NOT EXISTS (
    SELECT 1 FROM public.debt_payment_allocations a WHERE a.payment_id = p.id
)
AND GREATEST(0, LEAST(p.amount, di.principal_amount - COALESCE(prev.prev_sum, 0))) > 0;

-- ---------------------------------------------------------------------------
-- 5. Remaining principal is now allocation-driven (server actions recompute)
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_debt_payment ON public.debt_payments;
