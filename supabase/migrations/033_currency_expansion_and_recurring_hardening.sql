-- 033_currency_expansion_and_recurring_hardening.sql
-- Expands currency reference data, hardens recurring_transactions for dynamic ISO currencies,
-- and adds defensive currency FKs for key tables.

BEGIN;

-- ------------------------------------------------------------------------------
-- 1) Expand currencies reference (common ISO 4217 set)
-- ------------------------------------------------------------------------------
INSERT INTO public.currencies (code, name, symbol, minor_unit, is_active)
VALUES
  ('IDR','Indonesian Rupiah','Rp',0,true),
  ('USD','US Dollar','$',2,true),
  ('SGD','Singapore Dollar','S$',2,true),
  ('EUR','Euro','€',2,true),
  ('GBP','British Pound','£',2,true),
  ('JPY','Japanese Yen','¥',0,true),
  ('AUD','Australian Dollar','A$',2,true),
  ('CAD','Canadian Dollar','C$',2,true),
  ('CHF','Swiss Franc','CHF',2,true),
  ('CNY','Chinese Yuan','¥',2,true),
  ('HKD','Hong Kong Dollar','HK$',2,true),
  ('NZD','New Zealand Dollar','NZ$',2,true),
  ('MYR','Malaysian Ringgit','RM',2,true),
  ('THB','Thai Baht','฿',2,true),
  ('PHP','Philippine Peso','₱',2,true),
  ('VND','Vietnamese Dong','₫',0,true),
  ('KRW','South Korean Won','₩',0,true),
  ('INR','Indian Rupee','₹',2,true),
  ('AED','UAE Dirham','AED',2,true),
  ('SAR','Saudi Riyal','SAR',2,true),
  ('BRL','Brazilian Real','R$',2,true),
  ('MXN','Mexican Peso','MX$',2,true),
  ('ZAR','South African Rand','R',2,true),
  ('TRY','Turkish Lira','₺',2,true),
  ('SEK','Swedish Krona','kr',2,true),
  ('NOK','Norwegian Krone','kr',2,true),
  ('DKK','Danish Krone','kr',2,true),
  ('PLN','Polish Zloty','zł',2,true),
  ('TWD','New Taiwan Dollar','NT$',2,true),
  ('BND','Brunei Dollar','B$',2,true),
  ('KHR','Cambodian Riel','៛',2,true),
  ('LAK','Lao Kip','₭',0,true),
  ('MMK','Myanmar Kyat','Ks',0,true),
  ('MOP','Macanese Pataca','MOP$',2,true),
  ('PKR','Pakistani Rupee','₨',2,true),
  ('BDT','Bangladeshi Taka','৳',2,true),
  ('LKR','Sri Lankan Rupee','Rs',2,true),
  ('NPR','Nepalese Rupee','Rs',2,true),
  ('QAR','Qatari Riyal','QAR',2,true),
  ('KWD','Kuwaiti Dinar','KD',3,true),
  ('BHD','Bahraini Dinar','BD',3,true),
  ('OMR','Omani Rial','OMR',3,true),
  ('JOD','Jordanian Dinar','JD',3,true),
  ('ILS','Israeli New Shekel','₪',2,true),
  ('EGP','Egyptian Pound','E£',2,true),
  ('NGN','Nigerian Naira','₦',2,true),
  ('KES','Kenyan Shilling','KSh',2,true),
  ('GHS','Ghanaian Cedi','GH₵',2,true),
  ('MAD','Moroccan Dirham','MAD',2,true),
  ('RUB','Russian Ruble','₽',2,true),
  ('UAH','Ukrainian Hryvnia','₴',2,true),
  ('CZK','Czech Koruna','Kč',2,true),
  ('HUF','Hungarian Forint','Ft',2,true),
  ('RON','Romanian Leu','lei',2,true),
  ('BGN','Bulgarian Lev','лв',2,true),
  ('ISK','Icelandic Króna','kr',0,true),
  ('CLP','Chilean Peso','CLP$',0,true),
  ('COP','Colombian Peso','COL$',2,true),
  ('PEN','Peruvian Sol','S/',2,true),
  ('ARS','Argentine Peso','AR$',2,true),
  ('UYU','Uruguayan Peso','$U',2,true),
  ('FJD','Fijian Dollar','FJ$',2,true),
  ('PGK','Papua New Guinean Kina','K',2,true)
ON CONFLICT (code) DO UPDATE
SET
  name = EXCLUDED.name,
  symbol = EXCLUDED.symbol,
  minor_unit = EXCLUDED.minor_unit,
  is_active = EXCLUDED.is_active;

-- ------------------------------------------------------------------------------
-- 2) Recurring transactions: dynamic ISO currency + account currency parity
-- ------------------------------------------------------------------------------
-- Drop legacy 3-currency CHECK from 006 (constraint name may vary; inspect).
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.recurring_transactions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%currency%'
      AND pg_get_constraintdef(oid) ILIKE '%IDR%'
  LOOP
    EXECUTE format('ALTER TABLE public.recurring_transactions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

-- Normalize currency format
ALTER TABLE public.recurring_transactions
  ALTER COLUMN currency TYPE CHAR(3) USING upper(btrim(currency::text));

UPDATE public.recurring_transactions
SET currency = upper(btrim(currency::text))
WHERE currency IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'recurring_transactions_currency_format_check'
      AND conrelid = 'public.recurring_transactions'::regclass
  ) THEN
    ALTER TABLE public.recurring_transactions
      ADD CONSTRAINT recurring_transactions_currency_format_check CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'recurring_transactions_currency_fk'
      AND conrelid = 'public.recurring_transactions'::regclass
  ) THEN
    ALTER TABLE public.recurring_transactions
      ADD CONSTRAINT recurring_transactions_currency_fk
      FOREIGN KEY (currency) REFERENCES public.currencies(code) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.recurring_transactions VALIDATE CONSTRAINT recurring_transactions_currency_fk;

CREATE INDEX IF NOT EXISTS idx_recurring_transactions_currency
  ON public.recurring_transactions(currency);

-- Enforce recurring currency matches account currency and normalize
CREATE OR REPLACE FUNCTION public.validate_recurring_transaction_currency()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  acct_currency TEXT;
BEGIN
  IF NEW.currency IS NOT NULL THEN
    NEW.currency := public.normalize_currency_code(NEW.currency);
  END IF;

  IF NEW.account_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT public.normalize_currency_code(a.currency) INTO acct_currency
  FROM public.accounts a
  WHERE a.id = NEW.account_id;

  IF acct_currency IS NULL THEN
    RAISE EXCEPTION 'Account % not found for recurring transaction', NEW.account_id;
  END IF;

  IF NEW.currency IS NULL OR length(btrim(NEW.currency)) = 0 THEN
    NEW.currency := acct_currency;
  END IF;

  IF NEW.currency <> acct_currency THEN
    RAISE EXCEPTION 'Recurring currency (%) must match account currency (%)', NEW.currency, acct_currency;
  END IF;

  NEW.amount := public.round_money(NEW.amount, NEW.currency);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_recurring_transaction_currency ON public.recurring_transactions;
CREATE TRIGGER trg_validate_recurring_transaction_currency
  BEFORE INSERT OR UPDATE OF account_id, currency, amount
  ON public.recurring_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_recurring_transaction_currency();

-- ------------------------------------------------------------------------------
-- 3) Defensive currency FKs for key tables (idempotent)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.debts') IS NOT NULL THEN
    EXECUTE 'UPDATE public.debts SET currency = public.normalize_currency_code(currency) WHERE currency IS NOT NULL';
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='debts_currency_fk' AND conrelid='public.debts'::regclass) THEN
      EXECUTE 'ALTER TABLE public.debts ADD CONSTRAINT debts_currency_fk FOREIGN KEY (currency) REFERENCES public.currencies(code) NOT VALID';
    END IF;
    EXECUTE 'ALTER TABLE public.debts VALIDATE CONSTRAINT debts_currency_fk';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.savings_goals') IS NOT NULL THEN
    EXECUTE 'UPDATE public.savings_goals SET currency = public.normalize_currency_code(currency) WHERE currency IS NOT NULL';
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='savings_goals_currency_fk' AND conrelid='public.savings_goals'::regclass) THEN
      EXECUTE 'ALTER TABLE public.savings_goals ADD CONSTRAINT savings_goals_currency_fk FOREIGN KEY (currency) REFERENCES public.currencies(code) NOT VALID';
    END IF;
    EXECUTE 'ALTER TABLE public.savings_goals VALIDATE CONSTRAINT savings_goals_currency_fk';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.savings_goal_deposits') IS NOT NULL THEN
    EXECUTE 'UPDATE public.savings_goal_deposits SET currency = public.normalize_currency_code(currency) WHERE currency IS NOT NULL';
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='savings_goal_deposits_currency_fk' AND conrelid='public.savings_goal_deposits'::regclass) THEN
      EXECUTE 'ALTER TABLE public.savings_goal_deposits ADD CONSTRAINT savings_goal_deposits_currency_fk FOREIGN KEY (currency) REFERENCES public.currencies(code) NOT VALID';
    END IF;
    EXECUTE 'ALTER TABLE public.savings_goal_deposits VALIDATE CONSTRAINT savings_goal_deposits_currency_fk';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.pinned_templates') IS NOT NULL THEN
    EXECUTE 'UPDATE public.pinned_templates SET currency = public.normalize_currency_code(currency) WHERE currency IS NOT NULL';
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pinned_templates_currency_fk' AND conrelid='public.pinned_templates'::regclass) THEN
      EXECUTE 'ALTER TABLE public.pinned_templates ADD CONSTRAINT pinned_templates_currency_fk FOREIGN KEY (currency) REFERENCES public.currencies(code) NOT VALID';
    END IF;
    EXECUTE 'ALTER TABLE public.pinned_templates VALIDATE CONSTRAINT pinned_templates_currency_fk';
  END IF;
END $$;

COMMIT;
