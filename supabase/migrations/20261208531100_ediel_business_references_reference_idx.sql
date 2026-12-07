-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/ediel/core/tenantResolver.ts:118-125 (all tenants).
-- One table per file and transaction, so no transaction holds locks on two of
-- ediel_messages, outbound_requests and ediel_business_references (lock order of
-- ediel_project_accepted_source_state_v1). Not CONCURRENTLY: supabase db push
-- runs each file in a transaction. The write lock lasts for the build and is
-- bounded by lock_timeout/statement_timeout (values as in 20260621160000).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
CREATE INDEX IF NOT EXISTS ediel_business_references_reference_idx
 ON public.ediel_business_references(reference_type,reference_value);
COMMIT;
