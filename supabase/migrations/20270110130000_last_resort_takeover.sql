-- NY.51, NY.52, J05, J06. Behörighet och rätt anläggning prövas även när
-- anmälan är skriftlig. Meddelandets inläsningstid är aldrig anmälningsdag.
BEGIN;
CREATE FUNCTION public.gridex_last_resort_takeover_v1(
  p_company_id uuid, p_actor_user_id uuid, p_metering_point_id uuid, p_environment text,
  p_grid_owner_id uuid, p_day date, p_grid_area text, p_message_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  point public.metering_points;
  message public.ediel_messages;
  dso text;
  supplier text;
  wire jsonb;
  tokens jsonb;
  item jsonb;
  issued text;
  document_day date;
  start_day date;
  role_status jsonb;
  effective_day date;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id,p_actor_user_id,true);
  SELECT coalesce(nullif(btrim(CASE p_environment WHEN 'test' THEN c.test_ediel_id
    WHEN 'production' THEN c.production_ediel_id END),''),btrim(c.ediel_id))
    INTO supplier FROM public.companies c WHERE c.id=p_company_id AND c.operating_environment=p_environment
      AND p_environment IN ('test','production');
  IF NOT FOUND OR supplier IS NULL OR supplier !~ '^[0-9]{5}$' THEN
    RAISE EXCEPTION 'last_resort_environment_unknown' USING ERRCODE='22023';
  END IF;
  SELECT * INTO point FROM public.metering_points WHERE id=p_metering_point_id AND company_id=p_company_id
    AND archived_at IS NULL AND product_direction IN ('consumption','production');
  IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_point_not_in_company' USING ERRCODE='42501'; END IF;
  SELECT ediel_id INTO dso FROM public.grid_owners WHERE id=p_grid_owner_id AND environment=p_environment
    AND (company_id=p_company_id OR company_id IS NULL) AND is_active;
  IF NOT FOUND OR dso IS NULL OR dso !~ '^[0-9]{5}$' OR nullif(btrim(p_grid_area),'') IS NULL OR NOT (
    (point.grid_area_code IS NOT DISTINCT FROM p_grid_area
      AND (point.grid_owner_id IS NOT DISTINCT FROM p_grid_owner_id OR
        (point.grid_owner_id IS NULL AND point.grid_owner_ediel_id IS NOT DISTINCT FROM dso))
      AND (point.grid_owner_ediel_id IS NULL OR point.grid_owner_ediel_id=dso))
    OR EXISTS (SELECT FROM public.last_resort_area_sources s
      WHERE s.company_id=p_company_id AND s.environment=p_environment AND s.kind='area_link'
        AND s.grid_area_code=p_grid_area AND s.grid_owner_id=p_grid_owner_id AND s.metering_point_id=point.id
        AND s.reviewed_at IS NOT NULL AND s.withdrawn_at IS NULL AND daterange(s.valid_from,s.valid_until) @> p_day)
  ) THEN RAISE EXCEPTION 'last_resort_grid_owner_not_in_company' USING ERRCODE='42501'; END IF;

  IF p_message_id IS NOT NULL THEN
    SELECT * INTO message FROM public.ediel_messages WHERE id=p_message_id AND company_id=p_company_id
      AND environment=p_environment AND direction='inbound' AND message_family='PRODAT' AND message_code='Z04'
      AND (grid_owner_id IS NULL OR grid_owner_id=p_grid_owner_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_message_not_in_company' USING ERRCODE='42501'; END IF;
    -- Rättsliga parter ur NAD, inte transportkuvertets avsändare och mottagare.
    wire := gridex_received_sources.supply_wire_v1(message.raw_payload);
    IF wire->>'code' IS DISTINCT FROM 'Z04' OR wire->>'sender' IS DISTINCT FROM dso
      OR wire->>'receiver' IS DISTINCT FROM supplier THEN
      RAISE EXCEPTION 'last_resort_notice_invalid' USING ERRCODE='22023';
    END IF;
    SELECT x INTO item FROM jsonb_array_elements(wire->'objects') x
      WHERE x->>'point'=coalesce(nullif(point.ediel_metering_point_id,''),point.metering_point_id)
      AND x->>'point' ~ '^[0-9]{18}$';
    IF item IS NULL OR item->>'gridArea' IS DISTINCT FROM p_grid_area
      OR (item->>'reason'='Z26' OR (item->>'reason'='Z70' AND point.product_direction='production')) IS NOT TRUE
      OR (SELECT count(*) FROM jsonb_array_elements(wire->'objects') x WHERE x->>'point'=item->>'point')<>1
      OR (jsonb_array_length(wire->'objects')=1 AND message.metering_point_id IS NOT NULL
          AND message.metering_point_id<>point.id) THEN
      RAISE EXCEPTION 'last_resort_notice_invalid' USING ERRCODE='22023';
    END IF;

    tokens := gridex_received_sources.closure_wire_tokens_v2(message.raw_payload);
    WITH parts AS (SELECT x->>'tag' tag, (x->>'index')::integer pos, x->'elements' elements
      FROM jsonb_array_elements(tokens) x)
    SELECT max(elements#>>'{1,1}') FILTER (WHERE tag='DTM' AND elements#>>'{1,0}'='137' AND elements#>>'{1,2}'='203'
      AND pos<(SELECT min(pos) FROM parts WHERE tag='LIN'))
    INTO issued FROM parts HAVING count(*) FILTER (WHERE tag='UNH')=1 AND count(*) FILTER (WHERE tag='BGM')=1
      AND count(*) FILTER (WHERE tag='DTM' AND elements#>>'{1,0}'='137')=1;
    -- Samma UTC+1 och svenska kalenderdag som den befintliga mottagningen.
    document_day := (gridex_received_sources.permission_time_v1(issued) AT TIME ZONE 'Europe/Stockholm')::date;
    start_day := (gridex_received_sources.permission_time_v1(item->>'start') AT TIME ZONE 'Europe/Stockholm')::date;
    IF document_day IS NULL OR start_day IS NULL OR issued !~ '^[0-9]{8}([01][0-9]|2[0-3])[0-5][0-9]$'
      OR item->>'start' !~ '^[0-9]{8}([01][0-9]|2[0-3])[0-5][0-9]$' THEN
      RAISE EXCEPTION 'last_resort_notice_invalid' USING ERRCODE='22023';
    END IF;
  END IF;

  effective_day := coalesce(document_day,p_day);
  IF effective_day=p_day AND isfinite(effective_day) AND effective_day>=DATE '2027-07-01'
    AND to_regprocedure('public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text)') IS NOT NULL THEN
    SELECT public.gridex_last_resort_lookup_v1(p_company_id,p_environment,p_grid_area,effective_day,dso,supplier)
      INTO role_status;
  END IF;
  RETURN jsonb_build_object('documentDay',document_day,'startDay',start_day,'enabled',coalesce(
    role_status @> jsonb_build_object('companyId',p_company_id,'environment',p_environment,'gridArea',p_grid_area,
      'day',effective_day,'decision','own','enabled',true),false));
END
$$;
REVOKE ALL ON FUNCTION public.gridex_last_resort_takeover_v1(uuid,uuid,uuid,text,uuid,date,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_takeover_v1(uuid,uuid,uuid,text,uuid,date,text,uuid) TO service_role;

CREATE FUNCTION public.guard_last_resort_takeover_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  state jsonb := NEW.metadata->'lastResort';
  previous jsonb;
  facts jsonb;
BEGIN
  IF TG_OP='UPDATE' AND OLD.source_business_process='last_resort_supply' THEN previous := OLD.metadata->'lastResort'; END IF;
  IF state#>>'{steps,takeover}' IS NOT NULL AND previous#>>'{steps,takeover}' IS NULL AND
    nullif(btrim(state#>>'{steps,takeover,brpReference}'),'') IS NULL THEN
    RAISE EXCEPTION 'last_resort_brp_reference' USING ERRCODE='22023';
  END IF;
  -- Pröva bara nya övertaganden, även när de först låg hos handläggaren.
  IF state#>>'{review,effect}' IS DISTINCT FROM 'takeover' OR previous#>>'{steps,takeover}' IS NOT NULL
    OR (previous#>>'{review,effect}'='takeover'
      AND previous->>'notifyingGridOwnerId' IS NOT DISTINCT FROM state->>'notifyingGridOwnerId'
      AND previous->>'gridAreaCode' IS NOT DISTINCT FROM state->>'gridAreaCode') THEN RETURN NEW; END IF;
  IF nullif(btrim(state#>>'{basis,reference}'),'') IS NULL OR (NEW.source_ediel_message_id IS NULL AND
       (state#>>'{basis,source}' IN ('email','letter','portal')) IS NOT TRUE)
    OR (NEW.source_ediel_message_id IS NOT NULL AND (
      state#>>'{basis,source}' IS DISTINCT FROM 'ediel' OR
      lower(state#>>'{basis,reference}') IS DISTINCT FROM NEW.source_ediel_message_id::text)) THEN
    RAISE EXCEPTION 'last_resort_notice_invalid' USING ERRCODE='22023';
  END IF;
  facts := public.gridex_last_resort_takeover_v1(NEW.company_id,NEW.updated_by,NEW.metering_point_id,
    state->>'environment',(state->>'notifyingGridOwnerId')::uuid,(state->>'day')::date,
    state->>'gridAreaCode',NEW.source_ediel_message_id);
  IF facts->>'enabled' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'last_resort_role_inactive' USING ERRCODE='22023';
  END IF;
  IF facts->>'documentDay' IS DISTINCT FROM facts->>'startDay' AND nullif(btrim(state->>'dateDecision'),'') IS NULL THEN
    RAISE EXCEPTION 'last_resort_date_decision' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_last_resort_takeover_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_last_resort_takeover BEFORE INSERT OR UPDATE OF metadata ON public.customer_cases
  FOR EACH ROW WHEN (NEW.source_business_process='last_resort_supply' AND NEW.metadata#>>'{lastResort,kind}'='takeover')
  EXECUTE FUNCTION public.guard_last_resort_takeover_v1();
COMMIT;
