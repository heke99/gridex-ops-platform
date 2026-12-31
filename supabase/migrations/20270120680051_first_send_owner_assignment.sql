-- En superadmin utser vem i bolaget som godkänner bolagets första mejl och första anmälan.
-- Hittills fanns ingen väg att utse någon, och uppdraget var bundet till en viss driftsättning.
-- Ett uppdrag som ges här gäller tills det ändras eller personen inte längre är aktiv ägare.
-- Första anmälan kräver fortfarande att bolaget är i drift. Kundmejl gör det inte.
-- Ingen utses, inget godkänns och inget skickas när filen körs.
begin;
set local lock_timeout='5s';
do $guard$
begin
 if not exists (select from pg_catalog.pg_proc p where p.oid='gridex_first_z03.current_owner_v1(uuid)'::regprocedure
   and p.prosecdef and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='d72184de9572787c6e9798ed51367674f92e22f9423b7c55c860447e19e0ad8c')
 then raise exception 'first_send_owner_source_changed'; end if;
end $guard$;

-- Tomt i alla tre: uppdraget är inte knutet till en viss driftsättning. Äldre rader behåller sin bindning.
alter table gridex_first_z03.owner_bindings
 alter column live_approved_at drop not null, alter column snapshot_id drop not null, alter column readiness_id drop not null,
 add constraint first_z03_cutover_all_or_none check (num_nulls(live_approved_at,snapshot_id,readiness_id) in (0,3));

-- Bara en aktiv ägare i bolaget med aktivt konto. Den som också är superadmin prövas som superadmin.
-- Övriga måste ha rätt att se och hantera byten i just det här bolaget.
create function gridex_first_z03.assignable_v1(c uuid,member uuid,platform boolean) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select from public.company_memberships m where m.id=member and m.company_id=c
   and m.accepted_at is not null and m.status='active' and m.is_active and m.membership_role='owner'
   and m.disabled_at is null and m.removed_at is null and m.suspended_at is null
   and case when platform then gridex_ediel_readiness.actor_is_super_admin_v1(m.user_id)
     else public.gridex_actor_has_company_permission(m.user_id,c,'switching.read')
       and public.gridex_actor_has_company_permission(m.user_id,c,'switching.write') end
   and gridex_ediel_ack_replay.archive_member_v1(c,m.user_id,true))
$$;

-- Den utsedda personen, oavsett om bolaget är i drift. Används för mejl.
create function gridex_first_z03.assigned_owner_v1(c uuid) returns table(binding_id uuid,actor_id uuid)
language sql stable security definer set search_path=pg_catalog as $$
 select b.id,b.owner_user_id from gridex_first_z03.owner_bindings b
 join public.company_memberships m on m.id=b.membership_id and m.company_id=b.company_id and m.user_id=b.owner_user_id
 where b.company_id=c and b.revoked_at is null and m.accepted_at=b.membership_accepted_at
   and gridex_first_z03.assignable_v1(c,m.id,b.require_platform_owner)
$$;

create or replace function gridex_first_z03.current_owner_v1(c uuid)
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
    and s.state='live'
    -- Ett uppdrag utan driftsättning gäller varje godkänd drift. Ett äldre gäller bara sin egen.
    and (b.snapshot_id is null or (s.configuration_snapshot_id=b.snapshot_id and s.readiness_check_id=b.readiness_id
      and s.first_live_send_approved_at=b.live_approved_at))
    and s.first_live_send_approved_at<=clock_timestamp()
    and s.first_live_send_approved_by is not null
    and case when b.require_platform_owner then gridex_ediel_readiness.actor_is_super_admin_v1(m.user_id)
      else public.gridex_actor_has_company_permission(m.user_id,c,'switching.read')
        and public.gridex_actor_has_company_permission(m.user_id,c,'switching.write') end
    and gridex_ediel_ack_replay.archive_member_v1(c,m.user_id,true)
$$;

create function gridex_first_z03.require_superadmin_v1() returns uuid
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or public.gridex_is_current_session_allowed() is not true
   or gridex_ediel_readiness.actor_is_super_admin_v1(auth.uid()) is not true
 then raise exception 'first_send_owner_superadmin_required' using errcode='42501'; end if;
 return auth.uid();
end $$;

-- Det sidan visar: vem som är utsedd, vilka som går att välja och om ett byte gör att första anmälan måste godkännas igen.
create function public.gridex_first_send_owner_view_v1(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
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
     where m.company_id=p_company and m.membership_role='owner'
       and gridex_first_z03.assignable_v1(p_company,m.id,gridex_ediel_readiness.actor_is_super_admin_v1(m.user_id))),'[]'::jsonb));
end $$;

-- Ett klick. Samma person en gång till ändrar ingenting. En annan person ersätter den förra, och beslutet loggas.
create function public.gridex_assign_first_send_owner_v1(p_company uuid,p_membership uuid,p_confirm boolean) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=gridex_first_z03.require_superadmin_v1(); chosen public.company_memberships; prior gridex_first_z03.owner_bindings;
 platform boolean; binding uuid:=gen_random_uuid();
begin
 if p_confirm is not true then raise exception 'first_send_owner_confirmation_required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('first-send-owner:'||p_company::text,0));
 -- Medlemskap och bolag före uppdraget, i samma ordning som när den utsedda godkänner.
 select * into chosen from public.company_memberships m where m.id=p_membership and m.company_id=p_company for share;
 perform 1 from public.companies c where c.id=p_company for share;
 platform:=coalesce(gridex_ediel_readiness.actor_is_super_admin_v1(chosen.user_id),false);
 if chosen.id is null or gridex_first_z03.assignable_v1(p_company,chosen.id,platform) is not true
 then raise exception 'first_send_owner_not_available' using errcode='23514'; end if;
 select * into prior from gridex_first_z03.owner_bindings b where b.company_id=p_company and b.revoked_at is null for update;
 if prior.membership_id=chosen.id and prior.snapshot_id is null
   and exists(select from gridex_first_z03.assigned_owner_v1(p_company) o where o.binding_id=prior.id) then return 'unchanged'; end if;
 update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp() where company_id=p_company and revoked_at is null;
 insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,require_platform_owner,membership_accepted_at)
  values(binding,p_company,chosen.id,chosen.user_id,platform,chosen.accepted_at);
 insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,actor_user_id,company_id,entity_type,entity_id,action,old_values,new_values,metadata)
  values(gen_random_uuid(),gen_random_uuid(),'company',p_company::text,'user',actor,p_company,'company',p_company::text,'first_send_owner_assigned',
   case when prior.id is not null then jsonb_build_object('ownerUserId',prior.owner_user_id) end,jsonb_build_object('ownerUserId',chosen.user_id),
   jsonb_build_object('label','Utsåg vem som godkänner bolagets första mejl och första anmälan'));
 return 'assigned';
end $$;

revoke all on function gridex_first_z03.assignable_v1(uuid,uuid,boolean),gridex_first_z03.assigned_owner_v1(uuid),
 gridex_first_z03.current_owner_v1(uuid),gridex_first_z03.require_superadmin_v1() from public,anon,authenticated,service_role;
revoke all on function public.gridex_first_send_owner_view_v1(uuid) from public,anon,authenticated,service_role;
revoke all on function public.gridex_assign_first_send_owner_v1(uuid,uuid,boolean) from public,anon,authenticated,service_role;
-- Bara den inloggades egen session. Tjänstekontot kan varken utse någon eller låna en annan persons namn.
grant execute on function public.gridex_first_send_owner_view_v1(uuid) to authenticated;
grant execute on function public.gridex_assign_first_send_owner_v1(uuid,uuid,boolean) to authenticated;
commit;
