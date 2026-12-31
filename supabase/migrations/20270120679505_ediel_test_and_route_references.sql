-- Testkörning, testinställning och ruttguide får bara peka på det egna bolagets uppgifter. Ett id från ett annat
-- bolag ger samma svar som ett id som inte finns. Ruttguiden och balansansvarig kräver handläggarens rätt i bolaget,
-- och kontrolljobbet hittas bara med sitt eget arbetslås.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Brevlådor, certifikat och nätägare utan bolag är plattformens gemensamma och får användas av alla.
CREATE FUNCTION gridex_ediel_readiness.own_references_v1(p_company_id uuid,p_row jsonb) RETURNS boolean
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE v_ref record; v_found boolean;
BEGIN
 FOR v_ref IN
  SELECT (p_row->>k.field)::uuid AS id,k.source,k.shared
  FROM (VALUES
   ('customer_id','public.customers'::regclass,false),('site_id','public.customer_sites',false),('metering_point_id','public.metering_points',false),
   ('grid_owner_id','public.grid_owners',true),('mailbox_id','public.ediel_mailboxes',true),
   ('certificate_id','public.ediel_certificates',true),('receiver_certificate_id','public.ediel_certificates',true),
   ('actor_profile_id','public.ediel_actor_settings',false),('actor_setting_id','public.ediel_actor_settings',false),('sender_actor_setting_id','public.ediel_actor_settings',false),
   ('route_profile_id','public.ediel_route_profiles',false),('transport_profile_id','public.ediel_transport_profiles',true),
   ('configuration_snapshot_id','public.ediel_configuration_snapshots',false),
   ('counterparty_id','public.ediel_counterparties',false),('test_portal_counterparty_id','public.ediel_counterparties',false),('test_brp_counterparty_id','public.ediel_counterparties',false)
  ) k(field,source,shared)
  WHERE nullif(p_row->>k.field,'') IS NOT NULL
 LOOP
  EXECUTE format('SELECT EXISTS(SELECT FROM %s t WHERE t.id=$1 AND (t.company_id=$2 OR $3 AND t.company_id IS NULL))',v_ref.source) INTO v_found USING v_ref.id,p_company_id,v_ref.shared;
  IF NOT v_found THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.own_references_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.canonical_replace_agt_test_run(p_run jsonb,p_replaced jsonb,p_reason text) RETURNS public.ediel_test_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_old jsonb;
  v_columns text;
  v_run public.ediel_test_runs%rowtype;
begin
  if jsonb_typeof(p_run) is distinct from 'object' or jsonb_typeof(p_replaced) is distinct from 'array' or jsonb_array_length(p_replaced)=0
     or nullif(p_run->>'company_id','') is null or p_run ? 'id' or p_run->>'status' is distinct from 'running'
     or length(btrim(coalesce(p_reason,'')))<8 then
    raise exception using errcode='22023', message='agt_test_replacement_invalid';
  end if;
  if not gridex_ediel_readiness.own_references_v1((p_run->>'company_id')::uuid,p_run) then
    raise exception using errcode='22023', message='agt_test_replacement_scope_mismatch';
  end if;
  for v_old in select value from jsonb_array_elements(p_replaced) loop
    update public.ediel_test_runs r set status='cancelled',failure_reason=btrim(p_reason),completed_at=now(),
      updated_by=(p_run->>'updated_by')::uuid,updated_at=now()
    where r.id=(v_old->>'id')::uuid and r.company_id=(p_run->>'company_id')::uuid
      and r.environment='test' and r.environment_type='agt_test'
      and r.test_suite=p_run->>'test_suite' and r.test_case_code=p_run->>'test_case_code' and r.role_code=p_run->>'role_code'
      and r.status in ('draft','running') and r.status=v_old->>'status'
      and r.configuration_snapshot_id=(v_old->>'configuration_snapshot_id')::uuid
      and r.is_stale is false and r.completed_at is null;
    if not found then
      raise exception using errcode='40001', message='agt_test_replacement_changed';
    end if;
  end loop;

  select string_agg(quote_ident(a.attname),',' order by a.attnum) into v_columns
  from pg_catalog.pg_attribute a
  where a.attrelid='public.ediel_test_runs'::regclass and a.attnum>0 and not a.attisdropped and p_run ? a.attname::text;
  if (select count(*) from jsonb_object_keys(p_run))<>coalesce(array_length(string_to_array(v_columns,','),1),0) then
    raise exception using errcode='22023', message='agt_test_replacement_unknown_field';
  end if;
  execute format('insert into public.ediel_test_runs(%1$s) select %1$s from jsonb_populate_record(null::public.ediel_test_runs,$1) returning *',v_columns)
    into strict v_run using p_run;
  if v_run.environment_type is distinct from 'agt_test'::public.ediel_environment_type then
    raise exception using errcode='22023', message='agt_test_replacement_invalid';
  end if;
  return v_run;
end;
$$;

CREATE OR REPLACE FUNCTION public.canonical_switch_ediel_test_settings(p_settings jsonb,p_configuration_role text,p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_new public.ediel_system_test_settings%rowtype;
  v_snapshot public.ediel_configuration_snapshots%rowtype;
  v_old public.ediel_system_test_settings%rowtype;
  v_config public.ediel_active_test_configurations%rowtype;
  v_settings uuid;
  v_changed boolean;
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
  if not gridex_ediel_readiness.own_references_v1(v_new.company_id,to_jsonb(v_new)) then
    raise exception using errcode='22023', message='test_settings_scope_mismatch';
  end if;
  perform 1 from public.companies c where c.id=v_new.company_id for update;

  v_new.metadata := coalesce(v_new.metadata,'{}');
  select s.* into v_old from public.ediel_system_test_settings s
  where s.company_id=v_new.company_id and s.environment='test' and s.test_suite=v_new.test_suite and s.actor_role=v_new.actor_role
    and s.message_family=v_new.message_family and s.setup_package=v_new.setup_package and s.environment_type=v_new.environment_type and s.is_active
  for update;
  v_settings := v_old.id;
  if v_settings is null then
    insert into public.ediel_system_test_settings(company_id,environment,test_suite,test_portal_counterparty_id,test_brp_counterparty_id,sender_actor_setting_id,
      default_receiver_subaddress,default_sender_subaddress,route_profile_id,transport_profile_id,setup_package,actor_role,message_family,application_reference,
      environment_type,certificate_environment,transport_environment,smtp_provider,metadata,is_active,created_by,updated_by)
    values(v_new.company_id,'test',v_new.test_suite,v_new.test_portal_counterparty_id,v_new.test_brp_counterparty_id,v_new.sender_actor_setting_id,
      v_new.default_receiver_subaddress,v_new.default_sender_subaddress,v_new.route_profile_id,v_new.transport_profile_id,v_new.setup_package,v_new.actor_role,v_new.message_family,v_new.application_reference,
      v_new.environment_type,v_new.certificate_environment,v_new.transport_environment,v_new.smtp_provider,v_new.metadata,v_new.is_active,v_new.updated_by,v_new.updated_by)
    returning id into strict v_settings;
    v_changed := true;
  else
    -- Den sparade raden ändras på plats, och bara när något verkligen skiljer sig.
    update public.ediel_system_test_settings s set test_portal_counterparty_id=v_new.test_portal_counterparty_id,test_brp_counterparty_id=v_new.test_brp_counterparty_id,
      sender_actor_setting_id=v_new.sender_actor_setting_id,default_receiver_subaddress=v_new.default_receiver_subaddress,default_sender_subaddress=v_new.default_sender_subaddress,
      route_profile_id=v_new.route_profile_id,transport_profile_id=v_new.transport_profile_id,application_reference=v_new.application_reference,
      certificate_environment=v_new.certificate_environment,transport_environment=v_new.transport_environment,smtp_provider=v_new.smtp_provider,
      metadata=v_new.metadata,is_active=v_new.is_active,updated_by=v_new.updated_by,updated_at=now()
    where s.id=v_settings and (s.test_portal_counterparty_id,s.test_brp_counterparty_id,s.sender_actor_setting_id,s.default_receiver_subaddress,s.default_sender_subaddress,
        s.route_profile_id,s.transport_profile_id,s.application_reference,s.certificate_environment,s.transport_environment,s.smtp_provider,s.metadata,s.is_active)
      is distinct from (v_new.test_portal_counterparty_id,v_new.test_brp_counterparty_id,v_new.sender_actor_setting_id,v_new.default_receiver_subaddress,v_new.default_sender_subaddress,
        v_new.route_profile_id,v_new.transport_profile_id,v_new.application_reference,v_new.certificate_environment,v_new.transport_environment,v_new.smtp_provider,v_new.metadata,v_new.is_active);
    v_changed := found;
  end if;

  if v_new.route_profile_id is not null and v_new.is_active then
    v_snapshot := public.canonical_capture_ediel_test_configuration_snapshot(v_new.company_id,v_new.updated_by,v_new.sender_actor_setting_id,v_new.route_profile_id,p_reason);
    if v_snapshot.id is null then raise exception using errcode='P0001', message='canonical_configuration_snapshot_missing'; end if;
    select c.* into v_config from public.ediel_active_test_configurations c
    where c.company_id=v_new.company_id and c.environment='test' and c.environment_type::text=v_new.environment_type and c.test_suite=v_new.message_family
      and c.actor_role=p_configuration_role and c.message_family=v_new.message_family and c.setup_package=v_new.setup_package and c.status='active'
    for update;
    if v_config.id is null then
      insert into public.ediel_active_test_configurations(company_id,environment,environment_type,test_suite,actor_role,message_family,setup_package,
        configuration_snapshot_id,actor_profile_id,route_profile_id,system_test_settings_id,status,created_by)
      values(v_new.company_id,'test',v_new.environment_type::public.ediel_environment_type,v_new.message_family,p_configuration_role,v_new.message_family,v_new.setup_package,
        v_snapshot.id,v_new.sender_actor_setting_id,v_new.route_profile_id,v_settings,'active',v_new.updated_by);
      v_changed := true;
    elsif (v_config.configuration_snapshot_id,v_config.actor_profile_id,v_config.route_profile_id,v_config.system_test_settings_id)
        is distinct from (v_snapshot.id,v_new.sender_actor_setting_id,v_new.route_profile_id,v_settings) then
      update public.ediel_active_test_configurations c set configuration_snapshot_id=v_snapshot.id,actor_profile_id=v_new.sender_actor_setting_id,
        route_profile_id=v_new.route_profile_id,system_test_settings_id=v_settings,updated_at=now()
      where c.id=v_config.id;
      v_changed := true;
    end if;
  end if;
  return jsonb_build_object('system_test_settings_id',v_settings,'configuration_snapshot_id',v_snapshot.id,'changed',v_changed);
end;
$$;

CREATE OR REPLACE FUNCTION public.canonical_replace_wizard_routes(p_company_id uuid,p_actor_setting_id uuid,p_actor_user_id uuid,p_profile_ids uuid[],p_route_ids uuid[],p_scopes text[],p_rows jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE v_count bigint; v_item jsonb; v_route uuid; v_profile uuid; v_result jsonb:='[]';
BEGIN
 IF p_company_id IS NULL OR p_actor_user_id IS NULL OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR p_rows='[]'::jsonb THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='wizard_replacement_invalid';
 END IF;
 IF NOT public.canonical_actor_is_authorized(p_company_id,p_actor_user_id,'ediel.profile.write',false) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='wizard_actor_not_authorized';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('canonical_replace_wizard_routes:'||p_company_id,0));
 IF NOT EXISTS(SELECT FROM public.ediel_actor_settings a WHERE a.id=p_actor_setting_id AND a.company_id=p_company_id AND a.environment='production') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='wizard_actor_profile_not_found';
 END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(p_rows) item WHERE NOT gridex_ediel_readiness.own_references_v1(p_company_id,item->'route')
   OR NOT gridex_ediel_readiness.own_references_v1(p_company_id,item->'profile')) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='wizard_row_scope_mismatch';
 END IF;
 -- Guiden äger bara sina egna skuggmallar, aldrig rutter i drift eller ur aktörsregistret.
 UPDATE public.ediel_route_profiles p SET is_enabled=false,is_active=false,production_mode='disabled',updated_by=p_actor_user_id,updated_at=now()
  WHERE p.id=ANY(p_profile_ids) AND p.company_id=p_company_id AND p.environment='production' AND p.actor_setting_id=p_actor_setting_id
   AND p.production_mode='shadow' AND p.metadata->>'source'='platform_go_live_route_wizard' AND p.metadata->>'platform_actor_route_id' IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>cardinality(coalesce(p_profile_ids,'{}')) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='wizard_profiles_changed'; END IF;
 UPDATE public.communication_routes r SET is_active=false,updated_at=now()
  WHERE r.id=ANY(p_route_ids) AND r.company_id=p_company_id AND r.target_system='production_ediel' AND r.grid_owner_id IS NULL
   AND r.route_scope=ANY(p_scopes) AND r.auth_config->>'platform_actor_route_id' IS NULL
   AND NOT EXISTS(SELECT FROM public.ediel_route_profiles p WHERE p.communication_route_id=r.id AND p.is_active AND p.is_enabled);
 IF EXISTS(SELECT FROM public.communication_routes r WHERE r.company_id=p_company_id AND r.is_active AND r.grid_owner_id IS NULL AND r.route_scope=ANY(p_scopes)) THEN
  RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='wizard_routes_changed';
 END IF;
 FOR v_item IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
  v_route:=gridex_ediel_readiness.insert_wizard_row_v1('public.communication_routes',(v_item->'route')||jsonb_build_object('company_id',p_company_id,'target_system','production_ediel','created_by',p_actor_user_id,'updated_by',p_actor_user_id));
  v_profile:=gridex_ediel_readiness.insert_wizard_row_v1('public.ediel_route_profiles',(v_item->'profile')||jsonb_build_object('company_id',p_company_id,'communication_route_id',v_route,
   'actor_setting_id',p_actor_setting_id,'environment','production','production_mode','shadow','created_by',p_actor_user_id,'updated_by',p_actor_user_id));
  v_result:=v_result||jsonb_build_object('family',v_item->'family','routeId',v_route,'profileId',v_profile);
 END LOOP;
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION public.canonical_save_ediel_brp_setting(p_company_id uuid,p_actor_user_id uuid,p_setting jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE n public.ediel_brp_settings%rowtype; v_id uuid;
BEGIN
 n:=jsonb_populate_record(NULL::public.ediel_brp_settings,p_setting);
 IF p_company_id IS NULL OR n.environment IS NULL OR nullif(btrim(n.brp_ediel_id),'') IS NULL OR nullif(btrim(n.brp_name),'') IS NULL OR n.valid_to<n.valid_from THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='brp_setting_invalid';
 END IF;
 IF NOT public.canonical_actor_is_authorized(p_company_id,p_actor_user_id,'ediel.profile.write',false) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='brp_actor_not_authorized';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('canonical_save_ediel_brp_setting:'||p_company_id||':'||n.environment,0));
 SELECT b.id INTO v_id FROM public.ediel_brp_settings b WHERE b.company_id=p_company_id AND b.environment=n.environment AND b.brp_ediel_id=n.brp_ediel_id ORDER BY b.is_default DESC,b.updated_at DESC,b.id LIMIT 1 FOR UPDATE;
 IF n.is_default THEN
  UPDATE public.ediel_brp_settings b SET is_default=false,updated_at=now(),updated_by=p_actor_user_id
   WHERE b.company_id=p_company_id AND b.environment=n.environment AND b.is_default AND b.id IS DISTINCT FROM v_id;
 END IF;
 IF v_id IS NULL THEN
  INSERT INTO public.ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,brp_email,brp_phone,contact_person,is_default,valid_from,valid_to,metadata,created_by,updated_by)
  VALUES(p_company_id,n.environment,n.brp_ediel_id,n.brp_name,n.brp_email,n.brp_phone,n.contact_person,coalesce(n.is_default,false),n.valid_from,n.valid_to,coalesce(n.metadata,'{}'),p_actor_user_id,p_actor_user_id) RETURNING id INTO v_id;
 ELSE
  UPDATE public.ediel_brp_settings b SET brp_name=n.brp_name,brp_email=n.brp_email,brp_phone=n.brp_phone,contact_person=n.contact_person,is_default=coalesce(n.is_default,false),
   valid_from=n.valid_from,valid_to=n.valid_to,metadata=coalesce(n.metadata,'{}'),updated_by=p_actor_user_id,updated_at=now() WHERE b.id=v_id;
 END IF;
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.canonical_complete_company_readiness_job(p_job_id uuid,p_lease_token uuid,p_snapshot_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_job public.company_provisioning_jobs%rowtype;
  v_hash text;
  v_result jsonb;
begin
  select j.* into v_job from public.company_provisioning_jobs j where j.id=p_job_id and j.lease_token=p_lease_token for update;
  if not found or v_job.job_key<>'ediel_readiness_revalidate' then
    raise exception using errcode='22023', message='readiness_job_not_found';
  end if;
  select x.configuration_hash into v_hash from public.ediel_configuration_snapshots x where x.id=p_snapshot_id and x.company_id=v_job.company_id;
  if v_hash is null then
    raise exception using errcode='22023', message='readiness_job_snapshot_not_found';
  end if;
  v_result := public.canonical_complete_company_provisioning_job(p_job_id,p_lease_token,true,null,null,'{}');
  update public.company_provisioning_jobs j set evaluated_snapshot_id=p_snapshot_id,evaluated_snapshot_hash=v_hash,
    evaluated_snapshot_superseded=(p_snapshot_id::text is distinct from j.idempotency_key)
  where j.id=p_job_id;
  return v_result;
end;
$$;

-- Det i en sparad testbild som ett prov faktiskt vilar på: egen rutt, aktör, brevlåda, certifikat och regler.
CREATE FUNCTION gridex_ediel_readiness.test_basis_v1(p_payload jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('context',p_payload->'test_context','company',p_payload->'company','certificates',p_payload->'certificates',
  'rules',p_payload->'active_rule_versions','engine',p_payload->'engine_version',
  'actor',(SELECT a FROM jsonb_array_elements(p_payload->'actor_profiles') a WHERE a->>'id'=p_payload#>>'{test_context,actor_profile_id}'),
  'route',route.r,'mailbox',(SELECT m FROM jsonb_array_elements(p_payload->'mailboxes') m WHERE m->>'id'=route.r->>'mailbox_id'))
 FROM (SELECT (SELECT r FROM jsonb_array_elements(p_payload->'routes') r WHERE r->>'id'=p_payload#>>'{test_context,route_profile_id}') r) route
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.test_basis_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.canonical_capture_ediel_test_configuration_snapshot(p_company_id uuid, p_actor_user_id uuid, p_actor_profile_id uuid, p_route_profile_id uuid, p_reason text) RETURNS public.ediel_configuration_snapshots
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare
  v_company public.companies%rowtype;
  v_actor public.ediel_actor_settings%rowtype;
  v_route public.ediel_route_profiles%rowtype;
  v_communication_route public.communication_routes%rowtype;
  v_payload jsonb;
  v_hash text;
  v_next_version bigint;
  v_snapshot public.ediel_configuration_snapshots%rowtype;
  v_existing public.ediel_configuration_snapshots%rowtype;
  v_actor_role text;
  v_actor_ediel_id text;
  v_route_sender text;
  v_route_receiver text;
begin
  if p_company_id is null or p_actor_profile_id is null or p_route_profile_id is null then
    raise exception 'company_actor_profile_and_route_required';
  end if;
  if not public.canonical_actor_is_authorized(p_company_id, p_actor_user_id, 'ediel.profile.write', false) then
    raise exception 'actor_not_authorized_for_test_configuration_snapshot';
  end if;

  select * into v_company
  from public.companies
  where id=p_company_id
  for update;
  if not found then raise exception 'tenant_not_found'; end if;

  select * into v_actor
  from public.ediel_actor_settings
  where id=p_actor_profile_id and company_id=p_company_id
  for share;
  if not found then raise exception 'tenant_scoped_test_actor_profile_not_found'; end if;
  if lower(coalesce(v_actor.environment,'')) <> 'test' or coalesce(v_actor.is_active,false) <> true then
    raise exception 'test_actor_profile_must_be_active_test_profile';
  end if;

  v_actor_role := case lower(coalesce(nullif(v_actor.actor_role,''),v_actor.role))
    when 'supplier' then 'supplier'
    when 'electricity_supplier' then 'supplier'
    when 'esco' then 'energy_service_company'
    when 'energy_service_company' then 'energy_service_company'
    else lower(coalesce(nullif(v_actor.actor_role,''),v_actor.role))
  end;
  v_actor_ediel_id := nullif(btrim(coalesce(v_actor.actor_ediel_id,v_actor.ediel_id)), '');
  if v_actor_role is null or v_actor_ediel_id is null then
    raise exception 'test_actor_profile_identity_incomplete';
  end if;

  select * into v_route
  from public.ediel_route_profiles
  where id=p_route_profile_id and company_id=p_company_id
  for share;
  if not found then raise exception 'tenant_scoped_test_route_profile_not_found'; end if;
  if lower(coalesce(v_route.environment,'')) <> 'test'
     or coalesce(v_route.is_active,true) <> true
     or coalesce(v_route.is_enabled,true) <> true then
    raise exception 'test_route_profile_must_be_active_test_route';
  end if;

  v_route_sender := nullif(btrim(coalesce(v_route.sender_ediel_id,v_route.own_ediel_id)), '');
  v_route_receiver := nullif(btrim(coalesce(v_route.receiver_ediel_id,v_route.counterparty_ediel_id)), '');
  if v_route_sender is null or upper(v_route_sender) <> upper(v_actor_ediel_id) then
    raise exception 'test_route_sender_must_match_actor_profile';
  end if;
  if v_route_receiver is null then
    raise exception 'test_route_receiver_required';
  end if;
  if v_route.actor_setting_id is not null and v_route.actor_setting_id <> v_actor.id then
    raise exception 'test_route_actor_binding_mismatch';
  end if;

  select * into v_communication_route
  from public.communication_routes
  where id=v_route.communication_route_id and company_id=p_company_id
  for share;
  if not found or v_communication_route.is_active is distinct from true
     or v_communication_route.environment_type is null
     or v_communication_route.environment_type not in ('agt_test','tgt_test','bilateral_test') then
    raise exception 'test_route_communication_source_required';
  end if;

  v_payload := jsonb_build_object(
    'test_context', jsonb_build_object(
      'actor_profile_id', v_actor.id,
      'route_profile_id', v_route.id,
      'actor_role', v_actor_role,
      'test_ediel_id', v_actor_ediel_id,
      'counterparty_ediel_id', v_route_receiver,
      'message_family', upper(coalesce(v_route.message_family,'')),
      'application_reference', v_route.application_reference,
      'environment_type', v_communication_route.environment_type
    ),
    'company', jsonb_build_object(
      'id', v_company.id,
      'actor_role', v_actor_role,
      'test_ediel_id', v_actor_ediel_id,
      'production_ediel_id', v_company.production_ediel_id,
      'brp_ediel_id', coalesce(v_actor.brp_ediel_id,v_company.brp_ediel_id),
      'test_application_reference', v_route.application_reference,
      'production_application_reference', v_company.production_application_reference,
      'primary_test_route_id', v_route.id,
      'primary_production_route_id', v_company.ediel_primary_production_route_profile_id
    ),
    'actor_profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',a.id,'environment',a.environment,'actor_role',coalesce(a.actor_role,a.role),
        'ediel_id',coalesce(a.actor_ediel_id,a.ediel_id),
        'sender_subaddress',coalesce(a.sender_sub_address,a.sender_subaddress),
        'receiver_subaddress',coalesce(a.receiver_sub_address,a.receiver_subaddress),
        'application_reference',coalesce(a.application_reference,a.default_application_reference),
        'mailbox',a.mailbox,'brp_ediel_id',a.brp_ediel_id,'is_active',a.is_active
      ) order by a.environment,a.id)
      from public.ediel_actor_settings a
      where a.company_id=p_company_id
    ),'[]'::jsonb),
    'routes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',r.id,'environment',r.environment,'route_type',r.route_type,
        'actor_setting_id',r.actor_setting_id,
        'sender_ediel_id',r.sender_ediel_id,
        'sender_subaddress',coalesce(r.sender_sub_address,r.sender_subaddress),
        'receiver_ediel_id',r.receiver_ediel_id,
        'receiver_subaddress',coalesce(r.receiver_sub_address,r.receiver_subaddress),
        'application_reference',r.application_reference,
        'message_family',r.message_family,
        'environment_type',cr.environment_type,
        'mailbox_id',r.mailbox_id,'transport_profile_id',r.transport_profile_id,
        'certificate_id',r.certificate_id,'receiver_certificate_id',r.receiver_certificate_id,
        'transport_security_mode',r.transport_security_mode,
        'is_active',r.is_active,'is_enabled',r.is_enabled
      ) order by r.environment,r.id)
      from public.ediel_route_profiles r
      left join public.communication_routes cr
        on cr.id=r.communication_route_id and cr.company_id=r.company_id
      where r.company_id=p_company_id
    ),'[]'::jsonb),
    'mailboxes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',m.id,'environment',m.environment,'mailbox_name',m.mailbox_name,
        'email_address',m.email_address,'provider',m.provider,'mailbox_type',m.mailbox_type,
        'transport_mode',m.transport_mode,'tls_required',m.tls_required,
        'signing_mode',m.signing_mode,'encryption_mode',m.encryption_mode,
        'is_active',m.is_active,'is_shared_platform_mailbox',m.is_shared_platform_mailbox
      ) order by m.environment,m.id)
      from public.ediel_mailboxes m
      where m.company_id=p_company_id or m.id=v_route.mailbox_id
    ),'[]'::jsonb),
    'certificates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',c.id,'fingerprint',coalesce(c.fingerprint_sha256,c.certificate_fingerprint),
        'owner_ediel_id',c.owner_ediel_id,'owner_subaddress',c.owner_subaddress,
        'message_family',c.message_family,'purpose',c.purpose,'usage',c.usage,
        'valid_from',coalesce(c.valid_from,c.certificate_valid_from),
        'valid_to',coalesce(c.valid_to,c.certificate_valid_to),
        'encryption_status',c.encryption_status,'status',c.status
      ) order by c.id)
      from public.ediel_certificates c
      where c.id in (v_route.certificate_id,v_route.receiver_certificate_id)
    ),'[]'::jsonb),
    'active_rule_versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rule_key',rv.rule_key,'version_code',rv.version_code,'schema_version',rv.schema_version,
        'environment',rv.environment,'status',rv.status,'is_active',rv.is_active
      ) order by rv.rule_key,rv.version_code)
      from public.ediel_rule_versions rv
      where coalesce(rv.is_active,false)=true and coalesce(rv.status,'active')='active'
    ),'[]'::jsonb),
    'engine_version','canonical-evidence-v3-role-scoped'
  );

  v_hash := encode(digest(convert_to(v_payload::text,'utf8'),'sha256'),'hex');
  select * into v_existing
  from public.ediel_configuration_snapshots
  where company_id=p_company_id and configuration_hash=v_hash;
  if found then return v_existing; end if;
  -- Samma rutt, aktör, brevlåda, certifikat och regler som förut är samma testkonfiguration, även om bolaget har fått fler rutter.
  select s.* into v_existing
  from public.ediel_configuration_snapshots s
  where s.company_id=p_company_id and s.primary_test_route_id=v_route.id and s.payload ? 'test_context'
    and gridex_ediel_readiness.test_basis_v1(s.payload)=gridex_ediel_readiness.test_basis_v1(v_payload)
  order by s.snapshot_version desc limit 1;
  if found then return v_existing; end if;

  select coalesce(max(snapshot_version),0)+1 into v_next_version
  from public.ediel_configuration_snapshots
  where company_id=p_company_id;

  insert into public.ediel_configuration_snapshots(
    company_id,snapshot_version,actor_role,test_ediel_id,production_ediel_id,
    test_brp_ediel_id,production_brp_ediel_id,
    test_application_reference,production_application_reference,
    primary_test_route_id,primary_production_route_id,payload,configuration_hash,
    reason,created_by
  ) values (
    p_company_id,v_next_version,v_actor_role,v_actor_ediel_id,v_company.production_ediel_id,
    coalesce(v_actor.brp_ediel_id,v_company.brp_ediel_id),v_company.brp_ediel_id,
    v_route.application_reference,v_company.production_application_reference,
    v_route.id,v_company.ediel_primary_production_route_profile_id,
    v_payload,v_hash,coalesce(nullif(btrim(p_reason),''),'test_configuration_changed'),p_actor_user_id
  ) returning * into v_snapshot;

  update public.ediel_test_runs r
  set is_stale=true,stale_reason='role_scoped_test_configuration_changed',stale_at=now()
  where r.company_id=p_company_id
    and r.completed_at is not null
    and r.configuration_snapshot_id is distinct from v_snapshot.id
    -- Aktörstest och systemtest har egna inställningar. Det ena gör inte det andra inaktuellt.
    and coalesce(r.environment_type,v_communication_route.environment_type)=v_communication_route.environment_type
    and case lower(coalesce(nullif(r.actor_role,''),r.role_code))
      when 'supplier' then 'supplier'
      when 'electricity_supplier' then 'supplier'
      when 'esco' then 'energy_service_company'
      when 'energy_service_company' then 'energy_service_company'
      else lower(coalesce(nullif(r.actor_role,''),r.role_code))
    end = v_actor_role
    and upper(coalesce(r.message_family,r.test_suite,'')) = upper(coalesce(v_route.message_family,r.test_suite,''));

  update public.actor_test_results ar
  set is_stale=true,stale_reason='role_scoped_test_configuration_changed',updated_at=now()
  from public.ediel_test_runs r
  where ar.company_id=p_company_id
    and ar.ediel_test_run_id=r.id
    and r.company_id=p_company_id
    and r.configuration_snapshot_id is distinct from v_snapshot.id
    -- Aktörstest och systemtest har egna inställningar. Det ena gör inte det andra inaktuellt.
    and coalesce(r.environment_type,v_communication_route.environment_type)=v_communication_route.environment_type
    and case lower(coalesce(nullif(r.actor_role,''),r.role_code))
      when 'supplier' then 'supplier'
      when 'electricity_supplier' then 'supplier'
      when 'esco' then 'energy_service_company'
      when 'energy_service_company' then 'energy_service_company'
      else lower(coalesce(nullif(r.actor_role,''),r.role_code))
    end = v_actor_role
    and upper(coalesce(r.message_family,r.test_suite,'')) = upper(coalesce(v_route.message_family,r.test_suite,''));

  return v_snapshot;
end;
$$;

CREATE OR REPLACE FUNCTION public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(p_company_id uuid, p_actor_user_id uuid, p_reason text) RETURNS public.ediel_configuration_snapshots
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare
  v_company public.companies%rowtype;
  v_payload jsonb;
  v_hash text;
  v_next_version bigint;
  v_snapshot public.ediel_configuration_snapshots%rowtype;
  v_previous public.ediel_configuration_snapshots%rowtype;
  v_changed text[];
  v_approved public.ediel_configuration_snapshots%rowtype;
  v_state_version bigint;
begin
  if p_company_id is null then raise exception 'company_id_required'; end if;
  select * into v_company from public.companies where id = p_company_id for update;
  if not found then raise exception 'tenant_not_found'; end if;

  v_payload := jsonb_build_object(
    'company', jsonb_build_object(
      'id', v_company.id,
      'actor_role', coalesce(v_company.actor_role, nullif(to_jsonb(v_company)->>'market_role', '')),
      'test_ediel_id', v_company.test_ediel_id,
      'production_ediel_id', v_company.production_ediel_id,
      'brp_ediel_id', v_company.brp_ediel_id,
      'test_application_reference', v_company.test_application_reference,
      'production_application_reference', v_company.production_application_reference,
      'test_sender_sub_address', v_company.test_sender_sub_address,
      'production_sender_sub_address', v_company.production_sender_sub_address,
      'test_mailbox', v_company.test_mailbox,
      'production_mailbox', v_company.production_mailbox,
      'primary_test_route_id', v_company.ediel_primary_test_route_profile_id,
      'primary_production_route_id', v_company.ediel_primary_production_route_profile_id
    ),
    'actor_profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'environment', a.environment,
        'actor_role', coalesce(a.actor_role, a.role),
        'ediel_id', coalesce(a.actor_ediel_id, a.ediel_id),
        'sender_subaddress', coalesce(a.sender_sub_address, a.sender_subaddress),
        'receiver_subaddress', coalesce(a.receiver_sub_address, a.receiver_subaddress),
        'application_reference', coalesce(a.application_reference, a.default_application_reference),
        'mailbox', a.mailbox,
        'brp_ediel_id', a.brp_ediel_id,
        'is_active', a.is_active
      ) order by a.environment, a.id)
      from public.ediel_actor_settings a
      where a.company_id = p_company_id
    ), '[]'::jsonb),
    'routes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'environment', r.environment,
        'route_type', r.route_type,
        'sender_ediel_id', r.sender_ediel_id,
        'sender_subaddress', coalesce(r.sender_sub_address, r.sender_subaddress),
        'receiver_ediel_id', r.receiver_ediel_id,
        'receiver_subaddress', coalesce(r.receiver_sub_address, r.receiver_subaddress),
        'mailbox_id', r.mailbox_id,
        'transport_profile_id', r.transport_profile_id,
        'certificate_id', r.certificate_id,
        'receiver_certificate_id', r.receiver_certificate_id,
        'receiver_certificate_fetched', coalesce((select gridex_ediel_readiness.certificate_is_fetched_v1(c) from public.ediel_certificates c
          where c.id = r.receiver_certificate_id and (c.company_id is null or c.company_id = p_company_id)), false),
        'receiver_addresses', gridex_ediel_readiness.route_addresses_v1(r.smtp_to, r.receiver_email, cr.target_email, cr.endpoint),
        'is_active', r.is_active,
        'is_enabled', r.is_enabled
      ) order by r.environment, r.id)
      from public.ediel_route_profiles r
      left join public.communication_routes cr on cr.id = r.communication_route_id
      where r.company_id = p_company_id
    ), '[]'::jsonb),
    'mailboxes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'environment', m.environment,
        'mailbox_name', m.mailbox_name,
        'email_address', m.email_address,
        'imap_host', m.imap_host,
        'imap_port', m.imap_port,
        'provider', m.provider,
        'mailbox_type', m.mailbox_type,
        'is_active', m.is_active,
        'is_shared_platform_mailbox', m.is_shared_platform_mailbox,
        'secret_reference_present', m.secret_reference is not null
      ) order by m.environment, m.id)
      from public.ediel_mailboxes m
      where m.company_id = p_company_id
    ), '[]'::jsonb),
    'certificates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'fingerprint', c.certificate_fingerprint,
        'valid_from', c.certificate_valid_from,
        'valid_to', c.certificate_valid_to,
        'encryption_status', c.encryption_status,
        -- Ett certifikat som en rutt pekar ut som certificate_id är alltid bolagets eget, oavsett märkning.
        'fetched', gridex_ediel_readiness.certificate_is_fetched_v1(c) and not exists (
          select 1 from public.ediel_route_profiles r where r.company_id = p_company_id and r.certificate_id = c.id),
        'status', c.status
      ) order by c.id)
      from public.ediel_certificates c
      where c.company_id = p_company_id
    ), '[]'::jsonb),
    'active_test_configurations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'environment', tc.environment,
        'test_suite', tc.test_suite,
        'actor_role', tc.actor_role,
        'message_family', tc.message_family,
        'setup_package', tc.setup_package,
        'status', tc.status
      ) order by tc.environment, tc.test_suite, tc.actor_role, tc.message_family, tc.setup_package)
      from public.ediel_active_test_configurations tc
      where tc.company_id = p_company_id and tc.status = 'active'
    ), '[]'::jsonb),
    'active_rule_versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rv.id,
        'rule_key', rv.rule_key,
        'version_code', rv.version_code,
        'schema_version', rv.schema_version,
        'environment', rv.environment,
        'message_family', rv.message_family,
        'message_code', rv.message_code,
        'business_process', rv.business_process,
        'source_version', rv.source_version,
        'status', rv.status,
        'is_active', rv.is_active
      ) order by rv.rule_key, rv.version_code, rv.id)
      from public.ediel_rule_versions rv
      where coalesce(rv.is_active, false) = true
        and coalesce(rv.status, 'active') = 'active'
    ), '[]'::jsonb),
    'active_rule_packs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rp.id,
        'market', rp.market,
        'family', rp.family,
        'guide_version', rp.guide_version,
        'guide_revision', rp.guide_revision,
        'unh_association_code', rp.unh_association_code,
        'valid_from', rp.valid_from,
        'valid_to', rp.valid_to,
        'status', rp.status,
        'source_hash', rp.source_hash,
        'field_matrix_version', rp.field_matrix_version,
        'code_list_versions', rp.code_list_versions
      ) order by rp.market, rp.family, rp.guide_version, rp.guide_revision, rp.id)
      from public.ediel_rule_packs rp
      where rp.status = 'active'
    ), '[]'::jsonb),
    'enabled_message_profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', mp.id,
        'rule_pack_id', mp.rule_pack_id,
        'message_code', mp.message_code,
        'transaction_subtype', mp.transaction_subtype,
        'direction', mp.direction,
        'business_process', mp.business_process,
        'phase', mp.phase,
        'profile_key', mp.profile_key,
        'profile', mp.profile,
        'is_enabled', mp.is_enabled
      ) order by mp.rule_pack_id, mp.message_code, mp.transaction_subtype, mp.direction, mp.profile_key, mp.id)
      from public.ediel_message_profiles mp
      where mp.is_enabled = true
    ), '[]'::jsonb),
    'active_tenant_rule_profile_versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rpv.id,
        'rule_profile_id', rpv.rule_profile_id,
        'profile_key', rpv.profile_key,
        'version', rpv.version,
        'status', rpv.status,
        'checksum', rpv.checksum,
        'source_revision', rpv.source_revision,
        'rules', rpv.rules
      ) order by rpv.profile_key, rpv.version, rpv.id)
      from public.ediel_rule_profile_versions rpv
      where rpv.company_id = p_company_id and rpv.status = 'active'
    ), '[]'::jsonb),
    'engine_version', 'canonical-evidence-v3',
    'own_fields_version', 2
  );

  v_hash := encode(digest(convert_to(v_payload::text, 'utf8'), 'sha256'), 'hex');
  -- Den senaste bilden av hela bolaget. En bild som ett rolltest sparat har andra fält och räknas inte.
  select * into v_previous
  from public.ediel_configuration_snapshots
  where company_id = p_company_id and payload ? 'active_rule_packs'
  order by snapshot_version desc
  limit 1;

  if v_previous.payload = v_payload then
    v_snapshot := v_previous;
    v_hash := v_previous.configuration_hash;
  else
    if v_previous.id is not null then
      v_changed := gridex_ediel_readiness.own_configuration_changes_v1(p_company_id, gridex_ediel_readiness.with_own_fields_v1(v_previous.payload, v_payload), v_payload);
      -- Första bilden efter migreringen. Äldre bilder minns inte sina ändringar, så allt sedan godkännandet jämförs en gång.
      if not v_previous.payload ? 'own_fields_version' then
        v_approved := gridex_ediel_readiness.approved_snapshot_v1(p_company_id);
        if v_approved.id is not null then
          v_changed := array(select distinct c.name from unnest(v_changed
            || gridex_ediel_readiness.own_configuration_changes_v1(p_company_id, gridex_ediel_readiness.with_own_fields_v1(v_approved.payload, v_payload), v_payload)) c(name) order by 1);
        end if;
      end if;
    end if;

    select coalesce(max(snapshot_version), 0) + 1 into v_next_version
    from public.ediel_configuration_snapshots
    where company_id = p_company_id;

    -- Uppgifterna kan gå tillbaka till ett tidigare läge. Det är en ny bild med ett eget nummer, annars vore den
    -- senaste bilden för alltid en annan än den gällande och bolaget kunde aldrig godkännas.
    if exists (select 1 from public.ediel_configuration_snapshots where company_id = p_company_id and configuration_hash = v_hash) then
      v_hash := encode(digest(convert_to(v_payload::text || ':' || v_next_version::text, 'utf8'), 'sha256'), 'hex');
    end if;

    insert into public.ediel_configuration_snapshots(
      company_id, snapshot_version, actor_role, test_ediel_id, production_ediel_id,
      test_brp_ediel_id, production_brp_ediel_id,
      test_application_reference, production_application_reference,
      primary_test_route_id, primary_production_route_id, payload, configuration_hash,
      reason, created_by, own_changes
    ) values (
      p_company_id,
      v_next_version,
      coalesce(v_company.actor_role, nullif(to_jsonb(v_company)->>'market_role', '')),
      v_company.test_ediel_id,
      v_company.production_ediel_id,
      v_company.brp_ediel_id,
      v_company.brp_ediel_id,
      v_company.test_application_reference,
      v_company.production_application_reference,
      v_company.ediel_primary_test_route_profile_id,
      v_company.ediel_primary_production_route_profile_id,
      v_payload,
      v_hash,
      coalesce(nullif(btrim(p_reason), ''), 'configuration_changed'),
      p_actor_user_id,
      v_changed
    ) returning * into v_snapshot;

    -- Exactly one durable readiness revalidation job per immutable snapshot.
    insert into public.company_provisioning_jobs(
      company_id,
      job_key,
      status,
      idempotency_key,
      available_at,
      last_error_details
    ) values (
      p_company_id,
      'ediel_readiness_revalidate',
      'pending',
      v_snapshot.id::text,
      now(),
      '{}'::jsonb
    )
    on conflict (company_id, job_key, idempotency_key) do nothing;

    -- Ett nytt eller ändrat testpaket ändrar inte förutsättningarna för prov som redan är genomförda.
    if v_previous.payload - 'active_test_configurations' is distinct from v_payload - 'active_test_configurations' then
    update public.ediel_test_runs
    set is_stale = true,
        stale_reason = 'configuration_changed',
        stale_at = now()
    where company_id = p_company_id
      and completed_at is not null
      and configuration_snapshot_id is distinct from v_snapshot.id;

    update public.actor_test_results
    set is_stale = true,
        stale_reason = 'configuration_changed',
        updated_at = now()
    where company_id = p_company_id
      and configuration_snapshot_id is distinct from v_snapshot.id;
    end if;

    update public.ediel_production_readiness_checks
    set is_stale = true,
        stale_reason = 'configuration_changed'
    where company_id = p_company_id
      and configuration_snapshot_id is distinct from v_snapshot.id;

    update public.ediel_go_live_events
    set is_stale = true,
        stale_reason = 'configuration_changed'
    where company_id = p_company_id
      and event_type = 'production_dry_run'
      and configuration_snapshot_id is distinct from v_snapshot.id;

    update public.ediel_production_state
    set configuration_snapshot_id = v_snapshot.id,
        updated_at = now()
    where company_id = p_company_id;
  end if;

  -- Våra egna systemuppdateringar (regelversioner, regelpaket, meddelandeprofiler och nätägarregistret) spärrar inte
  -- ett godkänt bolag. Ändras något av bolagets egna uppgifter spärras det, även om systemets uppgifter ändras samtidigt.
  -- Ett pausat bolag förblir pausat, och ändringen visas vid Återuppta. Ett bolag vars status redan stoppar produktion
  -- rörs inte nu, men ändringen väntar i bilden och spärrar när bolaget öppnas igen.
  select state_version into v_state_version from public.ediel_production_state where company_id = p_company_id and state in ('prepared', 'live');
  if v_state_version is not null and v_company.status in ('onboarding', 'active', 'paused') then
    v_changed := gridex_ediel_readiness.pending_own_changes_v1(p_company_id);
    if cardinality(v_changed) > 0 then
      perform public.canonical_transition_ediel_production_v1_unchecked(
        p_company_id, 'blocked', null, v_snapshot.id, null, null, 'configuration_changed', p_actor_user_id,
        'configuration-changed:' || v_snapshot.id::text || ':' || v_state_version::text
      );
      insert into public.ediel_go_live_events(
        company_id, event_type, to_status, reason, actor_user_id, configuration_snapshot_id, configuration_hash, metadata
      ) values (
        p_company_id, 'configuration_change_blocked', 'blocked', 'configuration_changed', p_actor_user_id, v_snapshot.id, v_hash,
        jsonb_build_object('changed', to_jsonb(v_changed), 'previousSnapshotId', v_previous.id, 'source', p_reason)
      );
    end if;
  end if;

  return v_snapshot;
end;
$$;

COMMIT;
