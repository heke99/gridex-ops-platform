-- Rättningsplanen 2026-12-07, steg 12: ny elhandlare bakom ombudet.
-- En atomisk RPC skriver i en transaktion bolagets Ediel-profil, identifierare,
-- roller, ombudsrelation (med EDI-avtal, mandat och Svk-kvitto från steg 3),
-- BRP, meddelandeförmågor, bilaterala avtal och administratörens medlemskap.
-- Allt skapas avstängt: profil, förmågor, bilaterala avtal och ombudsrelationen
-- slås på bara via grindarna från steg 4 (AGT, provkörning, go-live per bolag).
-- Ersätter engångsbackfillen i 20260827193000 (tenant-identiteten skrevs där en
-- gång ur ediel_actor_settings); nya bolag får identiteten bara härifrån.
-- Inga nya tabeller. Funktionen kräver company_id och körs bara av service_role.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_admin_onboard_ediel_supplier_v1(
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
  v_agent jsonb := p_payload->'transportAgent';
  v_agent_actor uuid;
  v_brp jsonb := p_payload->'brp';
  v_item jsonb;
  v_member uuid;
  v_profile uuid;
  v_relation uuid;
  v_brp_id uuid;
  v_caps integer := 0;
  v_bilateral integer := 0;
  v_membership text := 'none';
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
    v_valid_from := coalesce((p_payload->>'validFrom')::timestamptz, statement_timestamp());
    v_actor := (p_payload->>'actorId')::uuid;
    v_agent_actor := (v_agent->>'actorId')::uuid;
    v_member := nullif(p_payload->>'memberUserId','')::uuid;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'ediel_onboarding_invalid_input' USING ERRCODE = '22023';
  END;
  IF v_actor IS NULL OR v_agent_actor IS NULL OR v_brp IS NULL OR jsonb_typeof(v_brp) <> 'object' THEN
    RAISE EXCEPTION 'ediel_onboarding_invalid_input' USING ERRCODE = '22023';
  END IF;

  -- En profil per bolag och miljö; en upprepad körning ändrar inget.
  PERFORM 1 FROM public.tenant_ediel_profiles p
    WHERE p.company_id = p_company_id AND p.environment = v_env AND p.valid_to IS NULL;
  IF FOUND THEN RAISE EXCEPTION 'ediel_onboarding_already_exists' USING ERRCODE = '23505'; END IF;

  -- Identitet: aktören ska ha ett verifierat Ediel-id i aktörsregistret.
  SELECT i.identifier_value INTO v_ediel_id FROM public.platform_actor_identifiers i
    WHERE i.actor_id = v_actor AND i.identifier_type = 'EdielId' AND coalesce(i.is_verified, false)
    ORDER BY i.identifier_value LIMIT 1;
  IF v_ediel_id IS NULL THEN RAISE EXCEPTION 'ediel_onboarding_actor_not_verified' USING ERRCODE = '23503'; END IF;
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

  -- Ombudet: en annan aktör med Ediel-id; avtal, mandat och Svk-kvitto krävs.
  IF v_agent_actor = v_actor THEN RAISE EXCEPTION 'ediel_transport_agent_not_distinct' USING ERRCODE = '23514'; END IF;
  PERFORM 1 FROM public.platform_actor_identifiers i WHERE i.actor_id = v_agent_actor AND i.identifier_type = 'EdielId';
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_transport_agent_actor_without_ediel_id' USING ERRCODE = '23503'; END IF;
  IF nullif(btrim(v_agent->>'ediAgreementReference'),'') IS NULL OR v_agent->>'ediAgreementSignedOn' IS NULL
     OR jsonb_typeof(v_agent->'mandateRoles') IS DISTINCT FROM 'array' OR jsonb_array_length(v_agent->'mandateRoles') = 0
     OR v_agent->>'svkApprovedOn' IS NULL OR nullif(btrim(v_agent->>'svkApprovalReference'),'') IS NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_agreement_incomplete' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM jsonb_array_elements_text(v_agent->'mandateRoles') m WHERE NOT (lower(btrim(m)) = ANY (v_roles));
  IF FOUND THEN RAISE EXCEPTION 'ediel_transport_agent_mandate_outside_roles' USING ERRCODE = '23514'; END IF;

  -- BRP
  IF coalesce(v_brp->>'edielId','') !~ '^[0-9]{5}$' OR nullif(btrim(v_brp->>'name'),'') IS NULL THEN
    RAISE EXCEPTION 'ediel_onboarding_brp_invalid' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.tenant_ediel_profiles (company_id, environment, is_enabled, valid_from, metadata)
    VALUES (p_company_id, v_env, false, v_valid_from,
            jsonb_build_object('onboarding', 'gridex_admin_onboard_ediel_supplier_v1', 'represented_by_transport_agent', true))
    RETURNING id INTO v_profile;

  INSERT INTO public.tenant_actor_identifiers (company_id, environment, actor_id, identifier_type, identifier_value, valid_from)
    VALUES (p_company_id, v_env, v_actor, 'EdielId', v_ediel_id, v_valid_from);

  INSERT INTO public.tenant_actor_roles (company_id, environment, actor_id, role_code, valid_from)
    SELECT p_company_id, v_env, v_actor, r, v_valid_from FROM unnest(v_roles) r;

  INSERT INTO public.tenant_counterparty_relations (company_id, environment, counterparty_actor_id, relation_type, is_enabled, valid_from,
      edi_agreement_reference, edi_agreement_signed_on, mandate_roles, mandate_scope, svk_approved_on, svk_approval_reference,
      agreement_updated_at, agreement_updated_by)
    VALUES (p_company_id, v_env, v_agent_actor, 'ediel_transport_agent', false, v_valid_from,
      btrim(v_agent->>'ediAgreementReference'), (v_agent->>'ediAgreementSignedOn')::date,
      ARRAY(SELECT DISTINCT lower(btrim(m)) FROM jsonb_array_elements_text(v_agent->'mandateRoles') m ORDER BY 1),
      nullif(btrim(v_agent->>'mandateScope'),''), (v_agent->>'svkApprovedOn')::date, btrim(v_agent->>'svkApprovalReference'),
      statement_timestamp(), p_actor_user_id)
    RETURNING id INTO v_relation;

  INSERT INTO public.ediel_brp_settings (company_id, environment, brp_ediel_id, brp_name, brp_email, is_default, is_active, valid_from)
    VALUES (p_company_id, v_env, v_brp->>'edielId', btrim(v_brp->>'name'), nullif(btrim(v_brp->>'email'),''), true, true,
            coalesce((v_brp->>'validFrom')::date, (v_valid_from AT TIME ZONE 'Europe/Stockholm')::date))
    RETURNING id INTO v_brp_id;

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

  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_payload->'bilateralAgreements','[]'::jsonb)) LOOP
    IF nullif(v_item->>'counterpartyActorId','') IS NULL OR nullif(v_item->>'capabilityCode','') IS NULL
       OR nullif(btrim(v_item->>'sourceReference'),'') IS NULL THEN
      RAISE EXCEPTION 'ediel_onboarding_bilateral_invalid' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.tenant_bilateral_agreements (company_id, environment, counterparty_actor_id, capability_code, terms, is_enabled, valid_from, source_reference)
      VALUES (p_company_id, v_env, (v_item->>'counterpartyActorId')::uuid, v_item->>'capabilityCode', coalesce(v_item->'terms','{}'::jsonb), false,
        v_valid_from, btrim(v_item->>'sourceReference'));
    v_bilateral := v_bilateral + 1;
  END LOOP;

  IF v_member IS NOT NULL THEN
    PERFORM 1 FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = v_member;
    IF NOT FOUND THEN
      INSERT INTO public.company_memberships (company_id, user_id, role, status, is_active, invited_by, joined_at)
        VALUES (p_company_id, v_member, 'admin', 'active', true, p_actor_user_id, statement_timestamp());
      v_membership := 'created';
    ELSE
      v_membership := 'existing';
    END IF;
  END IF;

  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'tenant_ediel_profile', v_profile::text, 'ediel_supplier_onboarded',
      jsonb_build_object('environment', v_env, 'edielId', v_ediel_id, 'roles', to_jsonb(v_roles), 'relationId', v_relation,
                         'brpEdielId', v_brp->>'edielId', 'capabilities', v_caps, 'bilateralAgreements', v_bilateral, 'membership', v_membership),
      jsonb_build_object('step', 'rattningsplan-2026-12-07-steg-12'));

  RETURN jsonb_build_object('companyId', p_company_id, 'environment', v_env, 'profileId', v_profile, 'edielId', v_ediel_id,
    'roles', to_jsonb(v_roles), 'transportAgentRelationId', v_relation, 'brpSettingId', v_brp_id,
    'capabilities', v_caps, 'bilateralAgreements', v_bilateral, 'membership', v_membership);
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_admin_onboard_ediel_supplier_v1(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_onboard_ediel_supplier_v1(uuid, jsonb, uuid) TO service_role;
