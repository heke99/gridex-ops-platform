-- Standalone, only via local pg1075 query (ON_ERROR_STOP). Test rows only.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='800ms';
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-wy08mj5t/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;
DO $guard$
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17
  OR inet_client_addr() IS NOT NULL OR current_setting('session_replication_role')<>'origin'
  OR (SELECT count(*) FROM public.companies)<>1 OR NOT EXISTS(
   SELECT FROM public.companies WHERE id='10610000-0000-4000-8000-000000000001'
    AND operating_environment='test' AND outbound_frozen AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
  OR EXISTS(SELECT FROM auth.users) OR EXISTS(SELECT FROM auth.sessions)
  OR EXISTS(SELECT FROM public.user_profiles) OR EXISTS(SELECT FROM public.admin_users)
  OR EXISTS(SELECT FROM gridex_first_z03.owner_bindings)
  OR coalesce(current_setting('request.jwt.claims',true),'') NOT IN ('','{}')
 THEN RAISE EXCEPTION 'synthetic-only context required'; END IF;
END$guard$;
 INSERT INTO public.permissions(key,name,description,category,is_active)
 VALUES ('switching.read','Läsa switchärenden','Kan se leverantörsbyten.',NULL,true)
 ON CONFLICT(key) DO NOTHING;
 INSERT INTO public.permissions(key,name,description,category,is_active)
 VALUES ('switching.write','Ändra switchärenden','Kan skapa och ändra leverantörsbyten.',NULL,true)
 ON CONFLICT(key) DO NOTHING;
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


-- Only in the guarded, rolled-back synthetic transaction, before mock claims exist.
INSERT INTO public.companies(id,name,legal_name,slug,status,operating_environment,customer_number_prefix,
   contract_number_prefix,outbound_frozen,outbound_frozen_channels,outbound_freeze_reason)
 VALUES('11320000-0000-4000-8000-000000000002','Provbolag 1132','Provbolag 1132','provbolag-1132','active','test','WX','WY',true,
   ARRAY['ediel','manual_email','customer_email','invoice_export','webhook'],'Isolerat prov utan transport');
DO $isolation$
BEGIN
 IF (SELECT count(*) FROM public.companies)<>2 OR EXISTS (
   SELECT FROM public.companies WHERE (operating_environment='test' AND outbound_frozen
     AND NOT ediel_production_enabled AND NOT live_ediel_enabled) IS NOT TRUE)
   OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_z03.receipts)
   OR EXISTS(SELECT FROM gridex_first_z03.automation_choices)
   OR has_function_privilege('authenticated','gridex_first_z03.accept_version_v1(uuid,uuid,uuid,uuid,text,boolean)','EXECUTE')
   OR has_function_privilege('authenticated','gridex_first_z03.version_preview_v1(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'expected two frozen companies, no prior decisions and private helper functions'; END IF;
END$isolation$;
DO $mock$
DECLARE
 actor uuid := gen_random_uuid();
 sid uuid := gen_random_uuid();
 expired uuid := gen_random_uuid();
 addr text := actor::text||'@example.invalid';
BEGIN
 INSERT INTO auth.users(id,email,email_confirmed_at) VALUES(actor,addr,now());
 INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(actor,addr,'Synthetic 1102','active');
 INSERT INTO public.admin_users(user_id,role,is_active) VALUES(actor,'super_admin',true);
 INSERT INTO auth.sessions(id,user_id,not_after) VALUES(sid,actor,now()+interval '1 hour'),(expired,actor,now()-interval '1 minute');
 PERFORM set_config('context1102.subject', actor::text,true);
 PERFORM set_config('context1102.expired', expired::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',sid)::text,true);
END$mock$;
SET LOCAL ROLE authenticated;
DO $positive$
DECLARE
 actor uuid := current_setting('context1102.subject')::uuid;
 co constant uuid := '10610000-0000-4000-8000-000000000001';
 ctx jsonb;
BEGIN
 IF current_user<>'authenticated' OR auth.role() IS DISTINCT FROM 'authenticated'
    OR auth.uid() IS DISTINCT FROM actor OR auth.jwt()->>'session_id' IS NULL
    OR public.gridex_is_current_session_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'live synthetic session failed'; END IF;
 ctx := public.canonical_authenticated_tenant_context(co);
 IF (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
        'user_id',actor,'selected_company_id',co,'access_invariant_ok',true)) IS NOT TRUE
 THEN RAISE EXCEPTION 'context mismatch'; END IF;
 IF public.gridex_actor_has_company_permission(actor,co,'switching.read') IS NOT TRUE
 OR public.gridex_actor_has_company_permission(actor,co,'switching.write') IS NOT TRUE
 THEN RAISE EXCEPTION 'missing switching permission'; END IF;
 IF (ctx->'active_permission_keys' @> '["switching.read","switching.write"]'::jsonb) IS NOT TRUE
 OR public.canonical_authenticated_tenant_context(gen_random_uuid())->>'selected_company_id' IS NOT NULL
 THEN RAISE EXCEPTION 'catalogue or unknown company mismatch'; END IF;
END$positive$;

RESET ROLE;
SAVEPOINT member;
do $member$
declare c uuid:='10610000-0000-4000-8000-000000000001'; a uuid:=auth.uid(); m uuid; b uuid; closed timestamptz;
begin
 insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
 values(c,a,'owner','active',true,now()) returning id into strict m;
 if gridex_ediel_ack_replay.archive_member_v1(c,a,true) is not true or gridex_ediel_readiness.actor_is_super_admin_v1(a) is not true
  then raise exception 'expected isolated owner role'; end if;
 insert into gridex_first_z03.owner_bindings(company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
 values(c,m,a,now(),now(),gen_random_uuid(),gen_random_uuid()) returning id into strict b;
 if exists(select from gridex_first_z03.current_owner_v1(c)) then raise exception 'nonlive owner accepted';end if;
 declare old_id uuid;u uuid;view jsonb;
 begin
  select id,customer_id into strict old_id,u from public.customer_contracts where company_id=c;
  begin
   perform public.gridex_confirm_first_z03_v1(c,b,u,old_id,true);
   raise exception 'old five-argument method accepted frozen company';
  exception when insufficient_privilege then
    if sqlerrm<>'first_z03_access_denied' then raise;end if;
  end;
  begin
   view:=gridex_first_z03.version_preview_v1(c,b,u,old_id);
   raise exception 'reviewed an unapproved company';
  exception when insufficient_privilege then
    if sqlerrm<>'first_review_denied' then raise;end if;
  end;
  begin
   perform gridex_first_z03.accept_version_v1(c,b,u,old_id,repeat('0',64),true);
   raise exception 'new method accepted a frozen company';
  exception when insufficient_privilege then
    if sqlerrm<>'first_z03_access_denied' then raise;end if;
  end;
  if exists(select from gridex_first_z03.decisions) then raise exception 'unexpected choice'; end if;
  raise notice 'PASS old route, preview and strict route all stopped for nonlive company despite valid membership and session';
 end;


 begin
 update public.company_memberships set is_active=false,status='suspended',suspended_at=clock_timestamp() where id=m;
  raise exception 'expected last owner stop';
 exception when raise_exception then
  if sqlerrm<>'last_functioning_owner_cannot_be_removed_or_downgraded' then raise; end if;
 end;
 if (select revoked_at from gridex_first_z03.owner_bindings where id=b) is not null then raise exception 'partial revoke';end if;
 raise notice 'PASS sole functioning owner protected';
 declare alt uuid:=gen_random_uuid();addr text:=alt::text||'@example.invalid';
 begin
  insert into auth.users(id,email,email_confirmed_at) values(alt,addr,now());
  insert into public.user_profiles(id,email,full_name,user_status) values(alt,addr,'Synthetic 1109','active');
  insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
  values(c,alt,'owner','active',true,now());
 end;
 update public.company_memberships set is_active=false,status='suspended',suspended_at=clock_timestamp() where id=m;
 if not found or gridex_ediel_ack_replay.archive_member_v1(c,a,true) is not false then raise exception 'suspended permitted';end if;
 select revoked_at into strict closed from gridex_first_z03.owner_bindings where id=b;
 if closed is null then raise exception 'still active'; end if;
 update public.company_memberships set is_active=true,status='active',suspended_at=null where id=m;
 if not found or gridex_ediel_ack_replay.archive_member_v1(c,a,true) is not true or
   (select revoked_at from gridex_first_z03.owner_bindings where id=b) is distinct from closed
   then raise exception 'unexpected old assignment restored'; end if;
 if exists(select from gridex_first_z03.current_owner_v1(c)) or exists(select from gridex_first_z03.decisions) then raise exception 'unexpected approval';end if;
 raise notice 'PASS synthetic membership active, suspended, reactivated. Old Z03 assignment remains closed. Frozen company not eligible.';
end $member$;
-- Insert after member3's revocation/restore assertions, BEFORE rollback to member.
-- Keep A's actual revoked binding and one pending draft. B owns neither.
DO $capture$
DECLARE
 ca CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 k uuid; u uuid; b uuid; fresh uuid:=gen_random_uuid();
BEGIN
 SELECT id,customer_id INTO STRICT k,u FROM public.customer_contracts
 WHERE company_id=ca AND status='pending_signature' AND signed_at IS NULL;
 SELECT id INTO STRICT b FROM gridex_first_z03.owner_bindings
 WHERE company_id=ca AND owner_user_id=auth.uid() AND revoked_at IS NOT NULL;
 IF EXISTS(SELECT FROM gridex_first_z03.owner_bindings WHERE company_id<>ca)
  OR EXISTS(SELECT FROM public.customer_contracts WHERE company_id<>ca)
  OR NOT EXISTS(SELECT FROM public.customers WHERE id=u AND company_id=ca)
 THEN RAISE EXCEPTION 'expected one company with draft and revoked binding'; END IF;
 PERFORM set_config('session1132.contract',k::text,true);
 PERFORM set_config('session1132.customer',u::text,true);
 PERFORM set_config('session1132.binding',b::text,true);
 PERFORM set_config('session1132.new_login',fresh::text,true);
 PERFORM set_config('session1132.first_claims',current_setting('request.jwt.claims'),true);
 INSERT INTO auth.sessions(id,user_id,not_after) VALUES(fresh,auth.uid(),now()+interval '1 hour');
END$capture$;
SET LOCAL ROLE authenticated;
DO $tabs$
DECLARE
 ca CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 cb CONSTANT uuid:='11320000-0000-4000-8000-000000000002';
 actor uuid:=current_setting('context1102.subject')::uuid;
 k uuid:=current_setting('session1132.contract')::uuid;
 u uuid:=current_setting('session1132.customer')::uuid;
 b uuid:=current_setting('session1132.binding')::uuid;
 old_login text:=auth.jwt()->>'session_id';
 ctx jsonb; status_row jsonb; x uuid; scope_match boolean; step integer:=0;
BEGIN
 -- Simulated *server* selections. SQL never sees the real browser cookie.
 -- Same login, A -> B -> missing -> A, then a different valid login for A.
 FOREACH x IN ARRAY ARRAY[ca,cb,NULL::uuid,ca,ca] LOOP
  step:=step+1;
  IF step=5 THEN
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated',
     'session_id',current_setting('session1132.new_login'))::text,true);
  END IF;
  IF current_user<>'authenticated' OR auth.uid() IS DISTINCT FROM actor
   OR auth.role() IS DISTINCT FROM 'authenticated' OR public.gridex_is_current_session_allowed() IS NOT TRUE
   OR old_login IS NULL OR (auth.jwt()->>'session_id' = old_login) IS DISTINCT FROM (step<5)
  THEN RAISE EXCEPTION 'expected same actor with validated mock login, step %',step; END IF;
  IF x IS NULL THEN
   -- Fail closed instead of resolving a default tenant.
   ctx:=NULL; status_row:=NULL;
  ELSE
   ctx:=public.canonical_authenticated_tenant_context(x);
   status_row:=public.gridex_first_z03_status_v1(x);
   IF (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
       'user_id',actor,'selected_company_id',x,'access_invariant_ok',true)) IS NOT TRUE
    OR (ctx->'active_permission_keys' @> '["switching.read","switching.write"]'::jsonb) IS NOT TRUE
    OR public.gridex_actor_has_company_permission(actor,x,'switching.read') IS NOT TRUE
    OR public.gridex_actor_has_company_permission(actor,x,'switching.write') IS NOT TRUE
    OR status_row IS DISTINCT FROM jsonb_build_object('companyId',x,'allowed',false,
       'pending',false,'choice',NULL,'bindingId',NULL)
   THEN RAISE EXCEPTION 'unexpected context, permissions or status, step %',step; END IF;
   BEGIN
    PERFORM public.gridex_confirm_first_z03_v1(x,b,u,k,true);
    RAISE EXCEPTION 'revoked or cross-tenant submission accepted, step %',step;
   EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM<>'first_z03_access_denied' THEN RAISE; END IF;
   END;
  END IF;
  -- Necessary conditions ONLY. Not sufficient for any decision.
  scope_match:=(x=ca AND ctx->>'selected_company_id'=ca::text
    AND status_row->>'companyId'=ca::text AND auth.uid()=actor) IS TRUE;
  IF scope_match IS DISTINCT FROM (step IN (1,4,5))
   OR (scope_match AND auth.jwt()->>'session_id'=old_login) IS DISTINCT FROM (step IN (1,4))
  THEN RAISE EXCEPTION 'unexpected model comparison, step %',step; END IF;
  IF step=2 AND (public.canonical_authenticated_tenant_context(ca)->>'selected_company_id')
     IS DISTINCT FROM ca::text THEN RAISE EXCEPTION 'could not distinguish caller input from server selection'; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claims',current_setting('session1132.first_claims'),true);
 RAISE NOTICE '1132 PASS two companies, stale or absent selection differs, same actor after new login, 4 RPC denials';
END$tabs$;
RESET ROLE;
DO $effects$
BEGIN
 IF EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_z03.receipts)
  OR EXISTS(SELECT FROM gridex_first_z03.automation_choices)
  OR EXISTS(SELECT FROM gridex_first_mail.decisions)
  OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox)
  OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=current_setting('session1132.contract')::uuid
   AND company_id='10610000-0000-4000-8000-000000000001' AND customer_id=current_setting('session1132.customer')::uuid
   AND status='pending_signature' AND signed_at IS NULL)
  OR NOT EXISTS(SELECT FROM gridex_first_z03.owner_bindings WHERE id=current_setting('session1132.binding')::uuid
    AND revoked_at IS NOT NULL)
 THEN RAISE EXCEPTION 'unexpected effect before rollback'; END IF;
END$effects$;
rollback to member;
release member;
SET LOCAL ROLE authenticated;
DO $negative$
DECLARE actor uuid := current_setting('context1102.subject')::uuid;
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',current_setting('context1102.expired'))::text,true);
END$negative$;
DO $expired$
BEGIN
 IF auth.uid() IS DISTINCT FROM current_setting('context1102.subject')::uuid
 OR public.gridex_is_current_session_allowed() IS NOT FALSE THEN RAISE EXCEPTION 'expired session mismatch'; END IF;
END$expired$;
RESET ROLE;
DO $post$
BEGIN
 IF EXISTS(SELECT FROM gridex_first_z03.owner_bindings) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox)
 THEN RAISE EXCEPTION 'unexpected side effect'; END IF;
END$post$;
SELECT '1102 synthetic session, context, switching.read/write, unknown company, expired session checked';
ROLLBACK;

select 1/((not exists(select from auth.users) and not exists(select from auth.sessions) and not exists(select from gridex_first_z03.owner_bindings))::int);

SELECT 1 / (((SELECT count(*) FROM public.companies)=1
 AND NOT EXISTS (SELECT FROM public.companies WHERE id='11320000-0000-4000-8000-000000000002')
 AND NOT EXISTS (SELECT FROM gridex_first_z03.decisions)
 AND NOT EXISTS (SELECT FROM gridex_first_z03.receipts)
 AND NOT EXISTS (SELECT FROM public.ediel_outbox)
 AND NOT EXISTS (SELECT FROM public.tenant_email_outbox))::int);
