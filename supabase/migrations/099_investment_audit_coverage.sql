-- 099: Investment audit coverage gaps (#23)
-- Attach universal audit trigger to user-action investment tables that were missing it.
-- Holdings remain excluded (derived state; see 019).

DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'stock_trades',
    'crypto_trades',
    'etf_trades',
    'legacy_investment_incomes',
    'investment_assets',
    'investment_asset_events'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log()',
      tbl, tbl
    );
  END LOOP;
END $$;
