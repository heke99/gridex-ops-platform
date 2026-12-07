-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundMatcher.ts:108-124 (per tenant). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS outbound_requests_company_dispatch_batch_key_idx
 ON public.outbound_requests(company_id,dispatch_batch_key) WHERE dispatch_batch_key IS NOT NULL;
