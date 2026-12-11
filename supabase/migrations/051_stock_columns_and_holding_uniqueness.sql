-- 051: Formalize stock columns that existed only as manual DDL in production
-- The Meteor-era code (investments.ts) has always written lots/shares/
-- price_per_share/stamp_duty on stock_trades and lots/total_shares/
-- avg_buy_price on stock_holdings, but migration 010 created both tables
-- without them — a fresh install from migrations 001-050 cannot run the
-- stock module at all. Production already has these columns (added
-- manually outside the migration history), so every statement below is
-- IF NOT EXISTS / no-op there. Also adds the missing per-user/account/
-- ticker uniqueness on holdings so concurrent first-buys cannot create
-- duplicate holding rows (verified: no duplicates exist in production).

ALTER TABLE public.stock_holdings
    ADD COLUMN IF NOT EXISTS lots NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS total_shares NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS avg_buy_price NUMERIC NOT NULL DEFAULT 0;

ALTER TABLE public.stock_trades
    ADD COLUMN IF NOT EXISTS lots NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS shares NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS price_per_share NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS stamp_duty NUMERIC NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_holdings_user_account_ticker
    ON public.stock_holdings (user_id, account_id, ticker);

CREATE UNIQUE INDEX IF NOT EXISTS uq_etf_holdings_user_account_ticker
    ON public.etf_holdings (user_id, account_id, ticker);

COMMENT ON COLUMN public.stock_holdings.lots IS 'Total lots held (1 lot = 100 shares), maintained by syncStockHolding replay.';
COMMENT ON COLUMN public.stock_holdings.total_shares IS 'Total shares held, maintained by syncStockHolding replay.';
COMMENT ON COLUMN public.stock_holdings.avg_buy_price IS 'Average-cost buy price per share, maintained by syncStockHolding replay.';
COMMENT ON COLUMN public.stock_trades.lots IS 'Trade size in lots (1 lot = 100 shares).';
COMMENT ON COLUMN public.stock_trades.shares IS 'Trade size in shares (= lots x 100 at write time).';
COMMENT ON COLUMN public.stock_trades.price_per_share IS 'Net amount divided by shares at write time.';
COMMENT ON COLUMN public.stock_trades.stamp_duty IS 'Stamp duty (bea materai) charged on this trade, booked as a separate linked expense.';
