-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundMatcher.ts:108-124 (per tenant).
-- One table per file and transaction, so no transaction holds locks on two of
-- ediel_messages, outbound_requests and ediel_business_references (lock order of
-- ediel_project_accepted_source_state_v1). Not CONCURRENTLY: supabase db push
-- runs each file in a transaction. The write lock lasts for the build and is
-- bounded by lock_timeout/statement_timeout (values as in 20260621160000).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
CREATE INDEX IF NOT EXISTS outbound_requests_company_dispatch_batch_key_idx
 ON public.outbound_requests(company_id,dispatch_batch_key) WHERE dispatch_batch_key IS NOT NULL;
COMMIT;
