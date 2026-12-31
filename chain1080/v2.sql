-- Local candidate only. No call site, API grant, row mutation or transport.
begin;
set local search_path=pg_catalog;
set local check_function_bodies=on;
do $guard$
begin
 if exists (
   select from (values
    ('public.gridex_lock_customer_contract_tenant_snapshot()'::regprocedure,'6c9320e56f03e442202cc03a280c15fdd165b2852d6a7fa38d22ad41e55848a3'),
    ('gridex_ediel_readiness.contract_fingerprint_v1(public.customer_contracts)'::regprocedure,'6103ba8dd2782a352960e8879462eeb6ed33b28ce2afc98dae5858c0c274e0f3'),
    ('gridex_contract_source_intake.facts_v1(public.customer_contracts)'::regprocedure,'3e252486ec1c9ed9f613be6906828a382bbb5fbe65a40b6e2a44900c9d45e488'),
    ('gridex_contract_source_intake.bound_v1(public.customer_contracts,text)'::regprocedure,'52d386e970a76881b6593105fc6e0f4756cd348d4259322c4c0c0591f22b6fd3'),
    ('gridex_first_z03.source_v1(public.customer_contracts,uuid)'::regprocedure,'580d238115a044b193f1bfa51155b8450baf3b532487a5cc852c6cce273dd79d'),
    ('gridex_first_z03.current_owner_v1(uuid)'::regprocedure,'d72184de9572787c6e9798ed51367674f92e22f9423b7c55c860447e19e0ad8c'),
    ('gridex_first_z03.allows_v1(public.customer_contracts,uuid)'::regprocedure,'e057b90594d4a1d6cae7e91f3d508d15fdc55103cc975876bb19cd4f3e91d4ea'),
    ('gridex_first_z03.before_contract_v1()'::regprocedure,'a4f556b61864756ebdc4cd28349fee01be5409c9671f340ad7018ba00eb1b64b')
   ) expected(routine,body_sha256)
   left join pg_proc p on p.oid=expected.routine
   where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from expected.body_sha256
 ) or not exists (
   select from pg_proc where oid='public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)'::regprocedure
    and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='9fc3d3886e9fdd591efe97e49eaff3d143def4603150e9266b77d165464c4bef'
 ) then raise exception 'first_version_source_changed' using errcode='55000'; end if;
end $guard$;

-- Internal material only. This fingerprint alone is neither a decision nor an
-- authorization. At the actual decision boundary compare the owner/session and
-- previously displayed digest, under the existing locks, before saving either.
create function gridex_first_z03.version_basis_v1(
  c uuid,b uuid,u uuid,k uuid
) returns bytea language plpgsql strict security invoker
set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
  ct public.customer_contracts;
  src bytea;
  intake jsonb;
  h bytea;
begin
  select * into strict ct from public.customer_contracts
    where id=k and company_id=c and customer_id=u and energy_direction='consumption'
      and ended_at is null and withdrawal_requested_at is null and isfinite(starts_at)
      and nullif(btrim(contract_version),'') is not null
      and num_nonnulls(contract_publication_version_id,contract_product_version_id,
        price_plan_version_id,legal_bundle_version_id,contract_price_snapshot_id)=5;
  if (case when ct.start_date_source='internal_offer_switch' then
      ct.requested_start_date=ct.starts_at and ct.expected_start_at=ct.starts_at and
      ((ct.requested_start_mode='specific_date' and ct.calculated_earliest_start_date is null) or
       (ct.requested_start_mode='earliest_possible' and ct.calculated_earliest_start_date=ct.starts_at))
    else (ct.requested_start_mode='specific_date' and ct.requested_start_date=ct.starts_at)
      or (ct.requested_start_mode='earliest_possible' and ct.requested_start_date is null)
    end) is not true then return null; end if;
  -- The tenant trigger refreshes locked_at and the current digest at signature.
  -- Validate each whole snapshot first. The signature preserves the pre-signing
  -- digest. Normalize only the known clock field for the cross-stage comparison.
  if (ct.tenant_communication_snapshot->>'company_id'=c::text
      and ct.tenant_communication_snapshot->>'snapshot_version'='gridex_tenant_communication_v1'
      and ct.tenant_communication_snapshot_sha256=
        encode(sha256(convert_to(ct.tenant_communication_snapshot::text,'UTF8')),'hex')
      and (ct.tenant_communication_snapshot->>'locked_at')::timestamptz=coalesce(ct.signed_at,ct.created_at)
      and (ct.signed_at is null or ct.signature_snapshot->>'tenant_communication_snapshot_sha256' ~ '^[0-9a-f]{64}$'))
     is not true then return null; end if;
  src:=gridex_first_z03.source_v1(ct,b);
  -- Reuse the canonical field checks and their own locking. No invented values.
  -- The customer selects the metering method later. Never set it on their behalf.
  intake:=gridex_contract_source_intake.bound_v1(ct,null::text);
  if src is null or intake is null or intake ? 'gap'
     or not (intake ?& array['point','network','name','identity','address','date']) then return null; end if;
  select sha256(convert_to(jsonb_build_array(
    'gridex/first-z03/owner/4',b,c,u,k,ct.contract_version,ct.terms_version,
    v.id,product.id,plan.id,bundle.id,price.id,
    v.content_sha256,product.content_sha256,plan.content_sha256,bundle.content_sha256,price.snapshot_hash,
    doc.versions,ct.contract_offer_id,gridex_ediel_readiness.contract_fingerprint_v1(ct),
    ct.tenant_legal_party_snapshot,ct.tenant_communication_snapshot-'locked_at',
    case when ct.signed_at is null then ct.tenant_communication_snapshot_sha256
      else ct.signature_snapshot->>'tenant_communication_snapshot_sha256' end,
    encode(src,'hex'),intake,s.id,s.normalized_facility_id,p.id,p.normalized_metering_point_id,
    p.product_direction,g.id,g.ediel_id,g.company_id,p.grid_area_code,
    ct.start_date_source,ct.requested_start_mode,ct.requested_start_date,
    ct.calculated_earliest_start_date,ct.expected_start_at,ct.starts_at,ct.ends_at
  )::text,'UTF8')) into strict h
  from public.customer_sites s
  join public.metering_points p on p.company_id=s.company_id and p.customer_id=s.customer_id and p.site_id=s.id
  join public.grid_owners g on g.id=p.grid_owner_id and (g.company_id is null or g.company_id=c)
  join public.contract_publication_versions v on v.id=ct.contract_publication_version_id
  join public.contract_publications pub on pub.id=v.contract_publication_id
  join public.tenant_contract_assignments ta on ta.id=pub.assignment_id and ta.company_id=c
  join public.contract_product_versions product on product.id=v.contract_product_version_id
    and product.id=ct.contract_product_version_id and product.id=ta.contract_product_version_id
  join public.price_plan_versions plan on plan.id=v.price_plan_version_id and plan.company_id=c
    and plan.id=ct.price_plan_version_id
  join public.legal_bundle_versions bundle on bundle.id=v.legal_bundle_version_id and bundle.company_id=c
    and bundle.id=ct.legal_bundle_version_id and bundle.contract_product_version_id=product.id
  join public.contract_price_snapshots price on price.id=ct.contract_price_snapshot_id
    and price.contract_id=k and price.company_id=c and price.customer_id=u and price.price_plan_version_id=plan.id
  cross join lateral (
    select jsonb_agg(jsonb_build_array(d.id,d.module_key,d.template_version,d.content_sha256,
           encode(sha256(convert_to(d.rendered_body,'UTF8')),'hex')) order by d.sort_order,d.id) as versions
      from public.legal_bundle_version_documents d where d.legal_bundle_version_id=bundle.id
  ) doc
  where s.id=coalesce(ct.customer_site_id,ct.site_id) and s.company_id=c and s.customer_id=u
    and p.id=ct.metering_point_id and not p.is_test_data and p.product_direction='consumption'
    and s.protected_identity is false and s.normalized_facility_id=p.normalized_metering_point_id
    and p.normalized_metering_point_id=coalesce(nullif(p.ediel_metering_point_id,''),nullif(p.meter_point_id,''))
    and g.is_active and g.ediel_id=p.grid_owner_ediel_id and g.ediel_id ~ '^[0-9]{5}$'
    and (s.grid_owner_id is null or s.grid_owner_id=g.id)
    and (s.selected_grid_owner_id is null or s.selected_grid_owner_id=g.id)
    and (s.grid_owner_ediel_id is null or s.grid_owner_ediel_id=g.ediel_id)
    and (s.grid_area_code is null or s.grid_area_code=p.grid_area_code)
    and v.status='published' and v.locked_at is not null and product.status='approved' and product.locked_at is not null
    and plan.status in ('published','approved','active') and plan.locked_at is not null
    and bundle.status='published' and bundle.locked_at is not null
    and cardinality(bundle.unresolved_variables)=0 and doc.versions is not null
    and price.snapshot_hash=encode(sha256(convert_to(price.snapshot_json::text,'UTF8')),'hex');
  return h;
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;
revoke all on function gridex_first_z03.version_basis_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- Evidence after the link finalizer has completed. Never run as an all-customer trigger.
-- Used_at is updated after customer_contracts, so do not call from a row trigger there.
create function gridex_first_z03.version_signature_v1(
  c uuid,b uuid,u uuid,k uuid,expected bytea
) returns bytea language plpgsql strict security invoker
set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare h bytea;
begin
  if octet_length(expected)<>32 or gridex_first_z03.version_basis_v1(c,b,u,k) is distinct from expected
     then return null; end if;
  select sha256(convert_to(jsonb_build_array('gridex/first-z03/signature/2',encode(expected,'hex'),
       ct.signed_at,ct.signed_version,ct.terms_signed_version,ct.signature_snapshot_sha256,r.id)::text,'UTF8'))
    into strict h
    from public.customer_contracts ct
    join public.customer_contract_signature_requests r on r.customer_contract_id=ct.id
       and r.company_id=ct.company_id and r.customer_id=ct.customer_id
       and r.id::text=ct.signature_snapshot->>'signature_request_id'
    join public.contract_price_snapshots ps on ps.company_id=c and ps.contract_id=k and ps.id=ct.contract_price_snapshot_id
   where ct.company_id=c and ct.customer_id=u and ct.id=k and ct.status in ('signed','active')
     and r.used_at=ct.signed_at and r.created_at<=r.used_at and r.revoked_at is null
     and ct.signed_at<=clock_timestamp() and isfinite(ct.signed_at)
     and ct.signed_version=ct.contract_version and ct.terms_signed_version=coalesce(ct.terms_version,'v1')
     and ct.signature_snapshot_sha256=encode(sha256(convert_to(ct.signature_snapshot::text,'UTF8')),'hex')
     and ct.snapshot_hash=ps.snapshot_hash
     and ct.signature_snapshot @> jsonb_build_object('schema','gridex_online_contract_signature_v2',
       'company_id',c,'customer_id',u,'contract_id',k,'signature_request_id',r.id,
       'contract_publication_version_id',ct.contract_publication_version_id,
       'contract_product_version_id',ct.contract_product_version_id,'price_plan_version_id',ct.price_plan_version_id,
       'legal_bundle_version_id',ct.legal_bundle_version_id,'contract_price_snapshot_id',ct.contract_price_snapshot_id,
       'pricing_snapshot_sha256',ps.snapshot_hash,'recipient_email',r.recipient_email,'channel',r.channel)
     and (ct.signature_snapshot->>'accepted_at')::timestamptz=ct.signed_at
     and ct.signature_snapshot#>>'{switch_basis,requestedMethod}' in ('Z03','Z04')
     and ct.signature_snapshot->'switch_basis'=gridex_contract_source_intake.bound_v1(
          ct,ct.signature_snapshot#>>'{switch_basis,requestedMethod}')
     and r.metadata->'accepted_switch_basis'=ct.signature_snapshot->'switch_basis'
     and (not exists(select from public.customers x where x.id=u and x.company_id=c
                        and coalesce(x.customer_type,'private')='private')
          or (r.metadata#>'{accepted_order,payment_obligation,accepted}'='true'::jsonb
            and r.metadata#>'{accepted_order,payment_obligation}'=ct.signature_snapshot->'payment_obligation'))
     and exists (select from public.customer_contract_evidence e where e.company_id=c and e.customer_contract_id=k
       and e.evidence_type='online_acceptance' and e.captured_at=ct.signed_at
       and e.evidence_snapshot=ct.signature_snapshot and e.evidence_sha256=ct.signature_snapshot_sha256);
  return h;
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;
revoke all on function gridex_first_z03.version_signature_v1(uuid,uuid,uuid,uuid,bytea) from public,anon,authenticated,service_role;

-- Only this classification reads the owner's actual selection. No status is
-- permission to queue, sign or send. "waiting" explicitly is NOT a signature.
-- The expected digest must come from the private original review, never a form.
create function gridex_first_z03.version_stage_v1(
  c uuid,b uuid,u uuid,k uuid,expected bytea
) returns text language plpgsql strict security invoker
set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
  ct public.customer_contracts;
  owner_id uuid;
  approved boolean;
  signed_choice timestamptz;
  waiting gridex_ediel_readiness.waiting_new_business;
begin
  select o.actor_id,o.approved into strict owner_id,approved
    from gridex_first_z03.current_owner_v1(c) o
    join gridex_first_z03.owner_bindings a on a.company_id=c and a.id=b
      and a.owner_user_id=o.actor_id and a.require_platform_owner and a.revoked_at is null
    where o.binding_id=b;
  select * into strict ct from public.customer_contracts
    where company_id=c and customer_id=u and id=k and energy_direction='consumption';
  if octet_length(expected)<>32 or gridex_first_z03.version_basis_v1(c,b,u,k) is distinct from expected
     or exists(select from public.customer_cases cc where cc.company_id=c and cc.customer_id=u
       and cc.case_type='contract_validity_disputed' and cc.status not in ('resolved','closed','cancelled')
       and (cc.customer_contract_id is null or cc.customer_contract_id=k))
     then return null; end if;
  if approved then
    select d.decided_at into strict signed_choice from gridex_first_z03.decisions d
      where d.binding_id=b and d.actor_user_id=owner_id and d.company_id=c and d.customer_id=u and d.contract_id=k
        and d.decision='first_production_prodat_z03' and d.source_hash=gridex_first_z03.source_v1(ct,b)
        and d.decided_at<=clock_timestamp();
  elsif approved is distinct from false or exists(select from gridex_first_z03.decisions d where d.binding_id=b)
    then return null; end if;
  if exists(select from gridex_ediel_readiness.waiting_new_business w where w.company_id=c
         and w.customer_contract_id=k and w.action='contract_sign' and w.finished_at is null) then
    select * into strict waiting from gridex_ediel_readiness.waiting_new_business w where w.company_id=c
       and w.customer_contract_id=k and w.action='contract_sign' and w.finished_at is null;
    if (approved and waiting.customer_id=u and waiting.channel='online_link' and waiting.status='waiting'
        and waiting.requested_at>=signed_choice and ct.signed_at is null and ct.status='pending_signature'
        and ct.signed_version is null and ct.signature_snapshot_sha256 is null and ct.signature_snapshot='{}'::jsonb
        and waiting.contract_fingerprint=gridex_ediel_readiness.contract_fingerprint_v1(ct)
        and not (waiting.request ? 'customerMerged')
        and exists(select from public.customer_contract_signature_requests q where q.company_id=c
          and q.customer_id=u and q.customer_contract_id=k and q.used_at is null and q.revoked_at is null
          and q.id::text=waiting.request->>'signatureRequestId' and q.created_at>=signed_choice
          and q.metadata#>>'{accepted_switch_basis,requestedMethod}' in ('Z03','Z04')
          and q.metadata->'accepted_switch_basis'=gridex_contract_source_intake.bound_v1(
            ct,q.metadata#>>'{accepted_switch_basis,requestedMethod}')
          and q.metadata#>'{accepted_order,payment_obligation,accepted}'='true'::jsonb))
        is true then return 'waiting'; end if;
    return null;
  end if;
  if ct.signed_at is not null then
    if (approved and ct.signed_at>=signed_choice
      and exists(select from public.customer_contract_signature_requests q
        where q.company_id=c and q.customer_id=u and q.customer_contract_id=k and q.created_at>=signed_choice
          and q.id::text=ct.signature_snapshot->>'signature_request_id' and q.used_at=ct.signed_at)
      and gridex_first_z03.version_signature_v1(c,b,u,k,expected) is not null)
      is true then return 'signed'; end if;
    return null;
  end if;
  if (ct.status in ('draft','pending_signature','signature_failed') and ct.signed_version is null
      and ct.signature_snapshot_sha256 is null and ct.signature_snapshot='{}'::jsonb) is not true
     or exists(select from gridex_first_z03.first_messages m where m.binding_id=b)
     or exists(select from gridex_first_z03.receipts r where r.binding_id=b)
     or exists(select from public.customer_contract_signature_requests q where q.company_id=c
          and q.customer_contract_id=k and (q.customer_id is distinct from u or q.used_at is not null
            or q.metadata ? 'accepted_order' or q.metadata ? 'accepted_switch_basis'
            or (q.revoked_at is null and (not approved or q.created_at<signed_choice))))
     then return null; end if;
  if approved then return 'selected'; end if;
  if auth.uid()=owner_id and auth.role()='authenticated' and public.gridex_is_current_session_allowed()
     and not exists(select from public.ediel_messages m where m.company_id=c and m.environment='production'
       and m.direction='outbound' and m.message_family='PRODAT' and m.message_code='Z03')
     then return 'review'; end if;
  return null;
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;
revoke all on function gridex_first_z03.version_stage_v1(uuid,uuid,uuid,uuid,bytea) from public,anon,authenticated,service_role;
commit;
