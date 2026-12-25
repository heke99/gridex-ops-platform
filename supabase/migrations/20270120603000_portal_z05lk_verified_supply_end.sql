-- 21.3. Läs det mottagna, verkställda avslutet för samma period som Z04.
-- Använd kvittot i den skrivskyddade ögonblicksbilden. Inga lås eller omskrivningar av leveransdata.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

DO $portal$
DECLARE
  target constant regprocedure := 'public.gridex_portal_verified_supply_ends_v1(uuid,uuid,uuid[])'::regprocedure;
  prior text;
  attrs jsonb;
  updated text;
  contract_anchor constant text := $contract$AND (contract.status IN ('signed', 'active')$contract$;
  moved constant text := $moved$
        OR (contract.status = 'terminated' AND contract.termination_reason = 'move_out'
          AND EXISTS (
            SELECT FROM jsonb_populate_recordset(NULL::public.customer_supply_periods,end_receipt.previous_states) previous
            WHERE (previous.company_id, previous.customer_id, previous.metering_point_id, previous.id)
                = (p.company_id, p.customer_id, p.metering_point_id, p.id)
              AND end_receipt.source_objects @> jsonb_build_array(jsonb_build_object(
                'reason','Z23','point',n.source_object->>'point'))
              AND gridex_received_sources.planned_move_out_supply_window_v1(
                previous, contract, p.market_start_at, p.market_end_at)
          ))$moved$;
  needle constant text := $before$
      AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(end_receipt.source_objects) o
        WHERE (o->>'reason' = 'Z22') IS NOT TRUE
           OR gridex_supply_rescission.has_end_selector_v1(ending, o)
      )$before$;
  replacement constant text := $after$
      AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(end_receipt.source_objects) o
        WHERE (o->>'reason' IN ('Z22', 'Z23')) IS NOT TRUE
           OR gridex_supply_rescission.has_end_selector_v1(ending, o)
      )
      AND (
        -- Keep the original route for ordinary supplier changes.
        NOT (end_receipt.source_objects @> '[{"reason":"Z23"}]'::jsonb)
        OR (
          -- Bind an independently received end to exactly one applied object,
          -- its accepted partition and the very period whose end we project.
          SELECT count(*) = 1
          FROM gridex_received_sources.supply_object_partitions done
          JOIN gridex_received_sources.supply_object_effect_receipts e
            USING (company_id, environment, source_message_id, payload_hash, canonical_assessment_id)
          CROSS JOIN LATERAL jsonb_array_elements(end_receipt.source_objects) o
          WHERE (done.company_id, done.environment, done.source_message_id, done.payload_hash)
              = (p.company_id, ending.environment, ending.id, end_receipt.payload_hash)
            AND done.result->'applied' = 'true'::jsonb
            AND done.partition_text::jsonb @> jsonb_build_array(jsonb_build_object(
              'effectReceiptId',e.id,'effectFactsHash',e.effect_hash,'disposition','applied','object',e.object_scope))
            AND e.effect_text::jsonb->>'owner' = 'inbound-supply-object-v1'
            AND e.effect_text::jsonb->'object' = e.object_scope
            AND e.effect_text::jsonb->'wire' = o
            AND (contract.termination_reason IS DISTINCT FROM 'move_out' OR o->>'reason' = 'Z23')
            AND e.effect_text::jsonb->'resultingStates' @> jsonb_build_array(jsonb_build_object(
              'id',p.id,'company_id',p.company_id,'customer_id',p.customer_id,'metering_point_id',p.metering_point_id))
            AND o->>'point' = n.source_object->>'point'
            AND o->>'identityAgency' = n.source_object->>'identityAgency'
            AND o->>'customerIdentity' = n.source_object->>'customerIdentity'
            AND o->>'gridArea' = n.source_object->>'gridArea'
            AND gridex_received_sources.permission_time_v1(o->>'end') = p.market_end_at
            AND gridex_received_sources.permission_date_v1(o->>'end') = p.end_date
        )
      )$after$;
BEGIN
  SELECT p.prosrc, to_jsonb(p)-'prosrc' INTO STRICT prior, attrs FROM pg_proc p WHERE oid=target;
  IF cardinality(string_to_array(prior,needle)) <> 2 OR cardinality(string_to_array(prior,contract_anchor)) <> 2 THEN
    RAISE EXCEPTION 'portal_verified_supply_ends_predecessor_changed';
  END IF;
  updated := replace(replace(prior,needle,replacement),contract_anchor,contract_anchor||moved);
  EXECUTE replace(pg_get_functiondef(target),prior,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs) THEN
    RAISE EXCEPTION 'portal_verified_supply_ends_properties_changed';
  END IF;
END $portal$;

-- DTM 93 anger den första tidpunkt då leveransen inte längre gäller.
-- Bara det verifierade slutet har denna gräns. Äldre perioder hanteras som tidigare.
DO $delivery$
DECLARE
  target constant regprocedure := 'public.gridex_list_portal_contract_delivery_ends_v1(uuid,uuid[],uuid[])'::regprocedure;
  prior text;
  attrs jsonb;
  updated text;
  needle constant text := 'p.end_date AS last_delivery_date,ended.effective_end_at AS market_end_at';
  replacement constant text := $lastday$((ended.effective_end_at AT TIME ZONE INTERVAL '+01:00')
      - interval '1 microsecond')::date AS last_delivery_date,ended.effective_end_at AS market_end_at$lastday$;
BEGIN
  SELECT p.prosrc, to_jsonb(p)-'prosrc' INTO STRICT prior, attrs FROM pg_proc p WHERE oid=target;
  IF cardinality(string_to_array(prior,needle)) <> 2 THEN
    RAISE EXCEPTION 'portal_contract_delivery_ends_predecessor_changed';
  END IF;
  updated := replace(prior,needle,replacement);
  EXECUTE replace(pg_get_functiondef(target),prior,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs) THEN
    RAISE EXCEPTION 'portal_contract_delivery_ends_properties_changed';
  END IF;
END $delivery$;
COMMIT;
