-- 055: Allow the budget-ratio "excluded" bucket on categories (extend 054 check).

ALTER TABLE public.categories
    DROP CONSTRAINT IF EXISTS categories_bucket_check;

ALTER TABLE public.categories
    ADD CONSTRAINT categories_bucket_check
    CHECK (bucket IS NULL OR bucket IN ('needs', 'wants', 'savings', 'excluded'));
