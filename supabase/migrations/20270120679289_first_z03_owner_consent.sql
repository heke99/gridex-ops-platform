-- Installation grants no consent, designates nobody and sends nothing. Operations must
-- privately bind the verified owner to an existing membership and approved live cutover.
-- No foreign keys into company/customer data: this does not change deletion or retention.
create schema gridex_first_z03;
revoke all on schema gridex_first_z03 from public, anon, authenticated, service_role;

create table gridex_first_z03.owner_bindings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  membership_id uuid not null,
  owner_user_id uuid not null,
  -- The initial policy requires both a platform superadmin and a company owner.
  -- A privately designated tenant-only owner instead needs current scoped read
  -- and write rights. The application cannot create or change this binding.
  require_platform_owner boolean not null default true,
  membership_accepted_at timestamptz not null,
  live_approved_at timestamptz not null,
  snapshot_id uuid not null,
  readiness_id uuid not null,
  configured_at timestamptz not null default clock_timestamp(),
  last_automation_change timestamptz,
  revoked_at timestamptz,
  unique (id, company_id, owner_user_id)
);
create unique index first_z03_one_owner on gridex_first_z03.owner_bindings(company_id) where revoked_at is null;
create table gridex_first_z03.decisions (
  binding_id uuid primary key,
  company_id uuid not null,
  actor_user_id uuid not null,
  customer_id uuid not null,
  contract_id uuid not null,
  source_hash bytea not null,
  decided_at timestamptz not null default clock_timestamp(),
  decision text not null check (decision='first_production_prodat_z03'),
  foreign key (binding_id,company_id,actor_user_id) references gridex_first_z03.owner_bindings(id,company_id,owner_user_id)
);
create table gridex_first_z03.first_messages (
  binding_id uuid primary key references gridex_first_z03.decisions(binding_id),
  message_id uuid unique not null,
  claimed_at timestamptz not null default clock_timestamp()
);
create table gridex_first_z03.receipts (
  binding_id uuid primary key references gridex_first_z03.first_messages(binding_id),
  attempt_id uuid unique not null,
  accepted_at timestamptz not null
);
alter table gridex_first_z03.first_messages enable row level security;
alter table gridex_first_z03.first_messages force row level security;
alter table gridex_first_z03.receipts enable row level security;
alter table gridex_first_z03.receipts force row level security;
alter table gridex_first_z03.owner_bindings enable row level security;
alter table gridex_first_z03.owner_bindings force row level security;
alter table gridex_first_z03.decisions enable row level security;
alter table gridex_first_z03.decisions force row level security;
revoke all on all tables in schema gridex_first_z03 from public, anon, authenticated, service_role;

-- Even a reactivation of the same membership cannot revive a previous assignment.
create function gridex_first_z03.close_assignment_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_op='DELETE' or new.id is distinct from old.id or new.company_id is distinct from old.company_id
    or new.user_id is distinct from old.user_id or new.accepted_at is distinct from old.accepted_at
    or new.status<>'active' or not new.is_active or new.membership_role<>'owner'
    or new.disabled_at is not null or new.suspended_at is not null or new.removed_at is not null then
    update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp()
      where membership_id=old.id and revoked_at is null;
  end if;
  return null;
end $$;
create trigger first_z03_close_assignment after update or delete on public.company_memberships
  for each row execute function gridex_first_z03.close_assignment_v1();

create function gridex_first_z03.current_owner_v1(c uuid)
returns table(binding_id uuid, actor_id uuid, approved boolean)
language sql security definer set search_path=pg_catalog as $$
  select b.id,b.owner_user_id,exists (
    select from gridex_first_z03.decisions d where d.binding_id=b.id and d.company_id=c
      and d.actor_user_id=b.owner_user_id and d.decision='first_production_prodat_z03'
  )
  from gridex_first_z03.owner_bindings b
  join public.companies t on t.id=b.company_id
  join public.ediel_production_state s on s.company_id=t.id
  join public.company_memberships m on m.id=b.membership_id and m.company_id=t.id and m.user_id=b.owner_user_id
  where b.company_id=c and b.revoked_at is null
    and m.accepted_at=b.membership_accepted_at and m.status='active' and m.is_active and m.membership_role='owner'
    and m.disabled_at is null and m.removed_at is null and m.suspended_at is null
    and t.operating_environment='production' and t.status='active' and t.is_active and not t.is_paused
    and t.live_approved_at<=clock_timestamp()
    and coalesce(t.metadata->>'test_only','false')='false' and coalesce(t.metadata->>'e2e','false')='false'
    and t.live_ediel_enabled and t.ediel_production_enabled and t.ediel_production_status='live'
    and s.state='live' and s.configuration_snapshot_id=b.snapshot_id and s.readiness_check_id=b.readiness_id
    and s.first_live_send_approved_at=b.live_approved_at and s.first_live_send_approved_at<=clock_timestamp()
    and s.first_live_send_approved_by is not null
    and case when b.require_platform_owner then gridex_ediel_readiness.actor_is_super_admin_v1(m.user_id)
      else public.gridex_actor_has_company_permission(m.user_id,c,'switching.read')
        and public.gridex_actor_has_company_permission(m.user_id,c,'switching.write') end
    and gridex_ediel_ack_replay.archive_member_v1(c,m.user_id,true)
$$;

-- Keep automation preferences and dispatch authority outside market messages,
-- signed business data and intents. A pause belongs to the company and survives
-- owner rotation. Only an active bound owner can change it, under version check.
create table gridex_first_z03.automation_choices(
  seq bigint generated always as identity primary key,
  version uuid not null default gen_random_uuid() unique,
  company_id uuid not null,
  binding_id uuid not null,
  actor_user_id uuid not null,
  prior_version uuid not null,
  enabled boolean not null,
  chosen_at timestamptz not null default clock_timestamp(),
  unique(company_id,prior_version),
  foreign key(binding_id,company_id,actor_user_id) references gridex_first_z03.owner_bindings(id,company_id,owner_user_id)
);
create table gridex_first_z03.origins(
  intent_id uuid primary key,
  company_id uuid not null,
  binding_id uuid not null references gridex_first_z03.decisions(binding_id),
  switch_id uuid not null,
  message_id uuid unique,
  contract_id uuid not null,
  actor_user_id uuid not null,
  manual boolean not null,
  version uuid not null,
  registered_at timestamptz not null default clock_timestamp()
);
alter table gridex_first_z03.automation_choices enable row level security;
alter table gridex_first_z03.automation_choices force row level security;
alter table gridex_first_z03.origins enable row level security;
alter table gridex_first_z03.origins force row level security;
revoke all on all tables in schema gridex_first_z03 from public,anon,authenticated,service_role;
revoke all on all sequences in schema gridex_first_z03 from public,anon,authenticated,service_role;

create function gridex_first_z03.preference_v1(c uuid)
returns table(binding_id uuid,actor_id uuid,approved boolean,version uuid,enabled boolean,enabled_since timestamptz)
language sql security definer set search_path=pg_catalog as $$
 select b.binding_id,b.actor_id,b.approved,coalesce(p.version,b.binding_id),
        coalesce(p.enabled,true),greatest(d.decided_at,p.chosen_at)
 from gridex_first_z03.current_owner_v1(c) b
 left join gridex_first_z03.decisions d on d.binding_id=b.binding_id
 left join lateral (select * from gridex_first_z03.automation_choices where company_id=c order by seq desc limit 1) p on true
$$;

create function public.gridex_z03_automation_enabled_v1(p_company_id uuid) returns boolean
language sql security definer set search_path=pg_catalog as $$
 select exists (select from gridex_first_z03.preference_v1(p_company_id) p where p.approved and p.enabled)
$$;

create function public.gridex_set_z03_automation_v1(p_company_id uuid,p_binding_id uuid,p_version uuid,p_enable boolean)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid();
begin
 if auth.role() is distinct from 'authenticated' or actor is null or public.gridex_is_current_session_allowed() is not true
    or p_enable is null then raise exception 'z03_automation_access_denied' using errcode='42501'; end if;
 perform 1 from gridex_first_z03.owner_bindings b
    join public.company_memberships m on m.id=b.membership_id
    join public.ediel_production_state s on s.company_id=b.company_id
    join public.companies c on c.id=b.company_id
    where b.company_id=p_company_id and b.owner_user_id=actor and b.id=p_binding_id and b.revoked_at is null
    for share of m,s,c;
 if not found then raise exception 'z03_automation_access_denied' using errcode='42501'; end if;
 -- An actual version write also stops a stale repeatable-read transaction.
 update gridex_first_z03.owner_bindings set last_automation_change=clock_timestamp()
   where id=p_binding_id and company_id=p_company_id and owner_user_id=actor and revoked_at is null;
 if not found or not exists(select from gridex_first_z03.preference_v1(p_company_id)
       where binding_id=p_binding_id and actor_id=actor and version=p_version and enabled<>p_enable) then
   raise exception 'z03_automation_choice_changed' using errcode='42501';
 end if;
 insert into gridex_first_z03.automation_choices(company_id,binding_id,actor_user_id,prior_version,enabled)
 values(p_company_id,p_binding_id,actor,p_version,p_enable);
 return true;
end $$;

-- Hash only the selected party, contract and site references and identity fields.
-- A later substitution of the person under the same customer id cannot inherit consent.
create function gridex_first_z03.source_v1(r public.customer_contracts, b uuid) returns bytea
language sql security definer set search_path=pg_catalog as $$
  select sha256(convert_to(jsonb_build_array(b,r.company_id,r.id,r.customer_id,r.customer_contract_reference,
    r.contract_version,r.energy_direction,r.customer_site_id,r.site_id,r.metering_point_id,
    c.customer_type,c.customer_reference,c.personal_number,c.identity_number,c.org_number,c.organization_number,
    c.first_name,c.last_name,c.full_name,c.name,c.company_name)::text,'UTF8'))
  from public.customers c where c.id=r.customer_id and c.company_id=r.company_id
    and coalesce(nullif(btrim(c.personal_number),''),nullif(btrim(c.identity_number),''),
                 nullif(btrim(c.org_number),''),nullif(btrim(c.organization_number),'')) is not null
    and not gridex_protected_customers.is_protected_v1(c.company_id,c.id)
    and r.energy_direction='consumption'
$$;

create function public.gridex_first_z03_status_v1(p_company_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); member record; done boolean;
begin
  if actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true
    or (gridex_ediel_readiness.actor_is_super_admin_v1(actor) is not true and
      not exists(select from gridex_first_z03.current_owner_v1(p_company_id) x where x.actor_id=actor)) then
    raise exception 'first_z03_access_denied' using errcode='42501';
  end if;
  select * into member from gridex_first_z03.preference_v1(p_company_id);
  done:=exists(select from gridex_first_z03.receipts x where x.binding_id=member.binding_id);
  return jsonb_build_object('companyId',p_company_id,'allowed',done,'pending',coalesce(member.approved,false) and not done,
    'choice',case when actor=member.actor_id then jsonb_build_object('bindingId',member.binding_id,
      'enabled',member.enabled,'version',member.version) end,
    'bindingId',case when actor=member.actor_id and not member.approved then member.binding_id end);
end $$;

create function public.gridex_confirm_first_z03_v1(p_company_id uuid,p_binding_id uuid,p_customer_id uuid,p_contract_id uuid,p_confirm boolean)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); r public.customer_contracts; fingerprint bytea;
begin
  if p_confirm is not true or actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true then
    raise exception 'first_z03_confirmation_required' using errcode='42501';
  end if;
  perform 1 from gridex_first_z03.owner_bindings b
    join public.company_memberships m on m.id=b.membership_id
    join public.ediel_production_state s on s.company_id=b.company_id
    join public.companies c on c.id=b.company_id
    where b.company_id=p_company_id and b.owner_user_id=actor and b.id=p_binding_id and b.revoked_at is null
    for share of m,s,c;
  if not found then raise exception 'first_z03_access_denied' using errcode='42501'; end if;
  perform 1 from gridex_first_z03.owner_bindings b where b.id=p_binding_id and b.revoked_at is null for update;
  if not found or not exists (select from gridex_first_z03.current_owner_v1(p_company_id)
       where binding_id=p_binding_id and actor_id=actor and not approved) then
    raise exception 'first_z03_access_denied' using errcode='42501';
  end if;
  select x.* into r from public.customer_contracts x join public.customers u on u.company_id=x.company_id and u.id=x.customer_id
    where x.company_id=p_company_id and x.customer_id=p_customer_id and x.id=p_contract_id
      and x.status in ('draft','pending_signature','signature_failed') and x.signed_at is null for share of x,u;
  if not found then raise exception 'first_z03_unsigned_contract_required'; end if;
  fingerprint:=gridex_first_z03.source_v1(r,p_binding_id);
  if fingerprint is null then raise exception 'first_z03_unsigned_contract_required'; end if;
  insert into gridex_first_z03.decisions(binding_id,company_id,actor_user_id,customer_id,contract_id,source_hash,decision)
    values(p_binding_id,p_company_id,actor,p_customer_id,p_contract_id,fingerprint,'first_production_prodat_z03');
  return true;
end $$;

-- Nätägaren nekade första anmälan. En superadmin kan då uttryckligen godkänna en ny anmälan för samma
-- avtal: en ny anmälan per nekat svar, aldrig automatiskt. Raden sparas för gott som bevis på beslutet.
create table gridex_first_z03.resends(
  rejected_message_id uuid primary key,
  company_id uuid not null,
  binding_id uuid not null references gridex_first_z03.decisions(binding_id),
  contract_id uuid not null,
  switch_id uuid not null,
  actor_user_id uuid not null,
  source_hash bytea not null,
  confirmed_at timestamptz not null default clock_timestamp(),
  message_id uuid unique
);
alter table gridex_first_z03.resends enable row level security;
alter table gridex_first_z03.resends force row level security;
revoke all on table gridex_first_z03.resends from public,anon,authenticated,service_role;

-- A live contract outside the selected pair is blocked until an actual transport success.
create function gridex_first_z03.allows_v1(r public.customer_contracts, mid uuid)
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
        and d.source_hash=gridex_first_z03.source_v1(r,b.binding_id))
      or (ok.binding_id is not null and d.contract_id=r.id and d.customer_id=r.customer_id and exists (
        select from gridex_first_z03.resends x where x.binding_id=d.binding_id and x.company_id=r.company_id and x.contract_id=r.id
          and (x.message_id is null or x.message_id=mid) and x.rejected_message_id is distinct from mid
          and x.source_hash=gridex_first_z03.source_v1(r,b.binding_id)))
    )
  )
$$;

-- Turning automation on applies only to newly signed contracts.
create function public.gridex_z03_automation_contract_v1(p_company_id uuid,p_contract_id uuid) returns boolean
language sql security definer set search_path=pg_catalog as $$
 select exists (
    select from gridex_first_z03.preference_v1(p_company_id) p
    join public.customer_contracts ct on ct.company_id=p_company_id and ct.id=p_contract_id
    where p.approved and p.enabled and ct.status in ('signed','active')
      and ct.signed_at>=p.enabled_since and ct.signed_at<=clock_timestamp()
      and gridex_first_z03.allows_v1(ct,null)
      -- Ett nekat avtal skickas aldrig om av automatiken.
      and not exists(select from gridex_first_z03.resends x where x.company_id=p_company_id and x.contract_id=ct.id)
 )
$$;

-- Freeze the origin before rendering. Never turn a recovered automatic intent
-- into a manual operation, even after turning automation off and on again.
create function public.gridex_register_z03_origin_v1(p_company_id uuid,p_contract_id uuid,p_switch_id uuid,
  p_intent_id uuid,p_actor_user_id uuid,p_manual boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare pref record;
begin
 if p_manual is null or p_actor_user_id is null or
    (p_manual and (auth.role() is distinct from 'authenticated' or auth.uid() is distinct from p_actor_user_id
      or public.gridex_is_current_session_allowed() is not true or not (
        public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'switching.write') is true or
        public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'communication.write') is true)))
    or (not p_manual and auth.role() is distinct from 'service_role') then
    raise exception 'z03_origin_access_denied' using errcode='42501';
 end if;
 perform 1 from gridex_first_z03.owner_bindings b where b.company_id=p_company_id and b.revoked_at is null for share;
 select * into pref from gridex_first_z03.preference_v1(p_company_id) where approved;
 if not found or (not p_manual and not public.gridex_z03_automation_contract_v1(p_company_id,p_contract_id)) then return false; end if;
 perform 1 from public.ediel_message_intents i
 join public.supplier_switch_requests w on w.company_id=p_company_id and w.id=p_switch_id
 join public.customer_contracts ct on ct.company_id=p_company_id and ct.id=p_contract_id and ct.customer_id=w.customer_id
 where i.company_id=p_company_id and i.id=p_intent_id and i.supplier_switch_request_id=p_switch_id
  and coalesce(w.customer_contract_id,w.contract_id)=ct.id and (w.customer_contract_id is null or w.contract_id is null or w.contract_id=w.customer_contract_id)
  and i.environment='production' and i.direction='outbound' and i.message_family='PRODAT' and i.message_code='Z03'
  and not w.lifecycle_blocked and w.status not in ('cancelled_before_start','cancellation_requested','cancellation_sent')
  and i.business_process='supplier_switch' and i.customer_id=ct.customer_id and i.customer_site_id=w.site_id
  and i.validation_status='validated' and i.created_by=p_actor_user_id and i.created_at>=
    (select d.decided_at from gridex_first_z03.decisions d where d.binding_id=pref.binding_id)
  and ct.signed_at is not null and gridex_first_z03.allows_v1(ct,null)
  for share of i;
 if not found then return false; end if;
 insert into gridex_first_z03.origins(intent_id,company_id,binding_id,switch_id,contract_id,actor_user_id,manual,version)
 values(p_intent_id,p_company_id,pref.binding_id,p_switch_id,p_contract_id,p_actor_user_id,p_manual,pref.version)
 on conflict (intent_id) do nothing;
 return exists(select from gridex_first_z03.origins o where o.intent_id=p_intent_id and o.company_id=p_company_id
   and o.binding_id=pref.binding_id and o.switch_id=p_switch_id and o.contract_id=p_contract_id
   and o.actor_user_id=p_actor_user_id and o.manual=p_manual and (p_manual or o.version=pref.version));
end $$;

create function gridex_first_z03.origin_current_v1(c uuid,ct uuid,mid uuid)
returns boolean language sql security definer set search_path=pg_catalog as $$
 select exists (
   select from public.ediel_messages m
   join gridex_first_z03.origins o on o.company_id=c and o.intent_id=m.intent_id and o.switch_id=m.switch_request_id
   join gridex_first_z03.preference_v1(c) p on p.binding_id=o.binding_id
   join public.ediel_message_intents i on i.company_id=c and i.id=o.intent_id and i.supplier_switch_request_id=o.switch_id
   where m.company_id=c and m.id=mid and o.contract_id=ct and p.approved
     and (o.message_id is null or o.message_id=m.id)
     and i.created_by=o.actor_user_id and i.environment=m.environment and i.direction=m.direction
     and i.message_family=m.message_family and i.message_code=m.message_code and i.customer_id=m.customer_id
     and i.customer_site_id=m.site_id and i.validation_status='validated'
     and (i.ediel_message_id is null or i.ediel_message_id=mid)
     and ((not o.manual and p.enabled and o.version=p.version
         and public.gridex_z03_automation_contract_v1(c,ct)
         and not exists(select from gridex_ediel_transport.attempts a where a.company_id=c
           and a.message_id=mid and a.environment='production' and a.entered_at is not null)
         and not exists(select from public.ediel_outbox q where q.company_id=c and q.ediel_message_id=mid
           and (q.status not in ('prepared','queued','sending') or q.blocked_at is not null
              or q.blocked_reason is not null or q.last_error is not null)))
       or (o.manual and (public.gridex_actor_has_company_permission(o.actor_user_id,c,'switching.write') is true
                     or public.gridex_actor_has_company_permission(o.actor_user_id,c,'communication.write') is true)))
 )
$$;

create function public.gridex_z03_automation_paused_v1(p_company_id uuid,p_message_id uuid)
returns boolean language sql security definer set search_path=pg_catalog as $$
 select exists (select from public.ediel_messages m join gridex_first_z03.origins o
    on o.company_id=p_company_id and o.intent_id=m.intent_id and o.switch_id=m.switch_request_id
    join gridex_first_z03.preference_v1(p_company_id) p on p.binding_id=o.binding_id
    where m.company_id=p_company_id and m.id=p_message_id and not o.manual
      and (not p.enabled or o.version<>p.version))
$$;

-- Same consumption lifecycle as gridex_enqueue_signed_contract_operation_v1.
-- Keep unaccepted drafts available so the owner can select one before signing.
create function gridex_first_z03.before_contract_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare r public.customer_contracts;
begin
  if not exists (select from public.companies t where t.id=new.company_id and
     (t.operating_environment='production' or t.live_ediel_enabled or t.ediel_production_enabled
       or exists (select from public.ediel_production_state s where s.company_id=t.id and s.state='live'))) then
    return new;
  end if;
  if tg_table_name='waiting_new_business' then
    if new.action<>'contract_sign' then return new; end if;
  end if;
  if tg_table_name='customer_contracts' then
    if new.signed_at is null and new.status not in ('signed','active') then return new; end if;
    if new.status in ('terminated','cancelled','expired') then return new; end if;
    -- Leave historical maintenance alone, even for an old active row with no
    -- signed_at. A new customer, changed signing evidence, status entering signed
    -- or an initial acceptance timestamp is never a technical update.
    if tg_op='UPDATE' and old.status in ('signed','active') and
       (new.status=old.status or (old.status='signed' and new.status='active' and old.signed_at is not null))
       and row(new.id,new.company_id,new.customer_id,new.energy_direction,new.signed_at,new.signed_version,
               new.signature_snapshot_sha256,new.signature_snapshot,new.contract_version,new.customer_contract_reference)
           is not distinct from
           row(old.id,old.company_id,old.customer_id,old.energy_direction,old.signed_at,old.signed_version,
               old.signature_snapshot_sha256,old.signature_snapshot,old.contract_version,old.customer_contract_reference)
       then return new; end if;
    r:=new;
  else
    select c.* into r from public.customer_contracts c where c.id=new.customer_contract_id
      and c.company_id=new.company_id and c.customer_id=new.customer_id;
    if not found then raise exception 'first_z03_contract_scope_required'; end if;
  end if;
  if r.energy_direction='consumption' then
    perform 1 from gridex_first_z03.owner_bindings b where b.company_id=r.company_id and b.revoked_at is null for share;
  end if;
  if r.energy_direction='consumption' and not gridex_first_z03.allows_v1(r,null)
    then raise exception 'first_z03_owner_consent_required'; end if;
  return new;
end $$;
create trigger first_z03_before_contract before insert or update on public.customer_contracts
  for each row execute function gridex_first_z03.before_contract_v1();
create trigger first_z03_before_signature_request before insert on public.customer_contract_signature_requests
  for each row execute function gridex_first_z03.before_contract_v1();

create trigger first_z03_before_wait before insert or update of company_id,customer_id,customer_contract_id,action on gridex_ediel_readiness.waiting_new_business
  for each row execute function gridex_first_z03.before_contract_v1();

create function gridex_first_z03.message_contract_v1(c uuid, mid uuid)
returns public.customer_contracts language sql security definer set search_path=pg_catalog as $$
  select r.* from public.ediel_messages m
  join public.supplier_switch_requests w on w.company_id=c and w.id=m.switch_request_id
  join public.customer_contracts r on r.company_id=c and r.customer_id=w.customer_id
    and r.id=coalesce(w.customer_contract_id,w.contract_id)
  where m.company_id=c and m.id=mid and m.direction='outbound' and m.environment='production'
    and m.message_family='PRODAT' and m.message_code='Z03'
    and (w.customer_contract_id is null or w.contract_id is null or w.customer_contract_id=w.contract_id)
    -- Ett byte som väntar på återtag är stoppat även när lifecycle_blocked är falskt.
    and not w.lifecycle_blocked and w.status not in ('cancelled_before_start','cancellation_requested','cancellation_sent')
    and m.customer_id=r.customer_id and m.site_id=w.site_id and m.metering_point_id=w.metering_point_id
    and (r.site_id is null or r.site_id=w.site_id) and (r.customer_site_id is null or r.customer_site_id=w.site_id)
    and (r.metering_point_id is null or r.metering_point_id=w.metering_point_id)
    and not exists (
      select from public.customer_cases k where k.company_id=c and k.customer_id=r.customer_id
        and k.case_type='contract_validity_disputed' and k.status not in ('resolved','cancelled','closed')
        and (k.customer_contract_id is null or k.customer_contract_id=r.id)
    )
$$;
create function public.gridex_first_z03_allowed_v1(p_company_id uuid,p_contract_id uuid,p_message_id uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare r public.customer_contracts;
begin
  if num_nonnulls(p_contract_id,p_message_id)<>1 then return false; end if;
  if p_message_id is null then
    select x.* into r from public.customer_contracts x where x.company_id=p_company_id and x.id=p_contract_id;
  else
    -- A cancellation can never start supply or open this gate. Its own native
    -- switch-cancellation origin must already bind the exact enforced original.
    if exists(select from gridex_switch_cancellations.origins o
      join public.ediel_messages m on m.id=o.message_id and m.company_id=o.company_id
      join public.ediel_messages prior on prior.id=o.original_message_id and prior.company_id=o.company_id
      where o.company_id=p_company_id and o.message_id=p_message_id and o.switch_id=m.switch_request_id
        and m.intent_id=o.intent_id and m.immutable_payload_hash=o.payload_hash
        and prior.immutable_payload_hash=o.original_hash and prior.switch_request_id=o.switch_id
        and m.environment='production' and m.direction='outbound' and m.message_family='PRODAT' and m.message_code='Z03'
        and prior.environment='production' and prior.direction='outbound' and prior.message_family='PRODAT' and prior.message_code='Z03'
        and prior.customer_id=m.customer_id and prior.metering_point_id=m.metering_point_id) then return true; end if;
    r:=gridex_first_z03.message_contract_v1(p_company_id,p_message_id);
  end if;
  return r.id is not null and r.company_id=p_company_id and r.signed_at is not null
     and gridex_first_z03.allows_v1(r,p_message_id)
     and (p_message_id is null or gridex_first_z03.origin_current_v1(p_company_id,r.id,p_message_id));
end $$;

-- 'free': inget extra beslut behövs. 'confirm': en superadmin måste godkänna. 'confirmed': godkänt och inte använt.
create function gridex_first_z03.resend_state_v1(c uuid,sw uuid) returns text
language sql security definer set search_path=pg_catalog as $$
 select case when d.binding_id is null then 'free'
   when exists(select from gridex_first_z03.resends x where x.rejected_message_id=w.outbound_z03_message_id and x.message_id is null
     and x.source_hash=gridex_first_z03.source_v1(r,d.binding_id)) then 'confirmed'
   when exists(select from gridex_first_z03.resends x where x.rejected_message_id=w.outbound_z03_message_id and x.message_id is not null) then 'used'
   else 'confirm' end
 from public.supplier_switch_requests w
 join public.customer_contracts r on r.company_id=c and r.customer_id=w.customer_id and r.id=coalesce(w.customer_contract_id,w.contract_id)
 left join gridex_first_z03.current_owner_v1(c) b on true
 left join gridex_first_z03.decisions d on d.binding_id=b.binding_id and d.contract_id=r.id
   and exists(select from gridex_first_z03.receipts k where k.binding_id=d.binding_id)
 where w.company_id=c and w.id=sw
$$;

create function public.gridex_first_z03_resend_state_v1(p_company_id uuid,p_switch_id uuid) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid();
begin
 if actor is null or auth.role() is distinct from 'authenticated' or public.gridex_is_current_session_allowed() is not true
   or (gridex_ediel_readiness.actor_is_super_admin_v1(actor) is not true
     and public.gridex_actor_has_company_permission(actor,p_company_id,'switching.read') is not true) then
   raise exception 'first_z03_access_denied' using errcode='42501';
 end if;
 return gridex_first_z03.resend_state_v1(p_company_id,p_switch_id);
end $$;

create function public.gridex_confirm_first_z03_resend_v1(p_company_id uuid,p_switch_id uuid,p_confirm boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); w public.supplier_switch_requests; r public.customer_contracts; b uuid; fingerprint bytea;
begin
 if p_confirm is not true or actor is null or auth.role() is distinct from 'authenticated'
   or public.gridex_is_current_session_allowed() is not true
   or gridex_ediel_readiness.actor_is_super_admin_v1(actor) is not true then
   raise exception 'first_z03_resend_confirmation_required' using errcode='42501';
 end if;
 select o.binding_id into b from gridex_first_z03.current_owner_v1(p_company_id) o where o.approved;
 perform 1 from gridex_first_z03.owner_bindings x where x.id=b and x.revoked_at is null for update;
 if not found then raise exception 'first_z03_resend_not_available' using errcode='23514'; end if;
 select * into w from public.supplier_switch_requests x where x.company_id=p_company_id and x.id=p_switch_id for share;
 select * into r from public.customer_contracts x where x.company_id=p_company_id and x.customer_id=w.customer_id
   and x.id=coalesce(w.customer_contract_id,w.contract_id) and x.status in ('signed','active') and x.signed_at is not null for share;
 -- Bara ett byte som nätägaren har nekat, för det först godkända avtalet, och som inte är stoppat.
 if w.id is null or r.id is null or w.status<>'rejected' or w.lifecycle_blocked or w.paused_at is not null
   or not exists(select from public.ediel_messages m where m.company_id=p_company_id and m.id=w.outbound_z03_message_id
     and m.switch_request_id=w.id and m.environment='production' and m.direction='outbound' and m.message_family='PRODAT'
     and m.message_code='Z03' and 'rejected' in (m.aperak_status,m.contrl_status))
   or gridex_first_z03.resend_state_v1(p_company_id,p_switch_id)<>'confirm' then
   raise exception 'first_z03_resend_not_available' using errcode='23514';
 end if;
 fingerprint:=gridex_first_z03.source_v1(r,b);
 if fingerprint is null then raise exception 'first_z03_resend_not_available' using errcode='23514'; end if;
 -- Rättas kundens uppgifter efter godkännandet måste de rättade uppgifterna godkännas. Svaret används ändå bara en gång.
 insert into gridex_first_z03.resends(rejected_message_id,company_id,binding_id,contract_id,switch_id,actor_user_id,source_hash)
   values(w.outbound_z03_message_id,p_company_id,b,r.id,w.id,actor,fingerprint)
   on conflict(rejected_message_id) do update set source_hash=excluded.source_hash,actor_user_id=excluded.actor_user_id,
     confirmed_at=clock_timestamp() where resends.message_id is null;
 if not found then raise exception 'first_z03_resend_not_available' using errcode='23514'; end if;
 insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,actor_user_id,company_id,entity_type,entity_id,action,new_values,metadata)
   values(gen_random_uuid(),gen_random_uuid(),'supplier_switch_request',w.id::text,'user',actor,p_company_id,'supplier_switch_request',w.id::text,'first_switch_resend_confirmed',
     jsonb_build_object('contractId',r.id,'customerId',r.customer_id,'rejectedMessageId',w.outbound_z03_message_id),
     jsonb_build_object('label','Godkände en ny anmälan för bolagets första kund efter nätägarens nej'));
 return true;
end $$;

-- Claim in the queue transaction, verify again on actual transport entry. The primary key
-- serialises concurrent contenders, including across attempts and different workers.
create function gridex_first_z03.before_transport_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare mid uuid; b uuid; accepted boolean;
begin
  if tg_table_name='ediel_outbox' then mid:=new.ediel_message_id;
  else
    if tg_op='UPDATE' then
      if old.entered_at is not null or new.entered_at is null then return new; end if;
    end if;
    mid:=new.message_id;
  end if;
  if not exists(select from public.ediel_messages m where m.id=mid and m.message_family='PRODAT' and m.message_code='Z03')
    then return new; end if;
  -- A manually chosen test lane is still permitted. Its real profile and
  -- communication route must never point to a live channel.
  if not exists (select from public.ediel_messages m where m.id=mid and m.company_id=new.company_id
      and m.environment=new.environment and m.direction='outbound') then
    raise exception 'z03_environment_mismatch';
  end if;
  if new.environment='test' then
    if exists(select from public.ediel_messages m
       left join public.ediel_route_profiles p on p.id=m.route_profile_id
       left join public.communication_routes r on r.id=m.communication_route_id
       where m.id=mid and ((m.route_profile_id is null and m.communication_route_id is null)
          or (m.route_profile_id is not null and p.environment is distinct from 'test')
          or (m.communication_route_id is not null and (r.id is null or r.environment_type is null or r.environment_type='production'))
          or exists(select from public.communication_routes x where x.id=p.communication_route_id and x.environment_type='production')))
    then raise exception 'z03_environment_mismatch'; end if;
    return new;
  end if;
  if new.environment is distinct from 'production' then raise exception 'z03_environment_mismatch'; end if;
  perform 1 from gridex_first_z03.owner_bindings b where b.company_id=new.company_id and b.revoked_at is null for share;
  if public.gridex_z03_automation_paused_v1(new.company_id,mid) then raise exception 'z03_automation_paused'; end if;
  if not public.gridex_first_z03_allowed_v1(new.company_id,null,mid) then raise exception 'first_z03_owner_consent_required'; end if;
  if exists(select from gridex_switch_cancellations.origins o where o.company_id=new.company_id and o.message_id=mid)
    then return new; end if;
  if tg_table_name='ediel_outbox' then
    update gridex_first_z03.origins o set message_id=mid from public.ediel_messages m
     where m.id=mid and m.company_id=new.company_id and o.company_id=m.company_id
       and o.intent_id=m.intent_id and o.message_id is null;
    if not found then raise exception 'first_z03_message_already_reserved'; end if;
  elsif not exists(select from gridex_first_z03.origins o where o.company_id=new.company_id and o.message_id=mid) then
    raise exception 'first_z03_queue_origin_required';
  end if;
  select o.binding_id,exists(select from gridex_first_z03.receipts x where x.binding_id=o.binding_id)
    into strict b,accepted from gridex_first_z03.current_owner_v1(new.company_id) o where o.approved;
  if not accepted then
    insert into gridex_first_z03.first_messages(binding_id,message_id) values(b,mid) on conflict(binding_id) do nothing;
    if not exists(select from gridex_first_z03.first_messages k where k.binding_id=b and k.message_id=mid)
      then raise exception 'first_z03_message_already_reserved'; end if;
  elsif exists(select from gridex_first_z03.origins o join gridex_first_z03.decisions d on d.binding_id=o.binding_id and d.contract_id=o.contract_id
      where o.company_id=new.company_id and o.message_id=mid) then
    -- Ett godkännande räcker till ett meddelande. Den som kommer först tar det.
    if not exists(select from gridex_first_z03.resends x where x.company_id=new.company_id and x.message_id=mid) then
      update gridex_first_z03.resends x set message_id=mid from gridex_first_z03.origins o
        where o.company_id=new.company_id and o.message_id=mid and x.company_id=o.company_id and x.binding_id=o.binding_id
          and x.contract_id=o.contract_id and x.message_id is null and x.rejected_message_id<>mid;
      if not found then raise exception 'first_z03_message_already_reserved'; end if;
    end if;
  end if;
  return new;
end $$;
create trigger first_z03_before_queue before insert on public.ediel_outbox
  for each row execute function gridex_first_z03.before_transport_v1();
create trigger first_z03_before_dispatch before insert on gridex_outbound_dispatch.attempts
  for each row execute function gridex_first_z03.before_transport_v1();
create trigger first_z03_before_transport before insert or update of entered_at on gridex_ediel_transport.attempts
  for each row execute function gridex_first_z03.before_transport_v1();

-- Only the accepted, observed and validated PRODAT transport lane can open the gate.
-- Archive only the attempt id and timestamp, never a copy of the message or provider data.
create function gridex_first_z03.record_success_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid; projection jsonb;
begin
  if new.environment<>'production' or new.classification is distinct from 'accepted' or new.observed_at is null
    or new.entered_at is null or old.observed_at is not null then return null; end if;
  select k.binding_id into b from gridex_first_z03.first_messages k
    join gridex_first_z03.decisions d on d.binding_id=k.binding_id and d.company_id=new.company_id
    where k.message_id=new.message_id and new.entered_at>=k.claimed_at and new.observed_at>=new.entered_at;
  if not found then return null; end if;
  begin
    select gridex_ediel_transport.accepted_source_projection_current_v1(m) into strict projection
     from public.ediel_messages m where m.id=new.message_id and m.company_id=new.company_id
       and m.environment='production' and m.message_family='PRODAT' and m.message_code='Z03' and m.direction='outbound';
  exception when others then
    -- Do not roll back a real provider observation on an unverifiable result. Keep the gate closed.
    return null;
  end;
  if projection->>'status'='accepted_projection' and projection->>'lane'='generic_journal'
    and projection->>'companyId'=new.company_id::text and projection->>'messageId'=new.message_id::text
    and projection->>'attemptId'=new.id::text and projection->>'environment'='production' then
    insert into gridex_first_z03.receipts(binding_id,attempt_id,accepted_at)
      values(b,new.id,new.observed_at) on conflict(binding_id) do nothing;
  end if;
  return null;
end $$;
create trigger first_z03_record_success after update of classification,observed_at on gridex_ediel_transport.attempts
  for each row execute function gridex_first_z03.record_success_v1();

revoke all on all functions in schema gridex_first_z03 from public,anon,authenticated,service_role;
revoke all on function public.gridex_first_z03_allowed_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.gridex_first_z03_status_v1(uuid) from public,anon,authenticated,service_role;
revoke all on function public.gridex_confirm_first_z03_v1(uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.gridex_first_z03_allowed_v1(uuid,uuid,uuid) to service_role;
grant execute on function public.gridex_first_z03_status_v1(uuid) to authenticated;
grant execute on function public.gridex_confirm_first_z03_v1(uuid,uuid,uuid,uuid,boolean) to authenticated;

revoke all on function public.gridex_z03_automation_paused_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.gridex_z03_automation_paused_v1(uuid,uuid) to service_role;
revoke all on function public.gridex_z03_automation_enabled_v1(uuid) from public,anon,authenticated,service_role;
revoke all on function public.gridex_z03_automation_contract_v1(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.gridex_set_z03_automation_v1(uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;
revoke all on function public.gridex_register_z03_origin_v1(uuid,uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.gridex_z03_automation_enabled_v1(uuid) to service_role;
grant execute on function public.gridex_z03_automation_contract_v1(uuid,uuid) to service_role;
grant execute on function public.gridex_set_z03_automation_v1(uuid,uuid,uuid,boolean) to authenticated;
grant execute on function public.gridex_register_z03_origin_v1(uuid,uuid,uuid,uuid,uuid,boolean) to authenticated,service_role;
revoke all on function public.gridex_first_z03_resend_state_v1(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.gridex_confirm_first_z03_resend_v1(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.gridex_first_z03_resend_state_v1(uuid,uuid) to authenticated;
grant execute on function public.gridex_confirm_first_z03_resend_v1(uuid,uuid,boolean) to authenticated;
