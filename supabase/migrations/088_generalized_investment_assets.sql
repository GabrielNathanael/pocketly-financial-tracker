-- 088: Generalized investment assets & ledger events
-- Adds 5 additional asset classes (mutual_fund, bond, deposit, gold, other)
-- via a unified pair of tables while keeping legacy stock_*/crypto_*/etf_*
-- tables intact (Hybrid strategy). Also allows spot commodity price caching
-- (e.g. XAU gold spot) and links fee/income transactions to asset events.

-- 1. INVESTMENT ASSETS (active/matured/closed positions & contract metadata)
CREATE TABLE IF NOT EXISTS public.investment_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
    asset_class TEXT NOT NULL CHECK (
        asset_class IN ('mutual_fund', 'bond', 'deposit', 'gold', 'other')
    ),
    sub_type TEXT,
    name TEXT NOT NULL,
    code TEXT,
    institution TEXT,
    currency TEXT NOT NULL DEFAULT 'IDR',
    quantity NUMERIC NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    cost_basis NUMERIC NOT NULL DEFAULT 0 CHECK (cost_basis >= 0),
    avg_unit_cost NUMERIC NOT NULL DEFAULT 0 CHECK (avg_unit_cost >= 0),
    valuation_mode TEXT NOT NULL DEFAULT 'manual_value' CHECK (
        valuation_mode IN ('spot_auto', 'manual_unit', 'manual_value', 'par_value')
    ),
    current_unit_price NUMERIC CHECK (
        current_unit_price IS NULL OR current_unit_price >= 0
    ),
    current_value NUMERIC NOT NULL DEFAULT 0 CHECK (current_value >= 0),
    price_updated_at TIMESTAMPTZ,
    principal_amount NUMERIC CHECK (
        principal_amount IS NULL OR principal_amount >= 0
    ),
    interest_rate NUMERIC CHECK (
        interest_rate IS NULL OR interest_rate >= 0
    ),
    tax_rate NUMERIC CHECK (
        tax_rate IS NULL OR (tax_rate >= 0 AND tax_rate <= 100)
    ),
    start_date DATE,
    maturity_date DATE,
    payout_frequency TEXT CHECK (
        payout_frequency IS NULL
        OR payout_frequency IN ('monthly', 'quarterly', 'semiannual', 'annual', 'at_maturity')
    ),
    is_aro BOOLEAN NOT NULL DEFAULT false,
    status TEXT NOT NULL DEFAULT 'active' CHECK (
        status IN ('active', 'matured', 'closed')
    ),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_investment_assets_user_status
    ON public.investment_assets (user_id, status, asset_class);

CREATE INDEX IF NOT EXISTS idx_investment_assets_maturity
    ON public.investment_assets (user_id, maturity_date)
    WHERE status = 'active' AND maturity_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_investment_assets_account
    ON public.investment_assets (account_id)
    WHERE account_id IS NOT NULL;

-- 2. INVESTMENT ASSET EVENTS (chronological ledger per position)
CREATE TABLE IF NOT EXISTS public.investment_asset_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    asset_id UUID NOT NULL REFERENCES public.investment_assets(id) ON DELETE CASCADE,
    account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
    event_type TEXT NOT NULL CHECK (
        event_type IN ('buy', 'sell', 'income', 'revalue', 'rollover')
    ),
    skip_cash_impact BOOLEAN NOT NULL DEFAULT false,
    quantity_delta NUMERIC NOT NULL DEFAULT 0,
    unit_price NUMERIC NOT NULL DEFAULT 0,
    gross_amount NUMERIC NOT NULL DEFAULT 0 CHECK (gross_amount >= 0),
    fee_amount NUMERIC NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
    tax_amount NUMERIC NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    net_amount NUMERIC NOT NULL DEFAULT 0 CHECK (net_amount >= 0),
    cost_basis_delta NUMERIC NOT NULL DEFAULT 0,
    realized_pnl NUMERIC NOT NULL DEFAULT 0,
    event_date TIMESTAMPTZ NOT NULL DEFAULT now(),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_investment_asset_events_user_date
    ON public.investment_asset_events (user_id, event_date DESC);

CREATE INDEX IF NOT EXISTS idx_investment_asset_events_asset_chrono
    ON public.investment_asset_events (asset_id, event_date ASC, created_at ASC, id ASC);

-- 3. Link transactions (fees & passive income) to investment_asset_events
ALTER TABLE public.transactions
    ADD COLUMN IF NOT EXISTS investment_asset_event_id UUID
    REFERENCES public.investment_asset_events(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_investment_asset_event
    ON public.transactions (investment_asset_event_id)
    WHERE investment_asset_event_id IS NOT NULL;

-- 4. Expand asset_prices.kind to support spot commodities (e.g. XAU gold)
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.asset_prices'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%kind%'
    LOOP
        EXECUTE format('ALTER TABLE public.asset_prices DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;
END $$;

ALTER TABLE public.asset_prices
    ADD CONSTRAINT asset_prices_kind_check
    CHECK (kind IN ('stock', 'crypto', 'etf', 'commodity'));

-- 5. Enable RLS & Policies
ALTER TABLE public.investment_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investment_asset_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own investment assets" ON public.investment_assets;
CREATE POLICY "Users can manage own investment assets"
    ON public.investment_assets
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own investment asset events" ON public.investment_asset_events;
CREATE POLICY "Users can manage own investment asset events"
    ON public.investment_asset_events
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- 6. Universal Audit Log Triggers
DROP TRIGGER IF EXISTS trg_audit_investment_assets ON public.investment_assets;
CREATE TRIGGER trg_audit_investment_assets
    AFTER INSERT OR UPDATE OR DELETE ON public.investment_assets
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_universal_audit_log();

DROP TRIGGER IF EXISTS trg_audit_investment_asset_events ON public.investment_asset_events;
CREATE TRIGGER trg_audit_investment_asset_events
    AFTER INSERT OR UPDATE OR DELETE ON public.investment_asset_events
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_universal_audit_log();
