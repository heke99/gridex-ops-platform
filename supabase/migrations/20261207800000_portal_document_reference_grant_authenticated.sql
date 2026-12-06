-- portal_document_reference_value_v1 is evaluated by the expression indexes
-- portal_document_reference_primary (customer_documents),
-- portal_document_reference_secondary (customer_authorization_documents) and
-- portal_document_reference_poa (powers_of_attorney). Index maintenance runs with
-- the writing role's privileges, so staff writes as authenticated (archive
-- document, revoke power of attorney, upload) failed with 42501.
-- The function is IMMUTABLE, SECURITY INVOKER, search_path pg_catalog and reads
-- no tables: it only hashes its arguments. anon and PUBLIC stay revoked.
grant execute on function public.portal_document_reference_value_v1(uuid,text) to authenticated;
