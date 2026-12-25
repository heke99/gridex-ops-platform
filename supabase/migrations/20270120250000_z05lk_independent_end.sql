-- r4456: PM.10, NY.63. Select the route per object. A sent request still
-- needs exact matching even if its LI, end minute or authority no longer fits.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_bilateral_prodat.own_z05lk_v1(m public.ediel_messages,own jsonb,recorded boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT coalesce(m.direction='inbound' AND m.message_family='PRODAT' AND m.message_code='Z05'
  AND own->>'reason'='Z23' AND nullif(own->>'point','') IS NOT NULL AND
  CASE WHEN recorded THEN EXISTS (
   SELECT FROM gridex_bilateral_prodat.closure_end_receipts r
   WHERE r.company_id=m.company_id AND r.environment=m.environment AND r.source_message_id=m.id
    AND r.source_object-'registerCount'=own-'registerCount'
  ) ELSE EXISTS (
   SELECT FROM gridex_bilateral_prodat.closure_operations op
   JOIN public.ediel_messages z ON z.company_id=op.company_id AND z.environment=op.environment
    AND z.source_operation_id=op.id::text AND z.direction='outbound' AND z.message_family='PRODAT' AND z.message_code='Z08'
   JOIN public.customer_supply_periods p ON p.company_id=op.company_id AND p.id=op.period_id
   LEFT JOIN gridex_bilateral_prodat.outbound_operations sealed ON sealed.company_id=z.company_id
    AND sealed.environment=z.environment AND sealed.message_id=z.id
   LEFT JOIN public.metering_points point ON point.company_id=p.company_id AND point.id=p.metering_point_id
   WHERE op.company_id=m.company_id AND op.environment=m.environment AND p.source_end_message_id IS NULL
    AND (z.message_sent_at IS NOT NULL OR z.status IN ('sent','acknowledged'))
    AND coalesce(sealed.capability#>>'{objects,0,objectId}',point.ediel_metering_point_id)=own->>'point'
    AND NOT EXISTS (SELECT FROM gridex_bilateral_prodat.closure_end_receipts done
     WHERE done.company_id=op.company_id AND done.environment=op.environment AND done.operation_id=op.id)
  ) END,false)
$$;
REVOKE ALL ON FUNCTION gridex_bilateral_prodat.own_z05lk_v1(public.ediel_messages,jsonb,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 target record;
 original text;
 revised text;
 properties jsonb;
BEGIN
 FOR target IN SELECT * FROM (VALUES
  ('gridex_supply_rescission.apply_supply_before_rescission_v1(uuid,uuid,uuid)'::regprocedure,
   '864c04dfe3440d8686fc0b68a3c10055bb93bc8b21e34952e5118b0c7ff7d62b','route'),
  ('gridex_bilateral_prodat.confirm_closure_end_v1(uuid,uuid,uuid)'::regprocedure,
   'a931e7d5387c69271b8dd914f7eb4bc0eef420c5b9ee378a952531ba302b0a88','confirm'),
  ('gridex_bilateral_prodat.recorded_closure_end_current_v1(uuid,uuid)'::regprocedure,
   'e003b67f5565c2ae6df9345d3be13cba377489bb0782b1ce8b4d5104ce3a3f4c','recorded')
 ) funcs(fn,expected,kind)
 LOOP
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,properties FROM pg_proc p WHERE oid=target.fn;
  IF encode(sha256(convert_to(original,'UTF8')),'hex') IS DISTINCT FROM target.expected THEN
   RAISE EXCEPTION 'z05lk_definition_changed: %',target.fn;
  END IF;
  IF target.kind='route' THEN
   -- Keep the lock order and whole-message subtype guard. A partition
   -- already applied independently cannot acquire a later question on replay.
   revised:=replace(original,'IF prior THEN IF gridex_bilateral_prodat.recorded_closure_end_current_v1',
   $route$IF (EXISTS(SELECT FROM gridex_received_sources.supply_object_partitions done
      WHERE done.company_id=m.company_id AND done.environment=m.environment AND done.source_message_id=m.id)
    AND NOT EXISTS(SELECT FROM gridex_bilateral_prodat.closure_end_receipts r0 WHERE r0.company_id=m.company_id AND r0.source_message_id=m.id))
   OR (NOT prior AND NOT EXISTS(SELECT FROM jsonb_array_elements(w->'objects') o WHERE gridex_bilateral_prodat.own_z05lk_v1(m,o,false))) THEN RETURN gridex_bilateral_prodat.apply_supply_before_closure_v1(p_company_id,p_source_message_id,p_actor_user_id);END IF;
  IF prior THEN IF gridex_bilateral_prodat.recorded_closure_end_current_v1$route$);
   revised:=replace(revised,$old$WHERE o->>'reason'='Z23' LOOP binding:=$old$,
    $new$WHERE gridex_bilateral_prodat.own_z05lk_v1(m,o,false) LOOP binding:=$new$);
  ELSIF target.kind='confirm' THEN
   -- Independent objects keep their own accepted Z04 baseline. Only an
   -- exact match can replace it with a requested closure period.
   revised:=replace(original,$old$IF own->>'reason'='Z23' THEN PERFORM gridex_bilateral_prodat.require_matched_closure_v1$old$,
    $new$IF gridex_bilateral_prodat.own_z05lk_v1(m,own,false) THEN PERFORM gridex_bilateral_prodat.require_matched_closure_v1$new$);
  ELSE
   revised:=replace(original,$old$WHERE own->>'reason'='Z23';$old$,
    $new$WHERE gridex_bilateral_prodat.own_z05lk_v1(m,own,true);
 -- The independent writer records a partition as well as a transition.
 -- A bilateral transition without its receipts cannot use that branch.
 IF own_count=0 THEN
  RETURN m.message_code='Z05' AND t.source_code='Z05'
   AND EXISTS(SELECT FROM jsonb_array_elements(t.source_objects) own WHERE own->>'reason'='Z23')
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(t.source_objects) own WHERE (own->>'reason' IN ('Z22','Z23')) IS NOT TRUE)
   AND NOT EXISTS(SELECT FROM gridex_bilateral_prodat.closure_end_receipts r0 WHERE r0.company_id=c AND r0.source_message_id=s)
   AND EXISTS(SELECT FROM gridex_received_sources.supply_object_partitions done WHERE done.company_id=c AND done.source_message_id=s
    AND done.environment=m.environment AND done.payload_hash=t.payload_hash AND done.result->'applied'='true'::jsonb
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(t.source_objects) own WHERE NOT EXISTS(
      SELECT FROM gridex_received_sources.supply_object_effect_receipts e
      WHERE e.source_message_id=s AND e.company_id=c AND e.environment=m.environment AND e.payload_hash=t.payload_hash
       AND e.canonical_assessment_id=done.canonical_assessment_id AND e.effect_text::jsonb->'wire'=own
       AND done.partition_text::jsonb @> jsonb_build_array(jsonb_build_object('effectReceiptId',e.id,
         'disposition','applied','effectFactsHash',e.effect_hash)))));
 END IF;
 -- Detect a missing receipt even in a mixed source. Compare against
 -- the captured pre-end version, never a later operation for the site.
 IF EXISTS (
  SELECT FROM jsonb_array_elements(t.previous_states) saved
  JOIN gridex_bilateral_prodat.closure_operations op ON op.company_id=c AND op.environment=m.environment
    AND op.period_id::text=saved->>'id' AND op.period_binding->>'market_state_version'=saved->>'market_state_version'
  JOIN public.ediel_messages asked ON asked.company_id=c AND asked.environment=m.environment
    AND asked.direction='outbound' AND asked.message_family='PRODAT' AND asked.message_code='Z08' AND asked.source_operation_id=op.id::text
  JOIN gridex_bilateral_prodat.outbound_operations sealed ON sealed.company_id=c AND sealed.message_id=asked.id
  WHERE asked.message_sent_at<=t.applied_at AND EXISTS (SELECT FROM jsonb_array_elements(t.source_objects) own
    WHERE own->>'reason'='Z23' AND own->>'point'=sealed.capability#>>'{objects,0,objectId}'
    AND NOT gridex_bilateral_prodat.own_z05lk_v1(m,own,true))
 ) THEN RETURN false; END IF;$new$);
  END IF;
  IF revised=original OR (target.kind='route' AND cardinality(string_to_array(revised,'gridex_bilateral_prodat.own_z05lk_v1'))<>3)
   THEN RAISE EXCEPTION 'z05lk_replacement_missing: %',target.fn; END IF;
  EXECUTE replace(pg_get_functiondef(target.fn),original,revised);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target.fn AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=properties)
   THEN RAISE EXCEPTION 'z05lk_properties_changed: %',target.fn; END IF;
 END LOOP;
END $migration$;
COMMIT;
