-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundTenantResolver.ts:94-108 (original_transaction_id = ANY, all tenants). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ediel_messages_original_transaction_id_lookup_idx
 ON public.ediel_messages(original_transaction_id) WHERE original_transaction_id IS NOT NULL;
