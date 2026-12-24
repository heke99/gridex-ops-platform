-- PM.13, NY.24, NY.62. Existence at the legal recipient is separate from
-- eligibility for supply. The receipt owner still checks the customer,
-- direction, dates and network. This function never creates a receipt.
BEGIN;
SET LOCAL check_function_bodies = on;
CREATE FUNCTION public.ediel_match_production_reference_v1(p_company_id uuid, p_message_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  source public.ediel_messages%ROWTYPE;
  wire jsonb;
  observed timestamptz;
  digest text;
  matches jsonb;
BEGIN
  SELECT m.* INTO source FROM public.ediel_messages m
  WHERE m.company_id = p_company_id AND m.id = p_message_id AND m.direction = 'inbound'
    AND m.message_standard = 'edifact' AND m.message_family = 'PRODAT' AND m.message_code = 'Z04';
  IF NOT FOUND THEN RAISE EXCEPTION 'production_reference_source_not_owned' USING ERRCODE = '42501'; END IF;
  digest := encode(sha256(convert_to(source.raw_payload,'UTF8')), 'hex');
  SELECT c.observed_at INTO STRICT observed FROM gridex_ediel_inbound_receptions.receptions r
  JOIN gridex_ediel_inbound_context.receipts c ON c.company_id=r.company_id AND c.source_message_id=r.source_message_id
    AND c.environment=r.environment AND c.direction='inbound' AND c.payload_sha256=digest
    AND c.source_received_at=source.message_received_at
  WHERE r.company_id = p_company_id AND r.source_message_id = source.id AND r.environment = source.environment
    AND r.inbound_email_message_id = source.inbound_email_message_id AND r.classification = 'first_reception'
    AND r.canonical_payload_hash = digest AND r.received_payload_hash = digest;

  wire := gridex_received_sources.supply_wire_v1(source.raw_payload);
  -- NAD+DO identifies the business actor at the original identity observation,
  -- even when the mail arrived earlier. Transport and authority to answer
  -- remain separate: this read does not grant an electricity_supplier role.
  IF wire->>'code' IS DISTINCT FROM 'Z04' OR
     (SELECT count(DISTINCT i.actor_id) FROM public.tenant_actor_identifiers i
      WHERE i.company_id = p_company_id AND i.environment = source.environment
        AND i.identifier_type = 'EdielId' AND i.identifier_value = wire->>'receiver'
        AND i.valid_from <= observed AND (i.valid_to IS NULL OR observed < i.valid_to)) <> 1
  THEN RAISE EXCEPTION 'production_reference_recipient_unconfirmed' USING ERRCODE = '42501'; END IF;

  WITH refs AS (
    SELECT n-1 AS line_index, public.gridex_normalize_metering_point_id(obj->>'consumptionPoint') AS ref
    FROM jsonb_array_elements(wire->'objects') WITH ORDINALITY AS lines(obj,n)
    WHERE obj->>'reason' = 'Z70' AND length(obj->>'consumptionPoint') BETWEEN 1 AND 25
  ), checked AS (
    SELECT refs.*,
      EXISTS (SELECT FROM public.metering_points p WHERE p.company_id = p_company_id
        AND (p.normalized_metering_point_id = ref OR public.gridex_normalize_metering_point_id(p.ediel_metering_point_id) = ref))
      OR EXISTS (SELECT FROM public.customer_sites s WHERE s.company_id = p_company_id AND s.normalized_facility_id = ref)
      -- A pending switch can already have an immutable Z03 even when the
      -- current point row does not yet expose the external identifier.
      OR EXISTS (
        SELECT FROM public.supplier_switch_requests sw
        JOIN gridex_received_sources.switch_originals o ON o.company_id = sw.company_id AND o.switch_id = sw.id
          AND o.message_id = sw.outbound_z03_message_id
        JOIN public.ediel_messages sent ON sent.company_id = sw.company_id AND sent.id = o.message_id
          AND sent.environment = source.environment AND sent.direction = 'outbound' AND sent.message_code = 'Z03'
        WHERE sw.company_id = p_company_id AND sw.inbound_z04_message_id IS NULL
          AND sw.status IN ('draft','queued','submitted','accepted','cancellation_requested','cancellation_sent','manual_followup_required','prepared')
          AND public.gridex_normalize_metering_point_id(o.original_object->>'point') = ref)
      OR EXISTS (
        SELECT FROM public.website_customer_applications a
        WHERE a.company_id = p_company_id AND public.gridex_website_application_work_state(a.status) NOT IN ('completed','closed','failed')
          AND EXISTS (SELECT FROM unnest(ARRAY[a.payload#>>'{site,facility_id}',a.payload#>>'{metering_point,site_facility_id}',
            a.payload#>>'{metering_point,anlage_id}',a.payload#>>'{metering_point,metering_point_id}',
            a.payload#>>'{metering_point,meter_point_id}',a.payload#>>'{metering_point,ediel_metering_point_id}']) v
            WHERE public.gridex_normalize_metering_point_id(v) = ref))
      OR EXISTS (
        SELECT FROM public.external_contract_intakes e WHERE e.company_id = p_company_id
          AND e.status IN ('received','processing','partially_created','needs_review')
          AND (public.gridex_normalize_metering_point_id(e.facility_id) = ref OR public.gridex_normalize_metering_point_id(e.meter_point_id) = ref))
      AS known
    FROM refs WHERE ref IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('lineIndex',line_index, 'result',CASE WHEN known THEN 'known' ELSE 'unknown' END) ORDER BY line_index), '[]'::jsonb)
  INTO matches FROM checked;
  RETURN jsonb_build_object('companyId',p_company_id, 'messageId',source.id, 'environment',source.environment,
    'payloadHash',digest, 'lines',matches);
END $$;
REVOKE ALL ON FUNCTION public.ediel_match_production_reference_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_match_production_reference_v1(uuid,uuid) TO service_role;

-- An unknown 319 has no qualified customer. Keep all existing constraints
-- for other tasks. This task must coexist with accepted siblings' receipt.
DO $guard$
DECLARE prior text;
BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
    WHERE conrelid='public.customer_operation_tasks'::regclass AND conname='customer_operation_tasks_customer_id_state_check';
  ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check;
  EXECUTE format($sql$ALTER TABLE public.customer_operation_tasks ADD CONSTRAINT customer_operation_tasks_customer_id_state_check
    CHECK ((%s) OR (company_id IS NOT NULL AND task_type='ediel_production_reference'
      AND (metadata->>'source') IS NOT DISTINCT FROM 'ediel_production_reference'
      AND (metadata->>'edielMessageId') IS NOT NULL AND (metadata->>'assessmentId') IS NOT NULL)) NOT VALID$sql$, prior);
  ALTER TABLE public.customer_operation_tasks VALIDATE CONSTRAINT customer_operation_tasks_customer_id_state_check;
END $guard$;
CREATE UNIQUE INDEX ediel_production_reference_task_once ON public.customer_operation_tasks(company_id,(metadata->>'edielMessageId'))
  WHERE task_type='ediel_production_reference';

-- Only a committed assessment may create this task. Never repeat the register
-- lookup, change a person's edits, or require a positive reception receipt.
CREATE FUNCTION public.ediel_ensure_production_reference_task_v1(p_company_id uuid, p_message_id uuid, p_environment text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  source public.ediel_messages%ROWTYPE;
  received timestamptz;
  assessment jsonb;
  details text;
  task uuid;
BEGIN
  SELECT * INTO source FROM public.ediel_messages WHERE company_id=p_company_id AND id=p_message_id
    AND environment=p_environment AND direction='inbound' AND message_family='PRODAT' AND message_code='Z04' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'production_reference_source_not_owned' USING ERRCODE = '42501'; END IF;
  SELECT id INTO task FROM public.customer_operation_tasks WHERE company_id=p_company_id AND task_type='ediel_production_reference'
    AND metadata->>'edielMessageId'=p_message_id::text;
  IF FOUND THEN RETURN task; END IF;
  IF NOT EXISTS (SELECT FROM gridex_received_sources.prodat_application_facets f
    WHERE f.company_id=p_company_id AND f.source_message_id=p_message_id AND f.environment=p_environment AND
      f.application_facts_text::jsonb @> '{"objects":[{"reasonCodes":["PRODAT_CONSUMPTION_REFERENCE_UNKNOWN"]}]}')
    THEN RETURN NULL; END IF;
  assessment := gridex_received_sources.require_prodat_application_objects_v1(p_company_id,p_message_id);
  SELECT r.received_at INTO STRICT received FROM gridex_ediel_inbound_receptions.receptions r
    WHERE r.company_id=p_company_id AND r.source_message_id=p_message_id AND r.environment=p_environment
      AND r.classification='first_reception' AND r.canonical_payload_hash=assessment->>'sourcePayloadHash';
  WITH unknowns AS (
    SELECT n, obj->>'gridArea' AS area, gridex_received_sources.permission_time_v1(obj->>'start') AS starts
    FROM jsonb_array_elements(gridex_received_sources.supply_wire_v1(source.raw_payload)->'objects') WITH ORDINALITY AS lines(obj,n)
    JOIN jsonb_array_elements(assessment->'objects') o ON (o#>>'{registers,0,lineIndex}')::int=n-1
    WHERE obj->>'reason'='Z70' AND o->>'applicationDecision'='rejected'
      AND o->'reasonCodes' ? 'PRODAT_CONSUMPTION_REFERENCE_UNKNOWN'
    ORDER BY n LIMIT 6
  )
  SELECT string_agg(CASE WHEN pos>5 THEN 'Se även övriga avvisade rader i meddelandet.'
    ELSE format('Rad %s, nätområde %s, startdag %s.', n, CASE WHEN area ~ '^[A-Z0-9]{3}$' THEN area ELSE 'okänt' END,
      coalesce(to_char(starts AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD'),'okänd')) END, E'\n' ORDER BY n)
    INTO details FROM (SELECT *, row_number() OVER (ORDER BY n) pos FROM unknowns) u;
  IF details IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.customer_operation_tasks(company_id,task_type,status,priority,title,description,due_at,metadata)
    VALUES(p_company_id,'ediel_production_reference','open','critical','Kontakta nätföretaget i dag om Z04D',
      E'Be nätföretaget kontrollera vilken förbrukningsanläggning som avses i fält 319.\n'||details,
      (((received AT TIME ZONE 'Europe/Stockholm')::date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm') - interval '1 millisecond',
      jsonb_build_object('source','ediel_production_reference','edielMessageId',p_message_id,'assessmentId',assessment->>'assessmentId'))
    RETURNING id INTO task;
  RETURN task;
END $$;
REVOKE ALL ON FUNCTION public.ediel_ensure_production_reference_task_v1(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_ensure_production_reference_task_v1(uuid,uuid,text) TO service_role;
COMMIT;
