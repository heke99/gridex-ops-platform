-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundMatcher.ts:108-124 (per tenant). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS outbound_requests_company_external_reference_idx
 ON public.outbound_requests(company_id,external_reference) WHERE external_reference IS NOT NULL;
