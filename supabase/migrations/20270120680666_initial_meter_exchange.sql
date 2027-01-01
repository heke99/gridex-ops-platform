-- SIM-12. En första mätarändring på en pågående leverans utan Z04.
-- Behåll bytestidpunkten och originalet. Skriv inte över historiska mätvärden,
-- dagens mätarnummer eller leveransperioden med ett meddelande om en annan dag.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE IF NOT EXISTS gridex_received_sources.initial_meter_exchanges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_message_id uuid NOT NULL UNIQUE REFERENCES gridex_received_sources.sources(source_message_id),
  case_id uuid NOT NULL, company_id uuid NOT NULL, environment text NOT NULL,
  payload_hash text NOT NULL, canonical_assessment_id uuid NOT NULL REFERENCES gridex_received_sources.validation_assessments(id),
  object_scope jsonb NOT NULL, metering_point_id uuid NOT NULL, period_id uuid NOT NULL,
  customer_id uuid NOT NULL, site_id uuid NOT NULL, grid_owner_id uuid NOT NULL,
  old_meter text NOT NULL, new_meter text NOT NULL CHECK (new_meter <> old_meter),
  effective_at timestamptz NOT NULL, actor_user_id uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (company_id, environment, metering_point_id, effective_at)
);
ALTER TABLE gridex_received_sources.initial_meter_exchanges ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_received_sources.initial_meter_exchanges FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_received_sources.initial_meter_exchanges FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER immutable_rows BEFORE UPDATE OR DELETE ON gridex_received_sources.initial_meter_exchanges
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation();
CREATE OR REPLACE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_received_sources.initial_meter_exchanges
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.reject_mutation();

CREATE OR REPLACE FUNCTION public.ediel_record_initial_meter_exchange_v1(
  p_company_id uuid, p_message_id uuid, p_case_id uuid, p_actor_user_id uuid, p_expected_hash text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  m public.ediel_messages%rowtype;
  ic public.ediel_inbound_cases%rowtype;
  mp public.metering_points%rowtype;
  sp public.customer_supply_periods%rowtype;
  predecessor gridex_received_sources.initial_meter_exchanges%rowtype;
  app jsonb; obj jsonb; tokens jsonb; facility text; own_hash text;
  previous text; replacement text; sender text; recipient text; area text; at_minute text; changed_at timestamptz; market_day date;
BEGIN
  SELECT * INTO m FROM public.ediel_messages WHERE id=p_message_id AND company_id=p_company_id
    AND direction='inbound' AND message_family='PRODAT' AND message_code='Z10' AND message_standard='edifact' FOR UPDATE;
  SELECT * INTO ic FROM public.ediel_inbound_cases WHERE id=p_case_id AND company_id=p_company_id
    AND ediel_message_id=m.id AND message_family='PRODAT' AND message_code='Z10' FOR UPDATE;
  IF m.id IS NULL OR ic.id IS NULL THEN RAISE EXCEPTION 'ediel_meter_exchange_source_not_in_company' USING ERRCODE='42501'; END IF;
  PERFORM FROM public.company_memberships cm JOIN public.user_profiles u ON u.id=cm.user_id
    WHERE cm.company_id=p_company_id AND cm.user_id=p_actor_user_id AND cm.status='active' AND cm.is_active
      AND cm.accepted_at <= statement_timestamp() AND cm.disabled_at IS NULL
      AND cm.removed_at IS NULL AND cm.suspended_at IS NULL AND u.user_status='active' FOR SHARE;
  IF NOT FOUND OR EXISTS (SELECT FROM unnest(ARRAY['metering.write','communication.write','communication.send']) permission
    WHERE public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,permission) IS NOT TRUE)
  THEN RAISE EXCEPTION 'ediel_tenant_actor_forbidden' USING ERRCODE='42501'; END IF;

  own_hash := encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');
  IF own_hash IS NULL OR own_hash IS DISTINCT FROM p_expected_hash THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM gridex_received_sources.initial_meter_exchanges r WHERE r.source_message_id=m.id
    AND r.company_id=p_company_id AND r.environment=m.environment AND r.case_id=ic.id AND r.payload_hash=own_hash)
    THEN RETURN true; END IF;
  IF ic.status IS DISTINCT FROM 'pending_review' OR ic.assigned_to IS NOT NULL OR ic.reviewed_by IS NOT NULL
    OR ic.proposed_action ? 'directionConflicts'
    OR EXISTS (SELECT FROM jsonb_array_elements(ic.proposed_action->'registerCodeReview') x WHERE x->>'status' IS DISTINCT FROM 'known')
    OR ic.failure_reason IS NOT NULL OR coalesce(ic.review_decision,'{}') <> '{}'
    OR EXISTS (SELECT FROM public.ediel_messages a WHERE a.company_id=m.company_id AND a.related_message_id=m.id
      AND a.message_family='APERAK' AND a.direction='outbound') THEN RETURN false; END IF;
  app := gridex_received_sources.require_prodat_application_objects_v1(p_company_id,m.id);
  obj := (app#>'{objects,0}') - 'applicationDecision' - 'reasonCodes';
  IF app->>'headerDecision' IS DISTINCT FROM 'accepted' OR app->>'sourcePayloadHash' IS DISTINCT FROM own_hash
    OR jsonb_array_length(app->'objects') IS DISTINCT FROM 1 OR app#>>'{objects,0,applicationDecision}' IS DISTINCT FROM 'accepted'
    OR obj->>'identityAgency' IS DISTINCT FROM '9' OR obj->>'messageIndex' IS DISTINCT FROM '0' THEN RETURN false; END IF;
  facility := obj->>'objectId';
  tokens := gridex_received_sources.closure_wire_tokens_v2(m.raw_payload);
  -- Läs de faktiska värdena ur det prövade originalet. Flera svar i en
  -- delfråga är en motsägelse. Därför används inte LIMIT 1.
  WITH parts AS (
    SELECT t->>'tag' tag, t->'elements' e,
      lag(t#>>'{elements,2,0}') OVER (ORDER BY (t->>'index')::integer) prev
    FROM jsonb_array_elements(tokens) t
  )
  SELECT (SELECT e#>>'{1,1}' FROM parts WHERE tag='RFF' AND e#>>'{1,0}'='Z02'),
    (SELECT e#>>'{1,1}' FROM parts WHERE tag='RFF' AND e#>>'{1,0}'='MG'),
    (SELECT e#>>'{1,1}' FROM parts WHERE tag='RFF' AND e#>>'{1,0}'='Z05'),
    (SELECT e#>>'{2,0}' FROM parts WHERE tag='NAD' AND e#>>'{1,0}'='FR'),
    (SELECT e#>>'{2,0}' FROM parts WHERE tag='NAD' AND e#>>'{1,0}'='DO'),
    (SELECT e#>>'{1,1}' FROM parts WHERE tag='DTM' AND e#>>'{1,0}'='157' AND e#>>'{1,2}'='203')
  INTO previous,replacement,area,sender,recipient,at_minute
  WHERE (SELECT e#>>'{3,0}' FROM parts WHERE tag='BGM' AND e#>>'{1,0}'='Z10')='9'
    AND (SELECT e#>>'{1,0}' FROM parts WHERE tag='CAV' AND prev='Z13')='E58'
    AND (SELECT count(*) FROM parts WHERE tag='UNH')=1
    AND (SELECT count(*) FROM parts WHERE tag='LIN')=jsonb_array_length(obj->'registers')
    AND NOT EXISTS (SELECT FROM parts WHERE tag='LIN' AND (e#>>'{3,0}' IS DISTINCT FROM facility OR e#>>'{3,3}' IS DISTINCT FROM '9'));
  IF nullif(btrim(previous),'') IS NULL OR nullif(btrim(replacement),'') IS NULL OR previous=replacement
    OR sender IS NULL OR recipient IS NULL OR sender IS DISTINCT FROM m.sender_ediel_id OR recipient IS DISTINCT FROM m.receiver_ediel_id
    OR sender IN ('91100','91109') OR at_minute IS NULL OR at_minute !~ '^[0-9]{8}0000$' THEN RETURN false; END IF;
  changed_at := gridex_received_sources.permission_time_v1(at_minute);
  market_day := (changed_at AT TIME ZONE 'UTC' + interval '1 hour')::date;
  IF market_day IS NULL OR NOT EXISTS (
    SELECT FROM public.tenant_actor_identifiers i JOIN public.tenant_actor_roles r USING(company_id,environment,actor_id)
    WHERE i.company_id=m.company_id AND i.environment=m.environment AND i.identifier_type='EdielId' AND i.identifier_value=recipient
      AND r.role_code='electricity_supplier' AND i.valid_from<=now() AND r.valid_from<=now()
      AND (i.valid_to IS NULL OR i.valid_to>now()) AND (r.valid_to IS NULL OR r.valid_to>now())
  ) THEN RETURN false; END IF;

  SELECT * INTO STRICT mp FROM public.metering_points p WHERE p.company_id=m.company_id
    AND facility IN (p.ediel_metering_point_id,p.meter_point_id,p.metering_point_id,p.normalized_metering_point_id) FOR UPDATE;
  IF mp.closed_at IS NOT NULL OR mp.archived_at IS NOT NULL OR mp.status IS DISTINCT FROM 'active'
    OR mp.meter_point_id IS DISTINCT FROM facility OR mp.ediel_metering_point_id <> facility OR mp.metering_point_id <> facility
    OR mp.normalized_metering_point_id <> facility OR mp.customer_site_id <> mp.site_id
    -- Saknas en lokal mätare styr nätets uppgift. En motstridig mätare stoppar bytet.
    OR (mp.meter_number IS NOT NULL AND mp.meter_number <> previous)
    OR mp.grid_owner_ediel_id <> sender OR mp.grid_area_code IS DISTINCT FROM area
    OR m.metering_point_id <> mp.id OR m.customer_id <> mp.customer_id OR m.site_id <> mp.site_id
    OR ic.metering_point_id <> mp.id OR ic.site_id <> mp.site_id OR ic.customer_id <> mp.customer_id THEN RETURN false; END IF;
  PERFORM FROM public.customer_sites s JOIN public.grid_owners g ON g.id=s.grid_owner_id
    WHERE s.company_id=m.company_id AND s.id=mp.site_id AND s.customer_id=mp.customer_id AND s.facility_id=facility
      AND s.archived_at IS NULL AND s.closed_at IS NULL AND s.is_active IS TRUE AND s.status='active'
      AND (s.selected_grid_owner_id IS NULL OR s.selected_grid_owner_id=mp.grid_owner_id)
      AND (s.grid_owner_ediel_id IS NULL OR s.grid_owner_ediel_id=sender)
      AND (s.grid_area_code IS NULL OR s.grid_area_code=area)
      AND g.id=mp.grid_owner_id AND (g.company_id IS NULL OR g.company_id=m.company_id)
      AND g.environment=m.environment AND g.is_active AND g.lifecycle_status='active' AND g.ediel_id=sender FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT sp FROM public.customer_supply_periods p WHERE p.company_id=m.company_id AND p.metering_point_id=mp.id
    AND p.start_date<=market_day AND (p.end_date IS NULL OR market_day<p.end_date) AND p.status<>'cancelled' FOR SHARE;
  IF sp.customer_id IS DISTINCT FROM mp.customer_id OR sp.status NOT IN ('active','ending')
    OR sp.source_message_id IS NOT NULL OR sp.actual_start_date>market_day OR sp.actual_end_date<=market_day
    OR sp.market_start_at>changed_at OR sp.market_end_at<=changed_at THEN RETURN false; END IF;
  -- Anläggningen är låst. Den unika tidpunkten ger en enda sista mätare.
  -- Kräv dessutom nedan att varje tidigare byte faktiskt blev bekräftat.
  SELECT * INTO predecessor FROM gridex_received_sources.initial_meter_exchanges r
    WHERE r.company_id=m.company_id AND r.environment=m.environment AND r.metering_point_id=mp.id
    ORDER BY r.effective_at DESC LIMIT 1;
  IF FOUND AND (predecessor.period_id<>sp.id OR predecessor.effective_at>=changed_at
      OR predecessor.new_meter<>previous) THEN RETURN false; END IF;
  -- Aldrig en genväg förbi en tidigare bekräftelse, en rättelse eller en konkurrerande ändring.
  IF EXISTS (SELECT FROM gridex_received_sources.sources prior WHERE prior.company_id=m.company_id AND prior.environment=m.environment
      AND prior.source_message_id<>m.id AND prior.message_code IN ('Z04','Z05','Z06','Z10')
      AND (prior.scope_point=facility OR (prior.scope_point IS NULL AND (prior.raw_payload IS NULL OR strpos(prior.raw_payload,facility)>0)))
      AND NOT EXISTS (SELECT FROM public.ediel_messages a WHERE a.company_id=m.company_id AND a.related_message_id=prior.source_message_id
        AND a.environment=m.environment AND a.direction='outbound' AND a.message_family='APERAK'
        AND ((a.ack_outcome='negative' AND prior.scope_point=facility)
          OR (prior.message_code='Z10' AND a.ack_outcome='positive' AND EXISTS (
            SELECT FROM gridex_received_sources.initial_meter_exchanges r
            JOIN public.ediel_inbound_cases done ON done.id=r.case_id AND done.company_id=r.company_id
              AND done.ediel_message_id=r.source_message_id AND done.status='applied'
              AND (done.review_decision#>'{initialMeterExchange,ackIds}') ? a.id::text
            WHERE r.source_message_id=prior.source_message_id AND r.company_id=m.company_id
              AND r.environment=m.environment AND r.payload_hash=prior.payload_hash
              AND r.metering_point_id=mp.id AND r.customer_id=mp.customer_id AND r.site_id=mp.site_id
              AND r.grid_owner_id=mp.grid_owner_id AND r.period_id=sp.id AND r.effective_at<changed_at
              AND r.object_scope->>'objectId'=facility AND r.object_scope->>'identityAgency'='9'
          ))
          -- Ett obearbetat avslut kan ändra perioden. Bara en verkställd
          -- Z05 för just denna anläggning får räknas in i befintliga datum.
          OR (prior.message_code='Z05' AND a.ack_outcome='positive' AND EXISTS (
            SELECT FROM gridex_received_sources.supply_object_effect_receipts e
            WHERE e.source_message_id=prior.source_message_id AND e.company_id=m.company_id
              AND e.environment=m.environment AND e.payload_hash=prior.payload_hash
              AND e.object_scope->>'objectId'=facility AND e.object_scope->>'identityAgency'='9'
          )))))
    THEN RETURN false; END IF;
  INSERT INTO gridex_received_sources.initial_meter_exchanges
    (source_message_id,case_id,company_id,environment,payload_hash,canonical_assessment_id,object_scope,
     metering_point_id,period_id,customer_id,site_id,grid_owner_id,old_meter,new_meter,effective_at,actor_user_id)
  VALUES (m.id,ic.id,m.company_id,m.environment,own_hash,(app->>'assessmentId')::uuid,obj,
    mp.id,sp.id,mp.customer_id,mp.site_id,mp.grid_owner_id,previous,replacement,changed_at,p_actor_user_id);
  RETURN true;
EXCEPTION WHEN no_data_found OR too_many_rows OR cardinality_violation THEN RETURN false;
END
$$;
REVOKE ALL ON FUNCTION public.ediel_record_initial_meter_exchange_v1(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_record_initial_meter_exchange_v1(uuid,uuid,uuid,uuid,text) TO service_role;

-- Samma läsning av avslutade transaktioner som för mottagen Z04A/D.
CREATE OR REPLACE FUNCTION gridex_received_sources.initial_meter_receipt_v1(c uuid, source_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_array(jsonb_build_object('receiptId',r.id,'canonicalAssessmentId',r.canonical_assessment_id,
    'sourcePayloadHash',r.payload_hash,'objectScope',r.object_scope,'appliedAt',r.recorded_at,
    'effectKind','initial_meter_exchange','effectFactsHash',encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex')))
  FROM gridex_received_sources.initial_meter_exchanges r JOIN public.ediel_messages m
    ON m.id=r.source_message_id AND m.company_id=r.company_id AND m.environment=r.environment
  WHERE r.source_message_id=source_id AND r.company_id=c AND m.direction='inbound' AND m.message_code='Z10'
    AND m.message_family='PRODAT' AND r.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
    AND r.xmin::text::numeric<>mod(pg_current_xact_id()::text::numeric,4294967296)
$$;
REVOKE ALL ON FUNCTION gridex_received_sources.initial_meter_receipt_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Låt ordinarie svarskontroll, utkast och fastlåsning använda det nya
-- skrivkvittot. Originalets egna rader, regelutgåva och alla svarskrav består.
DO $$
DECLARE
  target regprocedure; body text; changed text; source_name text; anchor text; suffix text; receipt text;
BEGIN
  target := 'gridex_received_sources.prodat_structural_response_v1(uuid,uuid,integer[])'::regprocedure;
  body := pg_get_functiondef(target);
  IF strpos(body,'initial_meter_receipt_v1')=0 THEN
    changed := replace(body, $old$IF m.message_code IN('Z06','Z10') THEN RETURN$old$,
      $new$IF m.message_code='Z10' THEN effects:=gridex_received_sources.initial_meter_receipt_v1(c,source_id); END IF;
 IF effects IS NULL AND m.message_code IN('Z06','Z10') THEN RETURN$new$);
    changed := replace(changed, $old$IF m.message_code NOT IN('Z04','Z05','Z14','Z15') THEN$old$,
      $new$IF m.message_code NOT IN('Z04','Z05','Z14','Z15','Z10') THEN$new$);
    changed := replace(changed, $old$IF m.message_code IN('Z04','Z05') THEN$old$,
      $new$IF m.message_code='Z10' THEN expected_kind:='initial_meter_exchange';
 ELSIF m.message_code IN('Z04','Z05') THEN$new$);
    IF strpos(changed,'initial_meter_receipt_v1')=0 OR strpos(changed,$new$'Z15','Z10'$new$)=0
      OR strpos(changed,$new$expected_kind:='initial_meter_exchange'$new$)=0 THEN
      RAISE EXCEPTION 'meter_exchange_response_changed';
    END IF;
    EXECUTE changed;
  END IF;
  FOREACH source_name IN ARRAY ARRAY['s','source'] LOOP
    target := CASE WHEN source_name='s'
      THEN 'gridex_ediel_ack_guide.bound_prodat_response_before_domain_effects_v1(public.ediel_messages,public.ediel_messages)'::regprocedure
      ELSE 'gridex_ediel_outbound_owner.prepare_before_fresh_ack_envelope_v1(jsonb)'::regprocedure END;
    body := pg_get_functiondef(target);
    CONTINUE WHEN strpos(body,'initial_meter_receipt_v1')>0;
    FOREACH suffix IN ARRAY ARRAY[')', ' AND r.first_line_index=ANY(positive_indices))'] LOOP
      anchor := 'EXISTS(SELECT FROM gridex_received_sources.structural_object_apply_receipts r WHERE r.source_message_id='||source_name||'.id'||suffix;
      IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'meter_exchange_seal_changed'; END IF;
      receipt := 'gridex_received_sources.initial_meter_receipt_v1('||source_name||'.company_id,'||source_name||'.id)';
      receipt := CASE WHEN suffix=')' THEN receipt||' IS NOT NULL'
        ELSE '('||receipt||'#>>''{0,objectScope,registers,0,segmentIndex}'')::integer=ANY(positive_indices)' END;
      body := replace(body,anchor,'('||anchor||' OR ('||source_name||'.message_code=''Z10'' AND '||receipt||'))');
    END LOOP;
    EXECUTE body;
  END LOOP;
END
$$;
COMMIT;
