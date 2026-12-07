-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundTenantResolver.ts:94-108 (interchange_reference = ANY, all tenants). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ediel_messages_interchange_reference_lookup_idx
 ON public.ediel_messages(interchange_reference) WHERE interchange_reference IS NOT NULL;
