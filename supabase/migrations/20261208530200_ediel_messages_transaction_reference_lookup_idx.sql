-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundTenantResolver.ts:94-108 (transaction_reference = ANY, all tenants). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ediel_messages_transaction_reference_lookup_idx
 ON public.ediel_messages(transaction_reference) WHERE transaction_reference IS NOT NULL;
