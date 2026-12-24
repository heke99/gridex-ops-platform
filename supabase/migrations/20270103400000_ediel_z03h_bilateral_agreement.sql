-- AV05: ett eget Z03 med orsak Z25 (Z03H) får sändas när bolaget har en styrkt, granskad och gällande
-- överenskommelse med just det nätföretaget. Kedjan som prövar överenskommelsen finns redan. Här rättas och läggs till:
-- 1. rätt utgåva av PRODAT-handboken på rätt dag när överenskommelsen binds,
-- 2. att ett mottaget Z04H eller Z05H ändrar leveransen bara när överenskommelsen säger vad svaret leder till,
-- 3. att registrera och avsluta överenskommelsen, och att välja H på ett byte.
-- Inget slås på för något bolag. Utan överenskommelse går inget Z03H att förbereda, köa eller sända.
SET lock_timeout = '5s';

-- Marknadens dag avgör utgåvan. En ny utgåva används aldrig före sin första dag, och den gamla inte efter sin sista.
CREATE FUNCTION gridex_bilateral_prodat.guide_applies_v1(p_version text, p_revision text, p_day date) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN p_day >= DATE '2027-04-01' THEN p_version = '27.A' AND p_revision = '1'
              WHEN p_day >= DATE '2026-04-01' THEN p_version = '26.A' AND p_revision IN ('3','4')
              ELSE false END IS TRUE
$$;
REVOKE ALL ON FUNCTION gridex_bilateral_prodat.guide_applies_v1(text,text,date) FROM PUBLIC, anon, authenticated, service_role;

-- Följden står i överenskommelsens egna villkor, som den andra personen har granskat.
CREATE FUNCTION gridex_bilateral_prodat.agreed_consequence_v1(p_company_id uuid, p_profile_version_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT archived.scope #>> '{agreementBinding,terms,consequence}'
  FROM gridex_bilateral_prodat.origins origin
  JOIN gridex_bilateral_prodat.artifacts archived ON archived.id = origin.artifact_id AND archived.company_id = origin.company_id
  WHERE origin.ground_id = p_profile_version_id AND origin.company_id = p_company_id
$$;
REVOKE ALL ON FUNCTION gridex_bilateral_prodat.agreed_consequence_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE
  v_signature text; v_old text; v_new text; v_body text;
BEGIN
  FOR v_signature, v_old, v_new IN VALUES
    ('gridex_bilateral_prodat.scope_v1(uuid,jsonb)',
     $old$ IF pack.id IS NULL OR pack.guide_version IS DISTINCT FROM '26.A' OR pack.guide_revision IS DISTINCT FROM '3' THEN RETURN NULL;END IF;
$old$, $new$ IF pack.id IS NULL OR gridex_bilateral_prodat.guide_applies_v1(pack.guide_version,pack.guide_revision,(now() AT TIME ZONE 'Europe/Stockholm')::date) IS NOT TRUE THEN RETURN NULL;END IF;
$new$),
    ('gridex_bilateral_prodat.require_own_start_v1(public.ediel_messages,jsonb,jsonb)',
     $old$ THEN RAISE EXCEPTION 'bilateral_h_start_current_profile_required';END IF;
$old$, $new$ THEN RAISE EXCEPTION 'bilateral_h_start_current_profile_required';END IF;
 -- Without an agreed consequence the answer is a case for a handler, never a supply start.
 IF gridex_bilateral_prodat.agreed_consequence_v1(m.company_id,(capability->>'profileVersionId')::uuid) IS DISTINCT FROM 'start_supply'
 THEN RAISE EXCEPTION 'bilateral_h_start_consequence_not_agreed';END IF;
$new$),
    ('gridex_bilateral_prodat.require_own_end_v1(public.ediel_messages,jsonb,jsonb)',
     $old$ THEN RAISE EXCEPTION 'bilateral_h_end_current_profile_required';END IF;
$old$, $new$ THEN RAISE EXCEPTION 'bilateral_h_end_current_profile_required';END IF;
 IF gridex_bilateral_prodat.agreed_consequence_v1(m.company_id,(cap->>'profileVersionId')::uuid) IS DISTINCT FROM 'end_supply'
 THEN RAISE EXCEPTION 'bilateral_h_end_consequence_not_agreed';END IF;
$new$)
  LOOP
    v_body := pg_get_functiondef(v_signature::regprocedure);
    CONTINUE WHEN position(v_new IN v_body) > 0;
    IF (length(v_body) - length(replace(v_body, v_old, ''))) IS DISTINCT FROM length(v_old) THEN RAISE EXCEPTION 'bilateral_h_basis_changed:%', v_signature; END IF;
    EXECUTE replace(v_body, v_old, v_new);
  END LOOP;
END
$patch$;

-- Registrerar uppgifterna ur den undertecknade överenskommelsen. Raden ger ingen rätt att sända: originalet måste
-- arkiveras, styrkas och godkännas av en annan person först. Datumen är svenska dagar och båda räknas med.
CREATE FUNCTION public.gridex_register_bilateral_prodat_agreement_v1(p_company_id uuid, p_environment text, p_actor_user_id uuid,
  p_grid_owner_id uuid, p_kind text, p_first_day date, p_last_day date, p_source_reference text, p_consequence text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  owner public.grid_owners%rowtype; counterparty uuid; code text; first_at timestamptz; last_at timestamptz; saved uuid;
BEGIN
  IF gridex_bilateral_prodat.actor_v1(p_company_id,p_actor_user_id,'archive') IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_agreement_actor_forbidden' USING ERRCODE='42501'; END IF;
  IF (p_environment IN ('test','production')) IS NOT TRUE OR (p_kind IN ('normal_start_h','own_end_h')) IS NOT TRUE
    OR (p_consequence IN (CASE p_kind WHEN 'normal_start_h' THEN 'start_supply' ELSE 'end_supply' END,'not_agreed')) IS NOT TRUE
    OR p_first_day IS NULL OR NOT isfinite(p_first_day) OR (p_last_day IS NOT NULL AND (NOT isfinite(p_last_day) OR p_last_day<p_first_day))
    OR p_source_reference IS NULL OR p_source_reference<>btrim(p_source_reference)
    OR length(p_source_reference) NOT BETWEEN 1 AND 200 OR p_source_reference ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'bilateral_agreement_invalid' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bilateral-prodat-agreement:'||p_company_id::text||':'||p_environment,0));
  SELECT * INTO owner FROM public.grid_owners WHERE id=p_grid_owner_id AND company_id=p_company_id AND environment=p_environment AND is_active FOR SHARE;
  -- Den juridiska parten, aldrig ett transportombud: nätföretagets eget styrkta Ediel-id i aktörsregistret.
  counterparty:=gridex_e66_intake.av10_counterparty_v1(owner.ediel_id);
  IF owner.id IS NULL OR counterparty IS NULL OR counterparty IS DISTINCT FROM owner.platform_market_actor_id
  THEN RAISE EXCEPTION 'bilateral_agreement_grid_company_required' USING ERRCODE='23514'; END IF;
  code:='PRODAT:BILATERAL:'||p_kind;
  first_at:=p_first_day::timestamp AT TIME ZONE 'Europe/Stockholm';
  last_at:=(p_last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm';
  IF EXISTS(SELECT FROM public.tenant_bilateral_agreements a WHERE a.company_id=p_company_id AND a.environment=p_environment
      AND a.counterparty_actor_id=counterparty AND a.capability_code=code AND a.is_enabled AND a.source_reference=p_source_reference
      AND tstzrange(a.valid_from,a.valid_to,'[)') && tstzrange(first_at,last_at,'[)'))
  THEN RAISE EXCEPTION 'bilateral_agreement_already_registered' USING ERRCODE='23505'; END IF;
  -- Tabellen tillåter en rad per start. En rad som ersätter en avslutad rad börjar därför en mikrosekund tidigare.
  -- Den gamla raden återanvänds aldrig, så ett gammalt godkännande kan inte börja gälla igen.
  WHILE EXISTS(SELECT FROM public.tenant_bilateral_agreements a WHERE a.company_id=p_company_id AND a.environment=p_environment
      AND a.counterparty_actor_id=counterparty AND a.capability_code=code AND a.valid_from=first_at) LOOP
    first_at:=first_at-interval '1 microsecond';
  END LOOP;
  INSERT INTO public.tenant_bilateral_agreements(company_id,environment,counterparty_actor_id,capability_code,terms,is_enabled,valid_from,valid_to,source_reference)
    VALUES(p_company_id,p_environment,counterparty,code,jsonb_build_object('version',1,'consequence',p_consequence),true,first_at,last_at,p_source_reference)
    RETURNING id INTO saved;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'tenant_bilateral_agreement',saved::text,'bilateral_prodat_agreement_registered',
      jsonb_build_object('environment',p_environment,'gridOwnerId',owner.id,'kind',p_kind,'firstDay',p_first_day,'lastDay',p_last_day,
        'sourceReference',p_source_reference,'consequence',p_consequence),jsonb_build_object('rule','AV05'));
  RETURN jsonb_build_object('agreementId',saved);
END
$$;

-- Avslutar överenskommelsen i systemet. Godkännanden som bygger på den slutar gälla direkt, också för ett köat Z03H.
CREATE FUNCTION public.gridex_withdraw_bilateral_prodat_agreement_v1(p_company_id uuid, p_actor_user_id uuid, p_agreement_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE env text;
BEGIN
  IF gridex_bilateral_prodat.actor_v1(p_company_id,p_actor_user_id,'archive') IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_agreement_actor_forbidden' USING ERRCODE='42501'; END IF;
  IF p_reason IS NULL OR p_reason<>btrim(p_reason) OR length(p_reason) NOT BETWEEN 1 AND 500 OR p_reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'bilateral_agreement_reason_required' USING ERRCODE='22023'; END IF;
  UPDATE public.tenant_bilateral_agreements SET is_enabled=false WHERE id=p_agreement_id AND company_id=p_company_id AND is_enabled
    AND capability_code IN ('PRODAT:BILATERAL:normal_start_h','PRODAT:BILATERAL:own_end_h') RETURNING environment INTO env;
  IF NOT FOUND THEN RAISE EXCEPTION 'bilateral_agreement_not_found' USING ERRCODE='P0002'; END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'tenant_bilateral_agreement',p_agreement_id::text,'bilateral_prodat_agreement_withdrawn',
      jsonb_build_object('environment',env,'reason',p_reason),jsonb_build_object('rule','AV05'));
  RETURN jsonb_build_object('agreementId',p_agreement_id);
END
$$;

-- Väljer H på ett enskilt byte, eller tar tillbaka valet. H sparas bara när en gällande överenskommelse täcker ärendet;
-- annars rullas allt tillbaka. Efter att ett Z03 har skapats ändras valet inte.
CREATE FUNCTION public.gridex_choose_bilateral_switch_h_v1(p_company_id uuid, p_switch_id uuid, p_actor_user_id uuid, p_environment text, p_use boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE sw public.supplier_switch_requests%rowtype; before_variant text; qualified jsonb;
BEGIN
  PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();
  IF gridex_bilateral_prodat.actor_v1(p_company_id,p_actor_user_id,'archive') IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_switch_actor_forbidden' USING ERRCODE='42501'; END IF;
  IF p_use IS NULL OR (p_environment IN ('test','production')) IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_switch_choice_invalid' USING ERRCODE='22023'; END IF;
  SELECT * INTO sw FROM public.supplier_switch_requests WHERE id=p_switch_id AND company_id=p_company_id FOR UPDATE;
  IF sw.id IS NULL THEN RAISE EXCEPTION 'bilateral_switch_not_found' USING ERRCODE='P0002'; END IF;
  IF sw.request_type IS DISTINCT FROM 'switch' THEN RAISE EXCEPTION 'bilateral_switch_type_required' USING ERRCODE='23514'; END IF;
  IF sw.outbound_z03_message_id IS NOT NULL OR sw.inbound_z04_message_id IS NOT NULL OR sw.lifecycle_blocked IS DISTINCT FROM false
    OR sw.paused_at IS NOT NULL OR (sw.status IN ('draft','prepared','queued')) IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_switch_not_open' USING ERRCODE='55000'; END IF;
  before_variant:=sw.prodat_variant;
  -- request_type skrivs med samma värde så att ärendets övriga processuppgifter räknas om i samma ändring.
  UPDATE public.supplier_switch_requests SET request_type=request_type,prodat_variant=CASE WHEN p_use THEN 'H' END,
      prodat_reason=CASE WHEN p_use THEN 'Z25' END,updated_by=p_actor_user_id,updated_at=now()
    WHERE id=sw.id AND company_id=p_company_id RETURNING * INTO sw;
  IF p_use THEN
    qualified:=public.ediel_qualify_bilateral_prodat_switch_preparation_v1(p_company_id,sw.id,p_actor_user_id,p_environment);
    IF qualified IS NULL OR sw.prodat_variant IS DISTINCT FROM 'H' OR sw.prodat_reason IS DISTINCT FROM 'Z25'
    THEN RAISE EXCEPTION 'bilateral_switch_agreement_not_current' USING ERRCODE='23514'; END IF;
  END IF;
  IF before_variant IS DISTINCT FROM sw.prodat_variant THEN
    INSERT INTO public.supplier_switch_events(company_id,switch_request_id,event_type,event_status,message,payload,created_by)
      VALUES(p_company_id,sw.id,CASE WHEN p_use THEN 'bilateral_h_chosen' ELSE 'bilateral_h_removed' END,'success',
        CASE WHEN p_use THEN 'Z03 sänds som H (Z25) enligt överenskommelsen med nätföretaget.' ELSE 'Valet av H är borttaget. Z03 sänds som ett vanligt byte.' END,
        jsonb_build_object('environment',p_environment,'variant',sw.prodat_variant,'profileVersionId',qualified->>'profileVersionId'),p_actor_user_id);
  END IF;
  RETURN jsonb_build_object('switchId',sw.id,'variant',sw.prodat_variant,'reason',sw.prodat_reason);
END
$$;

REVOKE ALL ON FUNCTION public.gridex_register_bilateral_prodat_agreement_v1(uuid,text,uuid,uuid,text,date,date,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_withdraw_bilateral_prodat_agreement_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_choose_bilateral_switch_h_v1(uuid,uuid,uuid,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_bilateral_prodat_agreement_v1(uuid,text,uuid,uuid,text,date,date,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_withdraw_bilateral_prodat_agreement_v1(uuid,uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_choose_bilateral_switch_h_v1(uuid,uuid,uuid,text,boolean) TO service_role;

RESET lock_timeout;
