-- Disposable snapshot1062 only. No transport, claim, worker, approvals or persistent writes.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='800ms';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL search_path=pg_catalog;
-- Optional. In snapshot1062's single isolated transaction, before DO $fixture$ in poa_app.sql.
-- Run only inside the coordinating isolated test. No recipient or route is approved.
DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-7dlhjrq4/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;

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

do $a$
declare i int; r text; f record;
begin
 i:=0;
 for f in select p.oid,p.prosecdef from pg_proc p where p.pronamespace='gridex_first_z03'::regnamespace and p.proname in ('version_basis_v1','version_signature_v1','version_stage_v1') loop
  i:=i+1;
  foreach r in array array['anon','authenticated','service_role'] loop
   if f.prosecdef or has_function_privilege(r,f.oid,'execute') then raise exception 'unexpected access';end if;
  end loop;
 end loop;
 if i<>3 then raise exception 'missing';end if;
end $a$;

set local search_path=pg_catalog;
set local check_function_bodies=on;
do $guard$
begin
 if exists (
   select from (values
    ('public.gridex_confirm_first_z03_v1(uuid,uuid,uuid,uuid,boolean)'::regprocedure,'d1dfd7bc7d2f381917a101a8abc42eb03d5c9100fc43864484639c5389ec0602'),
    ('gridex_first_z03.preference_v1(uuid)'::regprocedure,'def6c5d0afa5c6a31720d402e80e19fe6bd7595c7e8c2ab6f9bd2f16c3c7ca4a'),
    ('gridex_first_z03.allows_v1(public.customer_contracts,uuid)'::regprocedure,'e057b90594d4a1d6cae7e91f3d508d15fdc55103cc975876bb19cd4f3e91d4ea'),
    ('gridex_first_z03.current_owner_v1(uuid)'::regprocedure,'d72184de9572787c6e9798ed51367674f92e22f9423b7c55c860447e19e0ad8c'),
    ('gridex_first_z03.source_v1(public.customer_contracts,uuid)'::regprocedure,'580d238115a044b193f1bfa51155b8450baf3b532487a5cc852c6cce273dd79d'),
    ('gridex_first_z03.version_basis_v1(uuid,uuid,uuid,uuid)'::regprocedure,'995d69bc1aff01f264ae259e0a2396b33dc77cd92ee231b511016b02bc866afb'),
    ('gridex_first_z03.version_stage_v1(uuid,uuid,uuid,uuid,bytea)'::regprocedure,'8ab36814d076b81273746b43ce591f6fd4dd409d364b2f699eb8cadd0c973c12'),
    ('gridex_first_z03.version_signature_v1(uuid,uuid,uuid,uuid,bytea)'::regprocedure,'13c427a5571ac7feea0acb941a81f2d9a4be456a156968de5a31b2ba8aec2a07')
   ) expected(routine,body_sha256)
   left join pg_proc p on p.oid=expected.routine
   where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from expected.body_sha256
 ) then raise exception 'first_review_source_changed' using errcode='55000'; end if;
end $guard$;
-- No updates, invented backfill, sensitive payloads or additional retention keys.
alter table gridex_first_z03.decisions
 add column reviewed_version_hash bytea,
 add column reviewed_display_hash bytea,
 add constraint first_review_complete check (
   (reviewed_version_hash is null and reviewed_display_hash is null) or
   (reviewed_version_hash is not null and reviewed_display_hash is not null
     and octet_length(reviewed_version_hash)=32 and octet_length(reviewed_display_hash)=32)
 );

-- The preview returns only a short summary and an opaque token. The matching
-- version is internal to the insert trigger. Both calls re-read the owner's
-- real context. Do not bind a server action to a client-supplied selection.
create function gridex_first_z03.version_material_v1(c uuid,b uuid,u uuid,k uuid)
 returns table(summary jsonb,proof bytea,basis bytea,original bytea)
 language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
 actor uuid:=auth.uid();
 login_text text:=auth.jwt()->>'session_id';
 login_id uuid;
 ctx jsonb;
 release_id uuid;
 readiness uuid;
 previous_choices uuid;
 display jsonb;
 ct public.customer_contracts;
begin
 -- The general session guard deliberately supports older JWTs without
 -- session_id. A first-choice review specifically requires one verified login.
 if actor is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or login_text is null or login_text !~ '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$'
    or public.gridex_is_current_session_allowed() is not true then
   raise exception 'first_review_denied' using errcode='42501';
 end if;
 login_id:=login_text::uuid;
 perform 1 from gridex_first_z03.owner_bindings z
   join public.company_memberships m on m.id=z.membership_id and m.company_id=c and m.user_id=actor
   join public.ediel_production_state s on s.company_id=c
   join public.companies t on t.id=c
   where z.company_id=c and z.owner_user_id=actor and z.id=b
      and z.require_platform_owner and z.revoked_at is null
   for share of m,s,t nowait;
 if not found then raise exception 'first_review_denied' using errcode='42501';end if;
 select z.snapshot_id,z.readiness_id into strict release_id,readiness
   from gridex_first_z03.owner_bindings z
   where z.id=b and z.company_id=c and z.owner_user_id=actor
      and z.require_platform_owner and z.revoked_at is null for share nowait;
 if not exists(select from gridex_first_z03.current_owner_v1(c)
    where binding_id=b and actor_id=actor and not approved)
   then raise exception 'first_review_denied' using errcode='42501';end if;
 select r.* into strict ct from public.customer_contracts r
   join public.customers a on a.company_id=r.company_id and a.id=r.customer_id
   where r.id=k and r.company_id=c and r.customer_id=u
     and r.status in ('draft','pending_signature','signature_failed') and r.signed_at is null
   for share of r,a nowait;
 -- Lock the published data and documents, then the existing intake sources.
 perform 1 from public.contract_publication_versions v
   join public.contract_publications pub on pub.id=v.contract_publication_id
   join public.tenant_contract_assignments ta on ta.id=pub.assignment_id and ta.company_id=c
   join public.contract_product_versions product on product.id=v.contract_product_version_id
   join public.price_plan_versions plan on plan.id=v.price_plan_version_id and plan.company_id=c
   join public.legal_bundle_versions bundle on bundle.id=v.legal_bundle_version_id and bundle.company_id=c
   join public.contract_price_snapshots price on price.id=ct.contract_price_snapshot_id
     and price.company_id=c and price.customer_id=u and price.contract_id=k
   where v.id=ct.contract_publication_version_id
   for share of v,pub,ta,product,plan,bundle,price nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 perform 1 from public.legal_bundle_version_documents d
   where d.legal_bundle_version_id=ct.legal_bundle_version_id order by d.id for share nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 original:=gridex_first_z03.source_v1(ct,b);
 basis:=gridex_first_z03.version_basis_v1(c,b,u,k);
 if original is null or basis is null then raise exception 'first_review_unavailable';end if;
 -- Use short internal references. Keep contact details, identity fields and the full meter id private.
 select jsonb_build_object('company',t.name,'customer',right(a.customer_reference,8),
   'contract',right(r.customer_contract_reference,8),'facility',right(p.normalized_metering_point_id,4),
   'network',g.name,'edielId',g.ediel_id,'requestedStart',r.requested_start_date,
   'mode',r.requested_start_mode,'automatic',pr.enabled,
   'paused',not ((not t.outbound_frozen and not o.globally_frozen and
      not ('ediel'=any(t.outbound_frozen_channels)) and not ('ediel'=any(o.frozen_channels))
      and not ('*'=any(t.outbound_frozen_channels)) and not ('*'=any(o.frozen_channels))) is true)),
   pr.version
 into strict display,previous_choices
 from gridex_first_z03.preference_v1(c) pr
 join public.companies t on t.id=c
 join public.customers a on a.company_id=t.id and a.id=u
 join public.customer_contracts r on r.company_id=t.id and r.customer_id=a.id and r.id=k
 join public.metering_points p on p.company_id=t.id and p.customer_id=u and p.id=r.metering_point_id
 join public.grid_owners g on g.id=p.grid_owner_id and (g.company_id is null or g.company_id=t.id)
 join public.platform_outbound_state o on o.id is true
 where pr.binding_id=b and pr.actor_id=auth.uid() and not pr.approved
   and g.ediel_id not in ('91100','91999')
   and nullif(btrim(t.name),'') is not null and nullif(btrim(g.name),'') is not null
   and a.customer_reference ~ '^customer_[0-9a-f]{32}$'
   and r.customer_contract_reference ~ '^contract_[0-9a-f]{32}$'
   and not exists(select from public.customers other where other.company_id=c and other.id<>u
     and right(other.customer_reference,8)=right(a.customer_reference,8))
   and not exists(select from public.customer_contracts other where other.company_id=c and other.id<>k
     and right(other.customer_contract_reference,8)=right(r.customer_contract_reference,8))
   and not exists(select from public.ediel_messages m where m.company_id=c
     and m.environment='production' and m.direction='outbound' and m.message_family='PRODAT' and m.message_code='Z03')
   and not exists(select from gridex_first_z03.first_messages f where f.binding_id=b)
   and not exists(select from gridex_first_z03.receipts f where f.binding_id=b)
 for share of t,a,r,p,g,o nowait;
 if previous_choices is null or display is null then raise exception 'review_unavailable';end if;

 if gridex_first_z03.version_stage_v1(c,b,u,k,basis) is distinct from 'review' then
   raise exception 'first_review_changed';end if;
 -- Lock the current login after the business rows, as in the existing
 -- portal intake path. Fail closed if revocation is in progress. Do not rely
 -- on now() for expiry after waiting for a source lock.
 perform 1 from auth.users au
   join auth.sessions ss on ss.user_id=au.id and ss.id=login_id
   join public.user_profiles up on up.id=au.id
   where au.id=actor and au.deleted_at is null and au.is_anonymous is not true
     and au.email_confirmed_at is not null and (au.banned_until is null or au.banned_until<=clock_timestamp())
     and up.user_status='active' and up.must_change_password is false
     and (ss.not_after is null or ss.not_after>clock_timestamp())
   for share of au,ss,up nowait;
 if not found then raise exception 'first_review_session_required' using errcode='42501';end if;
 -- Calling the resolver with c proves the company is allowed. Only the server
 -- can independently compare the explicit cookie, the page, and the draft.
 ctx:=public.canonical_authenticated_tenant_context(c);
 if (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
        'user_id',actor,'selected_company_id',c,'access_invariant_ok',true)) is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.read') is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.write') is not true
    or not exists(select from gridex_first_z03.current_owner_v1(c) co
       where co.binding_id=b and co.actor_id=actor and not co.approved)
    or auth.uid() is distinct from actor or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or auth.jwt()->>'session_id' is distinct from login_text
    or public.gridex_is_current_session_allowed() is not true
    or not exists(select from auth.sessions ss where ss.id=login_id and ss.user_id=actor
         and (ss.not_after is null or ss.not_after>clock_timestamp())) then
   raise exception 'first_review_session_required' using errcode='42501';
 end if;
 summary:=display;
 proof:=sha256(convert_to(jsonb_build_array('gridex/first-z03/display/3',
    c,b,u,k,actor,login_id,release_id,readiness,previous_choices,encode(original,'hex'),encode(basis,'hex'),display)::text,'UTF8'));
 return next;
exception when no_data_found or too_many_rows then raise exception 'first_review_unavailable';
end $$;
revoke all on function gridex_first_z03.version_material_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function gridex_first_z03.version_preview_v1(c uuid,b uuid,u uuid,k uuid)
 returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select jsonb_build_object('summary',x.summary,'proof',encode(x.proof,'hex'))
 from gridex_first_z03.version_material_v1(c,b,u,k) x
$$;
revoke all on function gridex_first_z03.version_preview_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- The only assignment of reviewed_version_hash is here, before the one insert.
-- Direct 79288 calls never carry a displayed token. Tenant-only bindings retain
-- their existing policy and cannot be relabelled as strict reviewed decisions.
create function gridex_first_z03.bind_review_v1() returns trigger
 language plpgsql security invoker set search_path=pg_catalog as $$
declare
 strict_owner boolean;
 packet record;
begin
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=new.binding_id and z.company_id=new.company_id and z.owner_user_id=new.actor_user_id
     and z.revoked_at is null for share nowait;
 if strict_owner is false and new.reviewed_version_hash is null and new.reviewed_display_hash is null then
   return new;
 end if;
 if strict_owner is not true or new.reviewed_version_hash is not null
    or octet_length(new.reviewed_display_hash) is distinct from 32
    or new.actor_user_id is distinct from auth.uid() then
   raise exception 'first_review_required' using errcode='42501'; end if;
 select * into strict packet from gridex_first_z03.version_material_v1(
   new.company_id,new.binding_id,new.customer_id,new.contract_id);
 if packet.proof is null or packet.proof is distinct from new.reviewed_display_hash
    or packet.basis is null or new.source_hash is distinct from packet.original
    or packet.summary->'paused' is distinct from 'false'::jsonb then
   raise exception 'first_review_changed_or_paused' using errcode='42501';end if;
 new.reviewed_version_hash:=packet.basis;
 return new;
end $$;
revoke all on function gridex_first_z03.bind_review_v1() from public,anon,authenticated,service_role;
create trigger first_z03_bind_review before insert on gridex_first_z03.decisions
 for each row execute function gridex_first_z03.bind_review_v1();

-- Keep all original authorization, order of locks and source checks from 79288.
-- Only this private path supplies the original, previously viewed display token.
create function gridex_first_z03.accept_version_v1(p_company_id uuid,p_binding_id uuid,p_customer_id uuid,p_contract_id uuid,p_seen text,p_confirm boolean)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); r public.customer_contracts; fingerprint bytea;
begin
  if p_seen is null or p_seen !~ '^[0-9a-f]{64}$' or p_confirm is not true or actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true then
    raise exception 'first_z03_confirmation_required' using errcode='42501';
  end if;
  perform 1 from gridex_first_z03.owner_bindings b
    join public.company_memberships m on m.id=b.membership_id
    join public.ediel_production_state s on s.company_id=b.company_id
    join public.companies c on c.id=b.company_id
    where b.company_id=p_company_id and b.owner_user_id=actor and b.id=p_binding_id and b.revoked_at is null
    and b.require_platform_owner for share of m,s,c nowait;
  if not found then raise exception 'first_z03_access_denied' using errcode='42501'; end if;
  perform 1 from gridex_first_z03.owner_bindings b where b.id=p_binding_id and b.revoked_at is null
    and b.require_platform_owner and b.company_id=p_company_id and b.owner_user_id=actor for update nowait;
  if not found or not exists (select from gridex_first_z03.current_owner_v1(p_company_id)
       where binding_id=p_binding_id and actor_id=actor and not approved) then
    raise exception 'first_z03_access_denied' using errcode='42501';
  end if;
  select x.* into r from public.customer_contracts x join public.customers u on u.company_id=x.company_id and u.id=x.customer_id
    where x.company_id=p_company_id and x.customer_id=p_customer_id and x.id=p_contract_id
      and x.status in ('draft','pending_signature','signature_failed') and x.signed_at is null for share of x,u nowait;
  if not found then raise exception 'first_z03_unsigned_contract_required'; end if;
  fingerprint:=gridex_first_z03.source_v1(r,p_binding_id);
  if fingerprint is null then raise exception 'first_z03_unsigned_contract_required'; end if;
  insert into gridex_first_z03.decisions(binding_id,company_id,actor_user_id,customer_id,contract_id,source_hash,decision,reviewed_display_hash)
    values(p_binding_id,p_company_id,actor,p_customer_id,p_contract_id,fingerprint,'first_production_prodat_z03',decode(p_seen,'hex'));
  if not found then raise exception 'first_review_not_stored'; end if;
  return true;
end $$;
revoke all on function gridex_first_z03.accept_version_v1(uuid,uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;


-- Only consulted for the original pair before receipt. A strict decision
-- predating this proof has no safe backfill. Do not select a replacement.
create function gridex_first_z03.selected_version_v1(
 r public.customer_contracts,d gridex_first_z03.decisions
) returns boolean language plpgsql security invoker
 set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare strict_owner boolean; ct public.customer_contracts;
begin
 if row(r.company_id,r.customer_id,r.id) is distinct from row(d.company_id,d.customer_id,d.contract_id)
   then return false;end if;
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=d.binding_id and z.company_id=d.company_id and z.owner_user_id=d.actor_user_id
     and z.revoked_at is null;
 if strict_owner is false then
   return d.reviewed_version_hash is null and d.reviewed_display_hash is null;
 end if;
 if strict_owner is not true or octet_length(d.reviewed_version_hash) is distinct from 32
    or octet_length(d.reviewed_display_hash) is distinct from 32 then return false;end if;
 -- A BEFORE contract trigger receives NEW but still reads the stored draft.
 -- Require stable facts on both sides, including the original snapshot digest.
 -- Never ask for used_at in this trigger: it is written later in the finalizer.
 select x.* into strict ct from public.customer_contracts x
   where x.id=d.contract_id and x.company_id=d.company_id and x.customer_id=d.customer_id;
 if r.ended_at is not null or r.withdrawal_requested_at is not null
   or row(r.terms_version,r.contract_version,r.start_date_source,r.requested_start_mode,
          r.calculated_earliest_start_date,r.expected_start_at,r.metering_point_id,
          r.tenant_legal_party_snapshot,r.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(r))
      is distinct from
      row(ct.terms_version,ct.contract_version,ct.start_date_source,ct.requested_start_mode,
          ct.calculated_earliest_start_date,ct.expected_start_at,ct.metering_point_id,
          ct.tenant_legal_party_snapshot,ct.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(ct))
   or (r.tenant_communication_snapshot_sha256=
         encode(sha256(convert_to(r.tenant_communication_snapshot::text,'UTF8')),'hex')
       and (r.tenant_communication_snapshot->>'locked_at')::timestamptz=coalesce(r.signed_at,r.created_at)
       and (case when r.signed_at is null then r.tenant_communication_snapshot_sha256
                 else r.signature_snapshot->>'tenant_communication_snapshot_sha256' end)=
           (case when ct.signed_at is null then ct.tenant_communication_snapshot_sha256
                 else ct.signature_snapshot->>'tenant_communication_snapshot_sha256' end))
      is not true then return false;end if;
 return gridex_first_z03.version_basis_v1(d.company_id,d.binding_id,d.customer_id,d.contract_id)
    is not distinct from d.reviewed_version_hash;
exception when no_data_found or too_many_rows or data_exception then return false;
end $$;
revoke all on function gridex_first_z03.selected_version_v1(public.customer_contracts,gridex_first_z03.decisions) from public,anon,authenticated,service_role;

-- Scope the additional lookup with CASE, independently of planner predicate
-- order. Leave the existing post-receipt predicate byte-for-byte unchanged.
create or replace function gridex_first_z03.allows_v1(r public.customer_contracts, mid uuid)
returns boolean language sql security definer set search_path=pg_catalog as $$
  select exists (
    select from gridex_first_z03.current_owner_v1(r.company_id) b
    join gridex_first_z03.decisions d on d.binding_id=b.binding_id and d.company_id=r.company_id
    left join gridex_first_z03.first_messages k on k.binding_id=d.binding_id
    left join gridex_first_z03.receipts ok on ok.binding_id=d.binding_id
    where b.approved and (
      (ok.binding_id is not null and d.contract_id<>r.id)
      or (ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
        and (r.signed_at is null or r.signed_at>=d.decided_at)
        and (k.message_id is null or mid is null or k.message_id=mid)
        and d.source_hash=gridex_first_z03.source_v1(r,b.binding_id)
        and case when ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
          then gridex_first_z03.selected_version_v1(r,d) else false end)
    )
  )
$$;

do $checks$
declare co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 n int;
begin
 select count(*) into n from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_preview_v1','version_material_v1','bind_review_v1','accept_version_v1','selected_version_v1')
 and not exists(select from (values('anon'),('authenticated'),('service_role')) a(r) where has_function_privilege(a.r,pg_proc.oid,'execute'));
 if n<>5 then raise exception 'unexpected access %',n;end if;
 begin
  perform gridex_first_z03.version_preview_v1(co,b,u,k);
  raise exception 'unexpected preview';
 exception when insufficient_privilege then null;
 end;
 begin
  perform gridex_first_z03.accept_version_v1(co,b,u,k,repeat('0',64),true);
  raise exception 'unexpected version';
 exception when insufficient_privilege then null;
 end;
 if exists(select from gridex_first_z03.decisions) then raise exception 'unexpected decision';end if;
 raise notice 'PASS 5 private functions and two rejected reads, no decision';
end $checks$;
DO $enrich1067$
DECLARE
 co CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 cu CONSTANT uuid:='10610000-0000-4000-8000-000000000002';
 si CONSTANT uuid:='10610000-0000-4000-8000-000000000004';
 mp CONSTANT uuid:='10610000-0000-4000-8000-000000000005';
 ct CONSTANT uuid:='10610000-0000-4000-8000-000000000007';
 ow CONSTANT uuid:='10670000-0000-4000-8000-000000000001';
 old_es CONSTANT uuid:='10670000-0000-4000-8000-000000000002';
 own_es CONSTANT uuid:='10670000-0000-4000-8000-000000000003';
 contract_row public.customer_contracts%ROWTYPE;
 before_source jsonb;
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17 OR current_database()<>'snapshot1062'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR inet_client_addr() IS NOT NULL
    OR current_setting('session_replication_role')<>'origin' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'enrich1067_not_isolated_seed'; END IF;
 PERFORM FROM public.companies WHERE id=co AND slug='provbolag-1061' AND name='Provbolag 1061'
    AND operating_environment='test' AND is_active AND status='active' AND lifecycle_status='active'
    AND outbound_frozen AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
    AND NOT live_ediel_enabled AND NOT ediel_production_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_scope'; END IF;
 PERFORM FROM public.customers WHERE id=cu AND company_id=co AND source='seed1061' AND customer_type='private'
    AND is_test_data AND status='active' AND archived_at IS NULL AND anonymized_at IS NULL
    AND merged_into_customer_id IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_customer'; END IF;
 SELECT * INTO STRICT contract_row FROM public.customer_contracts WHERE id=ct AND company_id=co AND customer_id=cu
    AND site_id=si AND customer_site_id=si AND metering_point_id=mp AND signed_at IS NULL
    AND status='pending_signature' AND start_date_source='internal_offer_switch' FOR SHARE;
 before_source:=gridex_contract_source_intake.bound_v1(contract_row,NULL::text);
 IF (before_source ?& ARRAY['identity','name','point','network','address','date'] AND NOT before_source ? 'gap') IS NOT TRUE
    OR EXISTS(SELECT FROM public.customer_contracts WHERE company_id=co AND id<>ct)
    OR EXISTS(SELECT FROM public.grid_owners WHERE company_id=co OR id=ow OR ediel_id='99061' OR owner_code='QXZ1067')
    OR EXISTS(SELECT FROM public.electricity_suppliers WHERE company_id=co OR id IN (old_es,own_es))
 THEN RAISE EXCEPTION 'enrich1067_seed_changed'; END IF;
 INSERT INTO public.grid_owners(id,company_id,name,owner_code,ediel_id,environment,source)
 VALUES(ow,co,'Provnät 1067','QXZ1067','99061','test','enrich1067');
 INSERT INTO public.electricity_suppliers(id,company_id,name,is_active,is_own_supplier)
 VALUES(old_es,co,'Tidigare provleverantör 1067',true,false),(own_es,co,'Provbolag 1061',true,true);
 -- The point is the authoritative input here. Do not assign canonical site geography or infer it from a postal address.
 UPDATE public.metering_points SET grid_owner_id=ow, grid_owner_name='Provnät 1067'
 WHERE id=mp AND company_id=co AND customer_id=cu AND site_id=si AND customer_site_id=si
   AND meter_point_id='000000000000001061' AND status='active' AND is_test_data
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND grid_owner_name IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_meter_changed'; END IF;
 -- Trigger gridex_normalize_customer_site_current_supplier_unknown_v1 converts true to false when the name is present.
 UPDATE public.customer_sites SET current_supplier_id=old_es,current_supplier_name='Tidigare provleverantör 1067'
 WHERE id=si AND company_id=co AND customer_id=cu AND is_test_data AND facility_id='000000000000001061'
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND selected_grid_owner_id IS NULL AND current_supplier_unknown IS TRUE
   AND current_supplier_name IS NULL AND current_supplier_id IS NULL AND current_supplier_org_number IS NULL
   AND current_supplier_ediel_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_site_changed'; END IF;
 IF NOT EXISTS (
   SELECT FROM public.customer_sites s
   JOIN public.metering_points m ON (m.company_id,m.customer_id,m.site_id)=(s.company_id,s.customer_id,s.id)
   JOIN public.grid_owners o ON o.id=coalesce(m.grid_owner_id,s.grid_owner_id) AND o.company_id=s.company_id
   JOIN public.electricity_suppliers a ON a.id=s.current_supplier_id AND a.company_id=s.company_id
   JOIN public.electricity_suppliers b ON b.company_id=s.company_id AND b.is_own_supplier AND b.is_active
   WHERE s.company_id=co AND s.customer_id=cu AND s.id=si AND m.id=mp AND o.id=ow AND o.environment='test'
     AND o.ediel_id=m.grid_owner_ediel_id AND o.ediel_id=s.grid_owner_ediel_id AND o.is_active
     AND NOT o.verified_for_customer_flow AND NOT o.supplier_switch_ready
     AND NOT s.current_supplier_unknown AND s.current_supplier_name=a.name AND a.id=old_es AND a.is_active
     AND NOT a.is_own_supplier AND b.id=own_es AND b.name='Provbolag 1061')
   OR gridex_contract_source_intake.bound_v1(contract_row,NULL::text) IS DISTINCT FROM before_source
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.supplier_switch_requests)
   OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.outbound_requests)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'enrich1067_unsafe_result'; END IF;
END $enrich1067$;

DO $secondpoint$
DECLARE
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 s uuid:='10820000-0000-4000-8000-000000000004';p uuid:='10820000-0000-4000-8000-000000000005';
 ow uuid:='10670000-0000-4000-8000-000000000001';facility text:='000000000000001082';
BEGIN
 IF NOT EXISTS(select from public.companies where id=co and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
 OR EXISTS(select from gridex_first_z03.owner_bindings)
 THEN RAISE EXCEPTION 'fixture_not_isolated';END IF;
 INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,facility_id,price_area_code,grid_area_code,grid_owner_ediel_id,is_test_data,protected_identity)
 VALUES(s,co,u,'Extra fiktiv provanläggning 1082',facility,'SE3','QXZ','99061',true,false);
 INSERT INTO public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,
   ediel_metering_point_id,price_area,price_area_code,grid_area_code,grid_owner_ediel_id,status,is_test_data,grid_owner_id,grid_owner_name,product_direction)
 VALUES(p,co,u,s,s,facility,facility,facility,'SE3','SE3','QXZ','99061','active',false,ow,'Provnät 1067','consumption');
END $secondpoint$;
-- Observer on one frozen synthetic contract only. Never return different data.
create function pg_temp.observe_contract() returns trigger language plpgsql set search_path=pg_catalog as $probe$
declare d gridex_first_z03.decisions; t public.customer_contracts;
begin
 if new.id<>'10640000-0000-4000-8000-000000000007' or old.signed_at is not null or new.signed_at is null then return new;end if;
 if not exists(select from public.companies where id=new.company_id and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
  or exists(select from gridex_first_z03.decisions) then raise exception 'not an isolated fixture';end if;
 d.company_id:=old.company_id;d.customer_id:=old.customer_id;d.contract_id:=old.id;
 d.binding_id:='10610000-0000-4000-8000-000000000099';d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex'); d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(old,d) is not true then raise exception 'initial mismatch';end if;
 if gridex_first_z03.selected_version_v1(new,d) is not true then raise exception 'signature mismatch';end if;
 t:=new; t.terms_version:='changed';if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'terms';end if;
 t:=new; t.customer_id:=old.company_id;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'customer';end if;
 t:=new; t.expected_start_at:=new.starts_at+1;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'start';end if;
 t:=new; t.tenant_communication_snapshot_sha256:=repeat('1',64);if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'snapshot';end if;
 d.reviewed_version_hash:=null; if gridex_first_z03.selected_version_v1(new,d) is not false then raise exception 'legacy';end if;
 perform set_config('draft1081.observed','ok',true);
 raise notice 'PASS before trigger compares real OLD and NEW, rejects five changes and stores no decision';
 return new;
end $probe$;
create trigger first_z03_before_contract_proof before update on public.customer_contracts for each row execute function pg_temp.observe_contract();
DO $fixture$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 site constant uuid:='10820000-0000-4000-8000-000000000004';
 point constant uuid:='10820000-0000-4000-8000-000000000005';
 offer constant uuid:='10640000-0000-4000-8000-000000000006';
 ct constant uuid:='10640000-0000-4000-8000-000000000007';
 req constant uuid:='10640000-0000-4000-8000-000000000008';
 prod constant uuid:='10640000-0000-4000-8000-000000000010';
 pv constant uuid:='10640000-0000-4000-8000-000000000011';
 plan_id constant uuid:='10640000-0000-4000-8000-000000000012';
 ppv constant uuid:='10640000-0000-4000-8000-000000000013';
 lb constant uuid:='10640000-0000-4000-8000-000000000014';
 ta constant uuid:='10640000-0000-4000-8000-000000000015';
 pub_id constant uuid:='10640000-0000-4000-8000-000000000016';
 cpv constant uuid:='10640000-0000-4000-8000-000000000017';
 snap constant uuid:='10640000-0000-4000-8000-000000000018';
 addr constant text:='testkund@seed1061.invalid';
 facility constant text:='000000000000001082';
 activation constant date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date + 90;
 proof constant text:=encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex');
 pricing constant jsonb:=jsonb_build_object(
   'snapshot_schema','gridex_contract_pricing_v6_selection','schema_version','gridex_contract_pricing_v6_selection',
   'contract_type','variable_monthly','energy_direction','consumption','pricing_model','spot',
   'price_area','SE3','vat_rate',0.25,'base_price_components_snapshot',
   jsonb_build_array(jsonb_build_object('source_type','spot','label','Provpris','weight_percent',100,'price_area','SE3')),
   'price_components_snapshot','[]'::jsonb,'price_option_reference','test-1064',
   'invoice_delivery_method','email','selected_component_references','[]'::jsonb,'invoice_fee_sek',0);
 doc jsonb; publication jsonb; modules text[]; cid text; stored public.customer_contracts; sources jsonb;

 original_ct constant uuid:='10610000-0000-4000-8000-000000000007';
 original_req constant uuid:='10610000-0000-4000-8000-000000000008';
 profile jsonb; profile_hash text; docs jsonb; bundle_hash text;
 receipt jsonb; ans jsonb; terms jsonb; result jsonb; poa uuid; job uuid;
BEGIN
 IF current_setting('server_version_num')::integer/10000 <> 17 OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('session_replication_role')<>'origin'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_database()<>'snapshot1062' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR NOT EXISTS(SELECT FROM public.companies WHERE id=co AND operating_environment='test' AND outbound_frozen
       AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
       AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
    OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR NOT EXISTS(SELECT FROM public.customers WHERE id=cu AND source='seed1061' AND company_id=co AND customer_type='private')
    OR NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=original_req
      AND customer_id=cu AND customer_contract_id=original_ct AND used_at IS NULL AND token_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')
      AND revoked_at IS NULL AND NOT metadata ? 'accepted_order')
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND company_id=co AND customer_id=cu
       AND start_date_source='internal_offer_switch' AND signed_at IS NULL AND status='pending_signature')
    OR gridex_ediel_readiness.new_business_gate_enabled_v1()
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54')
 THEN RAISE EXCEPTION 'queue1064_wrong_snapshot_or_unfrozen'; END IF;

 IF EXISTS(SELECT FROM public.customer_contracts WHERE id=ct)
   OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=req OR token_hash=proof)
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'queue1064_fixture_already_used'; END IF;
 -- Separate synthetic offer and unsigned request. The earlier customer's contract remains untouched.
 INSERT INTO public.price_plans(id,company_id,name,plan_code) VALUES(plan_id,co,'Provpris','plan-1064');
 INSERT INTO public.price_plan_versions(id,company_id,price_plan_id,version_number,content_sha256,snapshot_json,status,locked_at,published_at)
 VALUES(ppv,co,plan_id,1,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),pricing,'published',now(),now());
 INSERT INTO public.contract_products(id,company_id,product_code,name,product_category,status,energy_direction)
 VALUES(prod,co,'prod-1064','Provmånad','electricity','active','consumption');
 INSERT INTO public.contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,
   price_plan_id,price_plan_version_id,binding_months,notice_months,price_areas,automatic_renewal,power_of_attorney_required,
   commercial_snapshot,content_sha256,status,locked_at,approved_at,energy_direction)
 VALUES(pv,prod,1,'private','variable_monthly','spot',plan_id,ppv,0,1,ARRAY['SE3'],false,true,
   pricing,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'approved',now(),now(),'consumption')
 RETURNING required_legal_modules INTO modules;
 IF NOT ('withdrawal_right'=ANY(modules)) OR cardinality(modules)<1 THEN RAISE EXCEPTION 'seed1064_missing_terms'; END IF;
 INSERT INTO public.contract_price_options(company_id,contract_product_version_id,price_plan_version_id,option_reference,
   option_code,customer_name,contract_type,binding_months,notice_months,auto_renew_enabled,status)
 VALUES(co,pv,ppv,'test-1064','test-1064','Provval','variable_monthly',0,1,false,'active');

 IF array_position(modules,'power_of_attorney') IS NULL THEN RAISE EXCEPTION 'queue1064_no_authority_module'; END IF;
 SELECT public.gridex_company_legal_profile_defaults(to_jsonb(c)) INTO STRICT profile FROM public.companies c WHERE c.id=co;
 profile_hash:=encode(sha256(convert_to(profile::text,'UTF8')),'hex');
 SELECT jsonb_agg(jsonb_build_object(
   'module_key',k,'title',title,'rendered_body',body,'origin','legacy_tenant_document',
   'legal_template_version_id',NULL,'tenant_legal_override_id',NULL,'template_version','villkor-7',
   'tenant_customized',false,'unresolved_variables','[]'::jsonb,
   'rendered_sha256',encode(sha256(convert_to(title||E'\n'||body,'UTF8')),'hex'),'sort_order',i*10) ORDER BY i)
 INTO docs FROM (
    SELECT k,i,'Provdokument '||k AS title,
      CASE WHEN k='power_of_attorney' THEN 'Endast syntetiskt prov. Fullmakt för leverantörsbyte och inhämtning av anläggningsuppgifter på provanläggningen.'
       ELSE 'Provtext '||k END AS body
    FROM unnest(modules) WITH ORDINALITY AS u(k,i)) q;
 bundle_hash:=encode(sha256(convert_to(jsonb_build_object('schema','gridex_legal_bundle_v5','company_id',co,
   'contract_product_version_id',pv,'profile_sha256',profile_hash,'required_modules',modules,'documents',docs)::text,'UTF8')),'hex');
 doc:=jsonb_build_object('schema','gridex_legal_bundle_v5','required_modules',modules,'tenant_legal_profile',profile,
   'tenant_legal_profile_sha256',profile_hash,'documents',docs);
 INSERT INTO public.legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,
   rendered_snapshot,content_sha256,status,published_at,locked_at,tenant_legal_profile_snapshot,tenant_legal_profile_sha256)
 VALUES(lb,co,pv,7,'ops_standard',doc,bundle_hash,'published',now(),now(),profile,profile_hash);
 INSERT INTO public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,template_version,
   rendered_body,content_sha256,sort_order,origin)
 SELECT lb,x->>'module_key',x->>'title',x->>'template_version',x->>'rendered_body',x->>'rendered_sha256',
   (x->>'sort_order')::int,x->>'origin' FROM jsonb_array_elements(docs) x;
 INSERT INTO public.tenant_contract_assignments(id,company_id,contract_product_version_id,status,internal_sales_allowed)
 VALUES(ta,co,pv,'active',true);
 INSERT INTO public.tenant_contract_channels(assignment_id,channel,status) VALUES(ta,'internal','active');
 INSERT INTO public.contract_publications(id,assignment_id,channel,status) VALUES(pub_id,ta,'internal','published');
 publication:=jsonb_build_object('source_contract_offer_id',offer,'commercial_snapshot',pricing,'legal_snapshot',doc);
 INSERT INTO public.contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,customer_type,channel,publication_snapshot,offer_reference,
   content_sha256,status,published_at,locked_at,energy_direction)
 VALUES(cpv,pub_id,1,pv,plan_id,ppv,lb,'private','internal',publication,'test-offer-1064',
   encode(sha256(convert_to(publication::text,'UTF8')),'hex'),'published',now(),now(),'consumption');
 INSERT INTO public.contract_offers(id,company_id,name,slug,offer_version,status,lifecycle_status,is_active,
   contract_product_id,contract_product_version_id,price_plan_id,price_plan_version_id,legal_bundle_version_id,
   customer_type,contract_type,energy_direction,commercial_snapshot,terms_version,power_of_attorney_required,
   power_of_attorney_mode,vat_rate,invoice_fee_sek,monthly_fee_sek,default_binding_months,default_notice_months,automatic_renewal)
 VALUES(offer,co,'Provavtal','prov-1064','v1','active','published',true,prod,pv,plan_id,ppv,lb,'private','variable_monthly',
   'consumption',pricing,'terms-7',true,'always_required',0.25,0,0,0,1,false);
 INSERT INTO public.customer_contracts(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
   contract_offer_id,contract_product_id,contract_product_version_id,contract_publication_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,source_type,status,contract_name,contract_type,
   energy_direction,offer_reference,commercial_snapshot,price_snapshot,monthly_fee_sek,invoice_fee_sek,binding_months,
   notice_months,optional_fee_lines,agreement_channel,starts_at,expected_start_at,requested_start_date,requested_start_mode,
   calculated_earliest_start_date,start_date_source,contract_version,terms_version,auto_renew_enabled,metadata)
 VALUES(ct,co,cu,site,site,point,offer,prod,pv,cpv,plan_id,ppv,lb,'catalog','pending_signature','Provavtal','variable_monthly',
   'consumption','test-offer-1064',pricing,pricing,0,0,0,1,'[]','internal',activation,activation,activation,'specific_date',
   NULL,'internal_offer_switch','v1','terms-7',false,'{"source_of_truth":"contract_price_options","price_option_reference":"test-1064"}');
 INSERT INTO public.contract_price_snapshots(id,company_id,contract_id,customer_id,source,price_plan_version_id,
   pricing_model,base_price_components_snapshot,price_components_snapshot,snapshot_json,valid_from,
   snapshot_schema_version,price_option_reference,invoice_delivery_method,snapshot_hash,snapshot_quality)
 VALUES(snap,co,ct,cu,'internal_customer_contract_selection',ppv,'spot',pricing->'base_price_components_snapshot','[]',
   pricing,activation,'gridex_contract_pricing_v6_selection','test-1064','email',
   encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'canonical');
 UPDATE public.customer_contracts SET contract_price_snapshot_id=snap WHERE id=ct AND company_id=co AND customer_id=cu RETURNING * INTO STRICT stored;
 sources:=gridex_contract_source_intake.bound_v1(stored,NULL::text);
 IF (sources ?& ARRAY['identity','name','point','network','address','date'] AND NOT (sources ? 'gap')
     AND stored.starts_at=activation AND stored.signed_at IS NULL AND stored.terms_version='terms-7'
     AND stored.contract_version='v1' AND stored.start_date_source='internal_offer_switch'
     AND EXISTS(SELECT FROM public.contract_price_snapshots p WHERE p.id=snap AND p.contract_id=ct AND p.company_id=co
          AND p.snapshot_hash=encode(sha256(convert_to(p.snapshot_json::text,'UTF8')),'hex'))
     AND EXISTS(SELECT FROM public.companies c WHERE c.id=co AND c.status='active' AND c.lifecycle_status='active'
          AND c.operating_environment='test' AND c.live_ediel_enabled IS FALSE AND c.outbound_frozen)
 ) IS NOT TRUE THEN RAISE EXCEPTION 'seed1061_scope_incomplete %',sources->>'gap'; END IF;
 INSERT INTO public.customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,
   recipient_email,channel,expires_at)
 VALUES(req,co,cu,ct,proof,addr,'internal',clock_timestamp()+interval '1 day');

 insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
 values('10610000-0000-4000-8000-000000000099',co,gen_random_uuid(),'10970000-0000-4000-8000-000000000003',now(),now(),gen_random_uuid(),gen_random_uuid());
 if exists(select from gridex_first_z03.current_owner_v1(co)) then raise exception 'unexpected live owner';end if;
 perform set_config('draft1081.prior',coalesce(encode(gridex_first_z03.version_basis_v1(co,'10610000-0000-4000-8000-000000000099',cu,ct),'hex'),''),true);
 receipt:=public.gridex_get_customer_contract_signature_receipt_v1(proof);
 ans:=jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',receipt#>>'{order_terms,payment_obligation,version}'),
   'switch_review',jsonb_build_object('review',receipt#>>'{switch_start,review}','early_version',NULL));
 terms:=receipt#>'{order_terms,production_receipt_terms}';
 IF terms IS NOT NULL THEN
   ans:=ans||jsonb_build_object('production_receipt_terms',jsonb_build_object('id',terms->>'id','sha256',terms->>'sha256','accepted',false));
 END IF;

 result:=public.gridex_finalize_customer_contract_signature_v4(proof,encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),
     'queue1064-poa','192.0.2.61',true,ARRAY['supplier_switch','facility_information_lookup'],'ops_online_poa_v1','Z03',ans);
 poa:=(result->>'power_of_attorney_id')::uuid;
 IF result->'already_signed' IS DISTINCT FROM 'false'::jsonb OR poa IS NULL THEN RAISE EXCEPTION 'queue1064_expected_new_poa'; END IF;
 SELECT j.id INTO STRICT job FROM public.customer_operation_jobs j WHERE j.company_id=co AND j.customer_id=cu
    AND j.payload->>'online_poa_id'=poa::text AND j.payload->>'signature_request_id'=req::text
    AND j.job_type='start_supplier_switch' AND j.idempotency_key='contract-signed:'||ct::text
    AND j.review_reason_code='poa_archive_pending' AND j.status='blocked' AND j.attempts=0;
 IF NOT EXISTS(SELECT FROM public.powers_of_attorney p JOIN public.customer_contracts c ON c.id=p.customer_contract_id
     AND c.company_id=p.company_id AND c.customer_id=p.customer_id
     JOIN public.legal_bundle_version_documents d ON d.id=p.legal_bundle_version_document_id AND d.legal_bundle_version_id=lb
     WHERE p.id=poa AND p.status='signed' AND c.id=ct AND c.company_id=co AND c.customer_id=cu AND c.status='signed'
       AND p.accepted_at=c.signed_at AND p.signed_scope_snapshot='["supplier_switch","facility_information_lookup"]'::jsonb
       AND p.fullmakt_snapshot=c.signature_snapshot->'power_of_attorney_snapshot'
       AND p.evidence_payload->>'signature_request_id'=req::text
       AND p.evidence_payload->>'signature_snapshot_sha256'=c.signature_snapshot_sha256
       AND p.evidence_payload->>'legal_document_sha256'=d.content_sha256 AND d.module_key='power_of_attorney'
       AND p.document_id IS NULL AND p.revoked_at IS NULL AND p.expires_at>c.starts_at)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='supplier_switch' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='facility_information_lookup' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND status='pending_signature' AND signed_at IS NULL)
    OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=original_req AND used_at IS NOT NULL)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'queue1064_unbound_or_unexpected_output'; END IF;
 PERFORM set_config('queue1064.poa',poa::text,true);
 PERFORM set_config('queue1064.job',job::text,true);
END $fixture$;

do $check$
declare
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 h bytea; r public.customer_contracts; sig bytea;
begin
 select * into strict r from public.customer_contracts c where c.id=k and c.customer_id=u and c.company_id=co;
 h:=gridex_first_z03.version_basis_v1(co,b,u,k);
 sig:=gridex_first_z03.version_signature_v1(co,b,u,k,coalesce(h,sha256('wrong')));
 if gridex_first_z03.version_stage_v1(co,b,u,k,coalesce(h,sha256('wrong'))) is not null then raise exception 'unbound stage';end if;

 if current_setting('draft1081.observed',true) is distinct from 'ok' then raise exception 'missed trigger';end if;
 if h is null or octet_length(h)<>32 then raise exception 'missing basis';end if;
 if encode(h,'hex') is distinct from current_setting('draft1081.prior') then raise exception 'changed basis';end if;
 if sig is null or octet_length(sig)<>32 then raise exception 'missing signature';end if;
 if gridex_first_z03.version_signature_v1(co,b,u,k,sha256('wrong')) is not null or
    gridex_first_z03.version_signature_v1(co,b,co,k,h) is not null or gridex_first_z03.version_signature_v1(u,b,u,k,h) is not null then
  raise exception 'unexpected wrong person';end if;

 begin
  update public.customer_contracts set terms_version='terms-8' where id=k;
  if not found then raise exception 'NO TARGET terms';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED terms';
   else raise exception 'missing immutability for terms';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:terms_version' then raise; end if;raise notice 'STOP immutable terms';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in terms';end if;

 begin
  update public.customer_contracts set contract_version='v2' where id=k;
  if not found then raise exception 'NO TARGET contract';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED contract';
   else raise notice 'STOP contract';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in contract';end if;

 begin
  update public.customer_sites set grid_owner_ediel_id='99062' where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET owner';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED owner';
   else raise notice 'STOP owner';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in owner';end if;

 begin
  update public.customer_sites set grid_area_code='QXY' where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET area';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED area';
   else raise notice 'STOP area';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in area';end if;

 begin
  update public.customer_contract_signature_requests set metadata=metadata-'accepted_switch_basis' where customer_contract_id=k;
  if not found then raise exception 'NO TARGET request';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED request';
   else raise notice 'STOP request';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in request';end if;

 begin
  update public.customer_sites set protected_identity=true where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET protection';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED protection';
   else raise notice 'STOP protection';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in protection';end if;

 begin
  update public.customer_contracts set ends_at=starts_at+31 where id=k;
  if not found then raise exception 'NO TARGET expiry';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED expiry';
   else raise exception 'missing immutability for expiry';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:ends_at' then raise; end if;raise notice 'STOP immutable expiry';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in expiry';end if;

 begin
  update public.customer_contracts set price_plan_version_id=null where id=k;
  if not found then raise exception 'NO TARGET price';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED price';
   else raise exception 'missing immutability for price';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:price_plan_version_id' then raise; end if;raise notice 'STOP immutable price';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in price';end if;

 begin
  update public.customer_contract_signature_requests set revoked_at=now() where customer_contract_id=k;
  if not found then raise exception 'NO TARGET revoke';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED revoke';
   else raise notice 'STOP revoke';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in revoke';end if;

 begin
  update public.metering_points set is_test_data=true where id=r.metering_point_id;
  if not found then raise exception 'NO TARGET test';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED test';
   else raise notice 'STOP test';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in test';end if;

 begin
  update public.metering_points set product_direction='production' where id=r.metering_point_id;
  if not found then raise exception 'NO TARGET direction';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED direction';
   else raise notice 'STOP direction';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in direction';end if;

 begin
  update public.grid_owners set is_active=false where ediel_id='99061';
  if not found then raise exception 'NO TARGET network';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED network';
   else raise notice 'STOP network';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in network';end if;
 if exists(select from public.ediel_outbox) or exists(select from public.tenant_email_outbox) or exists(select from public.manual_email_outbox) or exists(select from gridex_first_z03.decisions) then raise exception 'unexpected effects';end if;

 declare d gridex_first_z03.decisions; t public.customer_contracts;
 begin
 d.company_id:=co;d.customer_id:=u;d.contract_id:=k;
 d.binding_id:=b;d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex');d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(r,d) is not true then raise exception 'post-sign mismatch';end if;
 if gridex_first_z03.allows_v1(r,null) is not false then raise exception 'unexpected access';end if;
 t:=r;t.customer_id:=co;
 if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'wrong customer';end if;
 d.reviewed_display_hash:=null;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'missing display';end if;
 d.reviewed_display_hash:=sha256('simulated view');
 d.reviewed_version_hash:=sha256('changed version');
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'wrong version';end if;
 d.reviewed_version_hash:=h;
 update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp() where id=b and company_id=co;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'revoked';end if;
 if exists(select from gridex_first_z03.decisions) then raise exception 'saved';end if;
 raise notice 'PASS reread after signature, wrong customer, missing display, wrong hash and revoked assignment held, no decision or dispatch';
 end;
 raise notice 'PASS stable version before and after signing, signed proof, other customer and tenant denied, no active owner or release';
end $check$;
rollback;select 1/((count(*)=0)::int) from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_basis_v1','version_signature_v1','version_stage_v1');
-- Disposable snapshot1062 only. No transport, claim, worker, approvals or persistent writes.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='800ms';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL search_path=pg_catalog;
-- Optional. In snapshot1062's single isolated transaction, before DO $fixture$ in poa_app.sql.
-- Run only inside the coordinating isolated test. No recipient or route is approved.
DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-7dlhjrq4/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;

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

do $a$
declare i int; r text; f record;
begin
 i:=0;
 for f in select p.oid,p.prosecdef from pg_proc p where p.pronamespace='gridex_first_z03'::regnamespace and p.proname in ('version_basis_v1','version_signature_v1','version_stage_v1') loop
  i:=i+1;
  foreach r in array array['anon','authenticated','service_role'] loop
   if f.prosecdef or has_function_privilege(r,f.oid,'execute') then raise exception 'unexpected access';end if;
  end loop;
 end loop;
 if i<>3 then raise exception 'missing';end if;
end $a$;

set local search_path=pg_catalog;
set local check_function_bodies=on;
do $guard$
begin
 if exists (
   select from (values
    ('public.gridex_confirm_first_z03_v1(uuid,uuid,uuid,uuid,boolean)'::regprocedure,'d1dfd7bc7d2f381917a101a8abc42eb03d5c9100fc43864484639c5389ec0602'),
    ('gridex_first_z03.preference_v1(uuid)'::regprocedure,'def6c5d0afa5c6a31720d402e80e19fe6bd7595c7e8c2ab6f9bd2f16c3c7ca4a'),
    ('gridex_first_z03.allows_v1(public.customer_contracts,uuid)'::regprocedure,'e057b90594d4a1d6cae7e91f3d508d15fdc55103cc975876bb19cd4f3e91d4ea'),
    ('gridex_first_z03.current_owner_v1(uuid)'::regprocedure,'d72184de9572787c6e9798ed51367674f92e22f9423b7c55c860447e19e0ad8c'),
    ('gridex_first_z03.source_v1(public.customer_contracts,uuid)'::regprocedure,'580d238115a044b193f1bfa51155b8450baf3b532487a5cc852c6cce273dd79d'),
    ('gridex_first_z03.version_basis_v1(uuid,uuid,uuid,uuid)'::regprocedure,'995d69bc1aff01f264ae259e0a2396b33dc77cd92ee231b511016b02bc866afb'),
    ('gridex_first_z03.version_stage_v1(uuid,uuid,uuid,uuid,bytea)'::regprocedure,'8ab36814d076b81273746b43ce591f6fd4dd409d364b2f699eb8cadd0c973c12'),
    ('gridex_first_z03.version_signature_v1(uuid,uuid,uuid,uuid,bytea)'::regprocedure,'13c427a5571ac7feea0acb941a81f2d9a4be456a156968de5a31b2ba8aec2a07')
   ) expected(routine,body_sha256)
   left join pg_proc p on p.oid=expected.routine
   where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from expected.body_sha256
 ) then raise exception 'first_review_source_changed' using errcode='55000'; end if;
end $guard$;
-- No updates, invented backfill, sensitive payloads or additional retention keys.
alter table gridex_first_z03.decisions
 add column reviewed_version_hash bytea,
 add column reviewed_display_hash bytea,
 add constraint first_review_complete check (
   (reviewed_version_hash is null and reviewed_display_hash is null) or
   (reviewed_version_hash is not null and reviewed_display_hash is not null
     and octet_length(reviewed_version_hash)=32 and octet_length(reviewed_display_hash)=32)
 );

-- The preview returns only a short summary and an opaque token. The matching
-- version is internal to the insert trigger. Both calls re-read the owner's
-- real context. Do not bind a server action to a client-supplied selection.
create function gridex_first_z03.version_material_v1(c uuid,b uuid,u uuid,k uuid)
 returns table(summary jsonb,proof bytea,basis bytea,original bytea)
 language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
 actor uuid:=auth.uid();
 login_text text:=auth.jwt()->>'session_id';
 login_id uuid;
 ctx jsonb;
 release_id uuid;
 readiness uuid;
 previous_choices uuid;
 display jsonb;
 ct public.customer_contracts;
begin
 -- The general session guard deliberately supports older JWTs without
 -- session_id. A first-choice review specifically requires one verified login.
 if actor is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or login_text is null or login_text !~ '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$'
    or public.gridex_is_current_session_allowed() is not true then
   raise exception 'first_review_denied' using errcode='42501';
 end if;
 login_id:=login_text::uuid;
 perform 1 from gridex_first_z03.owner_bindings z
   join public.company_memberships m on m.id=z.membership_id and m.company_id=c and m.user_id=actor
   join public.ediel_production_state s on s.company_id=c
   join public.companies t on t.id=c
   where z.company_id=c and z.owner_user_id=actor and z.id=b
      and z.require_platform_owner and z.revoked_at is null
   for share of m,s,t nowait;
 if not found then raise exception 'first_review_denied' using errcode='42501';end if;
 select z.snapshot_id,z.readiness_id into strict release_id,readiness
   from gridex_first_z03.owner_bindings z
   where z.id=b and z.company_id=c and z.owner_user_id=actor
      and z.require_platform_owner and z.revoked_at is null for share nowait;
 if not exists(select from gridex_first_z03.current_owner_v1(c)
    where binding_id=b and actor_id=actor and not approved)
   then raise exception 'first_review_denied' using errcode='42501';end if;
 select r.* into strict ct from public.customer_contracts r
   join public.customers a on a.company_id=r.company_id and a.id=r.customer_id
   where r.id=k and r.company_id=c and r.customer_id=u
     and r.status in ('draft','pending_signature','signature_failed') and r.signed_at is null
   for share of r,a nowait;
 -- Lock the published data and documents, then the existing intake sources.
 perform 1 from public.contract_publication_versions v
   join public.contract_publications pub on pub.id=v.contract_publication_id
   join public.tenant_contract_assignments ta on ta.id=pub.assignment_id and ta.company_id=c
   join public.contract_product_versions product on product.id=v.contract_product_version_id
   join public.price_plan_versions plan on plan.id=v.price_plan_version_id and plan.company_id=c
   join public.legal_bundle_versions bundle on bundle.id=v.legal_bundle_version_id and bundle.company_id=c
   join public.contract_price_snapshots price on price.id=ct.contract_price_snapshot_id
     and price.company_id=c and price.customer_id=u and price.contract_id=k
   where v.id=ct.contract_publication_version_id
   for share of v,pub,ta,product,plan,bundle,price nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 perform 1 from public.legal_bundle_version_documents d
   where d.legal_bundle_version_id=ct.legal_bundle_version_id order by d.id for share nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 original:=gridex_first_z03.source_v1(ct,b);
 basis:=gridex_first_z03.version_basis_v1(c,b,u,k);
 if original is null or basis is null then raise exception 'first_review_unavailable';end if;
 -- Use short internal references. Keep contact details, identity fields and the full meter id private.
 select jsonb_build_object('company',t.name,'customer',right(a.customer_reference,8),
   'contract',right(r.customer_contract_reference,8),'facility',right(p.normalized_metering_point_id,4),
   'network',g.name,'edielId',g.ediel_id,'requestedStart',r.requested_start_date,
   'mode',r.requested_start_mode,'automatic',pr.enabled,
   'paused',not ((not t.outbound_frozen and not o.globally_frozen and
      not ('ediel'=any(t.outbound_frozen_channels)) and not ('ediel'=any(o.frozen_channels))
      and not ('*'=any(t.outbound_frozen_channels)) and not ('*'=any(o.frozen_channels))) is true)),
   pr.version
 into strict display,previous_choices
 from gridex_first_z03.preference_v1(c) pr
 join public.companies t on t.id=c
 join public.customers a on a.company_id=t.id and a.id=u
 join public.customer_contracts r on r.company_id=t.id and r.customer_id=a.id and r.id=k
 join public.metering_points p on p.company_id=t.id and p.customer_id=u and p.id=r.metering_point_id
 join public.grid_owners g on g.id=p.grid_owner_id and (g.company_id is null or g.company_id=t.id)
 join public.platform_outbound_state o on o.id is true
 where pr.binding_id=b and pr.actor_id=auth.uid() and not pr.approved
   and g.ediel_id not in ('91100','91999')
   and nullif(btrim(t.name),'') is not null and nullif(btrim(g.name),'') is not null
   and a.customer_reference ~ '^customer_[0-9a-f]{32}$'
   and r.customer_contract_reference ~ '^contract_[0-9a-f]{32}$'
   and not exists(select from public.customers other where other.company_id=c and other.id<>u
     and right(other.customer_reference,8)=right(a.customer_reference,8))
   and not exists(select from public.customer_contracts other where other.company_id=c and other.id<>k
     and right(other.customer_contract_reference,8)=right(r.customer_contract_reference,8))
   and not exists(select from public.ediel_messages m where m.company_id=c
     and m.environment='production' and m.direction='outbound' and m.message_family='PRODAT' and m.message_code='Z03')
   and not exists(select from gridex_first_z03.first_messages f where f.binding_id=b)
   and not exists(select from gridex_first_z03.receipts f where f.binding_id=b)
 for share of t,a,r,p,g,o nowait;
 if previous_choices is null or display is null then raise exception 'review_unavailable';end if;

 if gridex_first_z03.version_stage_v1(c,b,u,k,basis) is distinct from 'review' then
   raise exception 'first_review_changed';end if;
 -- Lock the current login after the business rows, as in the existing
 -- portal intake path. Fail closed if revocation is in progress. Do not rely
 -- on now() for expiry after waiting for a source lock.
 perform 1 from auth.users au
   join auth.sessions ss on ss.user_id=au.id and ss.id=login_id
   join public.user_profiles up on up.id=au.id
   where au.id=actor and au.deleted_at is null and au.is_anonymous is not true
     and au.email_confirmed_at is not null and (au.banned_until is null or au.banned_until<=clock_timestamp())
     and up.user_status='active' and up.must_change_password is false
     and (ss.not_after is null or ss.not_after>clock_timestamp())
   for share of au,ss,up nowait;
 if not found then raise exception 'first_review_session_required' using errcode='42501';end if;
 -- Calling the resolver with c proves the company is allowed. Only the server
 -- can independently compare the explicit cookie, the page, and the draft.
 ctx:=public.canonical_authenticated_tenant_context(c);
 if (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
        'user_id',actor,'selected_company_id',c,'access_invariant_ok',true)) is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.read') is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.write') is not true
    or not exists(select from gridex_first_z03.current_owner_v1(c) co
       where co.binding_id=b and co.actor_id=actor and not co.approved)
    or auth.uid() is distinct from actor or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or auth.jwt()->>'session_id' is distinct from login_text
    or public.gridex_is_current_session_allowed() is not true
    or not exists(select from auth.sessions ss where ss.id=login_id and ss.user_id=actor
         and (ss.not_after is null or ss.not_after>clock_timestamp())) then
   raise exception 'first_review_session_required' using errcode='42501';
 end if;
 summary:=display;
 proof:=sha256(convert_to(jsonb_build_array('gridex/first-z03/display/3',
    c,b,u,k,actor,login_id,release_id,readiness,previous_choices,encode(original,'hex'),encode(basis,'hex'),display)::text,'UTF8'));
 return next;
exception when no_data_found or too_many_rows then raise exception 'first_review_unavailable';
end $$;
revoke all on function gridex_first_z03.version_material_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function gridex_first_z03.version_preview_v1(c uuid,b uuid,u uuid,k uuid)
 returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select jsonb_build_object('summary',x.summary,'proof',encode(x.proof,'hex'))
 from gridex_first_z03.version_material_v1(c,b,u,k) x
$$;
revoke all on function gridex_first_z03.version_preview_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- The only assignment of reviewed_version_hash is here, before the one insert.
-- Direct 79288 calls never carry a displayed token. Tenant-only bindings retain
-- their existing policy and cannot be relabelled as strict reviewed decisions.
create function gridex_first_z03.bind_review_v1() returns trigger
 language plpgsql security invoker set search_path=pg_catalog as $$
declare
 strict_owner boolean;
 packet record;
begin
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=new.binding_id and z.company_id=new.company_id and z.owner_user_id=new.actor_user_id
     and z.revoked_at is null for share nowait;
 if strict_owner is false and new.reviewed_version_hash is null and new.reviewed_display_hash is null then
   return new;
 end if;
 if strict_owner is not true or new.reviewed_version_hash is not null
    or octet_length(new.reviewed_display_hash) is distinct from 32
    or new.actor_user_id is distinct from auth.uid() then
   raise exception 'first_review_required' using errcode='42501'; end if;
 select * into strict packet from gridex_first_z03.version_material_v1(
   new.company_id,new.binding_id,new.customer_id,new.contract_id);
 if packet.proof is null or packet.proof is distinct from new.reviewed_display_hash
    or packet.basis is null or new.source_hash is distinct from packet.original
    or packet.summary->'paused' is distinct from 'false'::jsonb then
   raise exception 'first_review_changed_or_paused' using errcode='42501';end if;
 new.reviewed_version_hash:=packet.basis;
 return new;
end $$;
revoke all on function gridex_first_z03.bind_review_v1() from public,anon,authenticated,service_role;
create trigger first_z03_bind_review before insert on gridex_first_z03.decisions
 for each row execute function gridex_first_z03.bind_review_v1();

-- Keep all original authorization, order of locks and source checks from 79288.
-- Only this private path supplies the original, previously viewed display token.
create function gridex_first_z03.accept_version_v1(p_company_id uuid,p_binding_id uuid,p_customer_id uuid,p_contract_id uuid,p_seen text,p_confirm boolean)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); r public.customer_contracts; fingerprint bytea;
begin
  if p_seen is null or p_seen !~ '^[0-9a-f]{64}$' or p_confirm is not true or actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true then
    raise exception 'first_z03_confirmation_required' using errcode='42501';
  end if;
  perform 1 from gridex_first_z03.owner_bindings b
    join public.company_memberships m on m.id=b.membership_id
    join public.ediel_production_state s on s.company_id=b.company_id
    join public.companies c on c.id=b.company_id
    where b.company_id=p_company_id and b.owner_user_id=actor and b.id=p_binding_id and b.revoked_at is null
    and b.require_platform_owner for share of m,s,c nowait;
  if not found then raise exception 'first_z03_access_denied' using errcode='42501'; end if;
  perform 1 from gridex_first_z03.owner_bindings b where b.id=p_binding_id and b.revoked_at is null
    and b.require_platform_owner and b.company_id=p_company_id and b.owner_user_id=actor for update nowait;
  if not found or not exists (select from gridex_first_z03.current_owner_v1(p_company_id)
       where binding_id=p_binding_id and actor_id=actor and not approved) then
    raise exception 'first_z03_access_denied' using errcode='42501';
  end if;
  select x.* into r from public.customer_contracts x join public.customers u on u.company_id=x.company_id and u.id=x.customer_id
    where x.company_id=p_company_id and x.customer_id=p_customer_id and x.id=p_contract_id
      and x.status in ('draft','pending_signature','signature_failed') and x.signed_at is null for share of x,u nowait;
  if not found then raise exception 'first_z03_unsigned_contract_required'; end if;
  fingerprint:=gridex_first_z03.source_v1(r,p_binding_id);
  if fingerprint is null then raise exception 'first_z03_unsigned_contract_required'; end if;
  insert into gridex_first_z03.decisions(binding_id,company_id,actor_user_id,customer_id,contract_id,source_hash,decision,reviewed_display_hash)
    values(p_binding_id,p_company_id,actor,p_customer_id,p_contract_id,fingerprint,'first_production_prodat_z03',decode(p_seen,'hex'));
  if not found then raise exception 'first_review_not_stored'; end if;
  return true;
end $$;
revoke all on function gridex_first_z03.accept_version_v1(uuid,uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;


-- Only consulted for the original pair before receipt. A strict decision
-- predating this proof has no safe backfill. Do not select a replacement.
create function gridex_first_z03.selected_version_v1(
 r public.customer_contracts,d gridex_first_z03.decisions
) returns boolean language plpgsql security invoker
 set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare strict_owner boolean; ct public.customer_contracts;
begin
 if row(r.company_id,r.customer_id,r.id) is distinct from row(d.company_id,d.customer_id,d.contract_id)
   then return false;end if;
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=d.binding_id and z.company_id=d.company_id and z.owner_user_id=d.actor_user_id
     and z.revoked_at is null;
 if strict_owner is false then
   return d.reviewed_version_hash is null and d.reviewed_display_hash is null;
 end if;
 if strict_owner is not true or octet_length(d.reviewed_version_hash) is distinct from 32
    or octet_length(d.reviewed_display_hash) is distinct from 32 then return false;end if;
 -- A BEFORE contract trigger receives NEW but still reads the stored draft.
 -- Require stable facts on both sides, including the original snapshot digest.
 -- Never ask for used_at in this trigger: it is written later in the finalizer.
 select x.* into strict ct from public.customer_contracts x
   where x.id=d.contract_id and x.company_id=d.company_id and x.customer_id=d.customer_id;
 if r.ended_at is not null or r.withdrawal_requested_at is not null
   or row(r.terms_version,r.contract_version,r.start_date_source,r.requested_start_mode,
          r.calculated_earliest_start_date,r.expected_start_at,r.metering_point_id,
          r.tenant_legal_party_snapshot,r.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(r))
      is distinct from
      row(ct.terms_version,ct.contract_version,ct.start_date_source,ct.requested_start_mode,
          ct.calculated_earliest_start_date,ct.expected_start_at,ct.metering_point_id,
          ct.tenant_legal_party_snapshot,ct.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(ct))
   or (r.tenant_communication_snapshot_sha256=
         encode(sha256(convert_to(r.tenant_communication_snapshot::text,'UTF8')),'hex')
       and (r.tenant_communication_snapshot->>'locked_at')::timestamptz=coalesce(r.signed_at,r.created_at)
       and (case when r.signed_at is null then r.tenant_communication_snapshot_sha256
                 else r.signature_snapshot->>'tenant_communication_snapshot_sha256' end)=
           (case when ct.signed_at is null then ct.tenant_communication_snapshot_sha256
                 else ct.signature_snapshot->>'tenant_communication_snapshot_sha256' end))
      is not true then return false;end if;
 return gridex_first_z03.version_basis_v1(d.company_id,d.binding_id,d.customer_id,d.contract_id)
    is not distinct from d.reviewed_version_hash;
exception when no_data_found or too_many_rows or data_exception then return false;
end $$;
revoke all on function gridex_first_z03.selected_version_v1(public.customer_contracts,gridex_first_z03.decisions) from public,anon,authenticated,service_role;

-- Scope the additional lookup with CASE, independently of planner predicate
-- order. Leave the existing post-receipt predicate byte-for-byte unchanged.
create or replace function gridex_first_z03.allows_v1(r public.customer_contracts, mid uuid)
returns boolean language sql security definer set search_path=pg_catalog as $$
  select exists (
    select from gridex_first_z03.current_owner_v1(r.company_id) b
    join gridex_first_z03.decisions d on d.binding_id=b.binding_id and d.company_id=r.company_id
    left join gridex_first_z03.first_messages k on k.binding_id=d.binding_id
    left join gridex_first_z03.receipts ok on ok.binding_id=d.binding_id
    where b.approved and (
      (ok.binding_id is not null and d.contract_id<>r.id)
      or (ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
        and (r.signed_at is null or r.signed_at>=d.decided_at)
        and (k.message_id is null or mid is null or k.message_id=mid)
        and d.source_hash=gridex_first_z03.source_v1(r,b.binding_id)
        and case when ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
          then gridex_first_z03.selected_version_v1(r,d) else false end)
    )
  )
$$;

do $checks$
declare co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 n int;
begin
 select count(*) into n from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_preview_v1','version_material_v1','bind_review_v1','accept_version_v1','selected_version_v1')
 and not exists(select from (values('anon'),('authenticated'),('service_role')) a(r) where has_function_privilege(a.r,pg_proc.oid,'execute'));
 if n<>5 then raise exception 'unexpected access %',n;end if;
 begin
  perform gridex_first_z03.version_preview_v1(co,b,u,k);
  raise exception 'unexpected preview';
 exception when insufficient_privilege then null;
 end;
 begin
  perform gridex_first_z03.accept_version_v1(co,b,u,k,repeat('0',64),true);
  raise exception 'unexpected version';
 exception when insufficient_privilege then null;
 end;
 if exists(select from gridex_first_z03.decisions) then raise exception 'unexpected decision';end if;
 raise notice 'PASS 5 private functions and two rejected reads, no decision';
end $checks$;
DO $enrich1067$
DECLARE
 co CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 cu CONSTANT uuid:='10610000-0000-4000-8000-000000000002';
 si CONSTANT uuid:='10610000-0000-4000-8000-000000000004';
 mp CONSTANT uuid:='10610000-0000-4000-8000-000000000005';
 ct CONSTANT uuid:='10610000-0000-4000-8000-000000000007';
 ow CONSTANT uuid:='10670000-0000-4000-8000-000000000001';
 old_es CONSTANT uuid:='10670000-0000-4000-8000-000000000002';
 own_es CONSTANT uuid:='10670000-0000-4000-8000-000000000003';
 contract_row public.customer_contracts%ROWTYPE;
 before_source jsonb;
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17 OR current_database()<>'snapshot1062'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR inet_client_addr() IS NOT NULL
    OR current_setting('session_replication_role')<>'origin' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'enrich1067_not_isolated_seed'; END IF;
 PERFORM FROM public.companies WHERE id=co AND slug='provbolag-1061' AND name='Provbolag 1061'
    AND operating_environment='test' AND is_active AND status='active' AND lifecycle_status='active'
    AND outbound_frozen AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
    AND NOT live_ediel_enabled AND NOT ediel_production_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_scope'; END IF;
 PERFORM FROM public.customers WHERE id=cu AND company_id=co AND source='seed1061' AND customer_type='private'
    AND is_test_data AND status='active' AND archived_at IS NULL AND anonymized_at IS NULL
    AND merged_into_customer_id IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_customer'; END IF;
 SELECT * INTO STRICT contract_row FROM public.customer_contracts WHERE id=ct AND company_id=co AND customer_id=cu
    AND site_id=si AND customer_site_id=si AND metering_point_id=mp AND signed_at IS NULL
    AND status='pending_signature' AND start_date_source='internal_offer_switch' FOR SHARE;
 before_source:=gridex_contract_source_intake.bound_v1(contract_row,NULL::text);
 IF (before_source ?& ARRAY['identity','name','point','network','address','date'] AND NOT before_source ? 'gap') IS NOT TRUE
    OR EXISTS(SELECT FROM public.customer_contracts WHERE company_id=co AND id<>ct)
    OR EXISTS(SELECT FROM public.grid_owners WHERE company_id=co OR id=ow OR ediel_id='99061' OR owner_code='QXZ1067')
    OR EXISTS(SELECT FROM public.electricity_suppliers WHERE company_id=co OR id IN (old_es,own_es))
 THEN RAISE EXCEPTION 'enrich1067_seed_changed'; END IF;
 INSERT INTO public.grid_owners(id,company_id,name,owner_code,ediel_id,environment,source)
 VALUES(ow,co,'Provnät 1067','QXZ1067','99061','test','enrich1067');
 INSERT INTO public.electricity_suppliers(id,company_id,name,is_active,is_own_supplier)
 VALUES(old_es,co,'Tidigare provleverantör 1067',true,false),(own_es,co,'Provbolag 1061',true,true);
 -- The point is the authoritative input here. Do not assign canonical site geography or infer it from a postal address.
 UPDATE public.metering_points SET grid_owner_id=ow, grid_owner_name='Provnät 1067'
 WHERE id=mp AND company_id=co AND customer_id=cu AND site_id=si AND customer_site_id=si
   AND meter_point_id='000000000000001061' AND status='active' AND is_test_data
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND grid_owner_name IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_meter_changed'; END IF;
 -- Trigger gridex_normalize_customer_site_current_supplier_unknown_v1 converts true to false when the name is present.
 UPDATE public.customer_sites SET current_supplier_id=old_es,current_supplier_name='Tidigare provleverantör 1067'
 WHERE id=si AND company_id=co AND customer_id=cu AND is_test_data AND facility_id='000000000000001061'
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND selected_grid_owner_id IS NULL AND current_supplier_unknown IS TRUE
   AND current_supplier_name IS NULL AND current_supplier_id IS NULL AND current_supplier_org_number IS NULL
   AND current_supplier_ediel_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_site_changed'; END IF;
 IF NOT EXISTS (
   SELECT FROM public.customer_sites s
   JOIN public.metering_points m ON (m.company_id,m.customer_id,m.site_id)=(s.company_id,s.customer_id,s.id)
   JOIN public.grid_owners o ON o.id=coalesce(m.grid_owner_id,s.grid_owner_id) AND o.company_id=s.company_id
   JOIN public.electricity_suppliers a ON a.id=s.current_supplier_id AND a.company_id=s.company_id
   JOIN public.electricity_suppliers b ON b.company_id=s.company_id AND b.is_own_supplier AND b.is_active
   WHERE s.company_id=co AND s.customer_id=cu AND s.id=si AND m.id=mp AND o.id=ow AND o.environment='test'
     AND o.ediel_id=m.grid_owner_ediel_id AND o.ediel_id=s.grid_owner_ediel_id AND o.is_active
     AND NOT o.verified_for_customer_flow AND NOT o.supplier_switch_ready
     AND NOT s.current_supplier_unknown AND s.current_supplier_name=a.name AND a.id=old_es AND a.is_active
     AND NOT a.is_own_supplier AND b.id=own_es AND b.name='Provbolag 1061')
   OR gridex_contract_source_intake.bound_v1(contract_row,NULL::text) IS DISTINCT FROM before_source
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.supplier_switch_requests)
   OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.outbound_requests)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'enrich1067_unsafe_result'; END IF;
END $enrich1067$;

DO $secondpoint$
DECLARE
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 s uuid:='10820000-0000-4000-8000-000000000004';p uuid:='10820000-0000-4000-8000-000000000005';
 ow uuid:='10670000-0000-4000-8000-000000000001';facility text:='000000000000001082';
BEGIN
 IF NOT EXISTS(select from public.companies where id=co and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
 OR EXISTS(select from gridex_first_z03.owner_bindings)
 THEN RAISE EXCEPTION 'fixture_not_isolated';END IF;
 INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,facility_id,price_area_code,grid_area_code,grid_owner_ediel_id,is_test_data,protected_identity)
 VALUES(s,co,u,'Extra fiktiv provanläggning 1082',facility,'SE3','QXZ','99061',true,false);
 INSERT INTO public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,
   ediel_metering_point_id,price_area,price_area_code,grid_area_code,grid_owner_ediel_id,status,is_test_data,grid_owner_id,grid_owner_name,product_direction)
 VALUES(p,co,u,s,s,facility,facility,facility,'SE3','SE3','QXZ','99061','active',false,ow,'Provnät 1067','consumption');
END $secondpoint$;
-- Observer on one frozen synthetic contract only. Never return different data.
create function pg_temp.observe_contract() returns trigger language plpgsql set search_path=pg_catalog as $probe$
declare d gridex_first_z03.decisions; t public.customer_contracts;
begin
 if new.id<>'10640000-0000-4000-8000-000000000007' or old.signed_at is not null or new.signed_at is null then return new;end if;
 if not exists(select from public.companies where id=new.company_id and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
  or exists(select from gridex_first_z03.decisions) then raise exception 'not an isolated fixture';end if;
 d.company_id:=old.company_id;d.customer_id:=old.customer_id;d.contract_id:=old.id;
 d.binding_id:='10610000-0000-4000-8000-000000000099';d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex'); d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(old,d) is not true then raise exception 'initial mismatch';end if;
 if gridex_first_z03.selected_version_v1(new,d) is not true then raise exception 'signature mismatch';end if;
 t:=new; t.terms_version:='changed';if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'terms';end if;
 t:=new; t.customer_id:=old.company_id;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'customer';end if;
 t:=new; t.expected_start_at:=new.starts_at+1;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'start';end if;
 t:=new; t.tenant_communication_snapshot_sha256:=repeat('1',64);if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'snapshot';end if;
 d.reviewed_version_hash:=null; if gridex_first_z03.selected_version_v1(new,d) is not false then raise exception 'legacy';end if;
 perform set_config('draft1081.observed','ok',true);
 raise notice 'PASS before trigger compares real OLD and NEW, rejects five changes and stores no decision';
 return new;
end $probe$;
create trigger first_z03_before_contract_proof before update on public.customer_contracts for each row execute function pg_temp.observe_contract();
DO $fixture$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 site constant uuid:='10820000-0000-4000-8000-000000000004';
 point constant uuid:='10820000-0000-4000-8000-000000000005';
 offer constant uuid:='10640000-0000-4000-8000-000000000006';
 ct constant uuid:='10640000-0000-4000-8000-000000000007';
 req constant uuid:='10640000-0000-4000-8000-000000000008';
 prod constant uuid:='10640000-0000-4000-8000-000000000010';
 pv constant uuid:='10640000-0000-4000-8000-000000000011';
 plan_id constant uuid:='10640000-0000-4000-8000-000000000012';
 ppv constant uuid:='10640000-0000-4000-8000-000000000013';
 lb constant uuid:='10640000-0000-4000-8000-000000000014';
 ta constant uuid:='10640000-0000-4000-8000-000000000015';
 pub_id constant uuid:='10640000-0000-4000-8000-000000000016';
 cpv constant uuid:='10640000-0000-4000-8000-000000000017';
 snap constant uuid:='10640000-0000-4000-8000-000000000018';
 addr constant text:='testkund@seed1061.invalid';
 facility constant text:='000000000000001082';
 activation constant date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date + 90;
 proof constant text:=encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex');
 pricing constant jsonb:=jsonb_build_object(
   'snapshot_schema','gridex_contract_pricing_v6_selection','schema_version','gridex_contract_pricing_v6_selection',
   'contract_type','variable_monthly','energy_direction','consumption','pricing_model','spot',
   'price_area','SE3','vat_rate',0.25,'base_price_components_snapshot',
   jsonb_build_array(jsonb_build_object('source_type','spot','label','Provpris','weight_percent',100,'price_area','SE3')),
   'price_components_snapshot','[]'::jsonb,'price_option_reference','test-1064',
   'invoice_delivery_method','email','selected_component_references','[]'::jsonb,'invoice_fee_sek',0);
 doc jsonb; publication jsonb; modules text[]; cid text; stored public.customer_contracts; sources jsonb;

 original_ct constant uuid:='10610000-0000-4000-8000-000000000007';
 original_req constant uuid:='10610000-0000-4000-8000-000000000008';
 profile jsonb; profile_hash text; docs jsonb; bundle_hash text;
 receipt jsonb; ans jsonb; terms jsonb; result jsonb; poa uuid; job uuid;
BEGIN
 IF current_setting('server_version_num')::integer/10000 <> 17 OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('session_replication_role')<>'origin'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_database()<>'snapshot1062' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR NOT EXISTS(SELECT FROM public.companies WHERE id=co AND operating_environment='test' AND outbound_frozen
       AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
       AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
    OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR NOT EXISTS(SELECT FROM public.customers WHERE id=cu AND source='seed1061' AND company_id=co AND customer_type='private')
    OR NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=original_req
      AND customer_id=cu AND customer_contract_id=original_ct AND used_at IS NULL AND token_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')
      AND revoked_at IS NULL AND NOT metadata ? 'accepted_order')
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND company_id=co AND customer_id=cu
       AND start_date_source='internal_offer_switch' AND signed_at IS NULL AND status='pending_signature')
    OR gridex_ediel_readiness.new_business_gate_enabled_v1()
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54')
 THEN RAISE EXCEPTION 'queue1064_wrong_snapshot_or_unfrozen'; END IF;

 IF EXISTS(SELECT FROM public.customer_contracts WHERE id=ct)
   OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=req OR token_hash=proof)
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'queue1064_fixture_already_used'; END IF;
 -- Separate synthetic offer and unsigned request. The earlier customer's contract remains untouched.
 INSERT INTO public.price_plans(id,company_id,name,plan_code) VALUES(plan_id,co,'Provpris','plan-1064');
 INSERT INTO public.price_plan_versions(id,company_id,price_plan_id,version_number,content_sha256,snapshot_json,status,locked_at,published_at)
 VALUES(ppv,co,plan_id,1,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),pricing,'published',now(),now());
 INSERT INTO public.contract_products(id,company_id,product_code,name,product_category,status,energy_direction)
 VALUES(prod,co,'prod-1064','Provmånad','electricity','active','consumption');
 INSERT INTO public.contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,
   price_plan_id,price_plan_version_id,binding_months,notice_months,price_areas,automatic_renewal,power_of_attorney_required,
   commercial_snapshot,content_sha256,status,locked_at,approved_at,energy_direction)
 VALUES(pv,prod,1,'private','variable_monthly','spot',plan_id,ppv,0,1,ARRAY['SE3'],false,true,
   pricing,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'approved',now(),now(),'consumption')
 RETURNING required_legal_modules INTO modules;
 IF NOT ('withdrawal_right'=ANY(modules)) OR cardinality(modules)<1 THEN RAISE EXCEPTION 'seed1064_missing_terms'; END IF;
 INSERT INTO public.contract_price_options(company_id,contract_product_version_id,price_plan_version_id,option_reference,
   option_code,customer_name,contract_type,binding_months,notice_months,auto_renew_enabled,status)
 VALUES(co,pv,ppv,'test-1064','test-1064','Provval','variable_monthly',0,1,false,'active');

 IF array_position(modules,'power_of_attorney') IS NULL THEN RAISE EXCEPTION 'queue1064_no_authority_module'; END IF;
 SELECT public.gridex_company_legal_profile_defaults(to_jsonb(c)) INTO STRICT profile FROM public.companies c WHERE c.id=co;
 profile_hash:=encode(sha256(convert_to(profile::text,'UTF8')),'hex');
 SELECT jsonb_agg(jsonb_build_object(
   'module_key',k,'title',title,'rendered_body',body,'origin','legacy_tenant_document',
   'legal_template_version_id',NULL,'tenant_legal_override_id',NULL,'template_version','villkor-7',
   'tenant_customized',false,'unresolved_variables','[]'::jsonb,
   'rendered_sha256',encode(sha256(convert_to(title||E'\n'||body,'UTF8')),'hex'),'sort_order',i*10) ORDER BY i)
 INTO docs FROM (
    SELECT k,i,'Provdokument '||k AS title,
      CASE WHEN k='power_of_attorney' THEN 'Endast syntetiskt prov. Fullmakt för leverantörsbyte och inhämtning av anläggningsuppgifter på provanläggningen.'
       ELSE 'Provtext '||k END AS body
    FROM unnest(modules) WITH ORDINALITY AS u(k,i)) q;
 bundle_hash:=encode(sha256(convert_to(jsonb_build_object('schema','gridex_legal_bundle_v5','company_id',co,
   'contract_product_version_id',pv,'profile_sha256',profile_hash,'required_modules',modules,'documents',docs)::text,'UTF8')),'hex');
 doc:=jsonb_build_object('schema','gridex_legal_bundle_v5','required_modules',modules,'tenant_legal_profile',profile,
   'tenant_legal_profile_sha256',profile_hash,'documents',docs);
 INSERT INTO public.legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,
   rendered_snapshot,content_sha256,status,published_at,locked_at,tenant_legal_profile_snapshot,tenant_legal_profile_sha256)
 VALUES(lb,co,pv,7,'ops_standard',doc,bundle_hash,'published',now(),now(),profile,profile_hash);
 INSERT INTO public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,template_version,
   rendered_body,content_sha256,sort_order,origin)
 SELECT lb,x->>'module_key',x->>'title',x->>'template_version',x->>'rendered_body',x->>'rendered_sha256',
   (x->>'sort_order')::int,x->>'origin' FROM jsonb_array_elements(docs) x;
 INSERT INTO public.tenant_contract_assignments(id,company_id,contract_product_version_id,status,internal_sales_allowed)
 VALUES(ta,co,pv,'active',true);
 INSERT INTO public.tenant_contract_channels(assignment_id,channel,status) VALUES(ta,'internal','active');
 INSERT INTO public.contract_publications(id,assignment_id,channel,status) VALUES(pub_id,ta,'internal','published');
 publication:=jsonb_build_object('source_contract_offer_id',offer,'commercial_snapshot',pricing,'legal_snapshot',doc);
 INSERT INTO public.contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,customer_type,channel,publication_snapshot,offer_reference,
   content_sha256,status,published_at,locked_at,energy_direction)
 VALUES(cpv,pub_id,1,pv,plan_id,ppv,lb,'private','internal',publication,'test-offer-1064',
   encode(sha256(convert_to(publication::text,'UTF8')),'hex'),'published',now(),now(),'consumption');
 INSERT INTO public.contract_offers(id,company_id,name,slug,offer_version,status,lifecycle_status,is_active,
   contract_product_id,contract_product_version_id,price_plan_id,price_plan_version_id,legal_bundle_version_id,
   customer_type,contract_type,energy_direction,commercial_snapshot,terms_version,power_of_attorney_required,
   power_of_attorney_mode,vat_rate,invoice_fee_sek,monthly_fee_sek,default_binding_months,default_notice_months,automatic_renewal)
 VALUES(offer,co,'Provavtal','prov-1064','v1','active','published',true,prod,pv,plan_id,ppv,lb,'private','variable_monthly',
   'consumption',pricing,'terms-7',true,'always_required',0.25,0,0,0,1,false);
 INSERT INTO public.customer_contracts(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
   contract_offer_id,contract_product_id,contract_product_version_id,contract_publication_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,source_type,status,contract_name,contract_type,
   energy_direction,offer_reference,commercial_snapshot,price_snapshot,monthly_fee_sek,invoice_fee_sek,binding_months,
   notice_months,optional_fee_lines,agreement_channel,starts_at,expected_start_at,requested_start_date,requested_start_mode,
   calculated_earliest_start_date,start_date_source,contract_version,terms_version,auto_renew_enabled,metadata)
 VALUES(ct,co,cu,site,site,point,offer,prod,pv,cpv,plan_id,ppv,lb,'catalog','pending_signature','Provavtal','variable_monthly',
   'consumption','test-offer-1064',pricing,pricing,0,0,0,1,'[]','internal',activation,activation,activation,'specific_date',
   NULL,'internal_offer_switch','v1','terms-7',false,'{"source_of_truth":"contract_price_options","price_option_reference":"test-1064"}');
 INSERT INTO public.contract_price_snapshots(id,company_id,contract_id,customer_id,source,price_plan_version_id,
   pricing_model,base_price_components_snapshot,price_components_snapshot,snapshot_json,valid_from,
   snapshot_schema_version,price_option_reference,invoice_delivery_method,snapshot_hash,snapshot_quality)
 VALUES(snap,co,ct,cu,'internal_customer_contract_selection',ppv,'spot',pricing->'base_price_components_snapshot','[]',
   pricing,activation,'gridex_contract_pricing_v6_selection','test-1064','email',
   encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'canonical');
 UPDATE public.customer_contracts SET contract_price_snapshot_id=snap WHERE id=ct AND company_id=co AND customer_id=cu RETURNING * INTO STRICT stored;
 sources:=gridex_contract_source_intake.bound_v1(stored,NULL::text);
 IF (sources ?& ARRAY['identity','name','point','network','address','date'] AND NOT (sources ? 'gap')
     AND stored.starts_at=activation AND stored.signed_at IS NULL AND stored.terms_version='terms-7'
     AND stored.contract_version='v1' AND stored.start_date_source='internal_offer_switch'
     AND EXISTS(SELECT FROM public.contract_price_snapshots p WHERE p.id=snap AND p.contract_id=ct AND p.company_id=co
          AND p.snapshot_hash=encode(sha256(convert_to(p.snapshot_json::text,'UTF8')),'hex'))
     AND EXISTS(SELECT FROM public.companies c WHERE c.id=co AND c.status='active' AND c.lifecycle_status='active'
          AND c.operating_environment='test' AND c.live_ediel_enabled IS FALSE AND c.outbound_frozen)
 ) IS NOT TRUE THEN RAISE EXCEPTION 'seed1061_scope_incomplete %',sources->>'gap'; END IF;
 INSERT INTO public.customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,
   recipient_email,channel,expires_at)
 VALUES(req,co,cu,ct,proof,addr,'internal',clock_timestamp()+interval '1 day');

 insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
 values('10610000-0000-4000-8000-000000000099',co,gen_random_uuid(),'10970000-0000-4000-8000-000000000003',now(),now(),gen_random_uuid(),gen_random_uuid());
 if exists(select from gridex_first_z03.current_owner_v1(co)) then raise exception 'unexpected live owner';end if;
 perform set_config('draft1081.prior',coalesce(encode(gridex_first_z03.version_basis_v1(co,'10610000-0000-4000-8000-000000000099',cu,ct),'hex'),''),true);
 receipt:=public.gridex_get_customer_contract_signature_receipt_v1(proof);
 ans:=jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',receipt#>>'{order_terms,payment_obligation,version}'),
   'switch_review',jsonb_build_object('review',receipt#>>'{switch_start,review}','early_version',NULL));
 terms:=receipt#>'{order_terms,production_receipt_terms}';
 IF terms IS NOT NULL THEN
   ans:=ans||jsonb_build_object('production_receipt_terms',jsonb_build_object('id',terms->>'id','sha256',terms->>'sha256','accepted',false));
 END IF;

 result:=public.gridex_finalize_customer_contract_signature_v4(proof,encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),
     'queue1064-poa','192.0.2.61',true,ARRAY['supplier_switch','facility_information_lookup'],'ops_online_poa_v1','Z04',ans);
 poa:=(result->>'power_of_attorney_id')::uuid;
 IF result->'already_signed' IS DISTINCT FROM 'false'::jsonb OR poa IS NULL THEN RAISE EXCEPTION 'queue1064_expected_new_poa'; END IF;
 SELECT j.id INTO STRICT job FROM public.customer_operation_jobs j WHERE j.company_id=co AND j.customer_id=cu
    AND j.payload->>'online_poa_id'=poa::text AND j.payload->>'signature_request_id'=req::text
    AND j.job_type='start_supplier_switch' AND j.idempotency_key='contract-signed:'||ct::text
    AND j.review_reason_code='poa_archive_pending' AND j.status='blocked' AND j.attempts=0;
 IF NOT EXISTS(SELECT FROM public.powers_of_attorney p JOIN public.customer_contracts c ON c.id=p.customer_contract_id
     AND c.company_id=p.company_id AND c.customer_id=p.customer_id
     JOIN public.legal_bundle_version_documents d ON d.id=p.legal_bundle_version_document_id AND d.legal_bundle_version_id=lb
     WHERE p.id=poa AND p.status='signed' AND c.id=ct AND c.company_id=co AND c.customer_id=cu AND c.status='signed'
       AND p.accepted_at=c.signed_at AND p.signed_scope_snapshot='["supplier_switch","facility_information_lookup"]'::jsonb
       AND p.fullmakt_snapshot=c.signature_snapshot->'power_of_attorney_snapshot'
       AND p.evidence_payload->>'signature_request_id'=req::text
       AND p.evidence_payload->>'signature_snapshot_sha256'=c.signature_snapshot_sha256
       AND p.evidence_payload->>'legal_document_sha256'=d.content_sha256 AND d.module_key='power_of_attorney'
       AND p.document_id IS NULL AND p.revoked_at IS NULL AND p.expires_at>c.starts_at)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='supplier_switch' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='facility_information_lookup' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND status='pending_signature' AND signed_at IS NULL)
    OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=original_req AND used_at IS NOT NULL)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'queue1064_unbound_or_unexpected_output'; END IF;
 PERFORM set_config('queue1064.poa',poa::text,true);
 PERFORM set_config('queue1064.job',job::text,true);
END $fixture$;

do $check$
declare
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 h bytea; r public.customer_contracts; sig bytea;
begin
 select * into strict r from public.customer_contracts c where c.id=k and c.customer_id=u and c.company_id=co;
 h:=gridex_first_z03.version_basis_v1(co,b,u,k);
 sig:=gridex_first_z03.version_signature_v1(co,b,u,k,coalesce(h,sha256('wrong')));
 if gridex_first_z03.version_stage_v1(co,b,u,k,coalesce(h,sha256('wrong'))) is not null then raise exception 'unbound stage';end if;

 if current_setting('draft1081.observed',true) is distinct from 'ok' then raise exception 'missed trigger';end if;
 if h is null or octet_length(h)<>32 then raise exception 'missing basis';end if;
 if encode(h,'hex') is distinct from current_setting('draft1081.prior') then raise exception 'changed basis';end if;
 if sig is null or octet_length(sig)<>32 then raise exception 'missing signature';end if;
 if gridex_first_z03.version_signature_v1(co,b,u,k,sha256('wrong')) is not null or
    gridex_first_z03.version_signature_v1(co,b,co,k,h) is not null or gridex_first_z03.version_signature_v1(u,b,u,k,h) is not null then
  raise exception 'unexpected wrong person';end if;

 begin
  update public.customer_contracts set terms_version='terms-8' where id=k;
  if not found then raise exception 'NO TARGET terms';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED terms';
   else raise exception 'missing immutability for terms';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:terms_version' then raise; end if;raise notice 'STOP immutable terms';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in terms';end if;

 begin
  update public.customer_contracts set contract_version='v2' where id=k;
  if not found then raise exception 'NO TARGET contract';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED contract';
   else raise notice 'STOP contract';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in contract';end if;

 begin
  update public.customer_sites set grid_owner_ediel_id='99062' where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET owner';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED owner';
   else raise notice 'STOP owner';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in owner';end if;

 begin
  update public.customer_sites set grid_area_code='QXY' where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET area';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED area';
   else raise notice 'STOP area';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in area';end if;

 begin
  update public.customer_contract_signature_requests set metadata=metadata-'accepted_switch_basis' where customer_contract_id=k;
  if not found then raise exception 'NO TARGET request';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED request';
   else raise notice 'STOP request';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in request';end if;

 begin
  update public.customer_sites set protected_identity=true where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET protection';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED protection';
   else raise notice 'STOP protection';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in protection';end if;

 begin
  update public.customer_contracts set ends_at=starts_at+31 where id=k;
  if not found then raise exception 'NO TARGET expiry';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED expiry';
   else raise exception 'missing immutability for expiry';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:ends_at' then raise; end if;raise notice 'STOP immutable expiry';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in expiry';end if;

 begin
  update public.customer_contracts set price_plan_version_id=null where id=k;
  if not found then raise exception 'NO TARGET price';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED price';
   else raise exception 'missing immutability for price';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:price_plan_version_id' then raise; end if;raise notice 'STOP immutable price';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in price';end if;

 begin
  update public.customer_contract_signature_requests set revoked_at=now() where customer_contract_id=k;
  if not found then raise exception 'NO TARGET revoke';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED revoke';
   else raise notice 'STOP revoke';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in revoke';end if;

 begin
  update public.metering_points set is_test_data=true where id=r.metering_point_id;
  if not found then raise exception 'NO TARGET test';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED test';
   else raise notice 'STOP test';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in test';end if;

 begin
  update public.metering_points set product_direction='production' where id=r.metering_point_id;
  if not found then raise exception 'NO TARGET direction';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED direction';
   else raise notice 'STOP direction';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in direction';end if;

 begin
  update public.grid_owners set is_active=false where ediel_id='99061';
  if not found then raise exception 'NO TARGET network';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED network';
   else raise notice 'STOP network';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in network';end if;
 if exists(select from public.ediel_outbox) or exists(select from public.tenant_email_outbox) or exists(select from public.manual_email_outbox) or exists(select from gridex_first_z03.decisions) then raise exception 'unexpected effects';end if;

 declare d gridex_first_z03.decisions; t public.customer_contracts;
 begin
 d.company_id:=co;d.customer_id:=u;d.contract_id:=k;
 d.binding_id:=b;d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex');d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(r,d) is not true then raise exception 'post-sign mismatch';end if;
 if gridex_first_z03.allows_v1(r,null) is not false then raise exception 'unexpected access';end if;
 t:=r;t.customer_id:=co;
 if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'wrong customer';end if;
 d.reviewed_display_hash:=null;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'missing display';end if;
 d.reviewed_display_hash:=sha256('simulated view');
 d.reviewed_version_hash:=sha256('changed version');
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'wrong version';end if;
 d.reviewed_version_hash:=h;
 update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp() where id=b and company_id=co;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'revoked';end if;
 if exists(select from gridex_first_z03.decisions) then raise exception 'saved';end if;
 raise notice 'PASS reread after signature, wrong customer, missing display, wrong hash and revoked assignment held, no decision or dispatch';
 end;
 raise notice 'PASS stable version before and after signing, signed proof, other customer and tenant denied, no active owner or release';
end $check$;
rollback;select 1/((count(*)=0)::int) from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_basis_v1','version_signature_v1','version_stage_v1');
-- Disposable snapshot1062 only. No transport, claim, worker, approvals or persistent writes.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='800ms';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL search_path=pg_catalog;
-- Optional. In snapshot1062's single isolated transaction, before DO $fixture$ in poa_app.sql.
-- Run only inside the coordinating isolated test. No recipient or route is approved.
DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-7dlhjrq4/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;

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

do $a$
declare i int; r text; f record;
begin
 i:=0;
 for f in select p.oid,p.prosecdef from pg_proc p where p.pronamespace='gridex_first_z03'::regnamespace and p.proname in ('version_basis_v1','version_signature_v1','version_stage_v1') loop
  i:=i+1;
  foreach r in array array['anon','authenticated','service_role'] loop
   if f.prosecdef or has_function_privilege(r,f.oid,'execute') then raise exception 'unexpected access';end if;
  end loop;
 end loop;
 if i<>3 then raise exception 'missing';end if;
end $a$;

set local search_path=pg_catalog;
set local check_function_bodies=on;
do $guard$
begin
 if exists (
   select from (values
    ('public.gridex_confirm_first_z03_v1(uuid,uuid,uuid,uuid,boolean)'::regprocedure,'d1dfd7bc7d2f381917a101a8abc42eb03d5c9100fc43864484639c5389ec0602'),
    ('gridex_first_z03.preference_v1(uuid)'::regprocedure,'def6c5d0afa5c6a31720d402e80e19fe6bd7595c7e8c2ab6f9bd2f16c3c7ca4a'),
    ('gridex_first_z03.allows_v1(public.customer_contracts,uuid)'::regprocedure,'e057b90594d4a1d6cae7e91f3d508d15fdc55103cc975876bb19cd4f3e91d4ea'),
    ('gridex_first_z03.current_owner_v1(uuid)'::regprocedure,'d72184de9572787c6e9798ed51367674f92e22f9423b7c55c860447e19e0ad8c'),
    ('gridex_first_z03.source_v1(public.customer_contracts,uuid)'::regprocedure,'580d238115a044b193f1bfa51155b8450baf3b532487a5cc852c6cce273dd79d'),
    ('gridex_first_z03.version_basis_v1(uuid,uuid,uuid,uuid)'::regprocedure,'995d69bc1aff01f264ae259e0a2396b33dc77cd92ee231b511016b02bc866afb'),
    ('gridex_first_z03.version_stage_v1(uuid,uuid,uuid,uuid,bytea)'::regprocedure,'8ab36814d076b81273746b43ce591f6fd4dd409d364b2f699eb8cadd0c973c12'),
    ('gridex_first_z03.version_signature_v1(uuid,uuid,uuid,uuid,bytea)'::regprocedure,'13c427a5571ac7feea0acb941a81f2d9a4be456a156968de5a31b2ba8aec2a07')
   ) expected(routine,body_sha256)
   left join pg_proc p on p.oid=expected.routine
   where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from expected.body_sha256
 ) then raise exception 'first_review_source_changed' using errcode='55000'; end if;
end $guard$;
-- No updates, invented backfill, sensitive payloads or additional retention keys.
alter table gridex_first_z03.decisions
 add column reviewed_version_hash bytea,
 add column reviewed_display_hash bytea,
 add constraint first_review_complete check (
   (reviewed_version_hash is null and reviewed_display_hash is null) or
   (reviewed_version_hash is not null and reviewed_display_hash is not null
     and octet_length(reviewed_version_hash)=32 and octet_length(reviewed_display_hash)=32)
 );

-- The preview returns only a short summary and an opaque token. The matching
-- version is internal to the insert trigger. Both calls re-read the owner's
-- real context. Do not bind a server action to a client-supplied selection.
create function gridex_first_z03.version_material_v1(c uuid,b uuid,u uuid,k uuid)
 returns table(summary jsonb,proof bytea,basis bytea,original bytea)
 language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
 actor uuid:=auth.uid();
 login_text text:=auth.jwt()->>'session_id';
 login_id uuid;
 ctx jsonb;
 release_id uuid;
 readiness uuid;
 previous_choices uuid;
 display jsonb;
 ct public.customer_contracts;
begin
 -- The general session guard deliberately supports older JWTs without
 -- session_id. A first-choice review specifically requires one verified login.
 if actor is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or login_text is null or login_text !~ '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$'
    or public.gridex_is_current_session_allowed() is not true then
   raise exception 'first_review_denied' using errcode='42501';
 end if;
 login_id:=login_text::uuid;
 perform 1 from gridex_first_z03.owner_bindings z
   join public.company_memberships m on m.id=z.membership_id and m.company_id=c and m.user_id=actor
   join public.ediel_production_state s on s.company_id=c
   join public.companies t on t.id=c
   where z.company_id=c and z.owner_user_id=actor and z.id=b
      and z.require_platform_owner and z.revoked_at is null
   for share of m,s,t nowait;
 if not found then raise exception 'first_review_denied' using errcode='42501';end if;
 select z.snapshot_id,z.readiness_id into strict release_id,readiness
   from gridex_first_z03.owner_bindings z
   where z.id=b and z.company_id=c and z.owner_user_id=actor
      and z.require_platform_owner and z.revoked_at is null for share nowait;
 if not exists(select from gridex_first_z03.current_owner_v1(c)
    where binding_id=b and actor_id=actor and not approved)
   then raise exception 'first_review_denied' using errcode='42501';end if;
 select r.* into strict ct from public.customer_contracts r
   join public.customers a on a.company_id=r.company_id and a.id=r.customer_id
   where r.id=k and r.company_id=c and r.customer_id=u
     and r.status in ('draft','pending_signature','signature_failed') and r.signed_at is null
   for share of r,a nowait;
 -- Lock the published data and documents, then the existing intake sources.
 perform 1 from public.contract_publication_versions v
   join public.contract_publications pub on pub.id=v.contract_publication_id
   join public.tenant_contract_assignments ta on ta.id=pub.assignment_id and ta.company_id=c
   join public.contract_product_versions product on product.id=v.contract_product_version_id
   join public.price_plan_versions plan on plan.id=v.price_plan_version_id and plan.company_id=c
   join public.legal_bundle_versions bundle on bundle.id=v.legal_bundle_version_id and bundle.company_id=c
   join public.contract_price_snapshots price on price.id=ct.contract_price_snapshot_id
     and price.company_id=c and price.customer_id=u and price.contract_id=k
   where v.id=ct.contract_publication_version_id
   for share of v,pub,ta,product,plan,bundle,price nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 perform 1 from public.legal_bundle_version_documents d
   where d.legal_bundle_version_id=ct.legal_bundle_version_id order by d.id for share nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 original:=gridex_first_z03.source_v1(ct,b);
 basis:=gridex_first_z03.version_basis_v1(c,b,u,k);
 if original is null or basis is null then raise exception 'first_review_unavailable';end if;
 -- Use short internal references. Keep contact details, identity fields and the full meter id private.
 select jsonb_build_object('company',t.name,'customer',right(a.customer_reference,8),
   'contract',right(r.customer_contract_reference,8),'facility',right(p.normalized_metering_point_id,4),
   'network',g.name,'edielId',g.ediel_id,'requestedStart',r.requested_start_date,
   'mode',r.requested_start_mode,'automatic',pr.enabled,
   'paused',not ((not t.outbound_frozen and not o.globally_frozen and
      not ('ediel'=any(t.outbound_frozen_channels)) and not ('ediel'=any(o.frozen_channels))
      and not ('*'=any(t.outbound_frozen_channels)) and not ('*'=any(o.frozen_channels))) is true)),
   pr.version
 into strict display,previous_choices
 from gridex_first_z03.preference_v1(c) pr
 join public.companies t on t.id=c
 join public.customers a on a.company_id=t.id and a.id=u
 join public.customer_contracts r on r.company_id=t.id and r.customer_id=a.id and r.id=k
 join public.metering_points p on p.company_id=t.id and p.customer_id=u and p.id=r.metering_point_id
 join public.grid_owners g on g.id=p.grid_owner_id and (g.company_id is null or g.company_id=t.id)
 join public.platform_outbound_state o on o.id is true
 where pr.binding_id=b and pr.actor_id=auth.uid() and not pr.approved
   and g.ediel_id not in ('91100','91999')
   and nullif(btrim(t.name),'') is not null and nullif(btrim(g.name),'') is not null
   and a.customer_reference ~ '^customer_[0-9a-f]{32}$'
   and r.customer_contract_reference ~ '^contract_[0-9a-f]{32}$'
   and not exists(select from public.customers other where other.company_id=c and other.id<>u
     and right(other.customer_reference,8)=right(a.customer_reference,8))
   and not exists(select from public.customer_contracts other where other.company_id=c and other.id<>k
     and right(other.customer_contract_reference,8)=right(r.customer_contract_reference,8))
   and not exists(select from public.ediel_messages m where m.company_id=c
     and m.environment='production' and m.direction='outbound' and m.message_family='PRODAT' and m.message_code='Z03')
   and not exists(select from gridex_first_z03.first_messages f where f.binding_id=b)
   and not exists(select from gridex_first_z03.receipts f where f.binding_id=b)
 for share of t,a,r,p,g,o nowait;
 if previous_choices is null or display is null then raise exception 'review_unavailable';end if;

 if gridex_first_z03.version_stage_v1(c,b,u,k,basis) is distinct from 'review' then
   raise exception 'first_review_changed';end if;
 -- Lock the current login after the business rows, as in the existing
 -- portal intake path. Fail closed if revocation is in progress. Do not rely
 -- on now() for expiry after waiting for a source lock.
 perform 1 from auth.users au
   join auth.sessions ss on ss.user_id=au.id and ss.id=login_id
   join public.user_profiles up on up.id=au.id
   where au.id=actor and au.deleted_at is null and au.is_anonymous is not true
     and au.email_confirmed_at is not null and (au.banned_until is null or au.banned_until<=clock_timestamp())
     and up.user_status='active' and up.must_change_password is false
     and (ss.not_after is null or ss.not_after>clock_timestamp())
   for share of au,ss,up nowait;
 if not found then raise exception 'first_review_session_required' using errcode='42501';end if;
 -- Calling the resolver with c proves the company is allowed. Only the server
 -- can independently compare the explicit cookie, the page, and the draft.
 ctx:=public.canonical_authenticated_tenant_context(c);
 if (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
        'user_id',actor,'selected_company_id',c,'access_invariant_ok',true)) is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.read') is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.write') is not true
    or not exists(select from gridex_first_z03.current_owner_v1(c) co
       where co.binding_id=b and co.actor_id=actor and not co.approved)
    or auth.uid() is distinct from actor or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or auth.jwt()->>'session_id' is distinct from login_text
    or public.gridex_is_current_session_allowed() is not true
    or not exists(select from auth.sessions ss where ss.id=login_id and ss.user_id=actor
         and (ss.not_after is null or ss.not_after>clock_timestamp())) then
   raise exception 'first_review_session_required' using errcode='42501';
 end if;
 summary:=display;
 proof:=sha256(convert_to(jsonb_build_array('gridex/first-z03/display/3',
    c,b,u,k,actor,login_id,release_id,readiness,previous_choices,encode(original,'hex'),encode(basis,'hex'),display)::text,'UTF8'));
 return next;
exception when no_data_found or too_many_rows then raise exception 'first_review_unavailable';
end $$;
revoke all on function gridex_first_z03.version_material_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function gridex_first_z03.version_preview_v1(c uuid,b uuid,u uuid,k uuid)
 returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select jsonb_build_object('summary',x.summary,'proof',encode(x.proof,'hex'))
 from gridex_first_z03.version_material_v1(c,b,u,k) x
$$;
revoke all on function gridex_first_z03.version_preview_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- The only assignment of reviewed_version_hash is here, before the one insert.
-- Direct 79288 calls never carry a displayed token. Tenant-only bindings retain
-- their existing policy and cannot be relabelled as strict reviewed decisions.
create function gridex_first_z03.bind_review_v1() returns trigger
 language plpgsql security invoker set search_path=pg_catalog as $$
declare
 strict_owner boolean;
 packet record;
begin
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=new.binding_id and z.company_id=new.company_id and z.owner_user_id=new.actor_user_id
     and z.revoked_at is null for share nowait;
 if strict_owner is false and new.reviewed_version_hash is null and new.reviewed_display_hash is null then
   return new;
 end if;
 if strict_owner is not true or new.reviewed_version_hash is not null
    or octet_length(new.reviewed_display_hash) is distinct from 32
    or new.actor_user_id is distinct from auth.uid() then
   raise exception 'first_review_required' using errcode='42501'; end if;
 select * into strict packet from gridex_first_z03.version_material_v1(
   new.company_id,new.binding_id,new.customer_id,new.contract_id);
 if packet.proof is null or packet.proof is distinct from new.reviewed_display_hash
    or packet.basis is null or new.source_hash is distinct from packet.original
    or packet.summary->'paused' is distinct from 'false'::jsonb then
   raise exception 'first_review_changed_or_paused' using errcode='42501';end if;
 new.reviewed_version_hash:=packet.basis;
 return new;
end $$;
revoke all on function gridex_first_z03.bind_review_v1() from public,anon,authenticated,service_role;
create trigger first_z03_bind_review before insert on gridex_first_z03.decisions
 for each row execute function gridex_first_z03.bind_review_v1();

-- Keep all original authorization, order of locks and source checks from 79288.
-- Only this private path supplies the original, previously viewed display token.
create function gridex_first_z03.accept_version_v1(p_company_id uuid,p_binding_id uuid,p_customer_id uuid,p_contract_id uuid,p_seen text,p_confirm boolean)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); r public.customer_contracts; fingerprint bytea;
begin
  if p_seen is null or p_seen !~ '^[0-9a-f]{64}$' or p_confirm is not true or actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true then
    raise exception 'first_z03_confirmation_required' using errcode='42501';
  end if;
  perform 1 from gridex_first_z03.owner_bindings b
    join public.company_memberships m on m.id=b.membership_id
    join public.ediel_production_state s on s.company_id=b.company_id
    join public.companies c on c.id=b.company_id
    where b.company_id=p_company_id and b.owner_user_id=actor and b.id=p_binding_id and b.revoked_at is null
    and b.require_platform_owner for share of m,s,c nowait;
  if not found then raise exception 'first_z03_access_denied' using errcode='42501'; end if;
  perform 1 from gridex_first_z03.owner_bindings b where b.id=p_binding_id and b.revoked_at is null
    and b.require_platform_owner and b.company_id=p_company_id and b.owner_user_id=actor for update nowait;
  if not found or not exists (select from gridex_first_z03.current_owner_v1(p_company_id)
       where binding_id=p_binding_id and actor_id=actor and not approved) then
    raise exception 'first_z03_access_denied' using errcode='42501';
  end if;
  select x.* into r from public.customer_contracts x join public.customers u on u.company_id=x.company_id and u.id=x.customer_id
    where x.company_id=p_company_id and x.customer_id=p_customer_id and x.id=p_contract_id
      and x.status in ('draft','pending_signature','signature_failed') and x.signed_at is null for share of x,u nowait;
  if not found then raise exception 'first_z03_unsigned_contract_required'; end if;
  fingerprint:=gridex_first_z03.source_v1(r,p_binding_id);
  if fingerprint is null then raise exception 'first_z03_unsigned_contract_required'; end if;
  insert into gridex_first_z03.decisions(binding_id,company_id,actor_user_id,customer_id,contract_id,source_hash,decision,reviewed_display_hash)
    values(p_binding_id,p_company_id,actor,p_customer_id,p_contract_id,fingerprint,'first_production_prodat_z03',decode(p_seen,'hex'));
  if not found then raise exception 'first_review_not_stored'; end if;
  return true;
end $$;
revoke all on function gridex_first_z03.accept_version_v1(uuid,uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;


-- Only consulted for the original pair before receipt. A strict decision
-- predating this proof has no safe backfill. Do not select a replacement.
create function gridex_first_z03.selected_version_v1(
 r public.customer_contracts,d gridex_first_z03.decisions
) returns boolean language plpgsql security invoker
 set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare strict_owner boolean; ct public.customer_contracts;
begin
 if row(r.company_id,r.customer_id,r.id) is distinct from row(d.company_id,d.customer_id,d.contract_id)
   then return false;end if;
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=d.binding_id and z.company_id=d.company_id and z.owner_user_id=d.actor_user_id
     and z.revoked_at is null;
 if strict_owner is false then
   return d.reviewed_version_hash is null and d.reviewed_display_hash is null;
 end if;
 if strict_owner is not true or octet_length(d.reviewed_version_hash) is distinct from 32
    or octet_length(d.reviewed_display_hash) is distinct from 32 then return false;end if;
 -- A BEFORE contract trigger receives NEW but still reads the stored draft.
 -- Require stable facts on both sides, including the original snapshot digest.
 -- Never ask for used_at in this trigger: it is written later in the finalizer.
 select x.* into strict ct from public.customer_contracts x
   where x.id=d.contract_id and x.company_id=d.company_id and x.customer_id=d.customer_id;
 if r.ended_at is not null or r.withdrawal_requested_at is not null
   or row(r.terms_version,r.contract_version,r.start_date_source,r.requested_start_mode,
          r.calculated_earliest_start_date,r.expected_start_at,r.metering_point_id,
          r.tenant_legal_party_snapshot,r.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(r))
      is distinct from
      row(ct.terms_version,ct.contract_version,ct.start_date_source,ct.requested_start_mode,
          ct.calculated_earliest_start_date,ct.expected_start_at,ct.metering_point_id,
          ct.tenant_legal_party_snapshot,ct.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(ct))
   or (r.tenant_communication_snapshot_sha256=
         encode(sha256(convert_to(r.tenant_communication_snapshot::text,'UTF8')),'hex')
       and (r.tenant_communication_snapshot->>'locked_at')::timestamptz=coalesce(r.signed_at,r.created_at)
       and (case when r.signed_at is null then r.tenant_communication_snapshot_sha256
                 else r.signature_snapshot->>'tenant_communication_snapshot_sha256' end)=
           (case when ct.signed_at is null then ct.tenant_communication_snapshot_sha256
                 else ct.signature_snapshot->>'tenant_communication_snapshot_sha256' end))
      is not true then return false;end if;
 return gridex_first_z03.version_basis_v1(d.company_id,d.binding_id,d.customer_id,d.contract_id)
    is not distinct from d.reviewed_version_hash;
exception when no_data_found or too_many_rows or data_exception then return false;
end $$;
revoke all on function gridex_first_z03.selected_version_v1(public.customer_contracts,gridex_first_z03.decisions) from public,anon,authenticated,service_role;

-- Scope the additional lookup with CASE, independently of planner predicate
-- order. Leave the existing post-receipt predicate byte-for-byte unchanged.
create or replace function gridex_first_z03.allows_v1(r public.customer_contracts, mid uuid)
returns boolean language sql security definer set search_path=pg_catalog as $$
  select exists (
    select from gridex_first_z03.current_owner_v1(r.company_id) b
    join gridex_first_z03.decisions d on d.binding_id=b.binding_id and d.company_id=r.company_id
    left join gridex_first_z03.first_messages k on k.binding_id=d.binding_id
    left join gridex_first_z03.receipts ok on ok.binding_id=d.binding_id
    where b.approved and (
      (ok.binding_id is not null and d.contract_id<>r.id)
      or (ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
        and (r.signed_at is null or r.signed_at>=d.decided_at)
        and (k.message_id is null or mid is null or k.message_id=mid)
        and d.source_hash=gridex_first_z03.source_v1(r,b.binding_id)
        and case when ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
          then gridex_first_z03.selected_version_v1(r,d) else false end)
    )
  )
$$;

do $checks$
declare co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 n int;
begin
 select count(*) into n from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_preview_v1','version_material_v1','bind_review_v1','accept_version_v1','selected_version_v1')
 and not exists(select from (values('anon'),('authenticated'),('service_role')) a(r) where has_function_privilege(a.r,pg_proc.oid,'execute'));
 if n<>5 then raise exception 'unexpected access %',n;end if;
 begin
  perform gridex_first_z03.version_preview_v1(co,b,u,k);
  raise exception 'unexpected preview';
 exception when insufficient_privilege then null;
 end;
 begin
  perform gridex_first_z03.accept_version_v1(co,b,u,k,repeat('0',64),true);
  raise exception 'unexpected version';
 exception when insufficient_privilege then null;
 end;
 if exists(select from gridex_first_z03.decisions) then raise exception 'unexpected decision';end if;
 raise notice 'PASS 5 private functions and two rejected reads, no decision';
end $checks$;
DO $enrich1067$
DECLARE
 co CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 cu CONSTANT uuid:='10610000-0000-4000-8000-000000000002';
 si CONSTANT uuid:='10610000-0000-4000-8000-000000000004';
 mp CONSTANT uuid:='10610000-0000-4000-8000-000000000005';
 ct CONSTANT uuid:='10610000-0000-4000-8000-000000000007';
 ow CONSTANT uuid:='10670000-0000-4000-8000-000000000001';
 old_es CONSTANT uuid:='10670000-0000-4000-8000-000000000002';
 own_es CONSTANT uuid:='10670000-0000-4000-8000-000000000003';
 contract_row public.customer_contracts%ROWTYPE;
 before_source jsonb;
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17 OR current_database()<>'snapshot1062'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR inet_client_addr() IS NOT NULL
    OR current_setting('session_replication_role')<>'origin' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'enrich1067_not_isolated_seed'; END IF;
 PERFORM FROM public.companies WHERE id=co AND slug='provbolag-1061' AND name='Provbolag 1061'
    AND operating_environment='test' AND is_active AND status='active' AND lifecycle_status='active'
    AND outbound_frozen AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
    AND NOT live_ediel_enabled AND NOT ediel_production_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_scope'; END IF;
 PERFORM FROM public.customers WHERE id=cu AND company_id=co AND source='seed1061' AND customer_type='private'
    AND is_test_data AND status='active' AND archived_at IS NULL AND anonymized_at IS NULL
    AND merged_into_customer_id IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_customer'; END IF;
 SELECT * INTO STRICT contract_row FROM public.customer_contracts WHERE id=ct AND company_id=co AND customer_id=cu
    AND site_id=si AND customer_site_id=si AND metering_point_id=mp AND signed_at IS NULL
    AND status='pending_signature' AND start_date_source='internal_offer_switch' FOR SHARE;
 before_source:=gridex_contract_source_intake.bound_v1(contract_row,NULL::text);
 IF (before_source ?& ARRAY['identity','name','point','network','address','date'] AND NOT before_source ? 'gap') IS NOT TRUE
    OR EXISTS(SELECT FROM public.customer_contracts WHERE company_id=co AND id<>ct)
    OR EXISTS(SELECT FROM public.grid_owners WHERE company_id=co OR id=ow OR ediel_id='99061' OR owner_code='QXZ1067')
    OR EXISTS(SELECT FROM public.electricity_suppliers WHERE company_id=co OR id IN (old_es,own_es))
 THEN RAISE EXCEPTION 'enrich1067_seed_changed'; END IF;
 INSERT INTO public.grid_owners(id,company_id,name,owner_code,ediel_id,environment,source)
 VALUES(ow,co,'Provnät 1067','QXZ1067','99061','test','enrich1067');
 INSERT INTO public.electricity_suppliers(id,company_id,name,is_active,is_own_supplier)
 VALUES(old_es,co,'Tidigare provleverantör 1067',true,false),(own_es,co,'Provbolag 1061',true,true);
 -- The point is the authoritative input here. Do not assign canonical site geography or infer it from a postal address.
 UPDATE public.metering_points SET grid_owner_id=ow, grid_owner_name='Provnät 1067'
 WHERE id=mp AND company_id=co AND customer_id=cu AND site_id=si AND customer_site_id=si
   AND meter_point_id='000000000000001061' AND status='active' AND is_test_data
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND grid_owner_name IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_meter_changed'; END IF;
 -- Trigger gridex_normalize_customer_site_current_supplier_unknown_v1 converts true to false when the name is present.
 UPDATE public.customer_sites SET current_supplier_id=old_es,current_supplier_name='Tidigare provleverantör 1067'
 WHERE id=si AND company_id=co AND customer_id=cu AND is_test_data AND facility_id='000000000000001061'
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND selected_grid_owner_id IS NULL AND current_supplier_unknown IS TRUE
   AND current_supplier_name IS NULL AND current_supplier_id IS NULL AND current_supplier_org_number IS NULL
   AND current_supplier_ediel_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_site_changed'; END IF;
 IF NOT EXISTS (
   SELECT FROM public.customer_sites s
   JOIN public.metering_points m ON (m.company_id,m.customer_id,m.site_id)=(s.company_id,s.customer_id,s.id)
   JOIN public.grid_owners o ON o.id=coalesce(m.grid_owner_id,s.grid_owner_id) AND o.company_id=s.company_id
   JOIN public.electricity_suppliers a ON a.id=s.current_supplier_id AND a.company_id=s.company_id
   JOIN public.electricity_suppliers b ON b.company_id=s.company_id AND b.is_own_supplier AND b.is_active
   WHERE s.company_id=co AND s.customer_id=cu AND s.id=si AND m.id=mp AND o.id=ow AND o.environment='test'
     AND o.ediel_id=m.grid_owner_ediel_id AND o.ediel_id=s.grid_owner_ediel_id AND o.is_active
     AND NOT o.verified_for_customer_flow AND NOT o.supplier_switch_ready
     AND NOT s.current_supplier_unknown AND s.current_supplier_name=a.name AND a.id=old_es AND a.is_active
     AND NOT a.is_own_supplier AND b.id=own_es AND b.name='Provbolag 1061')
   OR gridex_contract_source_intake.bound_v1(contract_row,NULL::text) IS DISTINCT FROM before_source
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.supplier_switch_requests)
   OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.outbound_requests)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'enrich1067_unsafe_result'; END IF;
END $enrich1067$;

DO $secondpoint$
DECLARE
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 s uuid:='10820000-0000-4000-8000-000000000004';p uuid:='10820000-0000-4000-8000-000000000005';
 ow uuid:='10670000-0000-4000-8000-000000000001';facility text:='000000000000001082';
BEGIN
 IF NOT EXISTS(select from public.companies where id=co and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
 OR EXISTS(select from gridex_first_z03.owner_bindings)
 THEN RAISE EXCEPTION 'fixture_not_isolated';END IF;
 INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,facility_id,price_area_code,grid_area_code,grid_owner_ediel_id,is_test_data,protected_identity)
 VALUES(s,co,u,'Extra fiktiv provanläggning 1082',facility,'SE3','QXZ','99061',true,false);
 INSERT INTO public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,
   ediel_metering_point_id,price_area,price_area_code,grid_area_code,grid_owner_ediel_id,status,is_test_data,grid_owner_id,grid_owner_name,product_direction)
 VALUES(p,co,u,s,s,facility,facility,facility,'SE3','SE3','QXZ','99061','active',false,ow,'Provnät 1067','consumption');
END $secondpoint$;
-- Observer on one frozen synthetic contract only. Never return different data.
create function pg_temp.observe_contract() returns trigger language plpgsql set search_path=pg_catalog as $probe$
declare d gridex_first_z03.decisions; t public.customer_contracts;
begin
 if new.id<>'10640000-0000-4000-8000-000000000007' or old.signed_at is not null or new.signed_at is null then return new;end if;
 if not exists(select from public.companies where id=new.company_id and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
  or exists(select from gridex_first_z03.decisions) then raise exception 'not an isolated fixture';end if;
 d.company_id:=old.company_id;d.customer_id:=old.customer_id;d.contract_id:=old.id;
 d.binding_id:='10610000-0000-4000-8000-000000000099';d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex'); d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(old,d) is not true then raise exception 'initial mismatch';end if;
 if gridex_first_z03.selected_version_v1(new,d) is not true then raise exception 'signature mismatch';end if;
 t:=new; t.terms_version:='changed';if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'terms';end if;
 t:=new; t.customer_id:=old.company_id;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'customer';end if;
 t:=new; t.expected_start_at:=new.starts_at+1;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'start';end if;
 t:=new; t.tenant_communication_snapshot_sha256:=repeat('1',64);if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'snapshot';end if;
 d.reviewed_version_hash:=null; if gridex_first_z03.selected_version_v1(new,d) is not false then raise exception 'legacy';end if;
 perform set_config('draft1081.observed','ok',true);
 raise notice 'PASS before trigger compares real OLD and NEW, rejects five changes and stores no decision';
 return new;
end $probe$;
create trigger first_z03_before_contract_proof before update on public.customer_contracts for each row execute function pg_temp.observe_contract();
DO $fixture$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 site constant uuid:='10820000-0000-4000-8000-000000000004';
 point constant uuid:='10820000-0000-4000-8000-000000000005';
 offer constant uuid:='10640000-0000-4000-8000-000000000006';
 ct constant uuid:='10640000-0000-4000-8000-000000000007';
 req constant uuid:='10640000-0000-4000-8000-000000000008';
 prod constant uuid:='10640000-0000-4000-8000-000000000010';
 pv constant uuid:='10640000-0000-4000-8000-000000000011';
 plan_id constant uuid:='10640000-0000-4000-8000-000000000012';
 ppv constant uuid:='10640000-0000-4000-8000-000000000013';
 lb constant uuid:='10640000-0000-4000-8000-000000000014';
 ta constant uuid:='10640000-0000-4000-8000-000000000015';
 pub_id constant uuid:='10640000-0000-4000-8000-000000000016';
 cpv constant uuid:='10640000-0000-4000-8000-000000000017';
 snap constant uuid:='10640000-0000-4000-8000-000000000018';
 addr constant text:='testkund@seed1061.invalid';
 facility constant text:='000000000000001082';
 activation constant date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date + 90;
 proof constant text:=encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex');
 pricing constant jsonb:=jsonb_build_object(
   'snapshot_schema','gridex_contract_pricing_v6_selection','schema_version','gridex_contract_pricing_v6_selection',
   'contract_type','variable_monthly','energy_direction','consumption','pricing_model','spot',
   'price_area','SE3','vat_rate',0.25,'base_price_components_snapshot',
   jsonb_build_array(jsonb_build_object('source_type','spot','label','Provpris','weight_percent',100,'price_area','SE3')),
   'price_components_snapshot','[]'::jsonb,'price_option_reference','test-1064',
   'invoice_delivery_method','email','selected_component_references','[]'::jsonb,'invoice_fee_sek',0);
 doc jsonb; publication jsonb; modules text[]; cid text; stored public.customer_contracts; sources jsonb;

 original_ct constant uuid:='10610000-0000-4000-8000-000000000007';
 original_req constant uuid:='10610000-0000-4000-8000-000000000008';
 profile jsonb; profile_hash text; docs jsonb; bundle_hash text;
 receipt jsonb; ans jsonb; terms jsonb; result jsonb; poa uuid; job uuid;
BEGIN
 IF current_setting('server_version_num')::integer/10000 <> 17 OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('session_replication_role')<>'origin'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_database()<>'snapshot1062' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR NOT EXISTS(SELECT FROM public.companies WHERE id=co AND operating_environment='test' AND outbound_frozen
       AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
       AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
    OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR NOT EXISTS(SELECT FROM public.customers WHERE id=cu AND source='seed1061' AND company_id=co AND customer_type='private')
    OR NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=original_req
      AND customer_id=cu AND customer_contract_id=original_ct AND used_at IS NULL AND token_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')
      AND revoked_at IS NULL AND NOT metadata ? 'accepted_order')
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND company_id=co AND customer_id=cu
       AND start_date_source='internal_offer_switch' AND signed_at IS NULL AND status='pending_signature')
    OR gridex_ediel_readiness.new_business_gate_enabled_v1()
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54')
 THEN RAISE EXCEPTION 'queue1064_wrong_snapshot_or_unfrozen'; END IF;

 IF EXISTS(SELECT FROM public.customer_contracts WHERE id=ct)
   OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=req OR token_hash=proof)
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'queue1064_fixture_already_used'; END IF;
 -- Separate synthetic offer and unsigned request. The earlier customer's contract remains untouched.
 INSERT INTO public.price_plans(id,company_id,name,plan_code) VALUES(plan_id,co,'Provpris','plan-1064');
 INSERT INTO public.price_plan_versions(id,company_id,price_plan_id,version_number,content_sha256,snapshot_json,status,locked_at,published_at)
 VALUES(ppv,co,plan_id,1,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),pricing,'published',now(),now());
 INSERT INTO public.contract_products(id,company_id,product_code,name,product_category,status,energy_direction)
 VALUES(prod,co,'prod-1064','Provmånad','electricity','active','consumption');
 INSERT INTO public.contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,
   price_plan_id,price_plan_version_id,binding_months,notice_months,price_areas,automatic_renewal,power_of_attorney_required,
   commercial_snapshot,content_sha256,status,locked_at,approved_at,energy_direction)
 VALUES(pv,prod,1,'private','variable_monthly','spot',plan_id,ppv,0,1,ARRAY['SE3'],false,true,
   pricing,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'approved',now(),now(),'consumption')
 RETURNING required_legal_modules INTO modules;
 IF NOT ('withdrawal_right'=ANY(modules)) OR cardinality(modules)<1 THEN RAISE EXCEPTION 'seed1064_missing_terms'; END IF;
 INSERT INTO public.contract_price_options(company_id,contract_product_version_id,price_plan_version_id,option_reference,
   option_code,customer_name,contract_type,binding_months,notice_months,auto_renew_enabled,status)
 VALUES(co,pv,ppv,'test-1064','test-1064','Provval','variable_monthly',0,1,false,'active');

 IF array_position(modules,'power_of_attorney') IS NULL THEN RAISE EXCEPTION 'queue1064_no_authority_module'; END IF;
 SELECT public.gridex_company_legal_profile_defaults(to_jsonb(c)) INTO STRICT profile FROM public.companies c WHERE c.id=co;
 profile_hash:=encode(sha256(convert_to(profile::text,'UTF8')),'hex');
 SELECT jsonb_agg(jsonb_build_object(
   'module_key',k,'title',title,'rendered_body',body,'origin','legacy_tenant_document',
   'legal_template_version_id',NULL,'tenant_legal_override_id',NULL,'template_version','villkor-7',
   'tenant_customized',false,'unresolved_variables','[]'::jsonb,
   'rendered_sha256',encode(sha256(convert_to(title||E'\n'||body,'UTF8')),'hex'),'sort_order',i*10) ORDER BY i)
 INTO docs FROM (
    SELECT k,i,'Provdokument '||k AS title,
      CASE WHEN k='power_of_attorney' THEN 'Endast syntetiskt prov. Fullmakt för leverantörsbyte och inhämtning av anläggningsuppgifter på provanläggningen.'
       ELSE 'Provtext '||k END AS body
    FROM unnest(modules) WITH ORDINALITY AS u(k,i)) q;
 bundle_hash:=encode(sha256(convert_to(jsonb_build_object('schema','gridex_legal_bundle_v5','company_id',co,
   'contract_product_version_id',pv,'profile_sha256',profile_hash,'required_modules',modules,'documents',docs)::text,'UTF8')),'hex');
 doc:=jsonb_build_object('schema','gridex_legal_bundle_v5','required_modules',modules,'tenant_legal_profile',profile,
   'tenant_legal_profile_sha256',profile_hash,'documents',docs);
 INSERT INTO public.legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,
   rendered_snapshot,content_sha256,status,published_at,locked_at,tenant_legal_profile_snapshot,tenant_legal_profile_sha256)
 VALUES(lb,co,pv,7,'ops_standard',doc,bundle_hash,'published',now(),now(),profile,profile_hash);
 INSERT INTO public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,template_version,
   rendered_body,content_sha256,sort_order,origin)
 SELECT lb,x->>'module_key',x->>'title',x->>'template_version',x->>'rendered_body',x->>'rendered_sha256',
   (x->>'sort_order')::int,x->>'origin' FROM jsonb_array_elements(docs) x;
 INSERT INTO public.tenant_contract_assignments(id,company_id,contract_product_version_id,status,internal_sales_allowed)
 VALUES(ta,co,pv,'active',true);
 INSERT INTO public.tenant_contract_channels(assignment_id,channel,status) VALUES(ta,'internal','active');
 INSERT INTO public.contract_publications(id,assignment_id,channel,status) VALUES(pub_id,ta,'internal','published');
 publication:=jsonb_build_object('source_contract_offer_id',offer,'commercial_snapshot',pricing,'legal_snapshot',doc);
 INSERT INTO public.contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,customer_type,channel,publication_snapshot,offer_reference,
   content_sha256,status,published_at,locked_at,energy_direction)
 VALUES(cpv,pub_id,1,pv,plan_id,ppv,lb,'private','internal',publication,'test-offer-1064',
   encode(sha256(convert_to(publication::text,'UTF8')),'hex'),'published',now(),now(),'consumption');
 INSERT INTO public.contract_offers(id,company_id,name,slug,offer_version,status,lifecycle_status,is_active,
   contract_product_id,contract_product_version_id,price_plan_id,price_plan_version_id,legal_bundle_version_id,
   customer_type,contract_type,energy_direction,commercial_snapshot,terms_version,power_of_attorney_required,
   power_of_attorney_mode,vat_rate,invoice_fee_sek,monthly_fee_sek,default_binding_months,default_notice_months,automatic_renewal)
 VALUES(offer,co,'Provavtal','prov-1064','v1','active','published',true,prod,pv,plan_id,ppv,lb,'private','variable_monthly',
   'consumption',pricing,'terms-7',true,'always_required',0.25,0,0,0,1,false);
 INSERT INTO public.customer_contracts(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
   contract_offer_id,contract_product_id,contract_product_version_id,contract_publication_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,source_type,status,contract_name,contract_type,
   energy_direction,offer_reference,commercial_snapshot,price_snapshot,monthly_fee_sek,invoice_fee_sek,binding_months,
   notice_months,optional_fee_lines,agreement_channel,starts_at,expected_start_at,requested_start_date,requested_start_mode,
   calculated_earliest_start_date,start_date_source,contract_version,terms_version,auto_renew_enabled,metadata)
 VALUES(ct,co,cu,site,site,point,offer,prod,pv,cpv,plan_id,ppv,lb,'catalog','pending_signature','Provavtal','variable_monthly',
   'consumption','test-offer-1064',pricing,pricing,0,0,0,1,'[]','internal',activation,activation,activation,'earliest_possible',
   activation,'internal_offer_switch','v1','terms-7',false,'{"source_of_truth":"contract_price_options","price_option_reference":"test-1064"}');
 INSERT INTO public.contract_price_snapshots(id,company_id,contract_id,customer_id,source,price_plan_version_id,
   pricing_model,base_price_components_snapshot,price_components_snapshot,snapshot_json,valid_from,
   snapshot_schema_version,price_option_reference,invoice_delivery_method,snapshot_hash,snapshot_quality)
 VALUES(snap,co,ct,cu,'internal_customer_contract_selection',ppv,'spot',pricing->'base_price_components_snapshot','[]',
   pricing,activation,'gridex_contract_pricing_v6_selection','test-1064','email',
   encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'canonical');
 UPDATE public.customer_contracts SET contract_price_snapshot_id=snap WHERE id=ct AND company_id=co AND customer_id=cu RETURNING * INTO STRICT stored;
 sources:=gridex_contract_source_intake.bound_v1(stored,NULL::text);
 IF (sources ?& ARRAY['identity','name','point','network','address','date'] AND NOT (sources ? 'gap')
     AND stored.starts_at=activation AND stored.signed_at IS NULL AND stored.terms_version='terms-7'
     AND stored.contract_version='v1' AND stored.start_date_source='internal_offer_switch'
     AND EXISTS(SELECT FROM public.contract_price_snapshots p WHERE p.id=snap AND p.contract_id=ct AND p.company_id=co
          AND p.snapshot_hash=encode(sha256(convert_to(p.snapshot_json::text,'UTF8')),'hex'))
     AND EXISTS(SELECT FROM public.companies c WHERE c.id=co AND c.status='active' AND c.lifecycle_status='active'
          AND c.operating_environment='test' AND c.live_ediel_enabled IS FALSE AND c.outbound_frozen)
 ) IS NOT TRUE THEN RAISE EXCEPTION 'seed1061_scope_incomplete %',sources->>'gap'; END IF;
 INSERT INTO public.customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,
   recipient_email,channel,expires_at)
 VALUES(req,co,cu,ct,proof,addr,'internal',clock_timestamp()+interval '1 day');

 insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
 values('10610000-0000-4000-8000-000000000099',co,gen_random_uuid(),'10970000-0000-4000-8000-000000000003',now(),now(),gen_random_uuid(),gen_random_uuid());
 if exists(select from gridex_first_z03.current_owner_v1(co)) then raise exception 'unexpected live owner';end if;
 perform set_config('draft1081.prior',coalesce(encode(gridex_first_z03.version_basis_v1(co,'10610000-0000-4000-8000-000000000099',cu,ct),'hex'),''),true);
 receipt:=public.gridex_get_customer_contract_signature_receipt_v1(proof);
 ans:=jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',receipt#>>'{order_terms,payment_obligation,version}'),
   'switch_review',jsonb_build_object('review',receipt#>>'{switch_start,review}','early_version',NULL));
 terms:=receipt#>'{order_terms,production_receipt_terms}';
 IF terms IS NOT NULL THEN
   ans:=ans||jsonb_build_object('production_receipt_terms',jsonb_build_object('id',terms->>'id','sha256',terms->>'sha256','accepted',false));
 END IF;

 result:=public.gridex_finalize_customer_contract_signature_v4(proof,encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),
     'queue1064-poa','192.0.2.61',true,ARRAY['supplier_switch','facility_information_lookup'],'ops_online_poa_v1','Z03',ans);
 poa:=(result->>'power_of_attorney_id')::uuid;
 IF result->'already_signed' IS DISTINCT FROM 'false'::jsonb OR poa IS NULL THEN RAISE EXCEPTION 'queue1064_expected_new_poa'; END IF;
 SELECT j.id INTO STRICT job FROM public.customer_operation_jobs j WHERE j.company_id=co AND j.customer_id=cu
    AND j.payload->>'online_poa_id'=poa::text AND j.payload->>'signature_request_id'=req::text
    AND j.job_type='start_supplier_switch' AND j.idempotency_key='contract-signed:'||ct::text
    AND j.review_reason_code='poa_archive_pending' AND j.status='blocked' AND j.attempts=0;
 IF NOT EXISTS(SELECT FROM public.powers_of_attorney p JOIN public.customer_contracts c ON c.id=p.customer_contract_id
     AND c.company_id=p.company_id AND c.customer_id=p.customer_id
     JOIN public.legal_bundle_version_documents d ON d.id=p.legal_bundle_version_document_id AND d.legal_bundle_version_id=lb
     WHERE p.id=poa AND p.status='signed' AND c.id=ct AND c.company_id=co AND c.customer_id=cu AND c.status='signed'
       AND p.accepted_at=c.signed_at AND p.signed_scope_snapshot='["supplier_switch","facility_information_lookup"]'::jsonb
       AND p.fullmakt_snapshot=c.signature_snapshot->'power_of_attorney_snapshot'
       AND p.evidence_payload->>'signature_request_id'=req::text
       AND p.evidence_payload->>'signature_snapshot_sha256'=c.signature_snapshot_sha256
       AND p.evidence_payload->>'legal_document_sha256'=d.content_sha256 AND d.module_key='power_of_attorney'
       AND p.document_id IS NULL AND p.revoked_at IS NULL AND p.expires_at>c.starts_at)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='supplier_switch' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='facility_information_lookup' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND status='pending_signature' AND signed_at IS NULL)
    OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=original_req AND used_at IS NOT NULL)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'queue1064_unbound_or_unexpected_output'; END IF;
 PERFORM set_config('queue1064.poa',poa::text,true);
 PERFORM set_config('queue1064.job',job::text,true);
END $fixture$;

do $check$
declare
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 h bytea; r public.customer_contracts; sig bytea;
begin
 select * into strict r from public.customer_contracts c where c.id=k and c.customer_id=u and c.company_id=co;
 h:=gridex_first_z03.version_basis_v1(co,b,u,k);
 sig:=gridex_first_z03.version_signature_v1(co,b,u,k,coalesce(h,sha256('wrong')));
 if gridex_first_z03.version_stage_v1(co,b,u,k,coalesce(h,sha256('wrong'))) is not null then raise exception 'unbound stage';end if;

 if current_setting('draft1081.observed',true) is distinct from 'ok' then raise exception 'missed trigger';end if;
 if h is null or octet_length(h)<>32 then raise exception 'missing basis';end if;
 if encode(h,'hex') is distinct from current_setting('draft1081.prior') then raise exception 'changed basis';end if;
 if sig is null or octet_length(sig)<>32 then raise exception 'missing signature';end if;
 if gridex_first_z03.version_signature_v1(co,b,u,k,sha256('wrong')) is not null or
    gridex_first_z03.version_signature_v1(co,b,co,k,h) is not null or gridex_first_z03.version_signature_v1(u,b,u,k,h) is not null then
  raise exception 'unexpected wrong person';end if;

 begin
  update public.customer_contracts set terms_version='terms-8' where id=k;
  if not found then raise exception 'NO TARGET terms';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED terms';
   else raise exception 'missing immutability for terms';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:terms_version' then raise; end if;raise notice 'STOP immutable terms';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in terms';end if;

 begin
  update public.customer_contracts set contract_version='v2' where id=k;
  if not found then raise exception 'NO TARGET contract';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED contract';
   else raise notice 'STOP contract';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in contract';end if;

 begin
  update public.customer_sites set grid_owner_ediel_id='99062' where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET owner';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED owner';
   else raise notice 'STOP owner';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in owner';end if;

 begin
  update public.customer_sites set grid_area_code='QXY' where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET area';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED area';
   else raise notice 'STOP area';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in area';end if;

 begin
  update public.customer_contract_signature_requests set metadata=metadata-'accepted_switch_basis' where customer_contract_id=k;
  if not found then raise exception 'NO TARGET request';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED request';
   else raise notice 'STOP request';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in request';end if;

 begin
  update public.customer_sites set protected_identity=true where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET protection';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED protection';
   else raise notice 'STOP protection';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in protection';end if;

 begin
  update public.customer_contracts set ends_at=starts_at+31 where id=k;
  if not found then raise exception 'NO TARGET expiry';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED expiry';
   else raise exception 'missing immutability for expiry';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:ends_at' then raise; end if;raise notice 'STOP immutable expiry';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in expiry';end if;

 begin
  update public.customer_contracts set price_plan_version_id=null where id=k;
  if not found then raise exception 'NO TARGET price';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED price';
   else raise exception 'missing immutability for price';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:price_plan_version_id' then raise; end if;raise notice 'STOP immutable price';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in price';end if;

 begin
  update public.customer_contract_signature_requests set revoked_at=now() where customer_contract_id=k;
  if not found then raise exception 'NO TARGET revoke';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED revoke';
   else raise notice 'STOP revoke';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in revoke';end if;

 begin
  update public.metering_points set is_test_data=true where id=r.metering_point_id;
  if not found then raise exception 'NO TARGET test';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED test';
   else raise notice 'STOP test';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in test';end if;

 begin
  update public.metering_points set product_direction='production' where id=r.metering_point_id;
  if not found then raise exception 'NO TARGET direction';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED direction';
   else raise notice 'STOP direction';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in direction';end if;

 begin
  update public.grid_owners set is_active=false where ediel_id='99061';
  if not found then raise exception 'NO TARGET network';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED network';
   else raise notice 'STOP network';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in network';end if;
 if exists(select from public.ediel_outbox) or exists(select from public.tenant_email_outbox) or exists(select from public.manual_email_outbox) or exists(select from gridex_first_z03.decisions) then raise exception 'unexpected effects';end if;

 declare d gridex_first_z03.decisions; t public.customer_contracts;
 begin
 d.company_id:=co;d.customer_id:=u;d.contract_id:=k;
 d.binding_id:=b;d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex');d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(r,d) is not true then raise exception 'post-sign mismatch';end if;
 if gridex_first_z03.allows_v1(r,null) is not false then raise exception 'unexpected access';end if;
 t:=r;t.customer_id:=co;
 if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'wrong customer';end if;
 d.reviewed_display_hash:=null;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'missing display';end if;
 d.reviewed_display_hash:=sha256('simulated view');
 d.reviewed_version_hash:=sha256('changed version');
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'wrong version';end if;
 d.reviewed_version_hash:=h;
 update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp() where id=b and company_id=co;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'revoked';end if;
 if exists(select from gridex_first_z03.decisions) then raise exception 'saved';end if;
 raise notice 'PASS reread after signature, wrong customer, missing display, wrong hash and revoked assignment held, no decision or dispatch';
 end;
 raise notice 'PASS stable version before and after signing, signed proof, other customer and tenant denied, no active owner or release';
end $check$;
rollback;select 1/((count(*)=0)::int) from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_basis_v1','version_signature_v1','version_stage_v1');
-- Disposable snapshot1062 only. No transport, claim, worker, approvals or persistent writes.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='800ms';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL search_path=pg_catalog;
-- Optional. In snapshot1062's single isolated transaction, before DO $fixture$ in poa_app.sql.
-- Run only inside the coordinating isolated test. No recipient or route is approved.
DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-7dlhjrq4/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;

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

do $a$
declare i int; r text; f record;
begin
 i:=0;
 for f in select p.oid,p.prosecdef from pg_proc p where p.pronamespace='gridex_first_z03'::regnamespace and p.proname in ('version_basis_v1','version_signature_v1','version_stage_v1') loop
  i:=i+1;
  foreach r in array array['anon','authenticated','service_role'] loop
   if f.prosecdef or has_function_privilege(r,f.oid,'execute') then raise exception 'unexpected access';end if;
  end loop;
 end loop;
 if i<>3 then raise exception 'missing';end if;
end $a$;

set local search_path=pg_catalog;
set local check_function_bodies=on;
do $guard$
begin
 if exists (
   select from (values
    ('public.gridex_confirm_first_z03_v1(uuid,uuid,uuid,uuid,boolean)'::regprocedure,'d1dfd7bc7d2f381917a101a8abc42eb03d5c9100fc43864484639c5389ec0602'),
    ('gridex_first_z03.preference_v1(uuid)'::regprocedure,'def6c5d0afa5c6a31720d402e80e19fe6bd7595c7e8c2ab6f9bd2f16c3c7ca4a'),
    ('gridex_first_z03.allows_v1(public.customer_contracts,uuid)'::regprocedure,'e057b90594d4a1d6cae7e91f3d508d15fdc55103cc975876bb19cd4f3e91d4ea'),
    ('gridex_first_z03.current_owner_v1(uuid)'::regprocedure,'d72184de9572787c6e9798ed51367674f92e22f9423b7c55c860447e19e0ad8c'),
    ('gridex_first_z03.source_v1(public.customer_contracts,uuid)'::regprocedure,'580d238115a044b193f1bfa51155b8450baf3b532487a5cc852c6cce273dd79d'),
    ('gridex_first_z03.version_basis_v1(uuid,uuid,uuid,uuid)'::regprocedure,'995d69bc1aff01f264ae259e0a2396b33dc77cd92ee231b511016b02bc866afb'),
    ('gridex_first_z03.version_stage_v1(uuid,uuid,uuid,uuid,bytea)'::regprocedure,'8ab36814d076b81273746b43ce591f6fd4dd409d364b2f699eb8cadd0c973c12'),
    ('gridex_first_z03.version_signature_v1(uuid,uuid,uuid,uuid,bytea)'::regprocedure,'13c427a5571ac7feea0acb941a81f2d9a4be456a156968de5a31b2ba8aec2a07')
   ) expected(routine,body_sha256)
   left join pg_proc p on p.oid=expected.routine
   where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from expected.body_sha256
 ) then raise exception 'first_review_source_changed' using errcode='55000'; end if;
end $guard$;
-- No updates, invented backfill, sensitive payloads or additional retention keys.
alter table gridex_first_z03.decisions
 add column reviewed_version_hash bytea,
 add column reviewed_display_hash bytea,
 add constraint first_review_complete check (
   (reviewed_version_hash is null and reviewed_display_hash is null) or
   (reviewed_version_hash is not null and reviewed_display_hash is not null
     and octet_length(reviewed_version_hash)=32 and octet_length(reviewed_display_hash)=32)
 );

-- The preview returns only a short summary and an opaque token. The matching
-- version is internal to the insert trigger. Both calls re-read the owner's
-- real context. Do not bind a server action to a client-supplied selection.
create function gridex_first_z03.version_material_v1(c uuid,b uuid,u uuid,k uuid)
 returns table(summary jsonb,proof bytea,basis bytea,original bytea)
 language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
 actor uuid:=auth.uid();
 login_text text:=auth.jwt()->>'session_id';
 login_id uuid;
 ctx jsonb;
 release_id uuid;
 readiness uuid;
 previous_choices uuid;
 display jsonb;
 ct public.customer_contracts;
begin
 -- The general session guard deliberately supports older JWTs without
 -- session_id. A first-choice review specifically requires one verified login.
 if actor is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or login_text is null or login_text !~ '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$'
    or public.gridex_is_current_session_allowed() is not true then
   raise exception 'first_review_denied' using errcode='42501';
 end if;
 login_id:=login_text::uuid;
 perform 1 from gridex_first_z03.owner_bindings z
   join public.company_memberships m on m.id=z.membership_id and m.company_id=c and m.user_id=actor
   join public.ediel_production_state s on s.company_id=c
   join public.companies t on t.id=c
   where z.company_id=c and z.owner_user_id=actor and z.id=b
      and z.require_platform_owner and z.revoked_at is null
   for share of m,s,t nowait;
 if not found then raise exception 'first_review_denied' using errcode='42501';end if;
 select z.snapshot_id,z.readiness_id into strict release_id,readiness
   from gridex_first_z03.owner_bindings z
   where z.id=b and z.company_id=c and z.owner_user_id=actor
      and z.require_platform_owner and z.revoked_at is null for share nowait;
 if not exists(select from gridex_first_z03.current_owner_v1(c)
    where binding_id=b and actor_id=actor and not approved)
   then raise exception 'first_review_denied' using errcode='42501';end if;
 select r.* into strict ct from public.customer_contracts r
   join public.customers a on a.company_id=r.company_id and a.id=r.customer_id
   where r.id=k and r.company_id=c and r.customer_id=u
     and r.status in ('draft','pending_signature','signature_failed') and r.signed_at is null
   for share of r,a nowait;
 -- Lock the published data and documents, then the existing intake sources.
 perform 1 from public.contract_publication_versions v
   join public.contract_publications pub on pub.id=v.contract_publication_id
   join public.tenant_contract_assignments ta on ta.id=pub.assignment_id and ta.company_id=c
   join public.contract_product_versions product on product.id=v.contract_product_version_id
   join public.price_plan_versions plan on plan.id=v.price_plan_version_id and plan.company_id=c
   join public.legal_bundle_versions bundle on bundle.id=v.legal_bundle_version_id and bundle.company_id=c
   join public.contract_price_snapshots price on price.id=ct.contract_price_snapshot_id
     and price.company_id=c and price.customer_id=u and price.contract_id=k
   where v.id=ct.contract_publication_version_id
   for share of v,pub,ta,product,plan,bundle,price nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 perform 1 from public.legal_bundle_version_documents d
   where d.legal_bundle_version_id=ct.legal_bundle_version_id order by d.id for share nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 original:=gridex_first_z03.source_v1(ct,b);
 basis:=gridex_first_z03.version_basis_v1(c,b,u,k);
 if original is null or basis is null then raise exception 'first_review_unavailable';end if;
 -- Use short internal references. Keep contact details, identity fields and the full meter id private.
 select jsonb_build_object('company',t.name,'customer',right(a.customer_reference,8),
   'contract',right(r.customer_contract_reference,8),'facility',right(p.normalized_metering_point_id,4),
   'network',g.name,'edielId',g.ediel_id,'requestedStart',r.requested_start_date,
   'mode',r.requested_start_mode,'automatic',pr.enabled,
   'paused',not ((not t.outbound_frozen and not o.globally_frozen and
      not ('ediel'=any(t.outbound_frozen_channels)) and not ('ediel'=any(o.frozen_channels))
      and not ('*'=any(t.outbound_frozen_channels)) and not ('*'=any(o.frozen_channels))) is true)),
   pr.version
 into strict display,previous_choices
 from gridex_first_z03.preference_v1(c) pr
 join public.companies t on t.id=c
 join public.customers a on a.company_id=t.id and a.id=u
 join public.customer_contracts r on r.company_id=t.id and r.customer_id=a.id and r.id=k
 join public.metering_points p on p.company_id=t.id and p.customer_id=u and p.id=r.metering_point_id
 join public.grid_owners g on g.id=p.grid_owner_id and (g.company_id is null or g.company_id=t.id)
 join public.platform_outbound_state o on o.id is true
 where pr.binding_id=b and pr.actor_id=auth.uid() and not pr.approved
   and g.ediel_id not in ('91100','91999')
   and nullif(btrim(t.name),'') is not null and nullif(btrim(g.name),'') is not null
   and a.customer_reference ~ '^customer_[0-9a-f]{32}$'
   and r.customer_contract_reference ~ '^contract_[0-9a-f]{32}$'
   and not exists(select from public.customers other where other.company_id=c and other.id<>u
     and right(other.customer_reference,8)=right(a.customer_reference,8))
   and not exists(select from public.customer_contracts other where other.company_id=c and other.id<>k
     and right(other.customer_contract_reference,8)=right(r.customer_contract_reference,8))
   and not exists(select from public.ediel_messages m where m.company_id=c
     and m.environment='production' and m.direction='outbound' and m.message_family='PRODAT' and m.message_code='Z03')
   and not exists(select from gridex_first_z03.first_messages f where f.binding_id=b)
   and not exists(select from gridex_first_z03.receipts f where f.binding_id=b)
 for share of t,a,r,p,g,o nowait;
 if previous_choices is null or display is null then raise exception 'review_unavailable';end if;

 if gridex_first_z03.version_stage_v1(c,b,u,k,basis) is distinct from 'review' then
   raise exception 'first_review_changed';end if;
 -- Lock the current login after the business rows, as in the existing
 -- portal intake path. Fail closed if revocation is in progress. Do not rely
 -- on now() for expiry after waiting for a source lock.
 perform 1 from auth.users au
   join auth.sessions ss on ss.user_id=au.id and ss.id=login_id
   join public.user_profiles up on up.id=au.id
   where au.id=actor and au.deleted_at is null and au.is_anonymous is not true
     and au.email_confirmed_at is not null and (au.banned_until is null or au.banned_until<=clock_timestamp())
     and up.user_status='active' and up.must_change_password is false
     and (ss.not_after is null or ss.not_after>clock_timestamp())
   for share of au,ss,up nowait;
 if not found then raise exception 'first_review_session_required' using errcode='42501';end if;
 -- Calling the resolver with c proves the company is allowed. Only the server
 -- can independently compare the explicit cookie, the page, and the draft.
 ctx:=public.canonical_authenticated_tenant_context(c);
 if (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
        'user_id',actor,'selected_company_id',c,'access_invariant_ok',true)) is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.read') is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.write') is not true
    or not exists(select from gridex_first_z03.current_owner_v1(c) co
       where co.binding_id=b and co.actor_id=actor and not co.approved)
    or auth.uid() is distinct from actor or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or auth.jwt()->>'session_id' is distinct from login_text
    or public.gridex_is_current_session_allowed() is not true
    or not exists(select from auth.sessions ss where ss.id=login_id and ss.user_id=actor
         and (ss.not_after is null or ss.not_after>clock_timestamp())) then
   raise exception 'first_review_session_required' using errcode='42501';
 end if;
 summary:=display;
 proof:=sha256(convert_to(jsonb_build_array('gridex/first-z03/display/3',
    c,b,u,k,actor,login_id,release_id,readiness,previous_choices,encode(original,'hex'),encode(basis,'hex'),display)::text,'UTF8'));
 return next;
exception when no_data_found or too_many_rows then raise exception 'first_review_unavailable';
end $$;
revoke all on function gridex_first_z03.version_material_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function gridex_first_z03.version_preview_v1(c uuid,b uuid,u uuid,k uuid)
 returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select jsonb_build_object('summary',x.summary,'proof',encode(x.proof,'hex'))
 from gridex_first_z03.version_material_v1(c,b,u,k) x
$$;
revoke all on function gridex_first_z03.version_preview_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- The only assignment of reviewed_version_hash is here, before the one insert.
-- Direct 79288 calls never carry a displayed token. Tenant-only bindings retain
-- their existing policy and cannot be relabelled as strict reviewed decisions.
create function gridex_first_z03.bind_review_v1() returns trigger
 language plpgsql security invoker set search_path=pg_catalog as $$
declare
 strict_owner boolean;
 packet record;
begin
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=new.binding_id and z.company_id=new.company_id and z.owner_user_id=new.actor_user_id
     and z.revoked_at is null for share nowait;
 if strict_owner is false and new.reviewed_version_hash is null and new.reviewed_display_hash is null then
   return new;
 end if;
 if strict_owner is not true or new.reviewed_version_hash is not null
    or octet_length(new.reviewed_display_hash) is distinct from 32
    or new.actor_user_id is distinct from auth.uid() then
   raise exception 'first_review_required' using errcode='42501'; end if;
 select * into strict packet from gridex_first_z03.version_material_v1(
   new.company_id,new.binding_id,new.customer_id,new.contract_id);
 if packet.proof is null or packet.proof is distinct from new.reviewed_display_hash
    or packet.basis is null or new.source_hash is distinct from packet.original
    or packet.summary->'paused' is distinct from 'false'::jsonb then
   raise exception 'first_review_changed_or_paused' using errcode='42501';end if;
 new.reviewed_version_hash:=packet.basis;
 return new;
end $$;
revoke all on function gridex_first_z03.bind_review_v1() from public,anon,authenticated,service_role;
create trigger first_z03_bind_review before insert on gridex_first_z03.decisions
 for each row execute function gridex_first_z03.bind_review_v1();

-- Keep all original authorization, order of locks and source checks from 79288.
-- Only this private path supplies the original, previously viewed display token.
create function gridex_first_z03.accept_version_v1(p_company_id uuid,p_binding_id uuid,p_customer_id uuid,p_contract_id uuid,p_seen text,p_confirm boolean)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); r public.customer_contracts; fingerprint bytea;
begin
  if p_seen is null or p_seen !~ '^[0-9a-f]{64}$' or p_confirm is not true or actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true then
    raise exception 'first_z03_confirmation_required' using errcode='42501';
  end if;
  perform 1 from gridex_first_z03.owner_bindings b
    join public.company_memberships m on m.id=b.membership_id
    join public.ediel_production_state s on s.company_id=b.company_id
    join public.companies c on c.id=b.company_id
    where b.company_id=p_company_id and b.owner_user_id=actor and b.id=p_binding_id and b.revoked_at is null
    and b.require_platform_owner for share of m,s,c nowait;
  if not found then raise exception 'first_z03_access_denied' using errcode='42501'; end if;
  perform 1 from gridex_first_z03.owner_bindings b where b.id=p_binding_id and b.revoked_at is null
    and b.require_platform_owner and b.company_id=p_company_id and b.owner_user_id=actor for update nowait;
  if not found or not exists (select from gridex_first_z03.current_owner_v1(p_company_id)
       where binding_id=p_binding_id and actor_id=actor and not approved) then
    raise exception 'first_z03_access_denied' using errcode='42501';
  end if;
  select x.* into r from public.customer_contracts x join public.customers u on u.company_id=x.company_id and u.id=x.customer_id
    where x.company_id=p_company_id and x.customer_id=p_customer_id and x.id=p_contract_id
      and x.status in ('draft','pending_signature','signature_failed') and x.signed_at is null for share of x,u nowait;
  if not found then raise exception 'first_z03_unsigned_contract_required'; end if;
  fingerprint:=gridex_first_z03.source_v1(r,p_binding_id);
  if fingerprint is null then raise exception 'first_z03_unsigned_contract_required'; end if;
  insert into gridex_first_z03.decisions(binding_id,company_id,actor_user_id,customer_id,contract_id,source_hash,decision,reviewed_display_hash)
    values(p_binding_id,p_company_id,actor,p_customer_id,p_contract_id,fingerprint,'first_production_prodat_z03',decode(p_seen,'hex'));
  if not found then raise exception 'first_review_not_stored'; end if;
  return true;
end $$;
revoke all on function gridex_first_z03.accept_version_v1(uuid,uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;


-- Only consulted for the original pair before receipt. A strict decision
-- predating this proof has no safe backfill. Do not select a replacement.
create function gridex_first_z03.selected_version_v1(
 r public.customer_contracts,d gridex_first_z03.decisions
) returns boolean language plpgsql security invoker
 set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare strict_owner boolean; ct public.customer_contracts;
begin
 if row(r.company_id,r.customer_id,r.id) is distinct from row(d.company_id,d.customer_id,d.contract_id)
   then return false;end if;
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=d.binding_id and z.company_id=d.company_id and z.owner_user_id=d.actor_user_id
     and z.revoked_at is null;
 if strict_owner is false then
   return d.reviewed_version_hash is null and d.reviewed_display_hash is null;
 end if;
 if strict_owner is not true or octet_length(d.reviewed_version_hash) is distinct from 32
    or octet_length(d.reviewed_display_hash) is distinct from 32 then return false;end if;
 -- A BEFORE contract trigger receives NEW but still reads the stored draft.
 -- Require stable facts on both sides, including the original snapshot digest.
 -- Never ask for used_at in this trigger: it is written later in the finalizer.
 select x.* into strict ct from public.customer_contracts x
   where x.id=d.contract_id and x.company_id=d.company_id and x.customer_id=d.customer_id;
 if r.ended_at is not null or r.withdrawal_requested_at is not null
   or row(r.terms_version,r.contract_version,r.start_date_source,r.requested_start_mode,
          r.calculated_earliest_start_date,r.expected_start_at,r.metering_point_id,
          r.tenant_legal_party_snapshot,r.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(r))
      is distinct from
      row(ct.terms_version,ct.contract_version,ct.start_date_source,ct.requested_start_mode,
          ct.calculated_earliest_start_date,ct.expected_start_at,ct.metering_point_id,
          ct.tenant_legal_party_snapshot,ct.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(ct))
   or (r.tenant_communication_snapshot_sha256=
         encode(sha256(convert_to(r.tenant_communication_snapshot::text,'UTF8')),'hex')
       and (r.tenant_communication_snapshot->>'locked_at')::timestamptz=coalesce(r.signed_at,r.created_at)
       and (case when r.signed_at is null then r.tenant_communication_snapshot_sha256
                 else r.signature_snapshot->>'tenant_communication_snapshot_sha256' end)=
           (case when ct.signed_at is null then ct.tenant_communication_snapshot_sha256
                 else ct.signature_snapshot->>'tenant_communication_snapshot_sha256' end))
      is not true then return false;end if;
 return gridex_first_z03.version_basis_v1(d.company_id,d.binding_id,d.customer_id,d.contract_id)
    is not distinct from d.reviewed_version_hash;
exception when no_data_found or too_many_rows or data_exception then return false;
end $$;
revoke all on function gridex_first_z03.selected_version_v1(public.customer_contracts,gridex_first_z03.decisions) from public,anon,authenticated,service_role;

-- Scope the additional lookup with CASE, independently of planner predicate
-- order. Leave the existing post-receipt predicate byte-for-byte unchanged.
create or replace function gridex_first_z03.allows_v1(r public.customer_contracts, mid uuid)
returns boolean language sql security definer set search_path=pg_catalog as $$
  select exists (
    select from gridex_first_z03.current_owner_v1(r.company_id) b
    join gridex_first_z03.decisions d on d.binding_id=b.binding_id and d.company_id=r.company_id
    left join gridex_first_z03.first_messages k on k.binding_id=d.binding_id
    left join gridex_first_z03.receipts ok on ok.binding_id=d.binding_id
    where b.approved and (
      (ok.binding_id is not null and d.contract_id<>r.id)
      or (ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
        and (r.signed_at is null or r.signed_at>=d.decided_at)
        and (k.message_id is null or mid is null or k.message_id=mid)
        and d.source_hash=gridex_first_z03.source_v1(r,b.binding_id)
        and case when ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
          then gridex_first_z03.selected_version_v1(r,d) else false end)
    )
  )
$$;

do $checks$
declare co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 n int;
begin
 select count(*) into n from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_preview_v1','version_material_v1','bind_review_v1','accept_version_v1','selected_version_v1')
 and not exists(select from (values('anon'),('authenticated'),('service_role')) a(r) where has_function_privilege(a.r,pg_proc.oid,'execute'));
 if n<>5 then raise exception 'unexpected access %',n;end if;
 begin
  perform gridex_first_z03.version_preview_v1(co,b,u,k);
  raise exception 'unexpected preview';
 exception when insufficient_privilege then null;
 end;
 begin
  perform gridex_first_z03.accept_version_v1(co,b,u,k,repeat('0',64),true);
  raise exception 'unexpected version';
 exception when insufficient_privilege then null;
 end;
 if exists(select from gridex_first_z03.decisions) then raise exception 'unexpected decision';end if;
 raise notice 'PASS 5 private functions and two rejected reads, no decision';
end $checks$;
DO $enrich1067$
DECLARE
 co CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 cu CONSTANT uuid:='10610000-0000-4000-8000-000000000002';
 si CONSTANT uuid:='10610000-0000-4000-8000-000000000004';
 mp CONSTANT uuid:='10610000-0000-4000-8000-000000000005';
 ct CONSTANT uuid:='10610000-0000-4000-8000-000000000007';
 ow CONSTANT uuid:='10670000-0000-4000-8000-000000000001';
 old_es CONSTANT uuid:='10670000-0000-4000-8000-000000000002';
 own_es CONSTANT uuid:='10670000-0000-4000-8000-000000000003';
 contract_row public.customer_contracts%ROWTYPE;
 before_source jsonb;
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17 OR current_database()<>'snapshot1062'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR inet_client_addr() IS NOT NULL
    OR current_setting('session_replication_role')<>'origin' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'enrich1067_not_isolated_seed'; END IF;
 PERFORM FROM public.companies WHERE id=co AND slug='provbolag-1061' AND name='Provbolag 1061'
    AND operating_environment='test' AND is_active AND status='active' AND lifecycle_status='active'
    AND outbound_frozen AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
    AND NOT live_ediel_enabled AND NOT ediel_production_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_scope'; END IF;
 PERFORM FROM public.customers WHERE id=cu AND company_id=co AND source='seed1061' AND customer_type='private'
    AND is_test_data AND status='active' AND archived_at IS NULL AND anonymized_at IS NULL
    AND merged_into_customer_id IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_customer'; END IF;
 SELECT * INTO STRICT contract_row FROM public.customer_contracts WHERE id=ct AND company_id=co AND customer_id=cu
    AND site_id=si AND customer_site_id=si AND metering_point_id=mp AND signed_at IS NULL
    AND status='pending_signature' AND start_date_source='internal_offer_switch' FOR SHARE;
 before_source:=gridex_contract_source_intake.bound_v1(contract_row,NULL::text);
 IF (before_source ?& ARRAY['identity','name','point','network','address','date'] AND NOT before_source ? 'gap') IS NOT TRUE
    OR EXISTS(SELECT FROM public.customer_contracts WHERE company_id=co AND id<>ct)
    OR EXISTS(SELECT FROM public.grid_owners WHERE company_id=co OR id=ow OR ediel_id='99061' OR owner_code='QXZ1067')
    OR EXISTS(SELECT FROM public.electricity_suppliers WHERE company_id=co OR id IN (old_es,own_es))
 THEN RAISE EXCEPTION 'enrich1067_seed_changed'; END IF;
 INSERT INTO public.grid_owners(id,company_id,name,owner_code,ediel_id,environment,source)
 VALUES(ow,co,'Provnät 1067','QXZ1067','99061','test','enrich1067');
 INSERT INTO public.electricity_suppliers(id,company_id,name,is_active,is_own_supplier)
 VALUES(old_es,co,'Tidigare provleverantör 1067',true,false),(own_es,co,'Provbolag 1061',true,true);
 -- The point is the authoritative input here. Do not assign canonical site geography or infer it from a postal address.
 UPDATE public.metering_points SET grid_owner_id=ow, grid_owner_name='Provnät 1067'
 WHERE id=mp AND company_id=co AND customer_id=cu AND site_id=si AND customer_site_id=si
   AND meter_point_id='000000000000001061' AND status='active' AND is_test_data
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND grid_owner_name IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_meter_changed'; END IF;
 -- Trigger gridex_normalize_customer_site_current_supplier_unknown_v1 converts true to false when the name is present.
 UPDATE public.customer_sites SET current_supplier_id=old_es,current_supplier_name='Tidigare provleverantör 1067'
 WHERE id=si AND company_id=co AND customer_id=cu AND is_test_data AND facility_id='000000000000001061'
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND selected_grid_owner_id IS NULL AND current_supplier_unknown IS TRUE
   AND current_supplier_name IS NULL AND current_supplier_id IS NULL AND current_supplier_org_number IS NULL
   AND current_supplier_ediel_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_site_changed'; END IF;
 IF NOT EXISTS (
   SELECT FROM public.customer_sites s
   JOIN public.metering_points m ON (m.company_id,m.customer_id,m.site_id)=(s.company_id,s.customer_id,s.id)
   JOIN public.grid_owners o ON o.id=coalesce(m.grid_owner_id,s.grid_owner_id) AND o.company_id=s.company_id
   JOIN public.electricity_suppliers a ON a.id=s.current_supplier_id AND a.company_id=s.company_id
   JOIN public.electricity_suppliers b ON b.company_id=s.company_id AND b.is_own_supplier AND b.is_active
   WHERE s.company_id=co AND s.customer_id=cu AND s.id=si AND m.id=mp AND o.id=ow AND o.environment='test'
     AND o.ediel_id=m.grid_owner_ediel_id AND o.ediel_id=s.grid_owner_ediel_id AND o.is_active
     AND NOT o.verified_for_customer_flow AND NOT o.supplier_switch_ready
     AND NOT s.current_supplier_unknown AND s.current_supplier_name=a.name AND a.id=old_es AND a.is_active
     AND NOT a.is_own_supplier AND b.id=own_es AND b.name='Provbolag 1061')
   OR gridex_contract_source_intake.bound_v1(contract_row,NULL::text) IS DISTINCT FROM before_source
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.supplier_switch_requests)
   OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.outbound_requests)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'enrich1067_unsafe_result'; END IF;
END $enrich1067$;

DO $secondpoint$
DECLARE
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 s uuid:='10820000-0000-4000-8000-000000000004';p uuid:='10820000-0000-4000-8000-000000000005';
 ow uuid:='10670000-0000-4000-8000-000000000001';facility text:='000000000000001082';
BEGIN
 IF NOT EXISTS(select from public.companies where id=co and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
 OR EXISTS(select from gridex_first_z03.owner_bindings)
 THEN RAISE EXCEPTION 'fixture_not_isolated';END IF;
 INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,facility_id,price_area_code,grid_area_code,grid_owner_ediel_id,is_test_data,protected_identity)
 VALUES(s,co,u,'Extra fiktiv provanläggning 1082',facility,'SE3','QXZ','99061',true,false);
 INSERT INTO public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,
   ediel_metering_point_id,price_area,price_area_code,grid_area_code,grid_owner_ediel_id,status,is_test_data,grid_owner_id,grid_owner_name,product_direction)
 VALUES(p,co,u,s,s,facility,facility,facility,'SE3','SE3','QXZ','99061','active',false,ow,'Provnät 1067','consumption');
END $secondpoint$;
-- Observer on one frozen synthetic contract only. Never return different data.
create function pg_temp.observe_contract() returns trigger language plpgsql set search_path=pg_catalog as $probe$
declare d gridex_first_z03.decisions; t public.customer_contracts;
begin
 if new.id<>'10640000-0000-4000-8000-000000000007' or old.signed_at is not null or new.signed_at is null then return new;end if;
 if not exists(select from public.companies where id=new.company_id and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
  or exists(select from gridex_first_z03.decisions) then raise exception 'not an isolated fixture';end if;
 d.company_id:=old.company_id;d.customer_id:=old.customer_id;d.contract_id:=old.id;
 d.binding_id:='10610000-0000-4000-8000-000000000099';d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex'); d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(old,d) is not true then raise exception 'initial mismatch';end if;
 if gridex_first_z03.selected_version_v1(new,d) is not true then raise exception 'signature mismatch';end if;
 t:=new; t.terms_version:='changed';if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'terms';end if;
 t:=new; t.customer_id:=old.company_id;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'customer';end if;
 t:=new; t.expected_start_at:=new.starts_at+1;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'start';end if;
 t:=new; t.tenant_communication_snapshot_sha256:=repeat('1',64);if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'snapshot';end if;
 d.reviewed_version_hash:=null; if gridex_first_z03.selected_version_v1(new,d) is not false then raise exception 'legacy';end if;
 perform set_config('draft1081.observed','ok',true);
 raise notice 'PASS before trigger compares real OLD and NEW, rejects five changes and stores no decision';
 return new;
end $probe$;
create trigger first_z03_before_contract_proof before update on public.customer_contracts for each row execute function pg_temp.observe_contract();
DO $fixture$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 site constant uuid:='10820000-0000-4000-8000-000000000004';
 point constant uuid:='10820000-0000-4000-8000-000000000005';
 offer constant uuid:='10640000-0000-4000-8000-000000000006';
 ct constant uuid:='10640000-0000-4000-8000-000000000007';
 req constant uuid:='10640000-0000-4000-8000-000000000008';
 prod constant uuid:='10640000-0000-4000-8000-000000000010';
 pv constant uuid:='10640000-0000-4000-8000-000000000011';
 plan_id constant uuid:='10640000-0000-4000-8000-000000000012';
 ppv constant uuid:='10640000-0000-4000-8000-000000000013';
 lb constant uuid:='10640000-0000-4000-8000-000000000014';
 ta constant uuid:='10640000-0000-4000-8000-000000000015';
 pub_id constant uuid:='10640000-0000-4000-8000-000000000016';
 cpv constant uuid:='10640000-0000-4000-8000-000000000017';
 snap constant uuid:='10640000-0000-4000-8000-000000000018';
 addr constant text:='testkund@seed1061.invalid';
 facility constant text:='000000000000001082';
 activation constant date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date + 90;
 proof constant text:=encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex');
 pricing constant jsonb:=jsonb_build_object(
   'snapshot_schema','gridex_contract_pricing_v6_selection','schema_version','gridex_contract_pricing_v6_selection',
   'contract_type','variable_monthly','energy_direction','consumption','pricing_model','spot',
   'price_area','SE3','vat_rate',0.25,'base_price_components_snapshot',
   jsonb_build_array(jsonb_build_object('source_type','spot','label','Provpris','weight_percent',100,'price_area','SE3')),
   'price_components_snapshot','[]'::jsonb,'price_option_reference','test-1064',
   'invoice_delivery_method','email','selected_component_references','[]'::jsonb,'invoice_fee_sek',0);
 doc jsonb; publication jsonb; modules text[]; cid text; stored public.customer_contracts; sources jsonb;

 original_ct constant uuid:='10610000-0000-4000-8000-000000000007';
 original_req constant uuid:='10610000-0000-4000-8000-000000000008';
 profile jsonb; profile_hash text; docs jsonb; bundle_hash text;
 receipt jsonb; ans jsonb; terms jsonb; result jsonb; poa uuid; job uuid;
BEGIN
 IF current_setting('server_version_num')::integer/10000 <> 17 OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('session_replication_role')<>'origin'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_database()<>'snapshot1062' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR NOT EXISTS(SELECT FROM public.companies WHERE id=co AND operating_environment='test' AND outbound_frozen
       AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
       AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
    OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR NOT EXISTS(SELECT FROM public.customers WHERE id=cu AND source='seed1061' AND company_id=co AND customer_type='private')
    OR NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=original_req
      AND customer_id=cu AND customer_contract_id=original_ct AND used_at IS NULL AND token_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')
      AND revoked_at IS NULL AND NOT metadata ? 'accepted_order')
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND company_id=co AND customer_id=cu
       AND start_date_source='internal_offer_switch' AND signed_at IS NULL AND status='pending_signature')
    OR gridex_ediel_readiness.new_business_gate_enabled_v1()
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54')
 THEN RAISE EXCEPTION 'queue1064_wrong_snapshot_or_unfrozen'; END IF;

 IF EXISTS(SELECT FROM public.customer_contracts WHERE id=ct)
   OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=req OR token_hash=proof)
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'queue1064_fixture_already_used'; END IF;
 -- Separate synthetic offer and unsigned request. The earlier customer's contract remains untouched.
 INSERT INTO public.price_plans(id,company_id,name,plan_code) VALUES(plan_id,co,'Provpris','plan-1064');
 INSERT INTO public.price_plan_versions(id,company_id,price_plan_id,version_number,content_sha256,snapshot_json,status,locked_at,published_at)
 VALUES(ppv,co,plan_id,1,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),pricing,'published',now(),now());
 INSERT INTO public.contract_products(id,company_id,product_code,name,product_category,status,energy_direction)
 VALUES(prod,co,'prod-1064','Provmånad','electricity','active','consumption');
 INSERT INTO public.contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,
   price_plan_id,price_plan_version_id,binding_months,notice_months,price_areas,automatic_renewal,power_of_attorney_required,
   commercial_snapshot,content_sha256,status,locked_at,approved_at,energy_direction)
 VALUES(pv,prod,1,'private','variable_monthly','spot',plan_id,ppv,0,1,ARRAY['SE3'],false,true,
   pricing,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'approved',now(),now(),'consumption')
 RETURNING required_legal_modules INTO modules;
 IF NOT ('withdrawal_right'=ANY(modules)) OR cardinality(modules)<1 THEN RAISE EXCEPTION 'seed1064_missing_terms'; END IF;
 INSERT INTO public.contract_price_options(company_id,contract_product_version_id,price_plan_version_id,option_reference,
   option_code,customer_name,contract_type,binding_months,notice_months,auto_renew_enabled,status)
 VALUES(co,pv,ppv,'test-1064','test-1064','Provval','variable_monthly',0,1,false,'active');

 IF array_position(modules,'power_of_attorney') IS NULL THEN RAISE EXCEPTION 'queue1064_no_authority_module'; END IF;
 SELECT public.gridex_company_legal_profile_defaults(to_jsonb(c)) INTO STRICT profile FROM public.companies c WHERE c.id=co;
 profile_hash:=encode(sha256(convert_to(profile::text,'UTF8')),'hex');
 SELECT jsonb_agg(jsonb_build_object(
   'module_key',k,'title',title,'rendered_body',body,'origin','legacy_tenant_document',
   'legal_template_version_id',NULL,'tenant_legal_override_id',NULL,'template_version','villkor-7',
   'tenant_customized',false,'unresolved_variables','[]'::jsonb,
   'rendered_sha256',encode(sha256(convert_to(title||E'\n'||body,'UTF8')),'hex'),'sort_order',i*10) ORDER BY i)
 INTO docs FROM (
    SELECT k,i,'Provdokument '||k AS title,
      CASE WHEN k='power_of_attorney' THEN 'Endast syntetiskt prov. Fullmakt för leverantörsbyte och inhämtning av anläggningsuppgifter på provanläggningen.'
       ELSE 'Provtext '||k END AS body
    FROM unnest(modules) WITH ORDINALITY AS u(k,i)) q;
 bundle_hash:=encode(sha256(convert_to(jsonb_build_object('schema','gridex_legal_bundle_v5','company_id',co,
   'contract_product_version_id',pv,'profile_sha256',profile_hash,'required_modules',modules,'documents',docs)::text,'UTF8')),'hex');
 doc:=jsonb_build_object('schema','gridex_legal_bundle_v5','required_modules',modules,'tenant_legal_profile',profile,
   'tenant_legal_profile_sha256',profile_hash,'documents',docs);
 INSERT INTO public.legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,
   rendered_snapshot,content_sha256,status,published_at,locked_at,tenant_legal_profile_snapshot,tenant_legal_profile_sha256)
 VALUES(lb,co,pv,7,'ops_standard',doc,bundle_hash,'published',now(),now(),profile,profile_hash);
 INSERT INTO public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,template_version,
   rendered_body,content_sha256,sort_order,origin)
 SELECT lb,x->>'module_key',x->>'title',x->>'template_version',x->>'rendered_body',x->>'rendered_sha256',
   (x->>'sort_order')::int,x->>'origin' FROM jsonb_array_elements(docs) x;
 INSERT INTO public.tenant_contract_assignments(id,company_id,contract_product_version_id,status,internal_sales_allowed)
 VALUES(ta,co,pv,'active',true);
 INSERT INTO public.tenant_contract_channels(assignment_id,channel,status) VALUES(ta,'internal','active');
 INSERT INTO public.contract_publications(id,assignment_id,channel,status) VALUES(pub_id,ta,'internal','published');
 publication:=jsonb_build_object('source_contract_offer_id',offer,'commercial_snapshot',pricing,'legal_snapshot',doc);
 INSERT INTO public.contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,customer_type,channel,publication_snapshot,offer_reference,
   content_sha256,status,published_at,locked_at,energy_direction)
 VALUES(cpv,pub_id,1,pv,plan_id,ppv,lb,'private','internal',publication,'test-offer-1064',
   encode(sha256(convert_to(publication::text,'UTF8')),'hex'),'published',now(),now(),'consumption');
 INSERT INTO public.contract_offers(id,company_id,name,slug,offer_version,status,lifecycle_status,is_active,
   contract_product_id,contract_product_version_id,price_plan_id,price_plan_version_id,legal_bundle_version_id,
   customer_type,contract_type,energy_direction,commercial_snapshot,terms_version,power_of_attorney_required,
   power_of_attorney_mode,vat_rate,invoice_fee_sek,monthly_fee_sek,default_binding_months,default_notice_months,automatic_renewal)
 VALUES(offer,co,'Provavtal','prov-1064','v1','active','published',true,prod,pv,plan_id,ppv,lb,'private','variable_monthly',
   'consumption',pricing,'terms-7',true,'always_required',0.25,0,0,0,1,false);
 INSERT INTO public.customer_contracts(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
   contract_offer_id,contract_product_id,contract_product_version_id,contract_publication_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,source_type,status,contract_name,contract_type,
   energy_direction,offer_reference,commercial_snapshot,price_snapshot,monthly_fee_sek,invoice_fee_sek,binding_months,
   notice_months,optional_fee_lines,agreement_channel,starts_at,expected_start_at,requested_start_date,requested_start_mode,
   calculated_earliest_start_date,start_date_source,contract_version,terms_version,auto_renew_enabled,metadata)
 VALUES(ct,co,cu,site,site,point,offer,prod,pv,cpv,plan_id,ppv,lb,'catalog','pending_signature','Provavtal','variable_monthly',
   'consumption','test-offer-1064',pricing,pricing,0,0,0,1,'[]','internal',activation,activation,activation,'earliest_possible',
   activation,'internal_offer_switch','v1','terms-7',false,'{"source_of_truth":"contract_price_options","price_option_reference":"test-1064"}');
 INSERT INTO public.contract_price_snapshots(id,company_id,contract_id,customer_id,source,price_plan_version_id,
   pricing_model,base_price_components_snapshot,price_components_snapshot,snapshot_json,valid_from,
   snapshot_schema_version,price_option_reference,invoice_delivery_method,snapshot_hash,snapshot_quality)
 VALUES(snap,co,ct,cu,'internal_customer_contract_selection',ppv,'spot',pricing->'base_price_components_snapshot','[]',
   pricing,activation,'gridex_contract_pricing_v6_selection','test-1064','email',
   encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'canonical');
 UPDATE public.customer_contracts SET contract_price_snapshot_id=snap WHERE id=ct AND company_id=co AND customer_id=cu RETURNING * INTO STRICT stored;
 sources:=gridex_contract_source_intake.bound_v1(stored,NULL::text);
 IF (sources ?& ARRAY['identity','name','point','network','address','date'] AND NOT (sources ? 'gap')
     AND stored.starts_at=activation AND stored.signed_at IS NULL AND stored.terms_version='terms-7'
     AND stored.contract_version='v1' AND stored.start_date_source='internal_offer_switch'
     AND EXISTS(SELECT FROM public.contract_price_snapshots p WHERE p.id=snap AND p.contract_id=ct AND p.company_id=co
          AND p.snapshot_hash=encode(sha256(convert_to(p.snapshot_json::text,'UTF8')),'hex'))
     AND EXISTS(SELECT FROM public.companies c WHERE c.id=co AND c.status='active' AND c.lifecycle_status='active'
          AND c.operating_environment='test' AND c.live_ediel_enabled IS FALSE AND c.outbound_frozen)
 ) IS NOT TRUE THEN RAISE EXCEPTION 'seed1061_scope_incomplete %',sources->>'gap'; END IF;
 INSERT INTO public.customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,
   recipient_email,channel,expires_at)
 VALUES(req,co,cu,ct,proof,addr,'internal',clock_timestamp()+interval '1 day');

 insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
 values('10610000-0000-4000-8000-000000000099',co,gen_random_uuid(),'10970000-0000-4000-8000-000000000003',now(),now(),gen_random_uuid(),gen_random_uuid());
 if exists(select from gridex_first_z03.current_owner_v1(co)) then raise exception 'unexpected live owner';end if;
 perform set_config('draft1081.prior',coalesce(encode(gridex_first_z03.version_basis_v1(co,'10610000-0000-4000-8000-000000000099',cu,ct),'hex'),''),true);
 receipt:=public.gridex_get_customer_contract_signature_receipt_v1(proof);
 ans:=jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',receipt#>>'{order_terms,payment_obligation,version}'),
   'switch_review',jsonb_build_object('review',receipt#>>'{switch_start,review}','early_version',NULL));
 terms:=receipt#>'{order_terms,production_receipt_terms}';
 IF terms IS NOT NULL THEN
   ans:=ans||jsonb_build_object('production_receipt_terms',jsonb_build_object('id',terms->>'id','sha256',terms->>'sha256','accepted',false));
 END IF;

 result:=public.gridex_finalize_customer_contract_signature_v4(proof,encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),
     'queue1064-poa','192.0.2.61',true,ARRAY['supplier_switch','facility_information_lookup'],'ops_online_poa_v1','Z04',ans);
 poa:=(result->>'power_of_attorney_id')::uuid;
 IF result->'already_signed' IS DISTINCT FROM 'false'::jsonb OR poa IS NULL THEN RAISE EXCEPTION 'queue1064_expected_new_poa'; END IF;
 SELECT j.id INTO STRICT job FROM public.customer_operation_jobs j WHERE j.company_id=co AND j.customer_id=cu
    AND j.payload->>'online_poa_id'=poa::text AND j.payload->>'signature_request_id'=req::text
    AND j.job_type='start_supplier_switch' AND j.idempotency_key='contract-signed:'||ct::text
    AND j.review_reason_code='poa_archive_pending' AND j.status='blocked' AND j.attempts=0;
 IF NOT EXISTS(SELECT FROM public.powers_of_attorney p JOIN public.customer_contracts c ON c.id=p.customer_contract_id
     AND c.company_id=p.company_id AND c.customer_id=p.customer_id
     JOIN public.legal_bundle_version_documents d ON d.id=p.legal_bundle_version_document_id AND d.legal_bundle_version_id=lb
     WHERE p.id=poa AND p.status='signed' AND c.id=ct AND c.company_id=co AND c.customer_id=cu AND c.status='signed'
       AND p.accepted_at=c.signed_at AND p.signed_scope_snapshot='["supplier_switch","facility_information_lookup"]'::jsonb
       AND p.fullmakt_snapshot=c.signature_snapshot->'power_of_attorney_snapshot'
       AND p.evidence_payload->>'signature_request_id'=req::text
       AND p.evidence_payload->>'signature_snapshot_sha256'=c.signature_snapshot_sha256
       AND p.evidence_payload->>'legal_document_sha256'=d.content_sha256 AND d.module_key='power_of_attorney'
       AND p.document_id IS NULL AND p.revoked_at IS NULL AND p.expires_at>c.starts_at)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='supplier_switch' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='facility_information_lookup' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND status='pending_signature' AND signed_at IS NULL)
    OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=original_req AND used_at IS NOT NULL)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'queue1064_unbound_or_unexpected_output'; END IF;
 PERFORM set_config('queue1064.poa',poa::text,true);
 PERFORM set_config('queue1064.job',job::text,true);
END $fixture$;

do $check$
declare
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 h bytea; r public.customer_contracts; sig bytea;
begin
 select * into strict r from public.customer_contracts c where c.id=k and c.customer_id=u and c.company_id=co;
 h:=gridex_first_z03.version_basis_v1(co,b,u,k);
 sig:=gridex_first_z03.version_signature_v1(co,b,u,k,coalesce(h,sha256('wrong')));
 if gridex_first_z03.version_stage_v1(co,b,u,k,coalesce(h,sha256('wrong'))) is not null then raise exception 'unbound stage';end if;

 if current_setting('draft1081.observed',true) is distinct from 'ok' then raise exception 'missed trigger';end if;
 if h is null or octet_length(h)<>32 then raise exception 'missing basis';end if;
 if encode(h,'hex') is distinct from current_setting('draft1081.prior') then raise exception 'changed basis';end if;
 if sig is null or octet_length(sig)<>32 then raise exception 'missing signature';end if;
 if gridex_first_z03.version_signature_v1(co,b,u,k,sha256('wrong')) is not null or
    gridex_first_z03.version_signature_v1(co,b,co,k,h) is not null or gridex_first_z03.version_signature_v1(u,b,u,k,h) is not null then
  raise exception 'unexpected wrong person';end if;

 begin
  update public.customer_contracts set terms_version='terms-8' where id=k;
  if not found then raise exception 'NO TARGET terms';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED terms';
   else raise exception 'missing immutability for terms';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:terms_version' then raise; end if;raise notice 'STOP immutable terms';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in terms';end if;

 begin
  update public.customer_contracts set contract_version='v2' where id=k;
  if not found then raise exception 'NO TARGET contract';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED contract';
   else raise notice 'STOP contract';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in contract';end if;

 begin
  update public.customer_sites set grid_owner_ediel_id='99062' where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET owner';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED owner';
   else raise notice 'STOP owner';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in owner';end if;

 begin
  update public.customer_sites set grid_area_code='QXY' where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET area';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED area';
   else raise notice 'STOP area';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in area';end if;

 begin
  update public.customer_contract_signature_requests set metadata=metadata-'accepted_switch_basis' where customer_contract_id=k;
  if not found then raise exception 'NO TARGET request';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED request';
   else raise notice 'STOP request';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in request';end if;

 begin
  update public.customer_sites set protected_identity=true where id=r.customer_site_id;
  if not found then raise exception 'NO TARGET protection';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED protection';
   else raise notice 'STOP protection';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in protection';end if;

 begin
  update public.customer_contracts set ends_at=starts_at+31 where id=k;
  if not found then raise exception 'NO TARGET expiry';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED expiry';
   else raise exception 'missing immutability for expiry';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:ends_at' then raise; end if;raise notice 'STOP immutable expiry';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in expiry';end if;

 begin
  update public.customer_contracts set price_plan_version_id=null where id=k;
  if not found then raise exception 'NO TARGET price';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED price';
   else raise exception 'missing immutability for price';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:price_plan_version_id' then raise; end if;raise notice 'STOP immutable price';
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in price';end if;

 begin
  update public.customer_contract_signature_requests set revoked_at=now() where customer_contract_id=k;
  if not found then raise exception 'NO TARGET revoke';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED revoke';
   else raise notice 'STOP revoke';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in revoke';end if;

 begin
  update public.metering_points set is_test_data=true where id=r.metering_point_id;
  if not found then raise exception 'NO TARGET test';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED test';
   else raise notice 'STOP test';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in test';end if;

 begin
  update public.metering_points set product_direction='production' where id=r.metering_point_id;
  if not found then raise exception 'NO TARGET direction';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED direction';
   else raise notice 'STOP direction';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in direction';end if;

 begin
  update public.grid_owners set is_active=false where ediel_id='99061';
  if not found then raise exception 'NO TARGET network';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise exception 'FAILED network';
   else raise notice 'STOP network';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in network';end if;
 if exists(select from public.ediel_outbox) or exists(select from public.tenant_email_outbox) or exists(select from public.manual_email_outbox) or exists(select from gridex_first_z03.decisions) then raise exception 'unexpected effects';end if;

 declare d gridex_first_z03.decisions; t public.customer_contracts;
 begin
 d.company_id:=co;d.customer_id:=u;d.contract_id:=k;
 d.binding_id:=b;d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex');d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(r,d) is not true then raise exception 'post-sign mismatch';end if;
 if gridex_first_z03.allows_v1(r,null) is not false then raise exception 'unexpected access';end if;
 t:=r;t.customer_id:=co;
 if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'wrong customer';end if;
 d.reviewed_display_hash:=null;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'missing display';end if;
 d.reviewed_display_hash:=sha256('simulated view');
 d.reviewed_version_hash:=sha256('changed version');
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'wrong version';end if;
 d.reviewed_version_hash:=h;
 update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp() where id=b and company_id=co;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'revoked';end if;
 if exists(select from gridex_first_z03.decisions) then raise exception 'saved';end if;
 raise notice 'PASS reread after signature, wrong customer, missing display, wrong hash and revoked assignment held, no decision or dispatch';
 end;
 raise notice 'PASS stable version before and after signing, signed proof, other customer and tenant denied, no active owner or release';
end $check$;
rollback;select 1/((count(*)=0)::int) from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_basis_v1','version_signature_v1','version_stage_v1');