-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/inbound-mail/inboundTenantResolver.ts:94-108 (bgm_reference = ANY, all tenants). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ediel_messages_bgm_reference_lookup_idx
 ON public.ediel_messages(bgm_reference) WHERE bgm_reference IS NOT NULL;
