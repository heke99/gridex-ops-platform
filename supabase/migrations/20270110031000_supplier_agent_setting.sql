-- NY.53, NY.58. Plattformens val görs separat för varje miljö.
SET lock_timeout = '5s';

CREATE TABLE public.ediel_platform_agent_settings (
  environment text PRIMARY KEY CHECK (environment IN ('test','production')),
  actor_id uuid NOT NULL,
  ediel_id text NOT NULL CHECK (btrim(ediel_id)<>''),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES auth.users(id)
);
ALTER TABLE public.ediel_platform_agent_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_platform_agent_settings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_platform_agent_settings FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_platform_agent_v1(p_environment text, p_on date)
RETURNS TABLE(actor_id uuid, ediel_id text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  selected public.ediel_platform_agent_settings%ROWTYPE;
BEGIN
  SELECT * INTO selected FROM public.ediel_platform_agent_settings s WHERE s.environment=p_environment FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'platform_agent_missing'; END IF;
  IF p_on IS NULL OR NOT isfinite(p_on) THEN RAISE EXCEPTION 'platform_agent_invalid'; END IF;
  SELECT i.actor_id, i.identifier_value INTO STRICT actor_id, ediel_id
    FROM public.platform_actor_identifiers i
   WHERE i.identifier_type='EdielId' AND i.is_verified AND i.identifier_value=selected.ediel_id
     AND (i.valid_from IS NULL OR i.valid_from<=p_on) AND (i.valid_to IS NULL OR i.valid_to>=p_on)
   FOR SHARE;
  IF actor_id IS DISTINCT FROM selected.actor_id THEN RAISE EXCEPTION 'platform_agent_invalid'; END IF;
  RETURN NEXT;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'platform_agent_invalid';
END $$;
REVOKE ALL ON FUNCTION public.gridex_platform_agent_v1(text,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_platform_agent_v1(text,date) TO service_role;

CREATE FUNCTION public.gridex_admin_set_platform_agent_v1(p_environment text, p_ediel_id text, p_actor_user_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  agent uuid;
  today date := (now() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'platform_agent_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT i.actor_id INTO STRICT agent FROM public.platform_actor_identifiers i
   WHERE i.identifier_type='EdielId' AND i.is_verified AND i.identifier_value=btrim(p_ediel_id)
     AND (i.valid_from IS NULL OR i.valid_from<=today) AND (i.valid_to IS NULL OR i.valid_to>=today)
   FOR SHARE;
  INSERT INTO public.ediel_platform_agent_settings (environment,actor_id,ediel_id,updated_by)
  VALUES (p_environment,agent,btrim(p_ediel_id),p_actor_user_id)
  ON CONFLICT (environment) DO UPDATE SET actor_id=excluded.actor_id, ediel_id=excluded.ediel_id,
    updated_by=excluded.updated_by, updated_at=now();
  INSERT INTO public.audit_logs (actor_user_id,entity_type,entity_id,action,metadata)
  VALUES (p_actor_user_id,'ediel_platform_agent_settings',p_environment,'ediel_platform_agent_saved',
          jsonb_build_object('actorId',agent,'edielId',btrim(p_ediel_id)));
  RETURN btrim(p_ediel_id);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'platform_agent_invalid';
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_set_platform_agent_v1(text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_platform_agent_v1(text,text,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_admin_prepare_supplier_v2(
  p_company_id uuid, p_payload jsonb, p_actor_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_env text := p_payload->>'environment';
  v_valid_from timestamptz;
  v_actor uuid;
  v_ediel_id text;
  v_roles text[];
  v_role text;
  v_agent_actor uuid;
  v_agent_id text;
  v_day date;
  expected_id text;
  v_item jsonb;
  v_profile uuid;
  v_relation uuid;
  v_caps integer := 0;

BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'ediel_onboarding_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' OR v_env IS NULL OR v_env NOT IN ('test','production') THEN
    RAISE EXCEPTION 'ediel_onboarding_invalid_input' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.companies c WHERE c.id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_onboarding_company_missing' USING ERRCODE = '23503'; END IF;

  BEGIN
    v_valid_from := (p_payload->>'validFrom')::timestamptz;
    v_actor := (p_payload->>'actorId')::uuid;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'ediel_onboarding_invalid_input' USING ERRCODE = '22023';
  END;
  IF v_actor IS NULL OR p_actor_user_id IS NULL OR v_valid_from IS NULL OR NOT isfinite(v_valid_from)
    OR coalesce(p_payload->>'path','') NOT IN ('new','transfer') THEN
    RAISE EXCEPTION 'ediel_onboarding_invalid_input' USING ERRCODE = '22023';
  END IF;

  -- En profil per bolag och miljö; en upprepad körning ändrar inget.
  PERFORM 1 FROM public.tenant_ediel_profiles p
    WHERE p.company_id = p_company_id AND p.environment = v_env AND p.valid_to IS NULL;
  IF FOUND THEN RAISE EXCEPTION 'ediel_onboarding_already_exists' USING ERRCODE = '23505'; END IF;

  -- Identitet: aktören ska ha ett verifierat Ediel-id i aktörsregistret.

  v_day := (v_valid_from AT TIME ZONE 'Europe/Stockholm')::date;
  SELECT CASE WHEN v_env='production' THEN production_ediel_id ELSE test_ediel_id END
    INTO expected_id FROM public.companies WHERE id=p_company_id;
  SELECT i.identifier_value INTO STRICT v_ediel_id FROM public.platform_actor_identifiers i
    WHERE i.actor_id=v_actor AND i.identifier_type='EdielId' AND i.is_verified
      AND (i.valid_from IS NULL OR i.valid_from<=v_day)
      AND (i.valid_to IS NULL OR i.valid_to>=v_day);
  IF expected_id IS DISTINCT FROM v_ediel_id THEN RAISE EXCEPTION 'supplier_identity_mismatch'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_env||v_ediel_id,0));
  SELECT a.actor_id,a.ediel_id INTO STRICT v_agent_actor,v_agent_id
    FROM public.gridex_platform_agent_v1(v_env,v_day) a;
  IF v_agent_id = v_ediel_id THEN v_agent_actor := NULL; END IF;
  -- Ett Ediel-id hör till ett bolag per miljö.
  PERFORM 1 FROM public.tenant_actor_identifiers t
    WHERE t.environment = v_env AND t.identifier_type = 'EdielId' AND t.identifier_value = v_ediel_id
      AND t.company_id <> p_company_id AND (t.valid_to IS NULL OR t.valid_to > v_valid_from);
  IF FOUND THEN RAISE EXCEPTION 'ediel_onboarding_identifier_taken' USING ERRCODE = '23505'; END IF;

  -- Roller: bara roller som aktörsregistret har för aktören.
  SELECT coalesce(array_agg(DISTINCT lower(btrim(r))), ARRAY[]::text[]) INTO v_roles
    FROM jsonb_array_elements_text(coalesce(p_payload->'roles','[]'::jsonb)) r;
  IF cardinality(v_roles) = 0 THEN RAISE EXCEPTION 'ediel_onboarding_roles_required' USING ERRCODE = '22023'; END IF;
  FOREACH v_role IN ARRAY v_roles LOOP
    PERFORM 1 FROM public.platform_actor_roles pr
      WHERE pr.actor_id = v_actor AND lower(pr.actor_role) = v_role AND coalesce(pr.is_active, true);
    IF NOT FOUND THEN RAISE EXCEPTION 'ediel_onboarding_role_not_registered' USING ERRCODE = '23514', DETAIL = v_role; END IF;
  END LOOP;
  INSERT INTO public.tenant_ediel_profiles (company_id, environment, is_enabled, valid_from, metadata)
    VALUES (p_company_id, v_env, false, v_valid_from,
            jsonb_build_object('onboarding', 'gridex_admin_prepare_supplier_v2', 'represented_by_transport_agent', v_agent_actor IS NOT NULL, 'path',p_payload->>'path'))
    RETURNING id INTO v_profile;

  INSERT INTO public.tenant_actor_identifiers (company_id, environment, actor_id, identifier_type, identifier_value, valid_from)
    VALUES (p_company_id, v_env, v_actor, 'EdielId', v_ediel_id, v_valid_from);

  INSERT INTO public.tenant_actor_roles (company_id, environment, actor_id, role_code, valid_from)
    SELECT p_company_id, v_env, v_actor, r, v_valid_from FROM unnest(v_roles) r;


  IF v_agent_actor IS NOT NULL THEN
    v_relation:=public.gridex_admin_create_ediel_transport_agent_v1(p_company_id,v_env,v_agent_actor,v_valid_from,p_actor_user_id);
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_payload->'capabilities','[]'::jsonb)) LOOP
    IF nullif(v_item->>'messageFamily','') IS NULL OR nullif(v_item->>'messageCode','') IS NULL
       OR coalesce(v_item->>'direction','') NOT IN ('inbound','outbound','both') THEN
      RAISE EXCEPTION 'ediel_onboarding_capability_invalid' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.tenant_message_capabilities (company_id, environment, message_family, message_code, transaction_subtype,
        direction, business_process, is_enabled, bilateral, valid_from, metadata)
      VALUES (p_company_id, v_env, upper(v_item->>'messageFamily'), upper(v_item->>'messageCode'), coalesce(nullif(v_item->>'transactionSubtype',''),'*'),
        v_item->>'direction', nullif(v_item->>'businessProcess',''), false, coalesce((v_item->>'bilateral')::boolean, false), v_valid_from,
        jsonb_build_object('onboarding', true));
    v_caps := v_caps + 1;
  END LOOP;
  IF p_payload ? 'memberUserId' THEN
    RAISE EXCEPTION 'ediel_onboarding_membership_via_invitation' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'tenant_ediel_profile', v_profile::text, 'ediel_supplier_onboarded',
      jsonb_build_object('environment', v_env, 'edielId', v_ediel_id, 'roles', to_jsonb(v_roles), 'relationId', v_relation,
                         'capabilities',v_caps),
      jsonb_build_object('path',p_payload->>'path'));
  DELETE FROM public.ediel_supplier_drafts WHERE company_id=p_company_id AND environment=v_env AND actor_user_id=p_actor_user_id;
  RETURN jsonb_build_object('profileId',v_profile,'edielId',v_ediel_id,'relationId',v_relation);
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_admin_prepare_supplier_v2(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_prepare_supplier_v2(uuid, jsonb, uuid) TO service_role;
