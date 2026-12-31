-- Rutter och förvald balansansvarig byts i ett steg. Går något fel ligger det gamla valet kvar orört.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Skriver bara de kolumner som anges. Bolaget och miljön bestäms alltid av anropet, aldrig av raden.
CREATE FUNCTION gridex_ediel_readiness.insert_wizard_row_v1(p_table regclass,p_row jsonb) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE v_columns text; v_id uuid;
BEGIN
 IF p_table NOT IN ('public.communication_routes'::regclass,'public.ediel_route_profiles'::regclass) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='wizard_table_invalid'; END IF;
 IF p_row ? 'id' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='wizard_row_invalid'; END IF;
 SELECT string_agg(format('%I',k),',') INTO v_columns FROM jsonb_object_keys(p_row) k;
 EXECUTE format('INSERT INTO %s(%s) SELECT %s FROM jsonb_populate_record(NULL::%s,$1) RETURNING id',p_table,v_columns,v_columns,p_table) INTO v_id USING p_row;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.insert_wizard_row_v1(regclass,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.canonical_replace_wizard_routes(p_company_id uuid,p_actor_setting_id uuid,p_actor_user_id uuid,p_profile_ids uuid[],p_route_ids uuid[],p_scopes text[],p_rows jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE v_count bigint; v_item jsonb; v_route uuid; v_profile uuid; v_result jsonb:='[]';
BEGIN
 IF p_company_id IS NULL OR p_actor_user_id IS NULL OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR p_rows='[]'::jsonb THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='wizard_replacement_invalid';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('canonical_replace_wizard_routes:'||p_company_id,0));
 IF NOT EXISTS(SELECT FROM public.ediel_actor_settings a WHERE a.id=p_actor_setting_id AND a.company_id=p_company_id AND a.environment='production') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='wizard_actor_profile_not_found';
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
REVOKE ALL ON FUNCTION public.canonical_replace_wizard_routes(uuid,uuid,uuid,uuid[],uuid[],text[],jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_replace_wizard_routes(uuid,uuid,uuid,uuid[],uuid[],text[],jsonb) TO service_role;

CREATE FUNCTION public.canonical_save_ediel_brp_setting(p_company_id uuid,p_actor_user_id uuid,p_setting jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE n public.ediel_brp_settings%rowtype; v_id uuid;
BEGIN
 n:=jsonb_populate_record(NULL::public.ediel_brp_settings,p_setting);
 IF p_company_id IS NULL OR n.environment IS NULL OR nullif(btrim(n.brp_ediel_id),'') IS NULL OR nullif(btrim(n.brp_name),'') IS NULL OR n.valid_to<n.valid_from THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='brp_setting_invalid';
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
REVOKE ALL ON FUNCTION public.canonical_save_ediel_brp_setting(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_save_ediel_brp_setting(uuid,uuid,jsonb) TO service_role;
COMMIT;
