-- 052_SPLIT_BILL_AUDIT_TRIGGERS.SQL
-- Split bill tables were never audited. Attach the universal audit trigger
-- to the two stable-row tables:
--   - split_bills          (header: title, status, totals, currency, notes)
--   - split_bill_contacts  (reusable contacts, plain CRUD)
--
-- Child tables (participants, items, charges, assignments,
-- share_participants, images) are intentionally NOT triggered:
-- saveSplitBill deletes and re-inserts every child row on each save
-- (src/actions/split-bills.ts), so per-row triggers would flood audit_logs
-- with meaningless DELETE+INSERT pairs for rows whose IDs change every save.
-- Parent-level changes are still captured because the header update carries
-- the recomputed subtotal/grand total. Auditing children properly would
-- require the save flow to upsert by stable IDs first.

DROP TRIGGER IF EXISTS trg_audit_split_bills ON public.split_bills;
CREATE TRIGGER trg_audit_split_bills
    AFTER INSERT OR UPDATE OR DELETE ON public.split_bills
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();

DROP TRIGGER IF EXISTS trg_audit_split_bill_contacts ON public.split_bill_contacts;
CREATE TRIGGER trg_audit_split_bill_contacts
    AFTER INSERT OR UPDATE OR DELETE ON public.split_bill_contacts
    FOR EACH ROW EXECUTE FUNCTION public.handle_universal_audit_log();
