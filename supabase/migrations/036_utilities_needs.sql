-- 036: Tools — saved spending needs & purchase-interval dismissals
-- Definitions only; no transaction/ledger columns are changed. Exclusions are
-- stored here (per need / per keyword) and applied at read time.

CREATE TABLE IF NOT EXISTS public.spending_needs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    category_ids TEXT[] NOT NULL DEFAULT '{}',
    keywords TEXT[] NOT NULL DEFAULT '{}',
    manual_ids TEXT[] NOT NULL DEFAULT '{}',
    manual_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    excluded_ids TEXT[] NOT NULL DEFAULT '{}',
    excluded_items JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_spending_needs_user_updated
    ON public.spending_needs (user_id, updated_at DESC);

ALTER TABLE public.spending_needs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own spending needs" ON public.spending_needs;
CREATE POLICY "Users can manage own spending needs"
    ON public.spending_needs
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_spending_needs_audit ON public.spending_needs;
CREATE TRIGGER trg_spending_needs_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.spending_needs
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.spending_needs IS 'User-defined spending-need groups (categories/keywords/manual transactions + exclusions) for Tools need analysis.';

CREATE TABLE IF NOT EXISTS public.purchase_interval_dismissals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    keyword TEXT NOT NULL CHECK (char_length(keyword) BETWEEN 1 AND 80),
    transaction_ids TEXT[] NOT NULL DEFAULT '{}',
    item_exclusions JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_interval_dismissals_unique_keyword
    ON public.purchase_interval_dismissals (user_id, lower(keyword));

ALTER TABLE public.purchase_interval_dismissals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own interval dismissals" ON public.purchase_interval_dismissals;
CREATE POLICY "Users can manage own interval dismissals"
    ON public.purchase_interval_dismissals
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_purchase_interval_dismissals_audit ON public.purchase_interval_dismissals;
CREATE TRIGGER trg_purchase_interval_dismissals_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.purchase_interval_dismissals
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.purchase_interval_dismissals IS 'Per-keyword dismissed transactions/item lines for Tools purchase-interval analysis.';
