-- r4456: 23.1. Freeze only the work list. The existing scoped writers decide
-- and persist each point, including its whole supply history and both directions.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_underlay_generation.manual_runs (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  intent_key text NOT NULL,
  request_scope jsonb NOT NULL,
  parts jsonb NOT NULL,
  PRIMARY KEY (company_id,actor_user_id,intent_key)
);
ALTER TABLE gridex_underlay_generation.manual_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_underlay_generation.manual_runs FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_manual_underlay_run_v1(
  p_company_id uuid, p_actor_user_id uuid, p_intent_key text, p_scope jsonb, p_finish boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  work gridex_underlay_generation.manual_runs%ROWTYPE;
  first_day date;
  until_day date;
  first_instant timestamptz;
  until_instant timestamptz;
  receipt jsonb;
  child jsonb;
  pending jsonb;
  part record;
  source_rows bigint := 0;
  ready bigint := 0;
  review bigint := 0;
  results jsonb := '[]'::jsonb;
BEGIN
  PERFORM gridex_underlay_generation.require_request_v1(p_company_id,p_actor_user_id,p_intent_key,p_scope);
  IF p_finish IS NULL OR p_scope->'meteringPointId' IS DISTINCT FROM 'null'::jsonb
    OR p_scope->'customerId' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'billing_underlay_intent_invalid' USING ERRCODE='22023';
  END IF;
  IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'manual_e66_underlay_permission_denied' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':billing-underlay-batch',0));
  receipt:=public.gridex_read_underlay_generation_receipt_v1(p_company_id,p_actor_user_id,p_intent_key,p_scope);
  IF receipt IS NOT NULL THEN RETURN jsonb_build_object('receipt',receipt); END IF;

  SELECT * INTO work FROM gridex_underlay_generation.manual_runs
    WHERE company_id=p_company_id AND actor_user_id=p_actor_user_id AND intent_key=p_intent_key;
  IF NOT FOUND THEN
    IF p_finish THEN RAISE EXCEPTION 'billing_underlay_intent_result_invalid' USING ERRCODE='22023'; END IF;
    first_day:=((p_scope->>'billingMonth')||'-01')::date;
    until_day:=(first_day+interval '1 month')::date;
    -- The engine selects the exact frame for each period. Include both frames
    -- here so that an orphaned value at either month edge still gets reviewed.
    first_instant:=least(first_day::timestamp AT TIME ZONE 'Europe/Stockholm',first_day::timestamp AT TIME ZONE 'Etc/GMT-1');
    until_instant:=greatest(until_day::timestamp AT TIME ZONE 'Europe/Stockholm',until_day::timestamp AT TIME ZONE 'Etc/GMT-1');
    WITH meters AS (
      SELECT metering_point_id AS point FROM public.customer_supply_periods
       WHERE company_id=p_company_id AND status IN ('active','confirmed_by_grid_owner','ending','ended')
         -- loadSupplyPeriods uses the UTC date of Stockholm midnight.
         AND start_date<until_day AND (end_date IS NULL OR end_date>=(first_instant AT TIME ZONE 'UTC')::date)
      UNION
      SELECT metering_point_id FROM public.normalized_metering_values
       WHERE company_id=p_company_id AND revision_status='current' AND billing_status='billable'
         AND billing_gate_status='eligible' AND supply_period_id IS NOT NULL
         AND period_start<until_instant AND period_end>first_instant
      UNION
      SELECT metering_point_id FROM public.billing_underlays
       WHERE company_id=p_company_id AND energy_direction='consumption'
         AND source_system IN ('consumption_estimate','normalized_metering_values+consumption_estimate')
         AND (underlay_year,underlay_month)<(extract(year FROM first_day),extract(month FROM first_day))
    )
    INSERT INTO gridex_underlay_generation.manual_runs(company_id,actor_user_id,intent_key,request_scope,parts)
      SELECT p_company_id,p_actor_user_id,p_intent_key,p_scope,
        coalesce(jsonb_agg(jsonb_build_object('point',point,'key','meter:'||gen_random_uuid()) ORDER BY point),'[]'::jsonb)
      FROM meters RETURNING * INTO work;
    IF EXISTS (SELECT FROM jsonb_array_elements(work.parts) x WHERE x->>'point' IS NULL) THEN
      RAISE EXCEPTION 'billing_underlay_meter_required' USING ERRCODE='22023';
    END IF;
  ELSIF work.request_scope IS DISTINCT FROM p_scope THEN
    RAISE EXCEPTION 'billing_underlay_intent_scope_conflict' USING ERRCODE='22023';
  END IF;

  IF NOT p_finish THEN
    SELECT coalesce(jsonb_agg(x.part ORDER BY x.ordinality),'[]'::jsonb) INTO pending
    FROM jsonb_array_elements(work.parts) WITH ORDINALITY AS x(part,ordinality)
    WHERE NOT EXISTS (SELECT FROM gridex_underlay_generation.receipts r
      WHERE r.company_id=p_company_id AND r.actor_user_id=p_actor_user_id AND r.intent_key=x.part->>'key');
    RETURN jsonb_build_object('pending',pending);
  END IF;

  -- Only receipts assigned by this run can contribute. Read through the normal
  -- retention and ownership checks. No caller-supplied result or underlay id.
  FOR part IN SELECT value->>'key' AS key, value->>'point' AS point FROM jsonb_array_elements(work.parts)
  LOOP
    child:=public.gridex_read_underlay_generation_receipt_v1(p_company_id,p_actor_user_id,part.key,
      p_scope||jsonb_build_object('meteringPointId',part.point));
    IF child IS NULL THEN RAISE EXCEPTION 'billing_underlay_intent_result_invalid' USING ERRCODE='22023'; END IF;
    source_rows:=source_rows+(child->>'sourceRows')::bigint;
    ready:=ready+(child->>'readyForPricing')::bigint;
    review:=review+(child->>'needsReview')::bigint;
    results:=results||(child->'results');
  END LOOP;
  receipt:=jsonb_build_object('billingMonth',p_scope->>'billingMonth','scope',p_scope-'billingMonth',
    'sourceTable','normalized_metering_values','sourceRows',source_rows,'underlays',jsonb_array_length(results),
    'readyForPricing',ready,'needsReview',review,'results',results);
  INSERT INTO gridex_underlay_generation.receipts(company_id,actor_user_id,intent_key,request_scope,result)
    VALUES(p_company_id,p_actor_user_id,p_intent_key,p_scope,receipt);
  DELETE FROM gridex_underlay_generation.manual_runs
    WHERE company_id=p_company_id AND actor_user_id=p_actor_user_id AND intent_key=p_intent_key;
  RETURN jsonb_build_object('receipt',receipt);
END $$;
REVOKE ALL ON FUNCTION public.gridex_manual_underlay_run_v1(uuid,uuid,text,jsonb,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_manual_underlay_run_v1(uuid,uuid,text,jsonb,boolean) TO service_role;
COMMIT;
