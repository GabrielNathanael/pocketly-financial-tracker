-- 059: Web Push subscriptions for PWA notifications (Due Center digest).
-- One row per browser/device subscription. The cron sender
-- (/api/cron/notifications) uses the service-role client to read all rows and
-- prunes entries whose endpoint returns 404/410. No audit trigger on purpose:
-- toggling notifications is device noise and endpoints are bearer-ish secrets.

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    last_notified_on DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
    ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can manage own push subscriptions"
    ON public.push_subscriptions
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.push_subscriptions IS 'Web Push subscriptions per device; read by the notification cron to send the Due Center digest.';
COMMENT ON COLUMN public.push_subscriptions.last_notified_on IS 'Local date (user timezone) of the last digest sent, to avoid double-sending the same day.';
