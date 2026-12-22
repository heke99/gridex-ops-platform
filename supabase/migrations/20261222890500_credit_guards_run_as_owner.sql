-- The credit note guards that run when the transaction commits must be able to read the credit tables.
--
-- A deferred constraint trigger runs with the role that commits, not with the role of the security definer function that
-- wrote the row. The server commits as service_role, which deliberately has no access to gridex_invoice_groups. Without this
-- change every credit note, and every deduction on the next invoice, is refused at commit with "permission denied for schema
-- gridex_invoice_groups". The three deferred guards now run as their owner, like the guards that run at once. Their bodies,
-- their locked search_path and all privileges are unchanged; no role can call them directly.
begin;
set local lock_timeout = '3s';
alter function gridex_invoice_groups.single_credit_total_guard_v1() security definer;
alter function gridex_invoice_groups.single_credit_allocations_within_note_v1() security definer;
alter function gridex_invoice_groups.single_credit_allocation_within_target_credit_v1() security definer;
commit;
