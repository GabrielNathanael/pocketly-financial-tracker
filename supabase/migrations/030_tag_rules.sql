-- 030: aturan tag otomatis (tag rules)
-- Tag tetap disimpan sebagai TEXT[] di transactions; tabel ini hanya menyimpan
-- definisi aturan. Tidak mengubah kolom/leder transaksi sama sekali.

CREATE TABLE IF NOT EXISTS public.tag_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    field TEXT NOT NULL CHECK (field IN ('description', 'category', 'account', 'type')),
    operator TEXT NOT NULL CHECK (operator IN ('contains', 'equals')),
    value TEXT NOT NULL CHECK (char_length(value) BETWEEN 1 AND 200),
    tags TEXT[] NOT NULL DEFAULT '{}',
    is_active BOOLEAN NOT NULL DEFAULT true,
    priority INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT tag_rules_tags_nonempty CHECK (cardinality(tags) BETWEEN 1 AND 10)
);

CREATE INDEX IF NOT EXISTS idx_tag_rules_user_active
    ON public.tag_rules (user_id, is_active, priority);

-- Expression index dipakai karena UNIQUE table constraint tidak menerima expression.
CREATE UNIQUE INDEX IF NOT EXISTS idx_tag_rules_unique_match
    ON public.tag_rules (user_id, field, operator, lower(value));

ALTER TABLE public.tag_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own tag rules" ON public.tag_rules;
CREATE POLICY "Users can manage own tag rules"
    ON public.tag_rules
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_tag_rules_audit ON public.tag_rules;
CREATE TRIGGER trg_tag_rules_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.tag_rules
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

COMMENT ON TABLE public.tag_rules IS 'User-defined rules that automatically add tags to matching transactions.';
