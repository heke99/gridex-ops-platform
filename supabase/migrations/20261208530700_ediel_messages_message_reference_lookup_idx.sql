-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundTenantResolver.ts:94-108 (message_reference = ANY, all tenants). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ediel_messages_message_reference_lookup_idx
 ON public.ediel_messages(message_reference) WHERE message_reference IS NOT NULL;
