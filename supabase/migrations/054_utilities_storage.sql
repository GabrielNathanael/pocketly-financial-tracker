-- 054: Tools — persisted utility storage
-- (a) Category 50/30/20 bucket assignments live on the category row itself
--     (promoted from the budget-ratio tool's browser-only map keyed by name).
-- (b) Generic named scenarios for the planning calculators (investment,
--     rent-vs-buy, rental-compare, retirement, HPP recipes). Payloads are
--     validated per slug in the server action; this table only stores them.
-- (c) Electricity-cost household profile: tariff settings + appliance list.

ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS bucket TEXT
        CHECK (bucket IS NULL OR bucket IN ('needs', 'wants', 'savings'));

CREATE TABLE IF NOT EXISTS public.utilities_scenarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    slug TEXT NOT NULL CHECK (char_length(slug) BETWEEN 1 AND 60),
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_utilities_scenarios_user_slug_updated
    ON public.utilities_scenarios (user_id, slug, updated_at DESC);

ALTER TABLE public.utilities_scenarios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own utility scenarios" ON public.utilities_scenarios;
CREATE POLICY "Users can manage own utility scenarios"
    ON public.utilities_scenarios
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_utilities_scenarios_audit ON public.utilities_scenarios;
CREATE TRIGGER trg_utilities_scenarios_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.utilities_scenarios
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.utilities_scenarios IS 'Named saved scenarios for utility planning calculators (investment, rent-vs-buy, rental compare, retirement, HPP recipes).';

CREATE TABLE IF NOT EXISTS public.electricity_settings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    tariff_per_kwh NUMERIC NOT NULL DEFAULT 1500 CHECK (tariff_per_kwh >= 0),
    currency TEXT NOT NULL DEFAULT 'IDR' CHECK (char_length(currency) = 3),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.electricity_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own electricity settings" ON public.electricity_settings;
CREATE POLICY "Users can manage own electricity settings"
    ON public.electricity_settings
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_electricity_settings_audit ON public.electricity_settings;
CREATE TRIGGER trg_electricity_settings_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.electricity_settings
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.electricity_settings IS 'Per-user electricity tariff profile for the Electricity Cost utility.';

CREATE TABLE IF NOT EXISTS public.electricity_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '' CHECK (char_length(name) <= 80),
    watts NUMERIC NOT NULL DEFAULT 0 CHECK (watts >= 0 AND watts <= 100000),
    hours_per_day NUMERIC NOT NULL DEFAULT 0 CHECK (hours_per_day >= 0 AND hours_per_day <= 24),
    days_per_month INTEGER NOT NULL DEFAULT 30 CHECK (days_per_month >= 0 AND days_per_month <= 31),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_electricity_items_user_sort
    ON public.electricity_items (user_id, sort_order);

ALTER TABLE public.electricity_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own electricity items" ON public.electricity_items;
CREATE POLICY "Users can manage own electricity items"
    ON public.electricity_items
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_electricity_items_audit ON public.electricity_items;
CREATE TRIGGER trg_electricity_items_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.electricity_items
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.electricity_items IS 'Per-user appliance list for the Electricity Cost utility (input order preserved via sort_order).';
