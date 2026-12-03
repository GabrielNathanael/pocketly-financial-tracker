-- 034_split_bill_currency_hardening.sql
-- Hardens split_bills.currency for dynamic ISO currency support.

BEGIN;

UPDATE public.split_bills
SET currency = upper(btrim(currency))
WHERE currency IS NOT NULL AND currency <> upper(btrim(currency));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'split_bills_currency_format_check'
      AND conrelid = 'public.split_bills'::regclass
  ) THEN
    ALTER TABLE public.split_bills
      ADD CONSTRAINT split_bills_currency_format_check
      CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'split_bills_currency_fk'
      AND conrelid = 'public.split_bills'::regclass
  ) THEN
    ALTER TABLE public.split_bills
      ADD CONSTRAINT split_bills_currency_fk
      FOREIGN KEY (currency) REFERENCES public.currencies(code) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.split_bills VALIDATE CONSTRAINT split_bills_currency_fk;

COMMIT;
