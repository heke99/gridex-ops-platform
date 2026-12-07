-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundTenantResolver.ts:94-108 (external_reference = ANY, all tenants). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ediel_messages_external_reference_lookup_idx
 ON public.ediel_messages(external_reference) WHERE external_reference IS NOT NULL;
