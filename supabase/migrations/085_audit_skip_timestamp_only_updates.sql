-- 085: skip timestamp-only updates in the universal audit trigger
--
-- Every chat turn touches pocky_conversations.updated_at a few times (message
-- inserts, title fill, post-turn touch), and the universal audit trigger logged
-- each one as an "Updated Pocky conversation" row with identical content.
-- An UPDATE whose only difference is updated_at is not a user-visible change,
-- so it writes no audit row. Real changes (title, archived_at, ...) are still
-- captured exactly as before, as is every INSERT/DELETE.
--
-- The function body is otherwise identical to 019_audit_fixes.sql (which is the
-- current definition), including the accounts balance-only special case.

CREATE OR REPLACE FUNCTION public.handle_universal_audit_log()
RETURNS TRIGGER AS $$
DECLARE
    target_user_id UUID;
BEGIN
    -- A pure timestamp bump (updated_at) is not a user-visible change: skip it
    -- so ordering touches do not flood the audit log.
    IF TG_OP = 'UPDATE'
       AND (to_jsonb(OLD) - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(NEW) - 'updated_at') THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'accounts' THEN
        IF OLD.name IS NOT DISTINCT FROM NEW.name
           AND OLD.type IS NOT DISTINCT FROM NEW.type
           AND OLD.currency IS NOT DISTINCT FROM NEW.currency
           AND OLD.initial_balance IS NOT DISTINCT FROM NEW.initial_balance
           AND OLD.icon IS NOT DISTINCT FROM NEW.icon
           AND OLD.color IS NOT DISTINCT FROM NEW.color
           AND OLD.is_active IS NOT DISTINCT FROM NEW.is_active THEN
            RETURN NEW;
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF TG_TABLE_NAME = 'debt_payments' THEN
            SELECT user_id INTO target_user_id FROM public.debts WHERE id = NEW.debt_id;
        ELSE
            BEGIN
                target_user_id := NEW.user_id;
            EXCEPTION WHEN OTHERS THEN
                target_user_id := NULL;
            END;
        END IF;

        IF target_user_id IS NULL THEN
            target_user_id := auth.uid();
        END IF;

        IF target_user_id IS NOT NULL THEN
            INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values, changed_at)
            VALUES (target_user_id, TG_TABLE_NAME, NEW.id, 'INSERT', to_jsonb(NEW), now());
        END IF;
        RETURN NEW;

    ELSIF TG_OP = 'UPDATE' THEN
        IF TG_TABLE_NAME = 'debt_payments' THEN
            SELECT user_id INTO target_user_id FROM public.debts WHERE id = NEW.debt_id;
        ELSE
            BEGIN
                target_user_id := NEW.user_id;
            EXCEPTION WHEN OTHERS THEN
                target_user_id := NULL;
            END;
        END IF;

        IF target_user_id IS NULL THEN
            target_user_id := auth.uid();
        END IF;

        IF target_user_id IS NOT NULL THEN
            INSERT INTO public.audit_logs (user_id, table_name, record_id, action, old_values, new_values, changed_at)
            VALUES (target_user_id, TG_TABLE_NAME, NEW.id, 'UPDATE', to_jsonb(OLD), to_jsonb(NEW), now());
        END IF;
        RETURN NEW;

    ELSIF TG_OP = 'DELETE' THEN
        IF TG_TABLE_NAME = 'debt_payments' THEN
            SELECT user_id INTO target_user_id FROM public.debts WHERE id = OLD.debt_id;
        ELSE
            BEGIN
                target_user_id := OLD.user_id;
            EXCEPTION WHEN OTHERS THEN
                target_user_id := NULL;
            END;
        END IF;

        IF target_user_id IS NULL THEN
            target_user_id := auth.uid();
        END IF;

        IF target_user_id IS NOT NULL THEN
            INSERT INTO public.audit_logs (user_id, table_name, record_id, action, old_values, changed_at)
            VALUES (target_user_id, TG_TABLE_NAME, OLD.id, 'DELETE', to_jsonb(OLD), now());
        END IF;
        RETURN OLD;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION public.handle_universal_audit_log() IS
    'Row audit trigger: logs INSERT/UPDATE/DELETE, skipping UPDATEs whose only change is updated_at (migration 085).';
