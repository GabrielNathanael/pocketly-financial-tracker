-- Safe to Spend horizon preference (consistent across dashboard + utility).
-- mode: 'month_end' (default) or 'next_payday'
-- payday_day: 1..31, used when mode = 'next_payday' (clamped in app; DB constrains range)

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS safe_spend_horizon text NOT NULL DEFAULT 'month_end',
  ADD COLUMN IF NOT EXISTS safe_spend_payday smallint NOT NULL DEFAULT 25;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_settings_safe_spend_horizon_check'
  ) THEN
    ALTER TABLE public.user_settings
      ADD CONSTRAINT user_settings_safe_spend_horizon_check
      CHECK (safe_spend_horizon IN ('month_end', 'next_payday'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_settings_safe_spend_payday_check'
  ) THEN
    ALTER TABLE public.user_settings
      ADD CONSTRAINT user_settings_safe_spend_payday_check
      CHECK (safe_spend_payday >= 1 AND safe_spend_payday <= 31);
  END IF;
END $$;