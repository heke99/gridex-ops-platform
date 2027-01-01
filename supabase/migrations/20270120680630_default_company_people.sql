-- Den som godkänner och driftkontakten fylls i med bolagets ägare när det finns exakt en aktiv ägare.
-- Gäller bolagen som finns i dag och alla som skapas senare. Ett val som någon har gjort skrivs aldrig över.
-- Finns flera ägare lämnas uppgiften tom, så att en människa väljer på sidan.
-- Att vara utsedd är bara en uppgift. Personens eget ja krävs fortfarande, och här skapas inget godkännande. Inget skickas.
begin;
set local lock_timeout='5s';
set local check_function_bodies=on;

create function gridex_first_z03.fill_company_people_v1(c uuid) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare chosen public.company_memberships; owners integer; platform boolean; address text; was text;
begin
 select count(*) into owners from public.company_memberships m where m.company_id=c and m.membership_role='owner' and m.status='active' and m.is_active
  and m.accepted_at is not null and m.disabled_at is null and m.removed_at is null and m.suspended_at is null;
 if owners<>1 then return; end if;
 select * into strict chosen from public.company_memberships m where m.company_id=c and m.membership_role='owner' and m.status='active' and m.is_active
  and m.accepted_at is not null and m.disabled_at is null and m.removed_at is null and m.suspended_at is null;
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
    jsonb_build_object('ownerUserId',chosen.user_id),jsonb_build_object('automatic',true,'label','Bolagets enda ägare utsågs automatiskt att godkänna första mejlet och första anmälan'));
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
    jsonb_build_object('user_id',chosen.user_id),jsonb_build_object('automatic',true,'label','Bolagets enda ägare blev driftkontakt automatiskt'));
 exception when invalid_parameter_value then null;
 end;
end $$;

-- Ett fel här får aldrig stoppa att ett bolag skapas eller att en person läggs till. Uppgiften är då tom och väljs på sidan.
create function gridex_first_z03.fill_company_people_trigger_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid;
begin
 for c in select distinct x from (
   select (to_jsonb(new)->>'id')::uuid as x where tg_table_name='companies'
   union all select (to_jsonb(new)->>'company_id')::uuid where tg_table_name='company_memberships'
   union all select m.company_id from public.company_memberships m where tg_table_name='user_profiles' and m.user_id=(to_jsonb(new)->>'id')::uuid
    and m.membership_role='owner' and m.is_active) t where x is not null
 loop
  begin
   perform gridex_first_z03.fill_company_people_v1(c);
  exception when others then raise warning 'company_people_default_failed %',sqlstate;
  end;
 end loop;
 return null;
end $$;
revoke all on function gridex_first_z03.fill_company_people_v1(uuid),gridex_first_z03.fill_company_people_trigger_v1() from public,anon,authenticated,service_role;

create trigger zz_fill_company_people after insert or update on public.company_memberships
 for each row when (new.membership_role='owner' and new.is_active) execute function gridex_first_z03.fill_company_people_trigger_v1();
create trigger zz_fill_company_people after update of user_status,must_change_password,email on public.user_profiles
 for each row execute function gridex_first_z03.fill_company_people_trigger_v1();
create trigger zz_fill_company_people after update of status,is_active,is_paused on public.companies
 for each row execute function gridex_first_z03.fill_company_people_trigger_v1();

-- Bolagen som redan finns.
do $$ declare c uuid; begin
 for c in select id from public.companies where status in ('active','onboarding') order by id loop
  perform gridex_first_z03.fill_company_people_v1(c);
 end loop;
end $$;
commit;
