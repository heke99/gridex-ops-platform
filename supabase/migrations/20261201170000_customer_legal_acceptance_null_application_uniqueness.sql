-- API-86: the exact-evidence unique index treats a NULL contract_application_id
-- (and NULL contract_id) as distinct, so two concurrent customer syncs could
-- store identical acceptance evidence twice. This forward migration adds a
-- tenant-scoped NULLS NOT DISTINCT unique index covering the same evidence
-- regardless of nullable relations. Existing rows are never deleted: if
-- duplicates already exist the migration fails and lists the count so that
-- an operator can reconcile the audit evidence explicitly.

do $$
declare
  v_duplicates bigint;
begin
  select count(*) into v_duplicates
  from (
    select 1
    from public.customer_legal_acceptances
    where legal_bundle_version_document_id is not null
    group by company_id, customer_id, contract_id, contract_application_id,
             legal_bundle_version_document_id, accepted_at
    having count(*) > 1
  ) d;
  if v_duplicates > 0 then
    raise exception 'customer_legal_acceptances has % duplicate exact-evidence groups; reconcile before applying API-86 uniqueness', v_duplicates
      using errcode = '23505';
  end if;
end
$$;

create unique index if not exists customer_legal_acceptances_exact_evidence_nn_uidx
  on public.customer_legal_acceptances (
    company_id, customer_id, contract_id, contract_application_id,
    legal_bundle_version_document_id, accepted_at
  ) nulls not distinct
  where legal_bundle_version_document_id is not null;
