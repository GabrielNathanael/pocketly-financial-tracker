-- 062: Weekly income/expense report dedupe for Web Push.
-- The daily Due Center digest uses last_notified_on; the weekly report needs
-- its own marker so both can be sent on the same day without suppressing
-- each other.

ALTER TABLE public.push_subscriptions
    ADD COLUMN IF NOT EXISTS last_weekly_report_on DATE;

COMMENT ON COLUMN public.push_subscriptions.last_weekly_report_on IS
    'Local date (user timezone) of the last weekly income/expense report sent, to avoid double-sending the same day.';
