-- PROD-176: avtalets underlag om bolaget låses före beviset och får samma kontrollsumma i båda.
-- AVT-061: fullmaktens underlag sparar bolag och anläggning som de såg ut vid signeringen.
-- PROD-159: signeringssidan får veta om avtalet kan signeras, enligt samma regel som slutförandet.
-- PROD-183: bytets jobb släpps först när både fullmakten och avtalet är arkiverade.
-- AVT-032, AVT-033: samtycket hör till en begäran och ett prisunderlag, och stängs när länken återkallas.
-- AVT-054: ett nytt slutdatum ger en ny avisering. AVT-020: skäl och uppsägningsrätt sparas.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.gridex_contract_company_snapshot_v1(p_company_id uuid,p_publication_id uuid,p_price_id uuid,p_legal_id uuid,p_locked_at timestamptz)
RETURNS TABLE(party jsonb,communication jsonb,communication_sha256 text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','extensions','pg_temp' AS $$
declare v_profile jsonb; v_company jsonb; v_email jsonb;
begin
  select to_jsonb(t) into v_profile from public.tenant_legal_profiles t where t.company_id=p_company_id;
  select to_jsonb(c) into v_company from public.companies c where c.id=p_company_id;
  select to_jsonb(e) into v_email from public.company_email_settings e where e.company_id=p_company_id;
  party:=jsonb_strip_nulls(jsonb_build_object(
    'company_id',p_company_id,'legal_name',coalesce(v_profile->>'legal_name',v_company->>'name'),
    'organization_number',coalesce(v_profile->>'organization_number',v_company->>'org_number'),
    'postal_address',v_profile->'postal_address','customer_service_email',v_profile->>'customer_service_email',
    'phone',v_profile->>'phone','website',v_profile->>'website','tenant_legal_profile_sha256',encode(digest(coalesce(v_profile,'{}')::text,'sha256'),'hex')
  ));
  communication:=jsonb_strip_nulls(jsonb_build_object(
    'snapshot_version','gridex_tenant_communication_v1',
    'company_id',p_company_id,'legal_name',coalesce(v_profile->>'legal_name',v_company->>'name'),
    'organization_number',coalesce(v_profile->>'organization_number',v_company->>'org_number'),
    'brand_name',coalesce(v_company#>>'{branding,brand_name}',v_company#>>'{branding,display_name}',v_company->>'name'),
    'sender_name',coalesce(v_email->>'sender_name',v_company#>>'{branding,display_name}',v_company->>'name'),
    'sender_email',v_email->>'sender_email','reply_to',coalesce(v_email->>'reply_to_email',v_email->>'support_email',v_profile->>'customer_service_email'),
    'support_email',coalesce(v_email->>'support_email',v_profile->>'customer_service_email'),
    'logo_url',coalesce(v_company#>>'{branding,logo_url}',v_company->>'logo_url'),
    'brand_colors',coalesce(v_company#>'{branding,colors}','{}'::jsonb),
    'legal_footer',coalesce(v_company#>>'{branding,legal_footer}',v_email->>'legal_footer'),
    'phone',coalesce(v_profile->>'phone',v_company->>'phone'),
    'website',coalesce(v_profile->>'website',v_company->>'website'),
    'contract_publication_version_id',p_publication_id,
    'price_plan_version_id',p_price_id,'legal_bundle_version_id',p_legal_id,
    'locked_at',p_locked_at
  ));
  communication_sha256:=encode(digest(communication::text,'sha256'),'hex');
  return next;
end $$;
REVOKE ALL ON FUNCTION public.gridex_contract_company_snapshot_v1(uuid,uuid,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.gridex_lock_customer_contract_tenant_snapshot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','extensions','pg_temp' AS $$
begin
  if tg_op='UPDATE' and (old.signed_at is not null or old.locked_at is not null or old.status in('signed','active','terminated','cancelled','expired'))
     and old.tenant_communication_snapshot<>'{}'::jsonb then
    new.tenant_communication_snapshot:=old.tenant_communication_snapshot;
    new.tenant_communication_snapshot_sha256:=old.tenant_communication_snapshot_sha256;
    new.tenant_legal_party_snapshot:=old.tenant_legal_party_snapshot;
    return new;
  end if;
  if new.company_id is null then return new; end if;
  select s.party,s.communication,s.communication_sha256
    into new.tenant_legal_party_snapshot,new.tenant_communication_snapshot,new.tenant_communication_snapshot_sha256
  from public.gridex_contract_company_snapshot_v1(new.company_id,new.contract_publication_version_id,new.price_plan_version_id,
    new.legal_bundle_version_id,coalesce(new.signed_at,new.created_at,now())) s;
  return new;
end $$;

CREATE FUNCTION public.gridex_contract_signing_chain_valid_v1(p_contract_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  select exists(
    select 1 from public.customer_contracts c
    join public.contract_publication_versions cpv on cpv.id=c.contract_publication_version_id
    join public.contract_publications cp on cp.id=cpv.contract_publication_id
    join public.tenant_contract_assignments ta on ta.id=cp.assignment_id and ta.company_id=c.company_id
    join public.contract_product_versions ctv on ctv.id=cpv.contract_product_version_id
    join public.price_plan_versions ppv on ppv.id=cpv.price_plan_version_id
    join public.legal_bundle_versions lbv on lbv.id=cpv.legal_bundle_version_id
    where c.id=p_contract_id
      and cpv.contract_product_version_id=c.contract_product_version_id
      and cpv.price_plan_version_id=c.price_plan_version_id
      and cpv.legal_bundle_version_id=c.legal_bundle_version_id
      and cpv.status='published' and cpv.locked_at is not null
      and ctv.status='approved' and ctv.locked_at is not null
      and ppv.status in ('published','approved','active') and ppv.locked_at is not null
      and lbv.status='published' and lbv.locked_at is not null and cardinality(lbv.unresolved_variables)=0)
$$;
REVOKE ALL ON FUNCTION public.gridex_contract_signing_chain_valid_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION pg_temp.patch_function(target regprocedure,edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text:=replace(pg_get_functiondef(target),E'\r',''); edit text[];
BEGIN
  FOREACH edit SLICE 1 IN ARRAY edits LOOP
    IF (length(definition)-length(replace(definition,edit[1],'')))/length(edit[1])<>1 THEN
      RAISE EXCEPTION 'predecessor_changed: %: %',target,left(edit[1],60);
    END IF;
    definition:=replace(definition,edit[1],edit[2]);
  END LOOP;
  EXECUTE definition;
END $$;

SELECT pg_temp.patch_function('public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)',ARRAY[
  ARRAY[$a$  if not exists(
    select 1 from public.contract_publication_versions cpv
    join public.contract_publications cp on cp.id=cpv.contract_publication_id
    join public.tenant_contract_assignments ta on ta.id=cp.assignment_id and ta.company_id=v_contract.company_id
    join public.contract_product_versions ctv on ctv.id=cpv.contract_product_version_id
    join public.price_plan_versions ppv on ppv.id=cpv.price_plan_version_id
    join public.legal_bundle_versions lbv on lbv.id=cpv.legal_bundle_version_id
    where cpv.id=v_contract.contract_publication_version_id
      and cpv.contract_product_version_id=v_contract.contract_product_version_id
      and cpv.price_plan_version_id=v_contract.price_plan_version_id
      and cpv.legal_bundle_version_id=v_contract.legal_bundle_version_id
      and cpv.status='published' and cpv.locked_at is not null
      and ctv.status='approved' and ctv.locked_at is not null
      and ppv.status in ('published','approved','active') and ppv.locked_at is not null
      and lbv.status='published' and lbv.locked_at is not null and cardinality(lbv.unresolved_variables)=0
  ) then$a$,$b$  if public.gridex_contract_signing_chain_valid_v1(v_contract.id) is not true then$b$],
  ARRAY[$a$'tenant_communication_snapshot_sha256',v_contract.tenant_communication_snapshot_sha256,$a$,
    $b$'tenant_communication_snapshot_sha256',(select s.communication_sha256 from public.gridex_contract_company_snapshot_v1(
      v_contract.company_id,v_contract.contract_publication_version_id,v_contract.price_plan_version_id,v_contract.legal_bundle_version_id,v_accepted_at) s),$b$],
  ARRAY[$a$      'customer',jsonb_build_object('name',v_signer_name,'identity',v_signer_identity),$a$,
    $b$      'customer',jsonb_build_object('name',v_signer_name,'identity',v_signer_identity),
      'representative',jsonb_build_object('name',coalesce(nullif(btrim(v_company.legal_name),''),v_company.name),'organization_number',v_company.org_number),
      'site',(select jsonb_build_object('street',s.street,'postal_code',s.postal_code,'city',s.city,'facility_id',s.facility_id)
        from public.customer_sites s where s.id=v_site_id and s.company_id=v_contract.company_id),$b$]
]);

SELECT pg_temp.patch_function('public.gridex_get_customer_contract_signature_receipt_v1(text)',ARRAY[
  ARRAY[$a$  return jsonb_build_object(
    'request_id',v_request.id,$a$,$b$  return jsonb_build_object(
    'can_be_signed',v_contract.status='pending_signature' and v_contract.signed_at is null
      and coalesce(v_company.is_active,false) and coalesce(v_company.lifecycle_status,'')='active' and v_company.suspended_at is null
      and public.gridex_contract_signing_chain_valid_v1(v_contract.id),
    'request_id',v_request.id,$b$]
]);

SELECT pg_temp.patch_function('public.gridex_complete_online_signature_poa_archive_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,bigint)',ARRAY[
  ARRAY[$a$      and not coalesce(lifecycle_blocked_by_tenant,false) and c.status='signed'$a$,
    $b$      and exists(select 1 from public.customer_contract_documents cd where cd.company_id=p_company_id and cd.customer_contract_id=p_contract_id
        and cd.document_type='signed_contract_pdf' and cd.storage_path is not null and cd.archived_at is not null and cd.verified_at is not null
        and cd.document_sha256=c.document_sha256)
      and not coalesce(lifecycle_blocked_by_tenant,false) and c.status='signed'$b$]
]);

CREATE FUNCTION public.gridex_release_signed_switch_after_contract_pdf_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
begin
  update public.customer_operation_jobs j set status='queued',review_reason_code=null,last_error=null,updated_at=now()
  from public.powers_of_attorney p
  where j.company_id=new.company_id and j.customer_id=new.customer_id and j.idempotency_key='contract-signed:'||new.id::text
    and j.job_type='start_supplier_switch' and j.status='blocked' and j.review_reason_code='poa_archive_pending' and j.locked_at is null
    and not coalesce(j.lifecycle_blocked_by_tenant,false) and j.payload->>'contract_id'=new.id::text
    and p.company_id=new.company_id and p.customer_id=new.customer_id and p.customer_contract_id=new.id and p.source='ops_online_signature'
    and p.id::text=j.payload->>'online_poa_id' and p.customer_site_id=j.customer_site_id
    and p.evidence_payload->>'signature_request_id'=j.payload->>'signature_request_id'
    and p.document_id is not null and p.metadata->>'online_signature_archive_pending'='false'
    and p.status='signed' and p.revoked_at is null and p.expires_at>clock_timestamp()
    and exists(select 1 from public.customer_contract_documents d where d.company_id=new.company_id and d.customer_contract_id=new.id
      and d.document_type='signed_contract_pdf' and d.storage_path is not null and d.archived_at is not null and d.verified_at is not null
      and d.document_sha256=new.document_sha256);
  return null;
end $$;
REVOKE ALL ON FUNCTION public.gridex_release_signed_switch_after_contract_pdf_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER release_signed_switch_after_contract_pdf AFTER UPDATE OF document_sha256 ON public.customer_contracts
  FOR EACH ROW WHEN (new.status='signed' and new.document_sha256 is not null and old.document_sha256 is distinct from new.document_sha256)
  EXECUTE FUNCTION public.gridex_release_signed_switch_after_contract_pdf_v1();

SELECT pg_temp.patch_function('public.gridex_customer_legal_allowed_keys_v1(text)',ARRAY[
  ARRAY[$a$ARRAY['riskInformationVersion','channel']$a$,$b$ARRAY['riskInformationVersion','channel','signatureRequestId','pricingSnapshotSha256']$b$],
  ARRAY[$a$ARRAY['effectiveOn','consumer','noticeReference','channel']$a$,$b$ARRAY['effectiveOn','consumer','noticeReference','channel','reason','terminationRightStated']$b$]
]);

DROP INDEX public.customer_legal_records_identity_uidx;
CREATE UNIQUE INDEX customer_legal_records_identity_uidx ON public.customer_legal_records (
  company_id,kind,customer_id,coalesce(contract_id,'00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(metering_point_id,'00000000-0000-0000-0000-000000000000'::uuid),occurred_on,
  (case when kind='preliminary_billing_watch' then coalesce(details->>'supplyPeriodId','')
    when kind='dynamic_price_consent' then coalesce(details->>'signatureRequestId','') else '' end),
  (case when kind='preliminary_billing_watch' then coalesce(details->>'watchStart','')
    when kind='dynamic_price_consent' then coalesce(details->>'riskInformationVersion','')
    when kind='contract_end_notice' then coalesce(details->>'contractEndsOn','') else '' end),
  (case when kind='preliminary_billing_watch' then coalesce(details->>'watchEnd','')
    when kind='dynamic_price_consent' then coalesce(details->>'pricingSnapshotSha256','') else '' end)
);

CREATE FUNCTION public.gridex_close_consent_for_revoked_link_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
begin
  update public.customer_legal_records set closed_at=new.revoked_at
  where company_id=new.company_id and customer_id=new.customer_id and contract_id=new.customer_contract_id
    and kind='dynamic_price_consent' and closed_at is null and details->>'signatureRequestId'=new.id::text;
  return null;
end $$;
REVOKE ALL ON FUNCTION public.gridex_close_consent_for_revoked_link_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER close_consent_for_revoked_link AFTER UPDATE OF revoked_at ON public.customer_contract_signature_requests
  FOR EACH ROW WHEN (old.revoked_at is null and new.revoked_at is not null and new.used_at is null)
  EXECUTE FUNCTION public.gridex_close_consent_for_revoked_link_v1();

SELECT pg_temp.patch_function('public.gridex_list_due_contract_end_notices_v1(date,integer)',ARRAY[
  ARRAY[$a$AND r.kind = 'contract_end_notice')$a$,$b$AND r.kind = 'contract_end_notice'
                          AND coalesce(r.details->>'contractEndsOn', (c.ends_at AT TIME ZONE 'Europe/Stockholm')::date::text)
                            = (c.ends_at AT TIME ZONE 'Europe/Stockholm')::date::text)$b$]
]);
DROP FUNCTION pg_temp.patch_function(regprocedure,text[]);
COMMIT;
