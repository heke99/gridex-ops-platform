-- E01 / EX-01. Ett bedömt mätvärde och dess ärende sparas i samma transaktion.
-- Förr sparades bedömningen först och ärendet i nästa anrop. Dog körningen däremellan
-- räknades värdet som prövat, och filen blev klar utan att någon fick veta om hindret.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Sparar ärendet som bedömningen kräver och lägger kvittot i bedömningens underlag. Raden är
-- bolagets värde för en källa, punkt, tid och revision, så kvittot gäller just det värdet.
-- Samma hinder delar ett öppet ärende per punkt och leveransperiod eller månad, som tidigare.
CREATE FUNCTION gridex_billing_source.with_gate_review_v1(p_company uuid,p_gate jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  review jsonb:=p_gate->'required_review';
  snapshot jsonb:=CASE WHEN jsonb_typeof(p_gate->'billing_gate_snapshot')='object' THEN (p_gate->'billing_gate_snapshot')-'review' ELSE '{}'::jsonb END;
  source uuid:=nullif(p_gate->>'source_message_id','')::uuid;
  found_ids uuid[];
BEGIN
  p_gate:=(p_gate-'required_review')||jsonb_build_object('billing_gate_snapshot',snapshot);
  IF review IS NULL OR review='null'::jsonb OR p_gate->>'billing_gate_status' IS NOT DISTINCT FROM 'eligible' THEN RETURN p_gate; END IF;
  IF review->>'exempt'='service_company' THEN
    -- Ett energitjänsteföretag har ingen leveransperiod för sina punkter. Inget saknas.
    IF NOT EXISTS(SELECT FROM public.ediel_messages m WHERE (m.company_id,m.id)=(p_company,source)
      AND m.application_reference LIKE '23-DGI-E66-%')
    THEN RAISE EXCEPTION 'billing_gate_review_exemption_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_set(p_gate,'{billing_gate_snapshot,review}',jsonb_build_object('exempt','service_company'));
  END IF;
  IF review->>'issueType' IS NULL OR review->>'issueType' NOT IN ('billing_period_missing','billing_period_conflict','billing_gate_blocked')
    OR review->>'severity' IS NULL OR review->>'severity' NOT IN ('warning','critical')
    OR jsonb_typeof(review->'shared') IS DISTINCT FROM 'boolean' OR jsonb_typeof(review->'identifiers') IS DISTINCT FROM 'object'
    OR nullif(review#>>'{identifiers,meteringPointId}','') IS NULL
  THEN RAISE EXCEPTION 'billing_gate_review_invalid' USING ERRCODE='22023'; END IF;
  -- Två körningar med samma hinder får inte skapa var sitt ärende.
  PERFORM pg_advisory_xact_lock(hashtextextended('billing-review:'||p_company::text||':'||(review->>'issueType')||':'||(review->'identifiers')::text,0));
  SELECT array_agg(i.id ORDER BY i.created_at,i.id) INTO found_ids FROM public.ediel_unresolved_items i
    WHERE i.company_id=p_company AND i.issue_type=review->>'issueType' AND i.status='open'
      AND i.extracted_identifiers @> (review->'identifiers');
  IF cardinality(found_ids)>1 AND NOT (review->'shared')::boolean THEN RAISE EXCEPTION 'billing_unresolved_item_ambiguous'; END IF;
  IF found_ids IS NULL THEN
    INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,extracted_identifiers,suggested_matches,status)
      VALUES(p_company,source,review->>'issueType',review->>'severity',review->'identifiers','[]','open')
      RETURNING ARRAY[id] INTO found_ids;
  END IF;
  RETURN jsonb_set(p_gate,'{billing_gate_snapshot,review}',jsonb_build_object('itemId',found_ids[1]));
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.with_gate_review_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Bedömda värden i en fil som inte går att fakturera och där inget ärende går att hitta.
-- Används innan filen blir klar, och för att lista äldre rader utan att ändra dem.
CREATE FUNCTION gridex_billing_source.values_missing_review_v1(p_company uuid,p_source uuid)
RETURNS TABLE(normalized_value_id uuid,transaction_id text,metering_point_id uuid,period_start timestamptz,period_end timestamptz,reason_codes text[])
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT n.id,n.source_transaction_reference,n.metering_point_id,n.period_start,n.period_end,g.codes
  FROM public.normalized_metering_values n
  CROSS JOIN LATERAL (SELECT coalesce(array_agg(DISTINCT r->>'code'),'{}') codes FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(n.billing_gate_reasons)='array' THEN n.billing_gate_reasons ELSE '[]'::jsonb END) r) g
  WHERE n.company_id=p_company AND n.source_message_id=p_source AND n.revision_status='current'
    AND n.billing_gate_evaluated_at IS NOT NULL AND n.billing_gate_status IS DISTINCT FROM 'eligible'
    AND n.metering_point_id IS NOT NULL
    AND n.billing_gate_snapshot#>>'{review,exempt}' IS NULL
    AND NOT EXISTS(SELECT FROM public.ediel_unresolved_items i
      WHERE i.company_id=p_company AND i.id=(n.billing_gate_snapshot#>>'{review,itemId}')::uuid)
    -- Rader från före kvittot: samma hinder med ett öppet ärende, eller ett som skapades efter bedömningen.
    AND NOT EXISTS(SELECT FROM public.ediel_unresolved_items i
      WHERE i.company_id=p_company AND i.issue_type IN ('billing_period_missing','billing_period_conflict','billing_gate_blocked')
        AND i.extracted_identifiers->>'meteringPointId'=n.metering_point_id::text
        AND (i.status='open' OR i.created_at>=n.billing_gate_evaluated_at)
        AND coalesce(i.extracted_identifiers->>'meterValueId'=n.source_metering_value_id::text,true)
        AND coalesce(i.extracted_identifiers->>'periodMonth'=to_char(n.period_start AT TIME ZONE 'Europe/Stockholm','YYYY-MM'),true)
        AND (i.extracted_identifiers->'reasonCodes' @> to_jsonb(g.codes) AND i.extracted_identifiers->'reasonCodes' <@ to_jsonb(g.codes)
          OR ('supply_source_unqualified'=ANY(g.codes) AND i.extracted_identifiers->'reasonCodes'='["supply_source_unqualified"]'::jsonb)))
    AND NOT EXISTS(SELECT FROM public.ediel_messages m WHERE (m.company_id,m.id)=(p_company,p_source)
      AND m.application_reference LIKE '23-DGI-E66-%')
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.values_missing_review_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $apply$
DECLARE
  target regprocedure; src text; updated text; attributes jsonb; change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)',
     $a$ RETURN gridex_billing_source.gridex_set_metering_billing_gate_before_source_v2(p_company_id,p_metering_value_id,p_normalized_value_id,p_gate);$a$,
     $b$ -- The review that the decision requires is saved here or the decision is not saved at all.
 p_gate:=gridex_billing_source.with_gate_review_v1(p_company_id,p_gate);
 RETURN gridex_billing_source.gridex_set_metering_billing_gate_before_source_v2(p_company_id,p_metering_value_id,p_normalized_value_id,p_gate)
  ||jsonb_strip_nulls(jsonb_build_object('review',p_gate#>'{billing_gate_snapshot,review}'));$b$),
    ('public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)',
     $a$  UPDATE gridex_e66_intake.point_deliveries d SET completed_at=clock_timestamp(),completed_by=p_actor$a$,
     $b$  -- A value without its decision, or without the review that the decision requires, is
  -- evaluated again. The file is free for its next turn and is not finished before that.
  UPDATE public.normalized_metering_values n SET billing_gate_evaluated_at=NULL
    WHERE n.company_id=p_company AND n.id IN (SELECT v.normalized_value_id FROM gridex_billing_source.values_missing_review_v1(p_company,p_source) v
      WHERE NOT EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h
        WHERE (h.source_id,h.transaction_id)=(p_source,v.transaction_id) AND h.closed_at IS NOT NULL));
  IF EXISTS(SELECT FROM gridex_e66_metering_stage.mixed_normalization_receipts r
      JOIN public.normalized_metering_values n ON (n.company_id,n.source_message_id,n.source_transaction_reference)=(p_company,r.source_id,r.transaction_id)
      WHERE r.source_id=p_source AND n.revision_status='current' AND n.billing_gate_evaluated_at IS NULL
        AND NOT EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h
          WHERE (h.source_id,h.transaction_id)=(p_source,r.transaction_id) AND h.closed_at IS NOT NULL)) THEN
    UPDATE gridex_e66_intake.work SET lease_actor=NULL,lease_token=NULL,lease_until=NULL,ready_at=clock_timestamp()
      WHERE source_id=p_source;
    RETURN NULL;
  END IF;
  UPDATE gridex_e66_intake.point_deliveries d SET completed_at=clock_timestamp(),completed_by=p_actor$b$)
  ) c(signature,old_text,new_text) LOOP
    target:=change.signature::regprocedure;
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE p.oid=target;
    IF cardinality(string_to_array(src,change.old_text))<>2 THEN RAISE EXCEPTION 'e66_review_predecessor_changed: %',change.signature; END IF;
    updated:=replace(src,change.old_text,change.new_text);
    EXECUTE replace(pg_get_functiondef(target),src,updated);
    IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attributes)
    THEN RAISE EXCEPTION 'e66_review_attributes_changed: %',change.signature; END IF;
  END LOOP;
END $apply$;
COMMIT;
