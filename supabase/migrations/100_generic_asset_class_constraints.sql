-- 100: Generic investment asset class-specific constraints
-- Enforces the class x field matrix from asset-rules.ts at the DB level.
-- Normalizes legacy/default 088 values per class before adding constraints so
-- existing rows (088 defaults: valuation_mode='manual_value', payout_frequency='at_maturity',
-- interest_rate=0, principal_amount=0) do not violate the per-class matrix.
-- Global type/range checks from 088 remain; these add per-class meaning.

-- Normalize existing rows to class-valid values (idempotent).
UPDATE public.investment_assets
SET valuation_mode = CASE
  WHEN asset_class = 'gold' AND valuation_mode NOT IN ('spot_auto', 'manual_unit') THEN 'manual_unit'
  WHEN asset_class = 'mutual_fund' AND valuation_mode <> 'manual_unit' THEN 'manual_unit'
  WHEN asset_class = 'bond' AND valuation_mode NOT IN ('manual_unit', 'par_value') THEN 'manual_unit'
  WHEN asset_class = 'deposit' AND valuation_mode <> 'par_value' THEN 'par_value'
  WHEN asset_class = 'other' AND valuation_mode <> 'manual_value' THEN 'manual_value'
  ELSE valuation_mode
END
WHERE
  (asset_class = 'gold' AND valuation_mode NOT IN ('spot_auto', 'manual_unit'))
  OR (asset_class = 'mutual_fund' AND valuation_mode <> 'manual_unit')
  OR (asset_class = 'bond' AND valuation_mode NOT IN ('manual_unit', 'par_value'))
  OR (asset_class = 'deposit' AND valuation_mode <> 'par_value')
  OR (asset_class = 'other' AND valuation_mode <> 'manual_value');

UPDATE public.investment_assets
SET payout_frequency = CASE
  WHEN asset_class = 'bond' THEN payout_frequency -- keep allowed values/null
  WHEN asset_class = 'deposit' THEN 'at_maturity'
  ELSE NULL
END
WHERE
  (asset_class = 'deposit' AND payout_frequency IS DISTINCT FROM 'at_maturity')
  OR (asset_class NOT IN ('bond', 'deposit') AND payout_frequency IS NOT NULL);

UPDATE public.investment_assets
SET
  interest_rate = CASE WHEN asset_class IN ('bond', 'deposit') THEN interest_rate ELSE NULL END,
  principal_amount = CASE WHEN asset_class IN ('bond', 'deposit') THEN principal_amount ELSE NULL END,
  start_date = CASE WHEN asset_class IN ('bond', 'deposit') THEN start_date ELSE NULL END,
  maturity_date = CASE WHEN asset_class IN ('bond', 'deposit') THEN maturity_date ELSE NULL END,
  is_aro = CASE WHEN asset_class = 'deposit' THEN is_aro ELSE false END,
  tax_rate = CASE WHEN asset_class IN ('bond', 'deposit') THEN tax_rate ELSE COALESCE(tax_rate, 0) END
WHERE
  (asset_class NOT IN ('bond', 'deposit') AND (interest_rate IS NOT NULL OR principal_amount IS NOT NULL OR start_date IS NOT NULL OR maturity_date IS NOT NULL OR is_aro <> false))
  OR (asset_class <> 'deposit' AND is_aro <> false);

-- For non-bond/deposit, keep tax_rate as 0 (not NULL) to match action normalization.
UPDATE public.investment_assets
SET tax_rate = 0
WHERE asset_class NOT IN ('bond', 'deposit') AND tax_rate IS NULL;

DO $$
BEGIN
  -- interest_rate: only bond/deposit may carry a rate.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_assets_interest_rate_class_check') THEN
    ALTER TABLE public.investment_assets
      ADD CONSTRAINT investment_assets_interest_rate_class_check
      CHECK (
        (asset_class IN ('bond', 'deposit') AND (interest_rate IS NULL OR interest_rate >= 0))
        OR (asset_class NOT IN ('bond', 'deposit') AND interest_rate IS NULL)
      );
  END IF;

  -- is_aro: only deposit may be ARO (others must be false).
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_assets_is_aro_class_check') THEN
    ALTER TABLE public.investment_assets
      ADD CONSTRAINT investment_assets_is_aro_class_check
      CHECK (
        (asset_class = 'deposit')
        OR (asset_class <> 'deposit' AND is_aro = false)
      );
  END IF;

  -- principal_amount: only bond/deposit.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_assets_principal_amount_class_check') THEN
    ALTER TABLE public.investment_assets
      ADD CONSTRAINT investment_assets_principal_amount_class_check
      CHECK (
        (asset_class IN ('bond', 'deposit') AND (principal_amount IS NULL OR principal_amount >= 0))
        OR (asset_class NOT IN ('bond', 'deposit') AND principal_amount IS NULL)
      );
  END IF;

  -- start_date: only bond/deposit.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_assets_start_date_class_check') THEN
    ALTER TABLE public.investment_assets
      ADD CONSTRAINT investment_assets_start_date_class_check
      CHECK (
        asset_class IN ('bond', 'deposit') OR start_date IS NULL
      );
  END IF;

  -- maturity_date: only bond/deposit.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_assets_maturity_date_class_check') THEN
    ALTER TABLE public.investment_assets
      ADD CONSTRAINT investment_assets_maturity_date_class_check
      CHECK (
        asset_class IN ('bond', 'deposit') OR maturity_date IS NULL
      );
  END IF;

  -- payout_frequency: bond allows monthly/quarterly/semiannual/annual/at_maturity or NULL;
  -- deposit allows only at_maturity or NULL (Phase 0 decision); other classes must be NULL.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_assets_payout_frequency_class_check') THEN
    ALTER TABLE public.investment_assets
      ADD CONSTRAINT investment_assets_payout_frequency_class_check
      CHECK (
        (asset_class = 'bond' AND (payout_frequency IS NULL OR payout_frequency IN ('monthly', 'quarterly', 'semiannual', 'annual', 'at_maturity')))
        OR (asset_class = 'deposit' AND (payout_frequency IS NULL OR payout_frequency = 'at_maturity'))
        OR (asset_class NOT IN ('bond', 'deposit') AND payout_frequency IS NULL)
      );
  END IF;

  -- tax_rate: 0-100 range is enforced globally by 088. For non-bond/deposit classes the
  -- field is meaningless and actions normalize it to 0; allow NULL or 0 only to prevent
  -- class-mismatched data. Bond/deposit may use any value in the global 0-100 range.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_assets_tax_rate_class_check') THEN
    ALTER TABLE public.investment_assets
      ADD CONSTRAINT investment_assets_tax_rate_class_check
      CHECK (
        (asset_class IN ('bond', 'deposit') AND (tax_rate IS NULL OR (tax_rate >= 0 AND tax_rate <= 100)))
        OR (asset_class NOT IN ('bond', 'deposit') AND (tax_rate IS NULL OR tax_rate = 0))
      );
  END IF;

  -- valuation_mode: restricted per class (global enum check remains from 088).
  -- gold: spot_auto | manual_unit
  -- mutual_fund: manual_unit
  -- bond: manual_unit | par_value (market/manual_unit is default per Phase 0; par explicit)
  -- deposit: par_value
  -- other: manual_value
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investment_assets_valuation_mode_class_check') THEN
    ALTER TABLE public.investment_assets
      ADD CONSTRAINT investment_assets_valuation_mode_class_check
      CHECK (
        (asset_class = 'gold' AND valuation_mode IN ('spot_auto', 'manual_unit'))
        OR (asset_class = 'mutual_fund' AND valuation_mode = 'manual_unit')
        OR (asset_class = 'bond' AND valuation_mode IN ('manual_unit', 'par_value'))
        OR (asset_class = 'deposit' AND valuation_mode = 'par_value')
        OR (asset_class = 'other' AND valuation_mode = 'manual_value')
      );
  END IF;
END $$;

COMMENT ON CONSTRAINT investment_assets_valuation_mode_class_check ON public.investment_assets IS
  'Per-class valuation mode matrix (Phase 0/4): gold spot_auto|manual_unit, mutual manual_unit, bond manual_unit|par_value, deposit par_value, other manual_value.';
COMMENT ON CONSTRAINT investment_assets_payout_frequency_class_check ON public.investment_assets IS
  'Per-class payout frequency: bond any allowed frequency, deposit at_maturity only, others NULL (Phase 0).';
