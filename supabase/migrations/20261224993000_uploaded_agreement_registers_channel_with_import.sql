-- An uploaded signed agreement and the statement of how it was sold are stored together or not at all.
--
-- Until now the application registered the sales channel (method uploaded_agreement) in its own
-- transaction before the import. When the import was then refused, that registration governed the
-- contract, and the signing link the customer already had could no longer be used
-- (sales_channel_signed_day_mismatch).
--
-- The document row now carries the statement in metadata.salesChannelRegistration. This trigger
-- registers it with the unchanged gridex_register_contract_sales_channel_v1 (same permission,
-- evidence and audit rules) in the same transaction, before the import trigger
-- zz_customer_authorization_documents_finalize_signed_agreement_v: triggers for the same event run
-- in name order. A refused import rolls the registration back, so the earlier one stays in force.

begin;

create or replace function public.gridex_register_uploaded_agreement_sales_channel_v1()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
begin
  perform public.gridex_register_contract_sales_channel_v1(new.company_id, new.customer_id, new.customer_contract_id,
    new.created_by, 'uploaded_agreement', new.metadata->'salesChannelRegistration');
  return null;
end $function$;

revoke all on function public.gridex_register_uploaded_agreement_sales_channel_v1() from public, anon, authenticated, service_role;

drop trigger if exists zy_customer_authorization_documents_register_sales_channel_v1 on public.customer_authorization_documents;
create trigger zy_customer_authorization_documents_register_sales_channel_v1
  after insert on public.customer_authorization_documents
  for each row
  when (new.document_type = 'complete_agreement' and new.status = 'active'
    and new.metadata->>'source' = 'customer_intake' and new.metadata->>'documentRole' = 'signed_agreement'
    and new.metadata ? 'salesChannelRegistration')
  execute function public.gridex_register_uploaded_agreement_sales_channel_v1();

commit;
