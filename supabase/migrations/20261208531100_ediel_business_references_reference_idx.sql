-- S1-C A-KVITTENSUPPSLAG-INDEX: lib/ediel/core/tenantResolver.ts:118-125 (all tenants). One statement, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ediel_business_references_reference_idx
 ON public.ediel_business_references(reference_type,reference_value);
