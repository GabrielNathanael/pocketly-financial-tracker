-- 053: Wishlist — saved wishlist items + monthly-saving assumption
-- The wishlist tool (Utilities) previously kept items in client state only,
-- so a refresh lost them. Items are now persisted per user; the monthly
-- saving amount + planning currency live in a one-row-per-user settings
-- table. Each item carries its own currency; ranking/total/month estimates
-- convert to the planning currency at read time.

CREATE TABLE IF NOT EXISTS public.wishlist_settings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    monthly_saving NUMERIC NOT NULL DEFAULT 1000000 CHECK (monthly_saving >= 0),
    currency TEXT NOT NULL DEFAULT 'IDR',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.wishlist_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own wishlist settings" ON public.wishlist_settings;
CREATE POLICY "Users can manage own wishlist settings"
    ON public.wishlist_settings
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_wishlist_settings_audit ON public.wishlist_settings;
CREATE TRIGGER trg_wishlist_settings_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.wishlist_settings
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.wishlist_settings IS 'Wishlist monthly-saving assumption + planning currency (one row per user).';

CREATE TABLE IF NOT EXISTS public.wishlist_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '' CHECK (char_length(name) <= 80),
    price NUMERIC NOT NULL DEFAULT 0 CHECK (price >= 0),
    currency TEXT NOT NULL DEFAULT 'IDR',
    importance TEXT NOT NULL DEFAULT 'medium' CHECK (importance IN ('low', 'medium', 'high')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wishlist_items_user_created
    ON public.wishlist_items (user_id, created_at ASC);

ALTER TABLE public.wishlist_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own wishlist items" ON public.wishlist_items;
CREATE POLICY "Users can manage own wishlist items"
    ON public.wishlist_items
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_wishlist_items_audit ON public.wishlist_items;
CREATE TRIGGER trg_wishlist_items_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.wishlist_items
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.wishlist_items IS 'Saved wishlist entries (name, target price in its own currency, importance) for the Utilities wishlist planner.';
