-- Session-bound variant, instead of private.sql. Isolated candidate only. Requires chain1080/v2.sql and 79288. No app entrypoint.
begin;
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
commit;
