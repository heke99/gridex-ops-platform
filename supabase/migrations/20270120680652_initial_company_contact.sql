-- 46. Förval är förslag på ansvariga. Varken roller, godkännanden eller utskick skapas.
begin;
set local lock_timeout='5s';
set local check_function_bodies=on;

do $guard$
begin
 if exists(select from (values
    ('gridex_first_z03.assignable_v1(uuid,uuid,boolean)'::regprocedure,'e4d9b2650d22a94e46f41e84ba351eeae9f1431f424a91c81cac29a404b1d4cc'),
    ('gridex_first_z03.current_owner_v1(uuid)'::regprocedure,'8802fe6f9500a861e80486c28fc02f823da6a90b00ac1cf9f953c5e1a4c48567'),
    ('gridex_first_z03.close_assignment_v1()'::regprocedure,'40d11591a0ccc584e25aea2b9817ea6e06e6bba38281ff22721d9d07eb5abd44'),
    ('gridex_first_z03.fill_company_people_v1(uuid)'::regprocedure,'73ed0fd219b67046496e3deb5cf96447d22408582a9fc619c34c1134d727f451'),
    ('gridex_first_z03.fill_company_people_trigger_v1()'::regprocedure,'13f688a552ec81625f949da339938817c93b68e350ef70f37eac64c5de78a4f3'),
    ('public.gridex_first_send_owner_view_v1(uuid)'::regprocedure,'7a8184c9b045f84f43646c9aa6708e65386feab95a4d3876bcc131b6335e13b9')
 ) expected(id,digest) join pg_proc p on p.oid=expected.id
 where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')<>expected.digest)
 then raise exception 'initial_contact_prerequisite_changed'; end if;
end $guard$;

-- Spara bara den första ursprungliga inbjudan från bolagets registrerare.
-- Ingen efterregistrering av äldre godkännanden eller andra administratörer.
create table gridex_first_z03.initial_contact_v1 (
 company_id uuid primary key references public.companies(id) on delete cascade,
 membership_id uuid not null, invitation_id uuid not null, accepted_at timestamptz not null, user_id uuid not null
);
alter table gridex_first_z03.initial_contact_v1 enable row level security;
revoke all on gridex_first_z03.initial_contact_v1 from public,anon,authenticated,service_role;

create function gridex_first_z03.initial_contact_accepted_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_relid<>'public.company_invitations'::regclass then raise exception 'wrong_invitation_table'; end if;
 insert into gridex_first_z03.initial_contact_v1(company_id,membership_id,invitation_id,accepted_at,user_id)
 select m.company_id,m.id,new.id,m.accepted_at,m.user_id
 from public.company_memberships m
 join public.canonical_command_results r on r.company_id=m.company_id
  and r.command_type='tenant.provision' and r.actor_user_id=new.invited_by
 where m.company_id=new.company_id and m.user_id=new.invited_user_id
   and m.membership_role='company_admin' and m.role_key='company_admin'
   and m.metadata->>'canonical_invitation_id'=new.id::text and m.accepted_at=new.accepted_at
   and new.role_key='company_admin' and new.membership_role='company_admin'
   -- Leveransen ändrar invite_source. Kontrollera ursprunget i registreringens kvitto.
   and new.metadata->>'accepted_by_verified_user'='true'
   and new.revoked_at is null and new.cancelled_at is null
   and (
    (new.idempotency_key=r.idempotency_key||':initial-admin'
     and lower(btrim(r.request_payload->>'initial_admin_email'))=lower(new.email))
    or (new.idempotency_key='tenant-invitation:'||new.company_id::text||':'||
        encode(sha256(convert_to(lower(new.email)||':company_admin','UTF8')),'hex')
      and exists(select from public.canonical_command_results a
        where a.company_id=m.company_id and a.command_type='tenant.invitation.create'
          and a.actor_user_id=new.invited_by and a.idempotency_key=new.idempotency_key
          and a.result_payload->>'invitation_id'=new.id::text
          and a.request_payload->>'source'='create_company_initial_admin'))
   )
   and not exists(select from public.company_memberships x where x.company_id=new.company_id
     and x.id<>m.id and x.membership_role in ('owner','company_admin') and x.accepted_at is not null)
 on conflict (company_id) do nothing;
 if found then perform gridex_first_z03.fill_company_people_v1(new.company_id); end if;
 return null;
exception when others then raise warning 'initial_contact_default_failed %',sqlstate; return null;
end $$;

create function gridex_first_z03.initial_contact_current_v1(c uuid,member uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select from gridex_first_z03.initial_contact_v1 a
  join public.company_memberships m on m.id=a.membership_id and m.company_id=a.company_id
   and m.user_id=a.user_id and m.accepted_at=a.accepted_at
  join public.company_invitations i on i.id=a.invitation_id and i.company_id=a.company_id
   and i.invited_user_id=a.user_id and i.accepted_at=a.accepted_at
  join public.user_profiles p on p.id=m.user_id join auth.users u on u.id=m.user_id
  where a.company_id=c and a.membership_id=member and i.status='accepted'
   and i.revoked_at is null and i.cancelled_at is null
   and m.membership_role='company_admin' and m.role_key='company_admin'
   and m.metadata->>'canonical_invitation_id'=i.id::text
   and lower(btrim(u.email))=lower(btrim(p.email)) and lower(btrim(i.email))=lower(btrim(u.email)))
$$;
revoke all on function gridex_first_z03.initial_contact_accepted_v1(),
 gridex_first_z03.initial_contact_current_v1(uuid,uuid) from public,anon,authenticated,service_role;

create trigger zz_initial_contact_accepted after update of status on public.company_invitations
 for each row when (new.status='accepted' and old.status='pending')
 execute function gridex_first_z03.initial_contact_accepted_v1();

CREATE OR REPLACE FUNCTION gridex_first_z03.assignable_v1(c uuid, member uuid, platform boolean) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 select exists(select from public.company_memberships m where m.id=member and m.company_id=c
   and m.accepted_at is not null and m.status='active' and m.is_active and (m.membership_role='owner' or gridex_first_z03.initial_contact_current_v1(c,m.id))
   and m.disabled_at is null and m.removed_at is null and m.suspended_at is null
   and case when platform then gridex_ediel_readiness.actor_is_super_admin_v1(m.user_id)
     else public.gridex_actor_has_company_permission(m.user_id,c,'switching.read')
       and public.gridex_actor_has_company_permission(m.user_id,c,'switching.write') end
   and gridex_ediel_ack_replay.archive_member_v1(c,m.user_id,m.membership_role='owner'))
$$;

CREATE OR REPLACE FUNCTION gridex_first_z03.current_owner_v1(c uuid) RETURNS TABLE(binding_id uuid, actor_id uuid, approved boolean)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  select b.id,b.owner_user_id,exists (
    select from gridex_first_z03.decisions d where d.binding_id=b.id and d.company_id=c
      and d.actor_user_id=b.owner_user_id and d.decision='first_production_prodat_z03'
  )
  from gridex_first_z03.owner_bindings b
  join public.companies t on t.id=b.company_id
  join public.ediel_production_state s on s.company_id=t.id
  join public.company_memberships m on m.id=b.membership_id and m.company_id=t.id and m.user_id=b.owner_user_id
  where b.company_id=c and b.revoked_at is null
    and m.accepted_at=b.membership_accepted_at and m.status='active' and m.is_active and (m.membership_role='owner' or gridex_first_z03.initial_contact_current_v1(c,m.id))
    and m.disabled_at is null and m.removed_at is null and m.suspended_at is null
    and t.operating_environment='production' and t.status='active' and t.is_active and not t.is_paused
    and t.live_approved_at<=clock_timestamp()
    and coalesce(t.metadata->>'test_only','false')='false' and coalesce(t.metadata->>'e2e','false')='false'
    and t.live_ediel_enabled and t.ediel_production_enabled and t.ediel_production_status='live'
    and s.state='live'
    -- Ett uppdrag utan driftsättning gäller varje godkänd drift. Ett äldre gäller bara sin egen.
    and (b.snapshot_id is null or (s.configuration_snapshot_id=b.snapshot_id and s.readiness_check_id=b.readiness_id
      and s.first_live_send_approved_at=b.live_approved_at))
    and s.first_live_send_approved_at<=clock_timestamp()
    and s.first_live_send_approved_by is not null
    and case when b.require_platform_owner then gridex_ediel_readiness.actor_is_super_admin_v1(m.user_id)
      else public.gridex_actor_has_company_permission(m.user_id,c,'switching.read')
        and public.gridex_actor_has_company_permission(m.user_id,c,'switching.write') end
    and gridex_ediel_ack_replay.archive_member_v1(c,m.user_id,m.membership_role='owner')
$$;

CREATE OR REPLACE FUNCTION gridex_first_z03.close_assignment_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
begin
  if tg_op='DELETE' or new.id is distinct from old.id or new.company_id is distinct from old.company_id
    or new.user_id is distinct from old.user_id or new.accepted_at is distinct from old.accepted_at
    or new.status<>'active' or not new.is_active or new.membership_role is distinct from old.membership_role
    or (new.membership_role<>'owner' and not gridex_first_z03.initial_contact_current_v1(new.company_id,new.id))
    or new.disabled_at is not null or new.suspended_at is not null or new.removed_at is not null then
    update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp()
      where membership_id=old.id and revoked_at is null;
  end if;
  return null;
end $$;

CREATE OR REPLACE FUNCTION gridex_first_z03.fill_company_people_v1(c uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
declare chosen public.company_memberships; owners integer; platform boolean; address text; was text;
begin
 select count(*) into owners from public.company_memberships m where m.company_id=c and m.membership_role='owner' and m.status='active' and m.is_active
  and m.accepted_at is not null and m.disabled_at is null and m.removed_at is null and m.suspended_at is null;
 if owners=0 then
  select * into chosen from public.company_memberships m
   where m.company_id=c and gridex_first_z03.initial_contact_current_v1(c,m.id);
  if not found then return; end if;
 elsif owners=1 then
 select * into strict chosen from public.company_memberships m where m.company_id=c and m.membership_role='owner' and m.status='active' and m.is_active
  and m.accepted_at is not null and m.disabled_at is null and m.removed_at is null and m.suspended_at is null;
 else return; end if;
 platform:=coalesce(gridex_ediel_readiness.actor_is_super_admin_v1(chosen.user_id),false);
 -- Kontot måste vara färdigt: bekräftad adress, eget lösenord och rätt behörighet. Annars prövas det igen när kontot ändras.
 if gridex_first_z03.assignable_v1(c,chosen.id,platform) is not true then return; end if;

 -- Samma lås som när en superadmin väljer. Pågår ett val just nu gäller det, och inget fylls i här.
 if pg_try_advisory_xact_lock(hashtextextended('first-send-owner:'||c::text,0))
   and not exists(select from gridex_first_z03.owner_bindings b where b.company_id=c) then
  insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,require_platform_owner,membership_accepted_at)
   values(gen_random_uuid(),c,chosen.id,chosen.user_id,platform,chosen.accepted_at);
  insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,system_actor,company_id,entity_type,entity_id,action,new_values,metadata)
   values(gen_random_uuid(),gen_random_uuid(),'company',c::text,'system','company_people_default',c,'company',c::text,'first_send_owner_assigned',
    jsonb_build_object('ownerUserId',chosen.user_id),jsonb_build_object('automatic',true,'label','Den ansvariga i bolaget utsågs automatiskt att godkänna första mejlet och första anmälan'));
 end if;

 select coalesce(t.operations_contact->>'email','') into was from public.companies t where t.id=c for no key update skip locked;
 if not found or btrim(was)<>'' or exists(select from public.ediel_actor_settings s where s.company_id=c and s.is_active
   and nullif(btrim(s.operations_contact_email),'') is not null) then return; end if;
 address:=public.gridex_ops_alarm_staff_email_v1(chosen.user_id,c);
 if address is null then return; end if;
 begin
  update public.companies set operations_contact=operations_contact||jsonb_build_object('email',address),updated_at=now() where id=c;
  -- Adressen måste peka på exakt den personen, annars lämnas uppgiften tom.
  if public.gridex_company_operations_contact_user_v1(c,'production') is distinct from chosen.user_id
    or public.gridex_company_operations_contact_user_v1(c,'test') is distinct from chosen.user_id then
   raise exception 'operations_contact_ambiguous' using errcode='22023'; end if;
  insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,system_actor,company_id,entity_type,entity_id,action,new_values,metadata)
   values(gen_random_uuid(),gen_random_uuid(),'company',c::text,'system','company_people_default',c,'company',c::text,'operations_contact_changed',
    jsonb_build_object('user_id',chosen.user_id),jsonb_build_object('automatic',true,'label','Den ansvariga i bolaget blev driftkontakt automatiskt'));
 exception when invalid_parameter_value then null;
 end;
end $$;

CREATE OR REPLACE FUNCTION gridex_first_z03.fill_company_people_trigger_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
declare c uuid;
begin
 for c in select distinct x from (
   select (to_jsonb(new)->>'id')::uuid as x where tg_table_name='companies'
   union all select (to_jsonb(new)->>'company_id')::uuid where tg_table_name='company_memberships'
   union all select m.company_id from public.company_memberships m where tg_table_name='user_profiles' and m.user_id=(to_jsonb(new)->>'id')::uuid
    and m.membership_role in ('owner','company_admin') and m.is_active) t where x is not null
 loop
  begin
   perform gridex_first_z03.fill_company_people_v1(c);
  exception when others then raise warning 'company_people_default_failed %',sqlstate;
  end;
 end loop;
 return null;
end $$;

CREATE OR REPLACE FUNCTION public.gridex_first_send_owner_view_v1(p_company uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
begin
 perform gridex_first_z03.require_superadmin_v1();
 return jsonb_build_object('companyId',p_company,
  'currentMembershipId',(select b.membership_id from gridex_first_z03.assigned_owner_v1(p_company) o
     join gridex_first_z03.owner_bindings b on b.id=o.binding_id),
  'currentName',(select coalesce(nullif(btrim(p.full_name),''),p.email) from gridex_first_z03.assigned_owner_v1(p_company) o
     join public.user_profiles p on p.id=o.actor_id),
  'startsOver',exists(select from gridex_first_z03.assigned_owner_v1(p_company) o join gridex_first_z03.decisions d on d.binding_id=o.binding_id),
  'candidates',coalesce((select jsonb_agg(jsonb_build_object('membershipId',m.id,'name',coalesce(nullif(btrim(p.full_name),''),p.email),
       'self',m.user_id=auth.uid()) order by coalesce(nullif(btrim(p.full_name),''),p.email),m.id)
     from public.company_memberships m join public.user_profiles p on p.id=m.user_id
     where m.company_id=p_company and m.membership_role in ('owner','company_admin')
       and gridex_first_z03.assignable_v1(p_company,m.id,gridex_ediel_readiness.actor_is_super_admin_v1(m.user_id))),'[]'::jsonb));
end $$;

commit;
