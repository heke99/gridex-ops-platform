-- r4456 25.21 (D43, M05, M07, M10): ett godkänt tillstånd för energidelning (Z14S med S19) ger rätt att ta emot
-- mätvärden (E66) för just den anläggningen, produkten och tiden. Rätten gäller bara mottagandet: ingen annan
-- mottagare, ingen historik och ingen fakturering öppnas. Skälet är E23 (UTILTS-handledningen 25-A-5, 25.A.2).
-- Väntar tillståndet på svar eller på en person hålls mätvärdena och tas om när beslutet finns.
-- Före den 1 april 2027 (svensk tid) och för bolag utan godkända tillstånd är allt oförändrat.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- covered: tillståndet täcker hela perioden. pending: begäran är skickad men inte avgjord.
-- review: en person måste titta. outside: tillstånd finns men inte för perioden. none: ingen energidelning.
CREATE FUNCTION gridex_ediel_services.sharing_value_scope_v1(p_company_id uuid, p_environment text, p_sender text, p_receiver text,
    p_point text, p_product text, p_start timestamptz, p_end timestamptz) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_covered integer; v_customers integer; v_review boolean; v_outside boolean; v_scope jsonb;
BEGIN
  IF NOT public.gridex_ediel_smode_effective_v1(public.gridex_ediel_smode_now_v1())
     OR p_start IS NULL OR p_end IS NULL OR p_end <= p_start THEN RETURN jsonb_build_object('state', 'none'); END IF;

  WITH own AS (
    SELECT x.*, r.customer_id, r.reference,
        EXISTS (SELECT FROM public.ediel_energy_sharing_s_activations a WHERE a.company_id = x.company_id AND a.environment = x.environment
          AND a.edition = 'P27' AND a.revoked_at IS NULL AND a.dgi_ediel_id = r.principal) AS is_open
      FROM public.ediel_energy_sharing_s_relations x
      JOIN public.ediel_energy_sharing_s_requests r ON r.company_id = x.company_id AND r.id = x.request_id AND r.environment = x.environment
     WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.metering_point_id = p_point
       AND r.status = 'approved' AND r.counterpart = p_sender AND r.principal = p_receiver AND r.product = p_product
  ), judged AS (
    SELECT o.*, CASE
        WHEN p_end <= o.start_at THEN 'outside'
        WHEN p_start < o.start_at THEN 'review'
        WHEN o.end_at IS NULL OR p_end <= o.end_at THEN CASE WHEN o.is_open THEN 'covered' ELSE 'review' END
        -- Ett eget avslut gäller först när nätägaren har bekräftat det.
        WHEN o.end_confirmed_at IS NULL OR p_start < o.end_at THEN 'review'
        ELSE 'outside' END AS judged
      FROM own o
  )
  SELECT count(*) FILTER (WHERE j.judged = 'covered'), count(DISTINCT j.customer_id) FILTER (WHERE j.judged = 'covered'),
      coalesce(bool_or(j.judged = 'review'), false), coalesce(bool_or(j.judged = 'outside'), false),
      (jsonb_agg(jsonb_build_object('relationId', j.id, 'requestId', j.request_id, 'permissionReference', j.permission_ref,
        'customerId', j.customer_id) ORDER BY j.start_at DESC, j.id) FILTER (WHERE j.judged = 'covered')) -> 0
    INTO v_covered, v_customers, v_review, v_outside, v_scope
    FROM judged j;

  IF v_covered > 0 AND v_customers = 1 AND NOT v_review THEN RETURN v_scope || jsonb_build_object('state', 'covered'); END IF;
  IF v_covered > 0 OR v_review THEN RETURN jsonb_build_object('state', 'review'); END IF;
  IF EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.status = 'sent' AND r.counterpart = p_sender
        AND r.principal = p_receiver AND r.product = p_product
        AND p_point = ANY (coalesce(r.request_points, public.gridex_ediel_smode_case_points_v1(r.company_id, r.case_id)))
        AND p_end > public.gridex_ediel_smode_minute_v1(r.requested_start)) THEN
    RETURN jsonb_build_object('state', 'pending');
  END IF;
  RETURN jsonb_build_object('state', CASE WHEN v_outside THEN 'outside' ELSE 'none' END);
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_value_scope_v1(uuid,text,text,text,text,text,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated, service_role;

-- Beviset som sparas med kvittensen. Det innehåller bara uppgifter som inte ändras senare, så att samma kvittens
-- kan prövas om. En tidigare sparad rätt prövas mot sitt eget tillstånd, även om bolaget senare har stängts.
CREATE FUNCTION gridex_ediel_services.sharing_grant_set_v1(p_company_id uuid, p_environment text, p_context jsonb, p_sender text, p_point text,
    p_product text, p_start timestamptz, p_end timestamptz, p_contract jsonb, p_captured uuid[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_scope jsonb;
  v_relation uuid;
  v_customer uuid;
  v_proof jsonb;
BEGIN
  IF (p_context ->> 'applicationReference' IN ('23-DGI-E66-T', '23-DGI-E66-S')) IS NOT TRUE
     OR p_contract #>> '{billing,capability}' = 'write' OR cardinality(p_captured) > 1 THEN RETURN NULL; END IF;
  IF p_captured IS NULL THEN
    v_scope := gridex_ediel_services.sharing_value_scope_v1(p_company_id, p_environment, p_sender, p_context ->> 'legalEdielId',
      p_point, p_product, p_start, p_end);
    IF v_scope ->> 'state' <> 'covered' THEN RETURN NULL; END IF;
    v_relation := (v_scope ->> 'relationId')::uuid;
  ELSE
    v_relation := p_captured[1];
  END IF;

  SELECT r.customer_id, jsonb_build_object('basis', 'energy_sharing_s19', 'grant', jsonb_build_object('id', x.id, 'permissionReference', x.permission_ref,
      'point', x.metering_point_id, 'startAt', x.start_at, 'approvedAt', x.approved_at),
      'request', jsonb_build_object('id', r.id, 'reference', r.reference, 'customerId', r.customer_id, 'product', r.product,
        'principal', r.principal, 'counterpart', r.counterpart))
    INTO v_customer, v_proof
    FROM public.ediel_energy_sharing_s_relations x
    JOIN public.ediel_energy_sharing_s_requests r ON r.company_id = x.company_id AND r.id = x.request_id AND r.environment = x.environment
   WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.id = v_relation AND x.metering_point_id = p_point
     AND r.status = 'approved' AND r.counterpart = p_sender AND r.principal = p_context ->> 'legalEdielId' AND r.product = p_product
     AND p_start >= x.start_at AND (x.end_at IS NULL OR p_end <= x.end_at)
     FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Mätvärdena får bara läggas på den kund som tillståndet gäller.
  IF p_contract #>> '{metering,capability}' = 'write' AND (p_contract #>> '{metering,customerId}' IS DISTINCT FROM v_customer::text
     OR NOT EXISTS (SELECT FROM public.metering_points m WHERE m.company_id = p_company_id
       AND m.id::text = p_contract #>> '{metering,meteringPointId}' AND m.customer_id = v_customer
       AND coalesce(nullif(m.ediel_metering_point_id, ''), nullif(m.meter_point_id, ''), m.metering_point_id) = p_point
       AND (p_contract #>> '{metering,siteId}' IS NULL OR coalesce(m.customer_site_id, m.site_id)::text = p_contract #>> '{metering,siteId}'))) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_array(v_proof);
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_grant_set_v1(uuid,text,jsonb,text,text,text,timestamptz,timestamptz,jsonb,uuid[]) FROM PUBLIC, anon, authenticated, service_role;

DO $sharing$
DECLARE
  target regprocedure;
  before_body text;
  after_body text;
  attributes jsonb;
  edit record;
  part jsonb;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('gridex_ediel_ack_replay.current_service_grant_set_v2(uuid,text,jsonb,text,text,text,timestamptz,timestamptz,jsonb,uuid[])',
     '5c9de30d2deebd442cb16adebb157be02ab461ff5dad8d84416546b99c244918',
     jsonb_build_array(
       jsonb_build_array(E'DECLARE candidate uuid;\n', E'DECLARE candidate uuid; sharing jsonb;\n'),
       jsonb_build_array(E' IF cardinality(candidates)=0 THEN RAISE EXCEPTION ''ediel_ack_service_scope_current_grant_required''',
         E' -- r4456 25.21: utan vanligt uppdrag kan ett godkänt tillstånd för energidelning (S19) ge rätten.\n'
         || E' IF cardinality(candidates)=0 THEN\n  sharing:=gridex_ediel_services.sharing_grant_set_v1(c,env,ctx,sender,point,product,v_period_start,v_period_end,contract,only_grant_ids);\n'
         || E'  IF sharing IS NOT NULL THEN RETURN sharing;END IF;\n END IF;\n'
         || E' IF cardinality(candidates)=0 THEN RAISE EXCEPTION ''ediel_ack_service_scope_current_grant_required''')
     )),
    ('gridex_ediel_services.periodic_reason_projection_v1(uuid,text,uuid)',
     '21aead682d290876c3711c00b4a4b7aa2f47836b63608ed1e7d02256f6f0a357',
     jsonb_build_array(
       jsonb_build_array(E'DECLARE window_state text;', E'DECLARE sharing jsonb; window_state text;'),
       jsonb_build_array(E'pending_window:=false;window_customer:=NULL;\n',
         E'pending_window:=false;window_customer:=NULL;\n'
         || E'  sharing:=gridex_ediel_services.sharing_value_scope_v1(c,env,sender,receiver,point,product,v_start,v_end);\n'),
       jsonb_build_array(E'   IF window_state=''inactive'' THEN CONTINUE; END IF;\n',
         E'   IF window_state=''inactive'' THEN CONTINUE; END IF;\n'
         || E'   -- Uppdraget har inget eget tillstånd för perioden men energidelningen har det.\n'
         || E'   IF window_state=''pending'' AND sharing->>''state''=''covered'' THEN CONTINUE; END IF;\n'),
       jsonb_build_array(E'  IF reason IS NULL THEN\n   IF outside_window',
         E'  -- r4456 25.21: energidelning (S19). Bara kvartsvärden får användas (P27 avsnitt 2.3), annars avgör en person.\n'
         || E'  IF reason IS NULL AND sharing->>''state''=''pending'' THEN RAISE EXCEPTION ''ediel_periodic_reason_sharing_permission_pending'' USING ERRCODE=''42501''; END IF;\n'
         || E'  IF reason IS NULL AND (sharing->>''state''=''review'' OR (sharing->>''state''=''covered'' AND (SELECT count(*) FILTER (WHERE x#>>''{elements,1,1}''=''15'' AND x#>>''{elements,1,2}''=''806'')=1 AND count(*)=1\n'
         || E'     FROM jsonb_array_elements(tokens)x WHERE x->>''tag''=''DTM'' AND (x->>''index'')::int>own_start AND (x->>''index'')::int<own_end AND x#>>''{elements,1,0}''=''354'') IS NOT TRUE)) THEN\n'
         || E'   PERFORM public.gridex_ediel_rule_review_record_v1(c,NULL,jsonb_build_object(\n'
         || E'    ''environment'',env,''ruleId'',''NY.46'',''subjectType'',''late_metering'',''subjectKey'',sourceid::text,\n'
         || E'    ''status'',''action_required'',''ruleEdition'',''R44.5.6'',\n'
         || E'    ''inputRefs'',jsonb_build_object(''edielMessageId'',sourceid,''segmentIndex'',own_start),\n'
         || E'    ''outcome'',jsonb_build_object(''result'',''sharing_values_review'')));\n'
         || E'   RETURN jsonb_build_object(''version'',1,''companyId'',c,''environment'',env,''sourceMessageId'',sourceid,\n'
         || E'    ''sourcePayloadHash'',encode(sha256(convert_to(source.raw_payload,''UTF8'')),''hex''),\n'
         || E'    ''status'',''held'',''expectedReasons'',''[]''::jsonb,''holdReason'',''ediel_periodic_reason_permission_review'');\n'
         || E'  END IF;\n'
         || E'  IF reason IS NULL AND sharing->>''state''=''covered'' THEN reason:=''E23'';scopes:=jsonb_build_array(sharing);\n'
         || E'  ELSE sharing:=sharing-''relationId''; END IF;\n'
         || E'  IF reason IS NULL AND sharing->>''state''=''outside'' AND NOT EXISTS(SELECT FROM public.ediel_service_assignments x WHERE x.company_id=c AND x.environment=env\n'
         || E'    AND x.provider_actor_id::text=ctx->>''legalActorId'' AND x.actor_profile_id::text=ctx#>>''{facts,profile,id}'' AND point=ANY(x.object_ids)) THEN\n'
         || E'   RAISE EXCEPTION ''ediel_periodic_reason_object_period_not_assigned'' USING ERRCODE=''42501'';\n  END IF;\n'
         || E'  IF reason IS NULL THEN\n   IF outside_window'),
       jsonb_build_array(E' FROM jsonb_array_elements(agreements)x)));\n  idx:=idx+1;',
         E' FROM jsonb_array_elements(agreements)x))\n'
         || E'   ||CASE WHEN sharing?''relationId'' THEN jsonb_build_object(''basis'',''energy_sharing_s19'') ELSE ''{}''::jsonb END);\n  idx:=idx+1;')
     ))
  ) AS e(signature, predecessor, parts) LOOP
    target := edit.signature::regprocedure;
    SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT before_body, attributes FROM pg_proc p WHERE p.oid = target;
    IF encode(sha256(convert_to(before_body, 'UTF8')), 'hex') <> edit.predecessor THEN
      RAISE EXCEPTION 'sharing_metering_values_predecessor_changed:%', edit.signature;
    END IF;
    after_body := before_body;
    FOR part IN SELECT value FROM jsonb_array_elements(edit.parts) LOOP
      IF cardinality(string_to_array(after_body, part ->> 0)) <> 2 THEN
        RAISE EXCEPTION 'sharing_metering_values_predecessor_changed:%', edit.signature;
      END IF;
      after_body := replace(after_body, part ->> 0, part ->> 1);
    END LOOP;
    EXECUTE replace(pg_get_functiondef(target), before_body, after_body);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = after_body AND to_jsonb(p) - 'prosrc' = attributes) THEN
      RAISE EXCEPTION 'sharing_metering_values_attributes_changed:%', edit.signature;
    END IF;
  END LOOP;
END $sharing$;
COMMIT;
