-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundTenantResolver.ts:94-108 (interchange_reference = ANY, all tenants).
-- One table per file and transaction, so no transaction holds locks on two of
-- ediel_messages, outbound_requests and ediel_business_references (lock order of
-- ediel_project_accepted_source_state_v1). Not CONCURRENTLY: supabase db push
-- runs each file in a transaction. The write lock lasts for the build and is
-- bounded by lock_timeout/statement_timeout (values as in 20260621160000).
-- Outbound originals only: the ACK lookups ask for direction='outbound', and
-- tenant-scoped inbound reads keep their company-leading indexes
-- (ediel_messages_company_direction_ref_idx, ux_ediel_inbound_interchange).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
CREATE INDEX IF NOT EXISTS ediel_messages_interchange_reference_lookup_idx
 ON public.ediel_messages(interchange_reference) WHERE interchange_reference IS NOT NULL AND direction = 'outbound';
COMMIT;
