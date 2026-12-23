-- Mottagen Z04A och Z04D (NY.19, NY.35, NY.51, NY.60, SV.08): ett eget kvitto per anläggning på att
-- anmälan är mottagen. Kvittot ger rätt till ett positivt APERAK och en uppgift till en handläggare
-- samma dag. Det ger ingen rätt att verkställa: leveransperiod, avtal, faktura och kundutskick kräver
-- fortfarande sitt underlag i ediel_apply_supply_source_v1.
-- Leveransens startdatum (fält 210) avgör vilken regel som gäller, inte mottagningsdagen. Ligger
-- meddelandets datum (fält 205) på andra sidan regelskiftet i juli 2027 väljer en handläggare regel.
-- Framåtmigrering, omkörbar.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Tiderna i PRODAT är svensk normaltid hela året. Dagen är den svenska kalenderdagen.
CREATE OR REPLACE FUNCTION gridex_received_sources.supply_reception_period_v1(p_reason text, p_document timestamptz, p_start timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_reason = 'Z70' THEN 'mandatory_purchase'
    WHEN p_reason IS DISTINCT FROM 'Z26' THEN NULL
    WHEN p_document IS NULL OR p_start IS NULL THEN 'undetermined'
    WHEN ((p_document AT TIME ZONE 'Europe/Stockholm')::date < DATE '2027-07-01')
      IS DISTINCT FROM ((p_start AT TIME ZONE 'Europe/Stockholm')::date < DATE '2027-07-01') THEN 'crosses_2027_07_01'
    WHEN (p_start AT TIME ZONE 'Europe/Stockholm')::date >= DATE '2027-07-01' THEN 'last_resort'
    WHEN (p_start AT TIME ZONE 'Europe/Stockholm')::date >= DATE '2027-01-01' THEN 'transition'
    ELSE 'before_2027' END
$$;

-- Anläggningarna i ett mottaget Z04A eller Z04D, lästa ur originalet. first_line är radens läge i filen.
CREATE OR REPLACE FUNCTION gridex_received_sources.supply_reception_objects_v1(p_raw text)
RETURNS TABLE(first_line integer, reason text, document_at timestamptz, start_at timestamptz, period text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  WITH tokens AS (
    SELECT (x ->> 'index')::integer AS position, x ->> 'tag' AS tag, x -> 'elements' AS e
    FROM jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(p_raw)) x
  ), placed AS (
    SELECT position, tag, e, max(position) FILTER (WHERE tag = 'LIN') OVER w AS line,
      lag(tag) OVER w = 'CCI' AND lag(e) OVER w #>> '{2,0}' = 'Z13' AS follows_reason
    FROM tokens WINDOW w AS (ORDER BY position)
  ), document AS (
    SELECT min(gridex_received_sources.permission_time_v1(e #>> '{1,1}')) AS at FROM placed
    WHERE line IS NULL AND tag = 'DTM' AND e #>> '{1,0}' = '137' AND e #>> '{1,2}' = '203'
  ), objects AS (
    SELECT line, min(e #>> '{1,0}') FILTER (WHERE tag = 'CAV' AND follows_reason) AS own_reason,
      min(gridex_received_sources.permission_time_v1(e #>> '{1,1}')) FILTER (WHERE tag = 'DTM' AND e #>> '{1,0}' = '92' AND e #>> '{1,2}' = '203') AS own_start
    FROM placed WHERE line IS NOT NULL GROUP BY line
  )
  SELECT o.line, o.own_reason, d.at, o.own_start, gridex_received_sources.supply_reception_period_v1(o.own_reason, d.at, o.own_start)
  FROM objects o CROSS JOIN document d WHERE o.own_reason IN ('Z26', 'Z70') ORDER BY o.line
$$;

CREATE TABLE IF NOT EXISTS gridex_received_sources.supply_reception_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_message_id uuid NOT NULL REFERENCES public.ediel_messages(id),
  company_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  payload_hash text NOT NULL,
  canonical_assessment_id uuid NOT NULL REFERENCES gridex_received_sources.validation_assessments(id),
  first_line_index integer NOT NULL CHECK (first_line_index >= 0),
  object_scope jsonb NOT NULL,
  reception_text text NOT NULL,
  reception_hash text NOT NULL CHECK (reception_hash = encode(sha256(convert_to(reception_text, 'UTF8')), 'hex')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_message_id, first_line_index)
);
ALTER TABLE gridex_received_sources.supply_reception_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_received_sources.supply_reception_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_received_sources.supply_reception_receipts FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER immutable_rows BEFORE UPDATE OR DELETE ON gridex_received_sources.supply_reception_receipts
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();
CREATE OR REPLACE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_received_sources.supply_reception_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();

-- Kvitton från en avslutad transaktion, i samma form som leveransens effektkvitton.
CREATE OR REPLACE FUNCTION gridex_received_sources.committed_supply_receptions_v1(p_company_id uuid, p_message_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  m public.ediel_messages%rowtype;
  r gridex_received_sources.supply_reception_receipts%rowtype;
  v_result jsonb := '[]';
BEGIN
  SELECT * INTO m FROM public.ediel_messages WHERE id = p_message_id AND company_id = p_company_id FOR SHARE;
  IF m.id IS NULL OR m.direction IS DISTINCT FROM 'inbound' OR m.message_family IS DISTINCT FROM 'PRODAT' OR m.message_code IS DISTINCT FROM 'Z04' THEN
    RETURN v_result;
  END IF;
  FOR r IN SELECT stored.* FROM gridex_received_sources.supply_reception_receipts stored
    WHERE stored.source_message_id = m.id AND stored.company_id = p_company_id
      AND stored.xmin::text::numeric <> mod(pg_current_xact_id()::text::numeric, 4294967296) ORDER BY stored.first_line_index LOOP
    IF r.environment IS DISTINCT FROM m.environment OR r.payload_hash IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload, 'UTF8')), 'hex')
      OR r.reception_text::jsonb -> 'object' IS DISTINCT FROM r.object_scope
      OR r.first_line_index IS DISTINCT FROM (r.object_scope #>> '{registers,0,segmentIndex}')::integer THEN
      RAISE EXCEPTION 'supply_reception_source_changed';
    END IF;
    v_result := v_result || jsonb_build_array(jsonb_build_object('receiptId', r.id, 'canonicalAssessmentId', r.canonical_assessment_id,
      'sourcePayloadHash', r.payload_hash, 'objectScope', r.object_scope, 'appliedAt', r.recorded_at,
      'effectKind', 'supply_reception', 'effectFactsHash', r.reception_hash));
  END LOOP;
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION gridex_received_sources.supply_reception_period_v1(text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_received_sources.supply_reception_objects_v1(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_received_sources.committed_supply_receptions_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Fel eller saknat anläggnings-id (fält 209) i ett Z04A eller Z04D. Avvisningen har redan prövats av servern men
-- kunde inte bokföras, så meddelandet blev varken besvarat eller avslutat. Den får bokföras när raden i originalet
-- bär exakt den uppgift som avvisas. Övriga meddelanden prövas som förut.
CREATE OR REPLACE FUNCTION gridex_received_sources.rejected_supply_notice_identity_scope_v1(p_raw text, p_object jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  WITH tokens AS (
    SELECT (x ->> 'index')::integer AS position, x ->> 'tag' AS tag, x -> 'elements' AS e
    FROM jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(p_raw)) x
  )
  SELECT p_object ->> 'disposition' = 'rejected' AND p_object -> 'messageIndex' = '0'::jsonb
    AND (SELECT count(*) FROM tokens WHERE tag = 'UNH') = 1
    AND EXISTS (SELECT FROM tokens WHERE tag = 'UNH' AND e #>> '{1,0}' = p_object ->> 'messageReference')
    AND EXISTS (SELECT FROM tokens WHERE tag = 'BGM' AND e #>> '{1,0}' = 'Z04')
    AND EXISTS (SELECT FROM tokens line JOIN gridex_received_sources.supply_reception_objects_v1(p_raw) own ON own.first_line = line.position
      WHERE line.tag = 'LIN' AND to_jsonb(line.position) = p_object #> '{registers,0,segmentIndex}'
        AND coalesce(btrim(line.e #>> '{3,0}'), '') = coalesce(p_object ->> 'objectId', '')
        AND coalesce(btrim(line.e #>> '{3,3}'), '') = coalesce(p_object ->> 'identityAgency', ''))
$$;
REVOKE ALL ON FUNCTION gridex_received_sources.rejected_supply_notice_identity_scope_v1(text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION gridex_received_sources.rejected_identity_scope_v1(raw text, object_scope jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE tokens jsonb; own jsonb; lin jsonb; cci jsonb; cav jsonb; refs jsonb;
 message_end integer; next_index integer; parent_index integer; party_index integer;
 ordinal integer:=0; reason text; message_reason text; own_li text; selected_li text;
 line_refs text[]:=ARRAY[]::text[]; selected boolean:=false;
BEGIN
 IF gridex_received_sources.rejected_supply_notice_identity_scope_v1(raw, object_scope) THEN RETURN true; END IF;
 IF raw IS NULL OR jsonb_typeof(object_scope) IS DISTINCT FROM 'object'
  OR object_scope->>'disposition' IS DISTINCT FROM 'rejected'
  OR object_scope->'objectId' IS DISTINCT FROM 'null'::jsonb
  OR object_scope->'messageIndex' IS DISTINCT FROM '0'::jsonb
  OR jsonb_typeof(object_scope->'registers') IS DISTINCT FROM 'array'
  OR jsonb_array_length(object_scope->'registers') IS DISTINCT FROM 1
  OR object_scope#>'{registers,0,registerIndex}' IS DISTINCT FROM 'null'::jsonb
  OR object_scope#>'{registers,0,registerPosition}' IS DISTINCT FROM '1'::jsonb THEN RETURN false; END IF;
 tokens:=gridex_received_sources.closure_wire_tokens_v2(raw);
 IF tokens IS NULL
  OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH')<>1
  OR (SELECT t#>>'{elements,2,0}' FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH') IS DISTINCT FROM 'PRODAT'
  OR (SELECT t#>>'{elements,1,0}' FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH') IS DISTINCT FROM object_scope->>'messageReference'
  OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM')<>1
  OR (SELECT t#>>'{elements,1,0}' FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM') IS DISTINCT FROM 'Z05'
  OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13')
   <>(SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN')
  OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNT')<>1 THEN RETURN false; END IF;
 SELECT (t->>'index')::integer INTO message_end FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNT';
 IF (SELECT (t->>'index')::integer FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH')
   >=(SELECT (t->>'index')::integer FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM')
  OR (SELECT (t->>'index')::integer FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM')
   >=(SELECT min((t->>'index')::integer) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN') THEN RETURN false; END IF;
 FOR lin IN SELECT t FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN' ORDER BY (t->>'index')::integer LOOP
  ordinal:=ordinal+1;
  IF (lin->>'index')::integer>=message_end OR jsonb_array_length(lin->'elements')>4
   OR jsonb_array_length(lin#>'{elements,1}') IS DISTINCT FROM 1
   OR (lin#>>'{elements,1,0}' ~ '^[0-9]{1,6}$') IS NOT TRUE
   OR (lin#>>'{elements,1,0}')::integer<>ordinal THEN RETURN false; END IF;
  SELECT coalesce(min((t->>'index')::integer),message_end) INTO next_index
   FROM jsonb_array_elements(tokens)t WHERE t->>'tag' IN('LIN','UNT','UNZ') AND (t->>'index')::integer>(lin->>'index')::integer;
  SELECT jsonb_agg(t ORDER BY (t->>'index')::integer) INTO own FROM jsonb_array_elements(tokens)t
   WHERE (t->>'index')::integer>=(lin->>'index')::integer AND (t->>'index')::integer<next_index;
  SELECT min((t->>'index')::integer) INTO parent_index FROM jsonb_array_elements(own)t WHERE t->>'tag' IN('RFF','NAD');
  IF (SELECT count(*) FROM jsonb_array_elements(own)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13')<>1 THEN RETURN false; END IF;
  SELECT t INTO cci FROM jsonb_array_elements(own)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13';
  SELECT t INTO cav FROM jsonb_array_elements(own)t WHERE t->>'tag'='CAV' AND (t->>'index')::integer=(cci->>'index')::integer+1;
  IF cav IS NULL OR (parent_index IS NOT NULL AND (cci->>'index')::integer>=parent_index)
   OR jsonb_array_length(cci->'elements')<>3 OR jsonb_array_length(cci#>'{elements,2}')<>1
   OR EXISTS(SELECT FROM jsonb_array_elements(cci#>'{elements,1}')v WHERE v#>>'{}'<>'')
   OR jsonb_array_length(cav->'elements')<>2 OR jsonb_array_length(cav#>'{elements,1}')<>1
   OR EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE t->>'tag'='CAV' AND (t->>'index')::integer=(cav->>'index')::integer+1)
   OR coalesce(cav#>>'{elements,1,0}','') NOT IN('Z25','Z22') THEN RETURN false; END IF;
  reason:=cav#>>'{elements,1,0}';
  IF message_reason IS NOT NULL AND reason<>message_reason THEN RETURN false; END IF;
  message_reason:=reason;
  SELECT min((t->>'index')::integer) INTO party_index FROM jsonb_array_elements(own)t WHERE t->>'tag'='NAD';
  SELECT jsonb_agg(t) INTO refs FROM jsonb_array_elements(own)t WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}'='LI'
   AND (party_index IS NULL OR (t->>'index')::integer<party_index);
  own_li:=NULL;
  IF jsonb_array_length(refs)=1 AND jsonb_array_length(refs#>'{0,elements,1}')=2
   AND char_length(refs#>>'{0,elements,1,1}') BETWEEN 1 AND 128
   AND refs#>>'{0,elements,1,1}'=btrim(refs#>>'{0,elements,1,1}')
   AND refs#>>'{0,elements,1,1}' !~ '[[:cntrl:]]' THEN own_li:=refs#>>'{0,elements,1,1}'; END IF;
  line_refs:=array_append(line_refs,own_li);
  IF lin->'index'=object_scope#>'{registers,0,segmentIndex}' THEN
   IF nullif(lin#>>'{elements,3,0}','') IS NOT NULL
    OR to_jsonb(nullif(lin#>>'{elements,3,3}','')) IS DISTINCT FROM nullif(object_scope->'identityAgency','null'::jsonb)
    OR object_scope#>'{registers,0,lineIndex}' IS DISTINCT FROM to_jsonb(ordinal-1)
    OR object_scope#>>'{registers,0,lineNumber}' IS DISTINCT FROM lin#>>'{elements,1,0}'
    OR own_li IS NULL THEN RETURN false; END IF;
   selected:=true; selected_li:=own_li;
  END IF;
 END LOOP;
 RETURN selected AND selected_li IS NOT NULL AND (SELECT count(*) FROM unnest(line_refs)r WHERE r=selected_li)=1;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $_$;

-- En uppgift utan kund är sann bara när den bär meddelandet den gäller. Villkoret byggs på det som
-- redan gäller, så att övriga uppgiftsslag är oförändrade.
DO $check$
DECLARE
  v_existing text;
BEGIN
  SELECT pg_get_expr(c.conbin, c.conrelid) INTO STRICT v_existing FROM pg_constraint c
    WHERE c.conrelid = 'public.customer_operation_tasks'::regclass AND c.conname = 'customer_operation_tasks_customer_id_state_check';
  IF position('ediel_supply_reception' IN v_existing) = 0 THEN
    ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check;
    EXECUTE format($sql$ALTER TABLE public.customer_operation_tasks ADD CONSTRAINT customer_operation_tasks_customer_id_state_check CHECK (%s
      OR (company_id IS NOT NULL AND task_type = 'ediel_supply_reception'
        AND (metadata ->> 'createdBy') IS NOT DISTINCT FROM 'ediel_supply_reception'
        AND (metadata ->> 'lastResortMessageId') IS NOT NULL
        AND (metadata ->> 'lastResortTaskKey') IS NOT DISTINCT FROM ('notice:' || (metadata ->> 'lastResortMessageId')))) NOT VALID$sql$, v_existing);
    ALTER TABLE public.customer_operation_tasks VALIDATE CONSTRAINT customer_operation_tasks_customer_id_state_check;
  END IF;
END
$check$;

-- Registrerar mottagningen: kvitto per godtagen anläggning och en uppgift per meddelande. Omkörning ger
-- samma kvitton och samma uppgift. Uppgiften bär samma nyckel som anmälan om sistahandsleverans, så att
-- den stängs när ärendet registreras.
CREATE OR REPLACE FUNCTION public.ediel_record_supply_reception_v1(
  p_company_id uuid, p_message_id uuid, p_title text, p_description text, p_due_at timestamptz, p_urgent boolean, p_refresh boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  m public.ediel_messages%rowtype;
  v_task public.customer_operation_tasks%rowtype;
  v_received timestamptz;
  v_hash text;
  v_periods text[];
  v_application jsonb;
  v_scope jsonb;
  v_own record;
  v_text text;
  v_lines jsonb := '[]';
  v_type text;
  v_status text;
  v_priority text;
  v_written jsonb;
BEGIN
  SELECT * INTO m FROM public.ediel_messages WHERE id = p_message_id AND company_id = p_company_id
    AND direction = 'inbound' AND message_family = 'PRODAT' AND message_code = 'Z04' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'supply_reception_message_not_in_company' USING ERRCODE = '42501'; END IF;
  SELECT array_agg(DISTINCT o.period ORDER BY o.period) INTO v_periods FROM gridex_received_sources.supply_reception_objects_v1(m.raw_payload) o;
  -- Ett original som är större än tolken här klarar ger inga anläggningar och inget kvitto, men ändå en uppgift.
  IF v_periods IS NULL AND gridex_received_sources.closure_wire_tokens_v2(m.raw_payload) IS NULL AND m.raw_payload ~ 'Z26|Z70' THEN v_periods := ARRAY[]::text[]; END IF;
  IF v_periods IS NULL THEN RAISE EXCEPTION 'supply_reception_subtype_required' USING ERRCODE = '22023'; END IF;
  v_received := coalesce(m.message_received_at, m.created_at);
  -- Servern räknar ut tiden. Här prövas att den ligger på mottagningsdagen eller inom svarstiden.
  IF nullif(btrim(p_title), '') IS NULL OR length(p_title) > 200 OR nullif(btrim(p_description), '') IS NULL OR length(p_description) > 2000
    OR p_due_at IS NULL OR p_due_at < v_received OR p_urgent IS NULL OR p_refresh IS NULL
    OR (p_due_at AT TIME ZONE 'Europe/Stockholm')::date > ((v_received + interval '30 minutes') AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'supply_reception_task_invalid' USING ERRCODE = '22023';
  END IF;

  v_hash := encode(sha256(convert_to(m.raw_payload, 'UTF8')), 'hex');
  BEGIN
    v_application := gridex_received_sources.require_prodat_application_objects_v1(p_company_id, m.id);
  EXCEPTION WHEN raise_exception THEN v_application := NULL; -- Ingen fastställd prövning: uppgift men inget kvitto.
  END;
  IF v_application ->> 'headerDecision' = 'accepted' AND v_application ->> 'sourcePayloadHash' = v_hash THEN
    FOR v_scope IN SELECT o - 'applicationDecision' - 'reasonCodes' FROM jsonb_array_elements(v_application -> 'objects') o
      WHERE o ->> 'applicationDecision' = 'accepted' LOOP
      SELECT o.* INTO v_own FROM gridex_received_sources.supply_reception_objects_v1(m.raw_payload) o
        WHERE o.first_line = (v_scope #>> '{registers,0,segmentIndex}')::integer;
      CONTINUE WHEN NOT FOUND;
      v_text := jsonb_build_object('owner', 'inbound-supply-reception-v1', 'companyId', p_company_id, 'environment', m.environment,
        'sourceMessageId', m.id, 'sourcePayloadHash', v_hash, 'object', v_scope, 'reason', v_own.reason,
        'documentAt', v_own.document_at, 'startAt', v_own.start_at, 'period', v_own.period)::text;
      INSERT INTO gridex_received_sources.supply_reception_receipts (source_message_id, company_id, environment, payload_hash,
        canonical_assessment_id, first_line_index, object_scope, reception_text, reception_hash)
      VALUES (m.id, p_company_id, m.environment, v_hash, (v_application ->> 'assessmentId')::uuid, v_own.first_line, v_scope,
        v_text, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'))
      ON CONFLICT (source_message_id, first_line_index) DO NOTHING;
      v_lines := v_lines || to_jsonb(v_own.first_line);
    END LOOP;
  END IF;

  v_type := CASE WHEN v_periods = ARRAY['last_resort'] THEN 'last_resort_notice' ELSE 'ediel_supply_reception' END;
  v_priority := CASE WHEN v_type = 'last_resort_notice' OR p_urgent THEN 'critical' ELSE 'high' END;
  SELECT * INTO v_task FROM public.customer_operation_tasks t
    WHERE t.company_id = p_company_id AND t.metadata ->> 'lastResortTaskKey' = 'notice:' || m.id;
  IF EXISTS (SELECT FROM public.customer_cases c WHERE c.company_id = p_company_id
    AND c.source_ediel_message_id = m.id AND c.source_business_process = 'last_resort_supply') THEN
    v_status := 'registered'; -- Ärendet har tagit över uppgiften.
    v_task := NULL;
  ELSIF v_task.id IS NOT NULL THEN
    v_status := 'existing';
    -- Läget kan ha ändrats sedan första mottagningen. Bara det som systemet själv skrev får bytas: det en
    -- handläggare har ändrat står kvar. En stängd uppgift öppnas inte igen.
    v_written := v_task.metadata -> 'receptionWritten';
    IF p_refresh AND v_written IS NOT NULL THEN
      UPDATE public.customer_operation_tasks t SET
        title = CASE WHEN t.title = v_written ->> 'title' THEN p_title ELSE t.title END,
        description = CASE WHEN t.description = v_written ->> 'description' THEN p_description ELSE t.description END,
        priority = CASE WHEN t.priority = v_written ->> 'priority' THEN v_priority ELSE t.priority END,
        due_at = CASE WHEN t.due_at = (v_written ->> 'dueAt')::timestamptz THEN p_due_at ELSE t.due_at END,
        metadata = t.metadata || jsonb_build_object('receptionWritten',
          jsonb_build_object('title', p_title, 'description', p_description, 'priority', v_priority, 'dueAt', p_due_at)),
        updated_at = now()
      WHERE t.id = v_task.id AND t.status IN ('open', 'in_progress', 'blocked')
        AND v_written IS DISTINCT FROM jsonb_build_object('title', p_title, 'description', p_description, 'priority', v_priority, 'dueAt', p_due_at);
    END IF;
  ELSE
    v_status := 'created';
    INSERT INTO public.customer_operation_tasks (company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, due_at, metadata)
    VALUES (p_company_id, m.customer_id, m.site_id, m.metering_point_id, v_type, 'open',
      v_priority, p_title, p_description, p_due_at,
      jsonb_build_object('createdBy', CASE v_type WHEN 'last_resort_notice' THEN 'last_resort_supply' ELSE v_type END,
        'lastResortTaskKey', 'notice:' || m.id, 'lastResortMessageId', m.id, 'receptionPeriods', to_jsonb(v_periods), 'receptionWritten',
        jsonb_build_object('title', p_title, 'description', p_description, 'priority', v_priority, 'dueAt', p_due_at)))
    RETURNING * INTO v_task;
  END IF;
  RETURN jsonb_build_object('version', 1, 'messageId', m.id, 'companyId', p_company_id, 'periods', to_jsonb(v_periods),
    'receivedLines', v_lines, 'taskId', v_task.id, 'taskStatus', v_status);
END
$$;
REVOKE ALL ON FUNCTION public.ediel_record_supply_reception_v1(uuid, uuid, text, text, timestamptz, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_record_supply_reception_v1(uuid, uuid, text, text, timestamptz, boolean, boolean) TO service_role;

-- Anmälan om sistahandsleverans: startdatumet avgör, inte mottagningsdagen (SV.08, NY.51). Servern använder
-- ediel_record_supply_reception_v1; funktionen finns kvar för den serverversion som körs under driftsättningen.
CREATE OR REPLACE FUNCTION public.gridex_last_resort_notice_task_v1(p_company_id uuid, p_message_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_message public.ediel_messages%rowtype;
  v_id uuid;
BEGIN
  SELECT * INTO v_message FROM public.ediel_messages m WHERE m.id = p_message_id AND m.company_id = p_company_id
    AND m.direction = 'inbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z04';
  IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_message_not_in_company' USING ERRCODE = '42501'; END IF;
  IF (coalesce((SELECT min(o.start_at) FROM gridex_received_sources.supply_reception_objects_v1(v_message.raw_payload) o),
    v_message.message_received_at, v_message.created_at) AT TIME ZONE 'Europe/Stockholm')::date < DATE '2027-07-01' THEN
    RETURN 'not_applicable';
  END IF;
  IF EXISTS (SELECT FROM public.customer_cases c WHERE c.company_id = p_company_id
    AND c.source_ediel_message_id = p_message_id AND c.source_business_process = 'last_resort_supply') THEN
    RETURN 'registered';
  END IF;
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, metadata)
  VALUES (p_company_id, v_message.customer_id, v_message.site_id, v_message.metering_point_id, 'last_resort_notice', 'open', 'critical',
    'Registrera anmälan om sistahandsleverans',
    'Nätet har skickat ett Z04A. Kontrollera anmälan och registrera ett ärende så snart som möjligt. Övertagandet och informationen till kunden följs i ärendet.',
    jsonb_build_object('createdBy', 'last_resort_supply', 'lastResortTaskKey', 'notice:' || p_message_id, 'lastResortMessageId', p_message_id))
  ON CONFLICT (company_id, ((metadata ->> 'lastResortTaskKey'))) WHERE (metadata ->> 'lastResortTaskKey') IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;
  RETURN CASE WHEN v_id IS NULL THEN 'existing' ELSE 'created' END;
END
$$;

-- Svarsplanen: leveransens effekt går först, annars mottagningens kvitto.
CREATE OR REPLACE FUNCTION gridex_received_sources.prodat_structural_response_v1(c uuid, source_id uuid, requested integer[] DEFAULT NULL::integer[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE m public.ediel_messages%rowtype;effects jsonb;effect jsonb;scope jsonb;initial jsonb;facet jsonb;planned jsonb;
 binding gridex_ediel_ack_guide.source_bindings%rowtype;projection jsonb;positive_text text;owned jsonb:='[]';changed jsonb;
 first_line integer;indices jsonb;expected_kind text;own_count integer;receptions jsonb:='[]';
BEGIN
 SELECT * INTO m FROM public.ediel_messages WHERE id=source_id AND company_id=c FOR SHARE;
 IF m.id IS NULL OR m.direction IS DISTINCT FROM 'inbound' OR m.message_family IS DISTINCT FROM 'PRODAT' THEN RAISE EXCEPTION 'prodat_domain_response_source_required';END IF;
 IF m.message_code='Z06' AND EXISTS(SELECT FROM gridex_requested_changes.confirmed_customer_versions v WHERE v.source_message_id=m.id AND v.company_id=c AND v.environment=m.environment AND v.event_id IS NOT NULL AND v.bilateral_artifact_id IS NULL) THEN RETURN gridex_received_sources.confirmed_death_response_v1(c,source_id,requested);END IF;
 IF m.message_code IN('Z06','Z10') THEN RETURN gridex_received_sources.prodat_response_before_domain_effects_v1(c,source_id,requested);END IF;
 IF m.message_code NOT IN('Z04','Z05','Z14','Z15') THEN RAISE EXCEPTION 'prodat_domain_response_source_required';END IF;
 IF requested IS NOT NULL AND(cardinality(requested) NOT BETWEEN 1 AND 8192 OR EXISTS(SELECT FROM unnest(requested)x WHERE x IS NULL OR x<0)
  OR cardinality(requested)<>(SELECT count(DISTINCT x) FROM unnest(requested)x)) THEN RAISE EXCEPTION 'prodat_domain_response_scope_required';END IF;
 -- These private getters qualify the stored effect's source/hash/full APP and
 -- admitted FUNCTION, its independent business proof, and real committed xmin.
 IF m.message_code IN('Z04','Z05') THEN
  expected_kind:='supply';
  -- A received Z04A/Z04D object has its own committed reception receipt. Its
  -- supply effect, when one is committed, always takes precedence.
  receptions:=gridex_received_sources.committed_supply_receptions_v1(c,source_id);
  IF jsonb_array_length(receptions)=0 THEN effects:=gridex_received_sources.committed_supply_effects_v1(c,source_id,requested);
  ELSE
   effects:=coalesce(gridex_received_sources.committed_supply_effects_v1(c,source_id,NULL),'[]');
   SELECT coalesce(jsonb_agg(own),'[]') INTO effects FROM(
    SELECT e own FROM jsonb_array_elements(effects)e
    UNION ALL SELECT e FROM jsonb_array_elements(receptions)e WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(effects)supplied
     WHERE supplied#>'{objectScope,registers,0,segmentIndex}'=e#>'{objectScope,registers,0,segmentIndex}'))committed
    WHERE requested IS NULL OR(own#>>'{objectScope,registers,0,segmentIndex}')::integer=ANY(requested);
  END IF;
 ELSE
  expected_kind:='metering_permission';effects:=gridex_received_sources.committed_permission_effects_v1(c,source_id,requested);
 END IF;
 -- A legacy source without an authentic own-effect partition has no positive
 -- capability. Its already qualified own negatives remain renderable.
 IF effects IS NULL THEN
  IF requested IS NOT NULL THEN RAISE EXCEPTION 'prodat_domain_response_own_effect_unavailable';END IF;RETURN NULL;
 END IF;
 IF jsonb_typeof(effects) IS DISTINCT FROM 'array' OR jsonb_array_length(effects)>8192 THEN RAISE EXCEPTION 'prodat_domain_response_own_effect_unavailable';END IF;
 IF jsonb_array_length(effects)=0 THEN
  IF requested IS NOT NULL THEN RAISE EXCEPTION 'prodat_domain_response_own_effect_unavailable';END IF;RETURN NULL;
 END IF;
 SELECT * INTO binding FROM gridex_ediel_ack_guide.source_bindings WHERE source_message_id=m.id AND kind='national' FOR SHARE;
 IF binding.source_message_id IS NULL OR binding.company_id IS DISTINCT FROM c OR binding.environment IS DISTINCT FROM m.environment
  OR binding.payload_sha256 IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') THEN RAISE EXCEPTION 'prodat_domain_response_original_guide_unavailable';END IF;
 projection:=gridex_ediel_ack_guide.projection_for_original_v1(binding.source_version);positive_text:=projection#>>'{constraints,common,positiveText}';
 IF positive_text IS NULL OR NOT(projection#>'{constraints,PRODAT,allowedErc}'@>'["100"]'::jsonb) THEN RAISE EXCEPTION 'prodat_domain_response_original_guide_unavailable';END IF;
 FOR effect IN SELECT e FROM jsonb_array_elements(effects)e ORDER BY(e#>>'{objectScope,registers,0,segmentIndex}')::integer LOOP
  IF jsonb_typeof(effect) IS DISTINCT FROM 'object'
   OR(SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(effect)k) IS DISTINCT FROM ARRAY['appliedAt','canonicalAssessmentId','effectFactsHash','effectKind','objectScope','receiptId','sourcePayloadHash']::text[]
   OR(effect->>'effectKind' IS DISTINCT FROM expected_kind AND NOT(m.message_code='Z04' AND effect->>'effectKind' IS NOT DISTINCT FROM 'supply_reception')) OR effect->>'sourcePayloadHash' IS DISTINCT FROM binding.payload_sha256
   OR effect->>'effectFactsHash' IS NULL OR effect->>'effectFactsHash'!~'^[a-f0-9]{64}$' OR effect->>'receiptId' IS NULL OR effect->>'canonicalAssessmentId' IS NULL
   OR effect->>'appliedAt' IS NULL THEN RAISE EXCEPTION 'prodat_domain_response_own_effect_unavailable';END IF;
  PERFORM(effect->>'receiptId')::uuid,(effect->>'canonicalAssessmentId')::uuid;
  IF NOT isfinite((effect->>'appliedAt')::timestamptz) THEN RAISE EXCEPTION 'prodat_domain_response_own_effect_unavailable';END IF;
  scope:=effect->'objectScope';first_line:=(scope#>>'{registers,0,segmentIndex}')::integer;
  SELECT jsonb_agg(r->'segmentIndex' ORDER BY ord) INTO indices FROM jsonb_array_elements(scope->'registers') WITH ORDINALITY v(r,ord);
  initial:=gridex_received_sources.read_prodat_response_assessment_v1(c,m.id,(effect->>'canonicalAssessmentId')::uuid);
  IF facet IS NULL THEN
   -- National APP-positive siblings are not business effects. Keep only their
   -- already qualified negatives; a positive appears below for a real receipt.
   SELECT jsonb_agg(CASE WHEN e->>'outcome'='positive' THEN e||jsonb_build_object('outcome','held') ELSE e END ORDER BY ord)
    INTO changed FROM jsonb_array_elements(initial->'objects') WITH ORDINALITY v(e,ord);
   facet:=jsonb_set(initial,'{objects}',changed);
   SELECT coalesce(jsonb_agg(e ORDER BY ord),'[]') INTO changed FROM jsonb_array_elements(initial->'responses') WITH ORDINALITY v(e,ord) WHERE e->>'ercCode'<>'100';
   facet:=jsonb_set(facet,'{responses}',changed);
  END IF;
  SELECT count(*) INTO own_count FROM jsonb_array_elements(initial->'objects')e WHERE e->'lineIndex'=to_jsonb(first_line);
  SELECT e INTO planned FROM jsonb_array_elements(initial->'objects')e WHERE e->'lineIndex'=to_jsonb(first_line);
  IF own_count<>1 OR first_line IS NULL OR planned->>'outcome'='negative' OR nullif(planned->>'li','') IS NULL
   OR planned->'id' IS DISTINCT FROM scope->'objectId' OR planned->'registerLineIndices' IS DISTINCT FROM indices
   OR NOT EXISTS(SELECT FROM jsonb_array_elements(facet->'objects')e WHERE e-'outcome'=planned-'outcome' AND e->>'outcome'<>'negative')
   OR EXISTS(SELECT FROM jsonb_array_elements(owned)e WHERE e->'lineIndex'=to_jsonb(first_line))
   OR(requested IS NOT NULL AND NOT(first_line=ANY(requested))) THEN RAISE EXCEPTION 'prodat_domain_response_own_plan_unavailable';END IF;
  owned:=owned||jsonb_build_array(jsonb_build_object('lineIndex',first_line,'canonicalAssessmentId',effect->'canonicalAssessmentId',
   'objectAssessmentId',NULL,'effectReceiptId',effect->'receiptId','effectFactsHash',effect->'effectFactsHash','appliedAt',effect->'appliedAt','effectKind',effect->'effectKind'));
  SELECT jsonb_agg(CASE WHEN e->'lineIndex'=to_jsonb(first_line) THEN e||jsonb_build_object('outcome','positive') ELSE e END ORDER BY ord) INTO changed FROM jsonb_array_elements(facet->'objects') WITH ORDINALITY v(e,ord);
  facet:=jsonb_set(facet,'{objects}',changed);
  SELECT coalesce(jsonb_agg(e ORDER BY ord),'[]') INTO changed FROM jsonb_array_elements(facet->'responses') WITH ORDINALITY v(e,ord) WHERE e->'lineIndex' IS DISTINCT FROM to_jsonb(first_line);
  facet:=jsonb_set(facet,'{responses}',changed||jsonb_build_array(jsonb_build_object('scope','object','lineIndex',first_line,'ercCode','100','fieldCode',NULL,'text',positive_text,'id',planned->'id','li',planned->'li')));
 END LOOP;
 IF requested IS NOT NULL AND cardinality(requested)<>jsonb_array_length(owned) THEN RAISE EXCEPTION 'prodat_domain_response_own_effect_unavailable';END IF;
 RETURN facet||jsonb_build_object('effectScopes',owned);
END $_$;

CREATE OR REPLACE FUNCTION public.ediel_require_prodat_bilateral_positive_source_v1(p_company_id uuid, p_source_message_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE m public.ediel_messages%rowtype;canonical gridex_received_sources.validation_assessments%rowtype;facet gridex_received_sources.prodat_object_validation_facets%rowtype;tr gridex_received_sources.supply_source_transitions%rowtype;prior gridex_bilateral_prodat.source_capability_receipts%rowtype;
 wire jsonb;guide jsonb;own jsonb;cap jsonb;positive jsonb:='[]';ids uuid[];point public.metering_points%rowtype;state jsonb;event_at timestamptz;received integer[];
BEGIN
 PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();SELECT * INTO m FROM public.ediel_messages WHERE id=p_source_message_id AND company_id=p_company_id FOR SHARE;
 IF m.id IS NULL OR m.direction IS DISTINCT FROM 'inbound' OR m.message_family IS DISTINCT FROM 'PRODAT' THEN RETURN;END IF;
 PERFORM public.ediel_require_source_bytes_available_v1(m.company_id,m.id);
 wire:=gridex_received_sources.normal_switch_wire_v1(m.raw_payload);
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(wire->'objects') o WHERE (o->>'reason' IN('Z25','Z26','Z70') OR wire->>'code'='Z05' AND o->>'reason'='Z23')) THEN RETURN;END IF;
 PERFORM public.ediel_require_source_bytes_available_v1(m.company_id,m.id);
 SELECT * INTO prior FROM gridex_bilateral_prodat.source_capability_receipts WHERE source_message_id=m.id;
 IF FOUND THEN PERFORM public.ediel_require_recorded_prodat_bilateral_ack_source_v1(m.company_id,m.id,encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'));RETURN;END IF;
 IF (SELECT count(*) FROM gridex_received_sources.validation_assessments a WHERE a.source_message_id=m.id AND a.company_id=m.company_id AND a.environment=m.environment AND a.source_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=a.id))<>1 THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
 SELECT * INTO canonical FROM gridex_received_sources.validation_assessments a WHERE a.source_message_id=m.id AND a.company_id=m.company_id AND a.environment=m.environment AND a.source_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=a.id);
 SELECT * INTO facet FROM gridex_received_sources.prodat_object_validation_facets WHERE assessment_id=canonical.id AND company_id=m.company_id AND environment=m.environment AND source_message_id=m.id AND source_payload_hash=canonical.source_payload_hash;
 SELECT * INTO tr FROM gridex_received_sources.supply_source_transitions WHERE source_message_id=m.id AND company_id=m.company_id;
 -- Received Z04A/Z04D objects without a supply effect. Their positive answer
 -- confirms reception only; every executed object still needs its authority.
 SELECT array_agg((receipt#>>'{objectScope,registers,0,lineIndex}')::integer) INTO received
  FROM jsonb_array_elements(gridex_received_sources.committed_supply_receptions_v1(m.company_id,m.id))receipt;
 IF canonical.facts_text::jsonb->>'syntaxDecision' IS DISTINCT FROM 'accepted' OR (canonical.facts_text::jsonb->>'applicationDecision' IN('accepted','rejected')) IS NOT TRUE OR canonical.facts_text::jsonb->>'functionalDecision' IS DISTINCT FROM 'accepted'
  OR facet.facts_text::jsonb->>'sharedAccepted' IS DISTINCT FROM 'true' OR facet.facts_text::jsonb->>'owner' IS DISTINCT FROM 'canonical-full-prodat-object-validation-v1'
  OR facet.facts_text::jsonb->>'coverage' IS DISTINCT FROM 'full_canonical_guide_objects_only' OR facet.facts_hash IS DISTINCT FROM encode(sha256(convert_to(facet.facts_text,'UTF8')),'hex')
  OR canonical.facts_text::jsonb#>>'{registerValidation,owner}' IS DISTINCT FROM 'validateProdatRegisterPolicy' OR canonical.facts_text::jsonb#>>'{registerValidation,coverage}' IS DISTINCT FROM 'canonical_register_only'
  OR(tr.source_message_id IS NULL AND received IS NULL) OR(tr.source_message_id IS NOT NULL AND(tr.payload_hash IS DISTINCT FROM canonical.source_payload_hash OR tr.source_code IS DISTINCT FROM wire->>'code'))
  OR EXISTS(SELECT FROM jsonb_array_elements(facet.facts_text::jsonb->'objects') o WHERE o->>'disposition'='unavailable')
  OR jsonb_array_length(facet.facts_text::jsonb->'objects') IS DISTINCT FROM jsonb_array_length(wire->'objects') THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
 FOR guide IN SELECT o FROM jsonb_array_elements(facet.facts_text::jsonb->'objects') o WHERE o->>'disposition'='accepted' LOOP
  SELECT o INTO own FROM jsonb_array_elements(wire->'objects') o WHERE o->>'point'=guide->>'objectId' AND o->>'identityAgency'=guide->>'identityAgency' AND o->>'li'=guide->>'lineItemReference' AND gridex_bilateral_prodat.first_line_index_v1(m.raw_payload,o)=(guide->>'firstLineIndex')::integer;
  IF own->>'reason' IN('Z26','Z70') AND(guide->>'firstLineIndex')::integer=ANY(received)
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(tr.source_objects) o WHERE o-'registerCount'=own-'registerCount') THEN CONTINUE;END IF;
  IF own IS NULL OR NOT EXISTS(SELECT FROM jsonb_array_elements(tr.source_objects) o WHERE o-'registerCount'=own-'registerCount') THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
  IF NOT(own->>'reason' IN('Z25','Z26','Z70') OR wire->>'code'='Z05' AND own->>'reason'='Z23') THEN CONTINUE;END IF;
  cap:=gridex_bilateral_prodat.own_source_capability_v1(m,wire,own);IF cap IS NULL THEN RAISE EXCEPTION 'prodat_bilateral_current_authority_required';END IF;
  SELECT array_agg(mp.id) INTO ids FROM public.metering_points mp WHERE mp.company_id=m.company_id AND mp.ediel_metering_point_id=own->>'point' AND mp.grid_owner_ediel_id=wire->>'sender' AND mp.grid_area_code=own->>'gridArea';
  IF coalesce(cardinality(ids),0)<>1 THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;SELECT * INTO point FROM public.metering_points WHERE id=ids[1] AND company_id=m.company_id;
  SELECT p INTO state FROM jsonb_array_elements(tr.resulting_states) p WHERE p->>'metering_point_id'=point.id::text AND p->>'customer_id'=point.customer_id::text;
  event_at:=gridex_received_sources.permission_time_v1(own->>CASE WHEN wire->>'code'='Z04' THEN 'start' ELSE 'end' END);
  IF state IS NULL OR event_at IS NULL OR NOT EXISTS(SELECT FROM public.customer_supply_periods p WHERE p.company_id=m.company_id AND p.id::text=state->>'id' AND to_jsonb(p)-ARRAY['updated_at','status']=state-ARRAY['updated_at','status']) THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
  IF cap->>'owner'='immutable-regulated-supply-ground-v1' AND (state#>>'{metadata,sourceGroundId}' IS DISTINCT FROM cap->>'profileVersionId' OR state->>'source_message_id' IS DISTINCT FROM m.id::text) THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
  IF cap->>'process'='normal_start_h' AND NOT EXISTS(SELECT FROM gridex_received_sources.normal_switch_confirmations confirmation WHERE confirmation.source_message_id=m.id AND confirmation.company_id=m.company_id AND confirmation.period_id::text=state->>'id' AND confirmation.source_object=own) THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
  IF cap->>'process'='own_end_h' AND (state->>'source_end_message_id' IS DISTINCT FROM m.id::text OR (state->>'market_end_at')::timestamptz IS DISTINCT FROM event_at) THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
  IF cap->>'process'='closure_request_lk' AND (state->>'source_end_message_id' IS DISTINCT FROM m.id::text OR gridex_bilateral_prodat.recorded_closure_end_current_v1(m.company_id,m.id) IS NOT TRUE) THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
  positive:=positive||jsonb_build_array(cap||jsonb_build_object('pointId',point.id,'eventAt',event_at,'supplyPeriodId',state->>'id'));
 END LOOP;
 IF jsonb_array_length(positive)=0 AND received IS NOT NULL THEN RETURN;END IF;
 IF jsonb_array_length(positive)=0 THEN RAISE EXCEPTION 'prodat_bilateral_positive_source_unqualified';END IF;
 INSERT INTO gridex_bilateral_prodat.source_capability_receipts(source_message_id,company_id,environment,source_payload_hash,assessment_id,object_facts_hash,positive_objects,business_transition_hash)
 VALUES(m.id,m.company_id,m.environment,canonical.source_payload_hash,canonical.id,facet.facts_hash,positive,encode(sha256(convert_to(to_jsonb(tr)::text,'UTF8')),'hex'));
 PERFORM public.ediel_require_recorded_prodat_bilateral_ack_source_v1(m.company_id,m.id,canonical.source_payload_hash);
END$$;

CREATE OR REPLACE FUNCTION public.ediel_require_recorded_prodat_bilateral_ack_source_v1(p_company_id uuid, p_source_message_id uuid, p_source_payload_hash text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE tr gridex_received_sources.supply_source_transitions%rowtype;r gridex_bilateral_prodat.source_capability_receipts%rowtype;m public.ediel_messages%rowtype;own jsonb;g gridex_received_sources.regulated_supply_ground_versions%rowtype;a gridex_bilateral_prodat.artifacts%rowtype;wire jsonb;
BEGIN
 PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();SELECT * INTO m FROM public.ediel_messages WHERE id=p_source_message_id AND company_id=p_company_id FOR SHARE;
 SELECT * INTO r FROM gridex_bilateral_prodat.source_capability_receipts WHERE source_message_id=p_source_message_id AND company_id=p_company_id;
 IF r.source_message_id IS NULL THEN
  -- Without an executed object the reception receipts are the answered source.
  -- The answer's own birth check already bound each ERC 100 to its receipt.
  IF jsonb_array_length(gridex_received_sources.committed_supply_receptions_v1(p_company_id,p_source_message_id))>0
   AND p_source_payload_hash IS NOT DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') THEN RETURN;END IF;
  wire:=gridex_received_sources.normal_switch_wire_v1(m.raw_payload);
  IF m.message_family='PRODAT' AND EXISTS(SELECT FROM jsonb_array_elements(wire->'objects') o WHERE (o->>'reason' IN('Z25','Z26','Z70') OR wire->>'code'='Z05' AND o->>'reason'='Z23')) THEN RAISE EXCEPTION 'prodat_bilateral_recorded_source_authority_required';END IF;RETURN;
 END IF;
 SELECT * INTO tr FROM gridex_received_sources.supply_source_transitions WHERE source_message_id=r.source_message_id AND company_id=r.company_id;
 IF tr.source_message_id IS NULL OR encode(sha256(convert_to(to_jsonb(tr)::text,'UTF8')),'hex') IS DISTINCT FROM r.business_transition_hash THEN RAISE EXCEPTION 'prodat_bilateral_recorded_source_authority_required';END IF;
 IF m.id IS NULL OR r.environment IS DISTINCT FROM m.environment OR r.source_payload_hash IS DISTINCT FROM p_source_payload_hash
  OR NOT EXISTS(SELECT FROM gridex_received_sources.sources original WHERE original.source_message_id=r.source_message_id AND original.company_id=r.company_id AND original.environment=r.environment AND original.payload_hash=r.source_payload_hash)
  OR NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments assessment JOIN gridex_received_sources.prodat_object_validation_facets facet ON facet.assessment_id=assessment.id AND facet.facts_hash=r.object_facts_hash WHERE assessment.id=r.assessment_id AND assessment.company_id=r.company_id AND assessment.environment=r.environment AND assessment.source_message_id=r.source_message_id AND assessment.source_payload_hash=r.source_payload_hash) THEN RAISE EXCEPTION 'prodat_bilateral_recorded_source_authority_required';END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(r.positive_objects) o WHERE o->>'process'='closure_request_lk') AND gridex_bilateral_prodat.recorded_closure_end_current_v1(m.company_id,m.id) IS NOT TRUE THEN RAISE EXCEPTION 'prodat_bilateral_recorded_source_authority_required';END IF;
 FOR own IN SELECT o FROM jsonb_array_elements(r.positive_objects) o LOOP
  IF own->>'owner'='immutable-regulated-supply-ground-v1' THEN
   SELECT * INTO g FROM gridex_received_sources.regulated_supply_ground_versions WHERE id=(own->>'profileVersionId')::uuid AND company_id=r.company_id;
   IF g.id IS NULL OR g.source_sha256 IS DISTINCT FROM own->>'sourceHash' OR right(g.registry_version,64) IS DISTINCT FROM own->>'sourceGrammarHash'
    OR gridex_regulated_supply.ground_current_v1(g.id,r.company_id,(own->>'pointId')::uuid,(own->>'eventAt')::timestamptz) IS NOT TRUE THEN RAISE EXCEPTION 'prodat_bilateral_recorded_source_authority_required';END IF;
  ELSIF own->>'owner'='immutable-bilateral-prodat-profile-v1' THEN
   SELECT archived.* INTO a FROM gridex_bilateral_prodat.origins origin JOIN gridex_bilateral_prodat.artifacts archived ON archived.id=origin.artifact_id AND archived.company_id=origin.company_id WHERE origin.ground_id=(own->>'profileVersionId')::uuid AND origin.company_id=r.company_id;
   IF a.id IS NULL OR a.source_hash IS DISTINCT FROM own->>'sourceHash' OR a.scope->>'sourceGrammarHash' IS DISTINCT FROM own->>'sourceGrammarHash' OR gridex_bilateral_prodat.recorded_profile_authority_v1((own->>'profileVersionId')::uuid,r.company_id) IS NOT TRUE THEN RAISE EXCEPTION 'prodat_bilateral_recorded_source_authority_required';END IF;
  ELSE RAISE EXCEPTION 'prodat_bilateral_recorded_source_authority_required';END IF;
 END LOOP;
END$$;

-- Blandat svar: bara tillägget om mottagningens kvitto är nytt. Övriga villkor står ordagrant kvar.
CREATE OR REPLACE FUNCTION gridex_ediel_ack_guide.require_before_prodat_scope_v1(m public.ediel_messages) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE source public.ediel_messages%rowtype;tokens jsonb;t jsonb;group_tokens jsonb;next_group integer;li text;point text;r gridex_received_sources.prodat_mixed_object_receipts%rowtype;receptions jsonb:='[]';
BEGIN
 PERFORM gridex_ediel_ack_guide.require_before_mixed_object_results_v1(m);
 IF m.message_family IS DISTINCT FROM 'APERAK' THEN RETURN;END IF;
 SELECT * INTO source FROM public.ediel_messages WHERE id=m.related_message_id AND company_id=m.company_id AND environment=m.environment FOR SHARE;
 IF source.message_family IS DISTINCT FROM 'PRODAT' THEN RETURN;END IF;
 tokens:=gridex_received_sources.closure_wire_tokens_v2(m.raw_payload);
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='ERC' AND x#>>'{elements,1,0}'='100') THEN RETURN;END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='ERC' AND x#>>'{elements,1,0}'<>'100') THEN
  IF EXISTS(SELECT FROM gridex_received_sources.validation_assessments a WHERE a.source_message_id=source.id AND a.company_id=m.company_id AND a.environment=m.environment AND a.source_payload_hash=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex') AND a.facts_text::jsonb->>'applicationDecision'='rejected' AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=a.id)) THEN RAISE EXCEPTION 'prodat_mixed_ack_whole_source_success_forbidden';END IF;
  RETURN;
 END IF;
 SELECT * INTO r FROM gridex_received_sources.prodat_mixed_object_receipts WHERE source_message_id=source.id AND company_id=m.company_id AND environment=m.environment AND source_payload_hash=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex') FOR SHARE;
 IF NOT FOUND AND EXISTS(SELECT FROM gridex_received_sources.supply_object_partitions p WHERE p.source_message_id=source.id AND p.company_id=m.company_id
   AND p.environment=m.environment AND p.payload_hash=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex'))
  AND EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.ediel_messages'::regclass AND tgname='domain_response_birth' AND tgenabled<>'D'
   AND tgfoid='gridex_received_sources.require_domain_response_at_birth_v1()'::regprocedure) THEN RETURN;END IF;
 -- Received Z04A/Z04D objects: ERC 100 is accepted for exactly the object, by
 -- identity and own LI, that has a committed reception receipt. The negatives of
 -- the same reply keep every other check.
 IF NOT FOUND THEN receptions:=gridex_received_sources.committed_supply_receptions_v1(m.company_id,source.id);END IF;
 IF jsonb_array_length(receptions)>0 AND EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.ediel_messages'::regclass AND tgname='domain_response_birth' AND tgenabled<>'D'
   AND tgfoid='gridex_received_sources.require_domain_response_at_birth_v1()'::regprocedure) THEN
  FOR t IN SELECT x FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='ERC' AND x#>>'{elements,1,0}'='100' LOOP
   SELECT min((x->>'index')::integer) INTO next_group FROM jsonb_array_elements(tokens) x WHERE (x->>'index')::integer>(t->>'index')::integer AND x->>'tag' IN('ERC','UNT');
   SELECT jsonb_agg(x) INTO group_tokens FROM jsonb_array_elements(tokens) x WHERE (x->>'index')::integer>(t->>'index')::integer AND (x->>'index')::integer<next_group;
   li:=NULL;point:=NULL;
   SELECT x#>>'{elements,1,1}' INTO li FROM jsonb_array_elements(group_tokens) x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI';
   SELECT x#>>'{elements,1,1}' INTO point FROM jsonb_array_elements(group_tokens) x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07';
   IF li IS NULL OR point IS NULL OR NOT EXISTS(SELECT FROM jsonb_array_elements(receptions) o
     CROSS JOIN LATERAL jsonb_array_elements(gridex_received_sources.read_prodat_response_assessment_v1(m.company_id,source.id,(o->>'canonicalAssessmentId')::uuid)->'objects') own
     WHERE own->'lineIndex'=o#>'{objectScope,registers,0,segmentIndex}' AND own->'id'=o#>'{objectScope,objectId}' AND own->>'id'=point AND own->>'li'=li)
    THEN RAISE EXCEPTION 'prodat_mixed_ack_own_commit_mismatch';END IF;
  END LOOP;
  RETURN;
 END IF;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments a JOIN gridex_received_sources.prodat_object_validation_facets f ON f.assessment_id=a.id AND f.facts_hash=r.object_facts_hash AND f.source_payload_hash=r.source_payload_hash WHERE a.facts_hash=(SELECT initial.facts_hash FROM gridex_received_sources.validation_assessments initial WHERE initial.id=r.assessment_id) AND a.source_message_id=source.id AND a.company_id=m.company_id AND a.environment=m.environment AND a.source_payload_hash=r.source_payload_hash AND a.facts_text::jsonb->>'syntaxDecision'='accepted' AND a.facts_text::jsonb->>'functionalDecision'='accepted' AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=a.id))
 OR NOT EXISTS(SELECT FROM gridex_received_sources.prodat_mixed_reply_outbox o WHERE o.source_message_id=source.id AND o.company_id=m.company_id AND o.environment=m.environment AND o.source_payload_hash=r.source_payload_hash AND o.object_facts_hash=r.object_facts_hash) THEN RAISE EXCEPTION 'prodat_mixed_ack_committed_own_results_required';END IF;
 FOR t IN SELECT x FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='ERC' AND x#>>'{elements,1,0}'='100' LOOP
  SELECT min((x->>'index')::integer) INTO next_group FROM jsonb_array_elements(tokens) x WHERE (x->>'index')::integer>(t->>'index')::integer AND x->>'tag' IN('ERC','UNT');
  SELECT jsonb_agg(x) INTO group_tokens FROM jsonb_array_elements(tokens) x WHERE (x->>'index')::integer>(t->>'index')::integer AND (x->>'index')::integer<next_group;
  SELECT x#>>'{elements,1,1}' INTO li FROM jsonb_array_elements(group_tokens) x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI';
  SELECT x#>>'{elements,1,1}' INTO point FROM jsonb_array_elements(group_tokens) x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07';
  IF li IS NULL OR point IS NULL OR NOT EXISTS(SELECT FROM jsonb_array_elements(r.processed_objects) o WHERE o->>'objectId'=point AND o->>'lineItemReference'=li AND o->>'disposition'='accepted')
   OR NOT EXISTS(SELECT FROM gridex_received_sources.normal_switch_confirmations c WHERE c.company_id=m.company_id AND c.source_message_id=source.id AND c.source_object->>'point'=point AND c.source_object->>'li'=li) THEN RAISE EXCEPTION 'prodat_mixed_ack_own_commit_mismatch';END IF;
 END LOOP;
END $$;
