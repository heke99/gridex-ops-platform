-- PM.13, NY.24, NY.62. Field 319 is looked up once, for the first decision.
-- Every later assessment of the same original reads what was decided then.
-- A missing 319 (41) reaches a person in the same task as an unknown one (42).
BEGIN;
SET LOCAL check_function_bodies = on;

-- Refused Z04D lines whose own 319 is unknown, missing or malformed.
CREATE FUNCTION gridex_received_sources.production_reference_faults_v1(p_raw text, p_objects jsonb)
RETURNS TABLE(line_no bigint, area text, starts text, fault text) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT n, obj->>'gridArea', obj->>'start',
    CASE WHEN o->'reasonCodes' ? 'PRODAT_CONSUMPTION_REFERENCE_UNKNOWN' THEN 'unknown'
      WHEN obj->>'consumptionPoint' IS NULL THEN 'missing' ELSE 'malformed' END
  FROM jsonb_array_elements(gridex_received_sources.supply_wire_v1(p_raw)->'objects') WITH ORDINALITY AS lines(obj,n)
  JOIN jsonb_array_elements(p_objects) o ON (o#>>'{registers,0,lineIndex}')::int = n-1
  WHERE obj->>'reason' = 'Z70' AND o->>'applicationDecision' <> 'accepted'
    AND (o->'reasonCodes' ? 'PRODAT_CONSUMPTION_REFERENCE_UNKNOWN'
      OR (length(btrim(obj->>'consumptionPoint')) BETWEEN 1 AND 25) IS NOT TRUE)
$$;
REVOKE ALL ON FUNCTION gridex_received_sources.production_reference_faults_v1(text,jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- What was decided for each line of this exact original. `decision` is null when
-- no application decision was ever saved; `answered` then tells whether an
-- APERAK exists anyway. This never reads the register of facilities.
CREATE FUNCTION public.ediel_read_production_reference_decision_v1(p_company_id uuid, p_message_id uuid, p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  source public.ediel_messages%ROWTYPE;
  saved gridex_received_sources.prodat_application_facets%ROWTYPE;
  decision jsonb;
BEGIN
  SELECT m.* INTO source FROM public.ediel_messages m
  WHERE m.company_id = p_company_id AND m.id = p_message_id AND m.environment = p_environment AND m.direction = 'inbound'
    AND m.message_standard = 'edifact' AND m.message_family = 'PRODAT' AND m.message_code = 'Z04';
  IF NOT FOUND THEN RAISE EXCEPTION 'production_reference_source_not_owned' USING ERRCODE = '42501'; END IF;
  SELECT f.* INTO saved FROM gridex_received_sources.prodat_application_facets f
    JOIN gridex_received_sources.validation_assessments a ON a.id = f.assessment_id AND a.company_id = f.company_id
      AND a.source_message_id = f.source_message_id AND a.environment = f.environment AND a.source_payload_hash = f.source_payload_hash
    WHERE f.company_id = p_company_id AND f.source_message_id = p_message_id AND f.environment = p_environment
    ORDER BY a.assessed_at DESC, a.id DESC LIMIT 1;
  IF FOUND THEN
    SELECT jsonb_build_object('payloadHash', saved.source_payload_hash, 'lines', coalesce(jsonb_agg(jsonb_build_object(
        'lineIndex', (o#>>'{registers,0,lineIndex}')::int,
        'result', CASE WHEN o->'reasonCodes' ? 'PRODAT_CONSUMPTION_REFERENCE_UNKNOWN' THEN 'unknown' ELSE 'known' END)
        ORDER BY (o#>>'{registers,0,lineIndex}')::int), '[]'::jsonb))
      INTO decision FROM jsonb_array_elements(saved.application_facts_text::jsonb->'objects') o;
  END IF;
  RETURN jsonb_build_object('companyId', p_company_id, 'messageId', source.id, 'environment', source.environment,
    'payloadHash', encode(sha256(convert_to(source.raw_payload,'UTF8')), 'hex'), 'decision', decision,
    'answered', EXISTS (SELECT FROM public.ediel_messages r WHERE r.company_id = p_company_id AND r.related_message_id = p_message_id
      AND r.environment = p_environment AND r.direction = 'outbound' AND r.message_family = 'APERAK'));
END $$;
REVOKE ALL ON FUNCTION public.ediel_read_production_reference_decision_v1(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_read_production_reference_decision_v1(uuid,uuid,text) TO service_role;

-- Same owner, deadline and single task as before. Now also when 319 is missing.
CREATE OR REPLACE FUNCTION public.ediel_ensure_production_reference_task_v1(p_company_id uuid, p_message_id uuid, p_environment text)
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
  IF NOT EXISTS (SELECT FROM gridex_received_sources.prodat_application_facets f,
      LATERAL gridex_received_sources.production_reference_faults_v1(source.raw_payload, f.application_facts_text::jsonb->'objects')
    WHERE f.company_id=p_company_id AND f.source_message_id=p_message_id AND f.environment=p_environment)
    THEN RETURN NULL; END IF;
  assessment := gridex_received_sources.require_prodat_application_objects_v1(p_company_id,p_message_id);
  SELECT r.received_at INTO STRICT received FROM gridex_ediel_inbound_receptions.receptions r
    WHERE r.company_id=p_company_id AND r.source_message_id=p_message_id AND r.environment=p_environment
      AND r.classification='first_reception' AND r.canonical_payload_hash=assessment->>'sourcePayloadHash';
  SELECT string_agg(CASE WHEN pos>5 THEN 'Se även övriga avvisade rader i meddelandet.'
    ELSE format('Rad %s, nätområde %s, startdag %s. %s', line_no, CASE WHEN area ~ '^[A-Z0-9]{3}$' THEN area ELSE 'okänt' END,
      coalesce(to_char(gridex_received_sources.permission_time_v1(starts) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD'),'okänd'),
      CASE fault WHEN 'unknown' THEN 'Anläggningen finns inte hos bolaget.' WHEN 'missing' THEN 'Fältet saknas.' ELSE 'Fältet är ogiltigt.' END) END, E'\n' ORDER BY line_no)
    INTO details FROM (SELECT *, row_number() OVER (ORDER BY line_no) pos
      FROM gridex_received_sources.production_reference_faults_v1(source.raw_payload, assessment->'objects')) faults WHERE pos<=6;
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
