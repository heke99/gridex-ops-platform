-- r4456: 14.4. En gemensam driftkontakt för bolaget i båda miljöerna.
begin;
set local check_function_bodies=on;
set local lock_timeout='5s';

create function public.gridex_admin_operations_contacts_v1(p_company_id uuid, p_actor_user_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  selected_id uuid;
  contacts jsonb;
begin
  if gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) is not true then
    raise exception 'operations_contact_super_admin_required' using errcode = '42501';
  end if;
  if not exists (select from public.companies where id = p_company_id and status in ('onboarding','active')) then
    raise exception 'operations_contact_company_unavailable' using errcode = '55000';
  end if;

  selected_id := public.gridex_company_operations_contact_user_v1(p_company_id,'production');
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.user_id, 'email', m.email,
    'canWrite', public.gridex_actor_has_company_permission(m.user_id,p_company_id,'communication.write')
  ) order by m.email,m.user_id), '[]'::jsonb) into contacts
  from (
    select distinct cm.user_id, public.gridex_ops_alarm_staff_email_v1(cm.user_id,p_company_id) as email
    from public.company_memberships cm
    where cm.company_id = p_company_id and cm.status = 'active' and cm.is_active
  ) m where m.email is not null;
  return jsonb_build_object('selected',selected_id,'contacts',contacts,
    'differentInTest',selected_id is distinct from public.gridex_company_operations_contact_user_v1(p_company_id,'test'));
end
$$;

create function public.gridex_admin_set_operations_contact_v1(
  p_company_id uuid, p_actor_user_id uuid, p_contact_user_id uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  previous_id uuid;
  v_contact_email text;
  can_write boolean;
begin
  if gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) is not true then
    raise exception 'operations_contact_super_admin_required' using errcode = '42501';
  end if;
  perform from public.companies where id = p_company_id and status in ('onboarding','active') for update;
  if not found then
    raise exception 'operations_contact_company_unavailable' using errcode = '55000';
  end if;

  -- Läs om medlemskap och adress under lås. Ingen adress hämtas ur formuläret.
  select public.gridex_ops_alarm_staff_email_v1(cm.user_id,p_company_id) into v_contact_email
  from public.company_memberships cm
  join public.user_profiles p on p.id = cm.user_id
  join auth.users u on u.id = cm.user_id
  where cm.company_id = p_company_id and cm.user_id = p_contact_user_id and cm.status = 'active' and cm.is_active
  for share of cm,p,u;
  if v_contact_email is null then
    raise exception 'operations_contact_member_required' using errcode = '22023';
  end if;
  can_write := public.gridex_actor_has_company_permission(p_contact_user_id,p_company_id,'communication.write');
  previous_id := public.gridex_company_operations_contact_user_v1(p_company_id,'production');
  update public.companies set operations_contact = operations_contact || jsonb_build_object('email',v_contact_email),
    updated_at = now() where id = p_company_id and operations_contact->>'email' is distinct from v_contact_email;
  update public.ediel_actor_settings set operations_contact_email = v_contact_email,
    updated_at = now(), updated_by = p_actor_user_id
  where company_id = p_company_id and is_active and environment in ('test','production')
    and operations_contact_email is distinct from v_contact_email;

  -- Larmens e-postuppslag måste peka på exakt den valda personen även vid delade adresser.
  if public.gridex_company_operations_contact_user_v1(p_company_id,'production') is distinct from p_contact_user_id
     or public.gridex_company_operations_contact_user_v1(p_company_id,'test') is distinct from p_contact_user_id then
    raise exception 'operations_contact_ambiguous' using errcode = '22023';
  end if;
  insert into public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values)
    values (p_company_id,p_actor_user_id,'company',p_company_id::text,'operations_contact_changed',
      jsonb_build_object('user_id',previous_id),jsonb_build_object('user_id',p_contact_user_id));
  return jsonb_build_object('id',p_contact_user_id,'canWrite',can_write);
end
$$;

revoke all on function public.gridex_admin_operations_contacts_v1(uuid,uuid) from public,anon,authenticated;
revoke all on function public.gridex_admin_set_operations_contact_v1(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.gridex_admin_operations_contacts_v1(uuid,uuid) to service_role;
grant execute on function public.gridex_admin_set_operations_contact_v1(uuid,uuid,uuid) to service_role;

commit;
