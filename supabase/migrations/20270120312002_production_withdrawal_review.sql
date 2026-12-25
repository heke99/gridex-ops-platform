-- r4456: PM.14. Recheck committed withdrawals outside the E66 transaction.
-- A correction can retire a value and supply its replacement in one write.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

CREATE INDEX normalized_production_withdrawals_idx
 ON public.normalized_metering_values (company_id,metering_point_id,period_start)
 WHERE direction='production' AND source_type='ediel_utilts'
   AND revision_status IN ('void','superseded','replaced');

DO $migration$
DECLARE
 target regprocedure:='public.gridex_metering_daily_control_v1(uuid,date,date,timestamptz)'::regprocedure;
 original text;
 props jsonb;
 revised text;
 anchor constant text:='  RETURN jsonb_build_object(';
BEGIN
 SELECT prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,props FROM pg_proc p WHERE oid=target;
 IF encode(sha256(convert_to(original,'UTF8')),'hex')<>'4133d7a2c92feacc538cef4501fec8d61ab0a3e08a476803c57e3a985f7df81b'
    OR cardinality(string_to_array(original,anchor))<>2
 THEN RAISE EXCEPTION 'production_daily_control_source_changed'; END IF;
 revised:=replace(original,anchor,$review$
  DECLARE
    loss record;
    -- The permissions migration may be installed after the daily control.
    source_relation text := CASE WHEN to_regclass('public.normalized_metering_values_readable_v1') IS NULL
      THEN 'public.normalized_metering_values' ELSE 'public.normalized_metering_values_readable_v1' END;
  BEGIN
    FOR loss IN EXECUTE format($withdrawals$
      SELECT DISTINCT w.id,w.metering_point_id,w.supply_period_id,w.measurement_day,sp.customer_id,m.environment
        FROM %s v
        JOIN public.metering_series_watch w
          ON w.company_id=v.company_id AND w.metering_point_id=v.metering_point_id
         AND w.measurement_day=(v.period_start AT TIME ZONE INTERVAL '+01:00')::date
         AND w.status='mottagen' AND w.final_recorded_at IS NOT NULL
        JOIN public.customer_supply_periods sp
          ON sp.company_id=w.company_id AND sp.id=w.supply_period_id
         AND sp.metering_point_id=w.metering_point_id AND sp.customer_id=v.customer_id
         AND (v.supply_period_id IS NULL OR v.supply_period_id=sp.id)
        JOIN public.ediel_messages m ON m.company_id=v.company_id AND m.id=v.source_message_id
         AND m.message_family='UTILTS' AND m.message_code='E66' AND m.direction='inbound'
         AND m.environment IN ('test','production')
        CROSS JOIN LATERAL (SELECT w.measurement_day::timestamp AT TIME ZONE INTERVAL '+01:00' AS day_start) d
       WHERE v.company_id=$1 AND v.direction='production' AND v.source_type='ediel_utilts'
         AND v.revision_status IN ('void','superseded','replaced') AND v.status<>'quarantined'
         AND v.created_at<=w.last_checked_at AND v.updated_at>=w.last_checked_at
         AND v.period_end-v.period_start=interval '15 minutes' AND mod(extract(epoch FROM v.period_start),900)=0
         AND v.quantity_kwh>=0 AND v.quantity_kwh<'Infinity'::numeric
         AND public.gridex_metering_value_is_final_v1(v.source_type,v.quality_status)
         AND (w.received_message_id IS NULL OR EXISTS(
           SELECT FROM public.ediel_messages origin WHERE origin.company_id=w.company_id
             AND origin.id=w.received_message_id AND origin.environment=m.environment))
         AND NOT EXISTS(SELECT FROM public.ediel_rule_reviews r WHERE r.company_id=w.company_id
           AND r.rule_id='PM.14' AND r.subject_type='production_withdrawal' AND r.subject_key=w.id::text)
         AND public.gridex_metering_supply_period_match_v1(
           w.company_id,w.metering_point_id,d.day_start,d.day_start+interval '24 hours')->>'supplyPeriodId'=sp.id::text
         AND EXISTS(SELECT FROM public.gridex_metering_day_direction_v1(
           w.company_id,w.metering_point_id,sp.customer_id,d.day_start,d.day_start+interval '24 hours') dir
           WHERE dir.direction='production')
         -- The exact quarter must lack a final replacement. A gap elsewhere
         -- on the same day cannot attribute this withdrawal to that gap.
         AND (SELECT s.final_seconds FROM public.gridex_metering_day_state_v1(
           w.company_id,w.metering_point_id,sp.customer_id,v.period_start,v.period_end) s)<900
       ORDER BY w.id
    $withdrawals$,source_relation) USING p_company_id LOOP
      PERFORM public.gridex_ediel_rule_review_record_v1(p_company_id,NULL,jsonb_build_object(
        'environment',loss.environment,'ruleId','PM.14','ruleEdition','R44.5.6',
        'subjectType','production_withdrawal','subjectKey',loss.id::text,
        'meteringPointId',loss.metering_point_id,'status','action_required',
        'inputRefs',jsonb_build_object('customerId',loss.customer_id,'watchId',loss.id,
          'supplyPeriodId',loss.supply_period_id,'measurementDay',loss.measurement_day),
        'outcome',jsonb_build_object('result','production_day_withdrawn')));
    END LOOP;
  END;
$review$||anchor);
 EXECUTE replace(pg_get_functiondef(target),original,revised);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=props)
 THEN RAISE EXCEPTION 'production_daily_control_properties_changed'; END IF;
END
$migration$;
COMMIT;
