-- PM.12, NY.62. Endast leveranseffekten. Originalen och mottagningens beslutsunderlag står kvar.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Begränsa uppslagen till anläggningen innan originalet läses.
CREATE INDEX supply_reception_company_facility_idx
  ON gridex_received_sources.supply_reception_receipts(company_id,environment,(object_scope->>'objectId'));
CREATE INDEX supply_receipt_cancellation_idx
  ON gridex_received_sources.supply_object_effect_receipts(company_id,(object_scope->>'objectId'))
  WHERE effect_text::jsonb#>>'{plan,kind}'='cancel_receipt';

CREATE FUNCTION gridex_regulated_supply.receipt_cancelled_v1(c uuid, original_id uuid, facility text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT EXISTS (
   SELECT FROM gridex_received_sources.supply_object_effect_receipts e
   WHERE e.company_id=c AND e.object_scope->>'objectId'=facility
     AND e.effect_text::jsonb#>>'{plan,kind}'='cancel_receipt'
     AND e.effect_text::jsonb#>>'{plan,originalId}'=original_id::text)
$$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.receipt_cancelled_v1(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;

-- Anropas enbart efter den ordinarie prövningen av aktören, bolaget, nätföretaget
-- och det mottagna objektet. Vid ett eget Z03 används fortfarande bytesflödet.
CREATE FUNCTION gridex_regulated_supply.cancel_receipt_v1(
  m public.ediel_messages, actor uuid, wire jsonb, own jsonb, cohort uuid[])
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  unavailable constant jsonb := '{"applied":false,"reason":"z04c_exact_original_unavailable"}';
  original_id uuid;
  original_hash text;
  original_object jsonb;
  period public.customer_supply_periods%ROWTYPE;
  previous jsonb := '[]';
  resulting jsonb := '[]';
  review_id uuid;
BEGIN
  IF jsonb_array_length(wire->'objects')<>1 THEN RETURN unavailable; END IF;
  PERFORM gridex_regulated_supply.lock_graph_v1();
  -- Kvitto per anläggning, även när mottagningen väntar på handläggare.
  -- Lås originalet också när det ännu saknas i leveransernas källmängd.
  BEGIN
    SELECT z.id, r.payload_hash, w.doc#>'{objects,0}'
      INTO STRICT original_id, original_hash, original_object
    FROM gridex_received_sources.supply_reception_receipts r
    JOIN public.ediel_messages z ON z.company_id=r.company_id AND z.id=r.source_message_id AND z.environment=r.environment
    CROSS JOIN LATERAL (SELECT gridex_received_sources.supply_wire_for_scope_v1(z.raw_payload,r.object_scope) doc) w
    WHERE r.company_id=m.company_id AND r.environment=m.environment AND r.object_scope->>'objectId'=own->>'point'
      AND z.direction='inbound' AND z.message_family='PRODAT' AND z.message_code='Z04'
      AND z.message_received_at<=m.message_received_at AND z.id<>m.id
      AND r.payload_hash=encode(sha256(convert_to(z.raw_payload,'UTF8')),'hex')
      AND r.reception_text::jsonb->'object'=r.object_scope
      AND w.doc->>'code'='Z04' AND w.doc->>'sender'=wire->>'sender' AND w.doc->>'receiver'=wire->>'receiver'
      AND w.doc#>>'{objects,0,reason}'='Z70' AND w.doc#>>'{objects,0,li}'=own->>'li'
      AND w.doc#>>'{objects,0,point}'=own->>'point'
      AND w.doc#>>'{objects,0,identityAgency}'=own->>'identityAgency'
      AND w.doc#>>'{objects,0,customerIdentity}'=own->>'customerIdentity'
      AND w.doc#>>'{objects,0,gridArea}'=own->>'gridArea'
      AND w.doc#>>'{objects,0,start}'=own->>'start'
    FOR SHARE OF z;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN unavailable;
  END;
  IF gridex_regulated_supply.receipt_cancelled_v1(m.company_id,original_id,own->>'point') THEN
    RETURN jsonb_build_object('applied',false,'reason','z04d_already_cancelled');
  END IF;

  BEGIN
    SELECT p.* INTO STRICT period FROM public.customer_supply_periods p
    WHERE p.company_id=m.company_id AND p.source_message_id=original_id
      AND p.source_process='production_receipt_obligation'
      AND p.metadata#>>'{sourceObject,point}'=own->>'point'
    FOR UPDATE;
  EXCEPTION WHEN too_many_rows THEN RETURN unavailable;
    WHEN no_data_found THEN
      -- Ingen ny handläggning av ett återtaget besked. En tidigare registrerad
      -- anläggning måste däremot ha kvar sin exakta period.
      IF EXISTS (SELECT FROM gridex_received_sources.supply_object_effect_receipts e
        WHERE e.company_id=m.company_id AND e.source_message_id=original_id
          AND e.object_scope->>'objectId'=own->>'point') THEN RETURN unavailable; END IF;
  END;
  IF period.id IS NOT NULL THEN
    IF (original_id=ANY(cohort)) IS NOT TRUE
      OR period.status NOT IN ('confirmed_by_grid_owner','active','ending','ended')
      OR period.metadata->'sourceObject' IS DISTINCT FROM original_object
      OR period.market_start_at IS DISTINCT FROM gridex_received_sources.permission_time_v1(own->>'start')
      OR period.start_date IS DISTINCT FROM gridex_received_sources.permission_date_v1(own->>'start')
      OR (m.customer_id IS NOT NULL AND m.customer_id IS DISTINCT FROM period.customer_id)
      OR (m.metering_point_id IS NOT NULL AND m.metering_point_id IS DISTINCT FROM period.metering_point_id)
      OR NOT EXISTS (SELECT FROM gridex_received_sources.supply_object_effect_receipts e
        WHERE e.company_id=m.company_id AND e.source_message_id=original_id AND e.payload_hash=original_hash
          AND e.object_scope->>'objectId'=own->>'point'
          AND e.effect_text::jsonb#>>'{plan,periodId}'=period.id::text
          AND e.effect_text::jsonb#>>'{plan,pointId}'=period.metering_point_id::text
          AND e.effect_text::jsonb#>>'{plan,customerId}'=period.customer_id::text)
      THEN RETURN unavailable; END IF;
    previous:=jsonb_build_array(to_jsonb(period));
    UPDATE public.customer_supply_periods p SET status='cancelled',market_state_version=p.market_state_version+1,
      updated_at=now(),metadata=p.metadata||jsonb_build_object('startCancellationSource',m.id)
    WHERE p.company_id=m.company_id AND p.id=period.id AND p.source_message_id=original_id RETURNING p.* INTO STRICT period;
    resulting:=jsonb_build_array(to_jsonb(period));
    IF period.market_start_at<=now() THEN
      review_id:=gen_random_uuid();
      INSERT INTO public.customer_cases(id,company_id,customer_id,metering_point_id,case_type,status,priority,
        title,description,next_action,source,metadata,created_by,updated_by,source_ediel_message_id,source_business_process)
      VALUES (review_id,m.company_id,period.customer_id,period.metering_point_id,'other','manual_follow_up','high',
        'Rätta ersättning för återtagen elproduktion','Nätföretaget har tagit tillbaka beskedet om mottagning av el.',
        'Kontrollera fakturor och utbetalningar från startdagen. Rätta eventuell ersättning.',
        'ediel_inbound_state_machine',jsonb_build_object('review_intent','production_receipt_correction',
          'supply_period_id',period.id,'start_date',period.start_date,'original_message_id',original_id,'source_ediel_message_id',m.id),
        actor,actor,m.id,'mandatory_purchase');
    END IF;
  END IF;

  -- Uppgiften är gemensam för ett helt meddelande. Lämna andra öppna anläggningar i fred.
  PERFORM gridex_regulated_supply.lock_reception_answer_v1(m.company_id,original_id);
  UPDATE public.customer_operation_tasks t SET status='done',resolved_at=now(),updated_at=now(),
    metadata=(t.metadata-'productionWaiting')||jsonb_build_object('closedBy','production_receipt_cancelled','closedAt',now(),'startCancellationSource',m.id)
  WHERE t.company_id=m.company_id AND t.task_type='ediel_supply_reception'
    AND t.metadata->>'lastResortTaskKey'='notice:'||original_id AND t.metadata->>'lastResortMessageId'=original_id::text
    AND t.status IN ('open','in_progress','blocked','action_required') AND NOT t.metadata ? 'closedBy'
    AND NOT t.metadata ? 'reopenedBy'
    AND NOT EXISTS (SELECT FROM gridex_received_sources.supply_reception_receipts r
      WHERE r.company_id=m.company_id AND r.source_message_id=original_id AND r.object_scope->>'objectId'<>own->>'point'
        AND NOT gridex_regulated_supply.receipt_cancelled_v1(m.company_id,original_id,r.object_scope->>'objectId')
        AND NOT EXISTS (SELECT FROM gridex_received_sources.supply_object_effect_receipts e
          WHERE e.company_id=r.company_id AND e.source_message_id=r.source_message_id
            AND e.first_line_index=r.first_line_index AND e.object_scope=r.object_scope AND e.payload_hash=r.payload_hash));
  RETURN jsonb_build_object('applied',true,'periods',resulting,'previousStates',previous,
    'plans',jsonb_build_array(jsonb_build_object('kind','cancel_receipt','periodId',period.id,
       'originalId',original_id,'originalHash',original_hash,'object',own,'caseId',review_id)));
END $$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.cancel_receipt_v1(public.ediel_messages,uuid,jsonb,jsonb,uuid[]) FROM PUBLIC, anon, authenticated, service_role;

-- Begränsa ändringen till den prövade versionen från 20270120250002.
DO $change$
DECLARE
  target oid:='gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure;
  src text; updated text; definition text; properties jsonb;
  registration constant text:=$a$   entry:=gridex_regulated_supply.receive_production_v1(m.company_id,m.id,p_actor_user_id,p_scope,legal_actor);$a$;
  missing constant text:=$b$   IF coalesce(cardinality(ids),0)<>1 THEN RETURN jsonb_build_object('applied',false,'reason','z04c_exact_original_unavailable');END IF;$b$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc' INTO STRICT src,definition,properties FROM pg_proc p WHERE p.oid=target;
  IF encode(sha256(convert_to(src,'UTF8')),'hex')<>'4216af347e4958fd7c7b3b5101575f21952e3f13953c4bb86892f5694e8de4dd'
    OR strpos(src,registration)=0 OR strpos(src,missing)=0 THEN RAISE EXCEPTION 'production_cancellation_predecessor_changed'; END IF;
  updated:=replace(src,registration,$r$   PERFORM gridex_regulated_supply.lock_graph_v1();
   IF gridex_regulated_supply.receipt_cancelled_v1(m.company_id,m.id,own->>'point') THEN
    RETURN jsonb_build_object('applied',false,'reason','z04d_already_cancelled');
   END IF;
$r$||registration);
  updated:=replace(updated,missing,$c$   IF coalesce(cardinality(ids),0)=0 THEN
    RETURN gridex_regulated_supply.cancel_receipt_v1(m,p_actor_user_id,wire,own,p_source_cohort);
   END IF;
$c$||missing);
  EXECUTE replace(definition,src,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=properties)
    THEN RAISE EXCEPTION 'production_cancellation_catalog_changed'; END IF;
END $change$;
COMMIT;
