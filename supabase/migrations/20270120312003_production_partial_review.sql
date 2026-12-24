-- r4456: PM.14, NY.61. Only the scheduled control writes a review. Its
-- transaction is independent of receipt, acknowledgment and mailbox state.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_utilts_binding.review_partial_production_v1(p_company uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
  reply record;
BEGIN
  FOR reply IN
    WITH requests AS MATERIALIZED (
      SELECT q.id,q.customer_id,q.metering_point_id,q.site_id,q.request_scope,
        q.response_payload->>'e66CoverageState' AS coverage_state
      FROM public.grid_owner_data_requests q
      JOIN public.metering_points mp ON (mp.company_id,mp.id,mp.customer_id)
        =(q.company_id,q.metering_point_id,q.customer_id)
      WHERE q.company_id=p_company AND q.request_scope IN ('meter_values','billing_underlay')
        AND q.status<>'cancelled' AND coalesce(mp.product_direction,mp.measurement_type)='production'
    ), sources AS (
      -- A synchronized request may have more than one ordinary response.
      SELECT q.id,q.customer_id,q.metering_point_id,m.environment,m.id AS source_id,false AS mixed
      FROM requests q JOIN public.ediel_messages m
        ON (m.company_id,m.grid_owner_data_request_id,m.customer_id,m.metering_point_id)
          =(p_company,q.id,q.customer_id,q.metering_point_id)
        AND m.site_id IS NOT DISTINCT FROM q.site_id
      WHERE q.coverage_state='partial'
        AND (m.direction,m.message_standard,m.message_family,m.message_code)=('inbound','edifact','UTILTS','E66')
        AND EXISTS (
          SELECT FROM gridex_utilts_binding.metering_application_receipts r
          JOIN public.metering_values v ON (v.company_id,v.id,v.source_request_id,v.customer_id,v.metering_point_id)
            =(p_company,r.value_id,q.id,q.customer_id,q.metering_point_id)
          JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
            =(p_company,r.environment,r.source_message_id,r.transaction_id)
          WHERE (r.company_id,r.environment,r.source_message_id)=(p_company,m.environment,m.id)
            AND a.disposition='accepted' AND a.persistence_status='persisted'
            AND v.is_current AND v.revision_status='current')
      UNION
      -- Mixed replies have no direct request pointer. Their own sealed
      -- transaction establishes the request and customer after childEffects.
      SELECT q.id,q.customer_id,q.metering_point_id,b.environment,b.source_id,true AS mixed
      FROM requests q JOIN gridex_e66_intake.mixed_e73_request_basis b
        ON (b.company_id,b.request_id)=(p_company,q.id)
      JOIN public.ediel_messages m ON (m.company_id,m.id,m.environment)=(p_company,b.source_id,b.environment)
      WHERE (m.direction,m.message_standard,m.message_family,m.message_code)=('inbound','edifact','UTILTS','E66')
        AND b.evidence->>'requestScope'=q.request_scope AND jsonb_array_length(b.evidence->'childEffects')>0
    ), pending AS MATERIALIZED (
      SELECT s.* FROM sources s WHERE NOT EXISTS (
        SELECT FROM public.ediel_rule_reviews r WHERE r.company_id=p_company AND r.rule_id='PM.14'
          AND r.subject_type='production_partial' AND r.subject_key=s.id::text||'/'||s.source_id::text)
    ), ranges AS MATERIALIZED (
      SELECT k.*,gridex_utilts_binding.e73_sent_request_range_v1(p_company,k.id,k.environment) AS sent
      FROM (SELECT DISTINCT id,environment FROM pending ORDER BY id,environment) k
    ), gaps AS MATERIALIZED (
      SELECT g.id,g.environment,g.sent FROM ranges g
      WHERE g.sent IS NOT NULL AND NOT isempty(g.sent)
        AND NOT isempty(tstzmultirange(g.sent)-gridex_utilts_binding.e66_business_coverage_v1(
          p_company,g.id,g.environment,g.sent))
    )
    -- Revalidate the individual source only for a remaining gap. An
    -- unrelated source on the same request cannot supply this evidence.
    SELECT s.* FROM pending s JOIN gaps g USING(id,environment)
    WHERE NOT s.mixed OR EXISTS (
      SELECT FROM gridex_e66_intake.mixed_e73_request_basis b
      WHERE (b.company_id,b.request_id,b.environment,b.source_id)=(p_company,s.id,s.environment,s.source_id)
        AND ((b.evidence->>'requestedFrom')::timestamptz,(b.evidence->>'requestedUntil')::timestamptz)
          =(lower(g.sent),upper(g.sent))
        AND b.evidence=gridex_e66_intake.read_mixed_e73_evidence_v1(
          p_company,b.environment,b.source_id,b.actor_id,b.transaction_id))
    ORDER BY s.id,s.source_id
  LOOP
    PERFORM public.gridex_ediel_rule_review_record_v1(p_company,NULL,jsonb_build_object(
      'environment',reply.environment,'ruleId','PM.14','ruleEdition','R44.5.6',
      'subjectType','production_partial','subjectKey',reply.id::text||'/'||reply.source_id::text,
      'meteringPointId',reply.metering_point_id,'status','action_required',
      'inputRefs',jsonb_build_object('customerId',reply.customer_id,'requestId',reply.id,'sourceMessageId',reply.source_id),
      'outcome',jsonb_build_object('result','production_response_partial')));
  END LOOP;
END
$$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.review_partial_production_v1(uuid)
  FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
  target regprocedure:='public.gridex_metering_daily_control_v1(uuid,date,date,timestamptz)'::regprocedure;
  original text;
  props jsonb;
  revised text;
  anchor constant text:='  RETURN jsonb_build_object(';
BEGIN
  SELECT prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,props FROM pg_proc p WHERE oid=target;
  IF encode(sha256(convert_to(original,'UTF8')),'hex')<>'c4de266be1dfebef62572e4e95cb2000e7a139275a1b3fd9d3dc451228caaabe'
     OR cardinality(string_to_array(original,anchor))<>2
  THEN RAISE EXCEPTION 'production_withdrawal_control_source_changed'; END IF;
  revised:=replace(original,anchor,$review$
  PERFORM gridex_utilts_binding.review_partial_production_v1(p_company_id);
$review$||anchor);
  EXECUTE replace(pg_get_functiondef(target),original,revised);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=props)
  THEN RAISE EXCEPTION 'production_partial_control_properties_changed'; END IF;
END
$migration$;
COMMIT;
