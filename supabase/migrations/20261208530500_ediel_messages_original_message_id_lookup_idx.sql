-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundTenantResolver.ts:94-108 (original_message_id = ANY, all tenants). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ediel_messages_original_message_id_lookup_idx
 ON public.ediel_messages(original_message_id) WHERE original_message_id IS NOT NULL;
