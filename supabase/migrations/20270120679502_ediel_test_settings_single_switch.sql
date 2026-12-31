-- Bytet av testinställning görs i ett enda steg: den gamla stängs av, den nya sparas och den aktiva
-- testkonfigurationen byts tillsammans. Faller något steg gäller den gamla inställningen oförändrad.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.canonical_switch_ediel_test_settings(p_settings jsonb,p_configuration_role text,p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_new public.ediel_system_test_settings%rowtype;
  v_snapshot public.ediel_configuration_snapshots%rowtype;
  v_settings uuid;
begin
  v_new := jsonb_populate_record(null::public.ediel_system_test_settings,p_settings);
  if v_new.company_id is null or v_new.updated_by is null or v_new.sender_actor_setting_id is null
     or v_new.environment is distinct from 'test' or v_new.is_active is null
     or nullif(btrim(v_new.test_suite),'') is null or nullif(btrim(v_new.actor_role),'') is null
     or nullif(btrim(v_new.message_family),'') is null or nullif(btrim(v_new.setup_package),'') is null
     or nullif(btrim(v_new.environment_type),'') is null or nullif(btrim(p_configuration_role),'') is null then
    raise exception using errcode='22023', message='test_settings_incomplete';
  end if;
  if not public.canonical_actor_is_authorized(v_new.company_id,v_new.updated_by,'ediel.profile.write',false) then
    raise exception using errcode='42501', message='actor_not_authorized_for_test_settings';
  end if;
  if not exists(select 1 from public.ediel_actor_settings a where a.id=v_new.sender_actor_setting_id and a.company_id=v_new.company_id)
     or (v_new.route_profile_id is not null and not exists(select 1 from public.ediel_route_profiles r where r.id=v_new.route_profile_id and r.company_id=v_new.company_id)) then
    raise exception using errcode='22023', message='test_settings_scope_mismatch';
  end if;
  perform 1 from public.companies c where c.id=v_new.company_id for update;

  update public.ediel_system_test_settings s set is_active=false,updated_by=v_new.updated_by,updated_at=now()
  where s.company_id=v_new.company_id and s.environment='test' and s.test_suite=v_new.test_suite and s.actor_role=v_new.actor_role
    and s.message_family=v_new.message_family and s.setup_package=v_new.setup_package and s.environment_type=v_new.environment_type and s.is_active;

  insert into public.ediel_system_test_settings(company_id,environment,test_suite,test_portal_counterparty_id,test_brp_counterparty_id,sender_actor_setting_id,
    default_receiver_subaddress,default_sender_subaddress,route_profile_id,transport_profile_id,setup_package,actor_role,message_family,application_reference,
    environment_type,certificate_environment,transport_environment,smtp_provider,metadata,is_active,created_by,updated_by)
  values(v_new.company_id,'test',v_new.test_suite,v_new.test_portal_counterparty_id,v_new.test_brp_counterparty_id,v_new.sender_actor_setting_id,
    v_new.default_receiver_subaddress,v_new.default_sender_subaddress,v_new.route_profile_id,v_new.transport_profile_id,v_new.setup_package,v_new.actor_role,v_new.message_family,v_new.application_reference,
    v_new.environment_type,v_new.certificate_environment,v_new.transport_environment,v_new.smtp_provider,coalesce(v_new.metadata,'{}'),v_new.is_active,v_new.updated_by,v_new.updated_by)
  returning id into strict v_settings;

  if v_new.route_profile_id is not null and v_new.is_active then
    v_snapshot := public.canonical_capture_ediel_test_configuration_snapshot(v_new.company_id,v_new.updated_by,v_new.sender_actor_setting_id,v_new.route_profile_id,p_reason);
    if v_snapshot.id is null then raise exception using errcode='P0001', message='canonical_configuration_snapshot_missing'; end if;
    update public.ediel_active_test_configurations c set status='inactive',updated_at=now()
    where c.company_id=v_new.company_id and c.environment='test' and c.environment_type::text=v_new.environment_type and c.test_suite=v_new.message_family
      and c.actor_role=p_configuration_role and c.message_family=v_new.message_family and c.setup_package=v_new.setup_package and c.status='active';
    insert into public.ediel_active_test_configurations(company_id,environment,environment_type,test_suite,actor_role,message_family,setup_package,
      configuration_snapshot_id,actor_profile_id,route_profile_id,system_test_settings_id,status,created_by)
    values(v_new.company_id,'test',v_new.environment_type::public.ediel_environment_type,v_new.message_family,p_configuration_role,v_new.message_family,v_new.setup_package,
      v_snapshot.id,v_new.sender_actor_setting_id,v_new.route_profile_id,v_settings,'active',v_new.updated_by);
  end if;
  return jsonb_build_object('system_test_settings_id',v_settings,'configuration_snapshot_id',v_snapshot.id);
end;
$$;
REVOKE ALL ON FUNCTION public.canonical_switch_ediel_test_settings(jsonb,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_switch_ediel_test_settings(jsonb,text,text) TO service_role;
COMMIT;
