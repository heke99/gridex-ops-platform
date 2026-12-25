-- r4456: 13.7e, PM.10, NY.54, NY.63
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- 1. A supply with a confirmed market end is limited by its exact market instants,
--    as the billing segment already is.
-- 2. An ongoing supply may use the Swedish calendar month only when the same civil
--    month authority that the billing run reads confirms it here as well.
-- 3. Every need is checked. All refused needs are named in DETAIL, so that the caller
--    can hold those customers. Any refusal still stops this write.
DO $history$
DECLARE
 target constant regprocedure:='gridex_underlay_generation.require_history_needs_v1(uuid,jsonb,jsonb)'::regprocedure;
 needles constant text[]:=ARRAY[
$n$  expected_end timestamptz;
BEGIN
  FOR result_row IN SELECT value FROM jsonb_array_elements(p_results) WHERE value ? 'historyNeed' LOOP
    need := result_row->'historyNeed';
$n$,
$n$      AND s.status IN ('active','confirmed_by_grid_owner','ended') FOR SHARE;
$n$,
$n$      expected_end := month_end;
    ELSIF $n$,
$n$        date_trunc('milliseconds', supply.market_end_at));
    ELSE
$n$,
$n$      RAISE EXCEPTION 'billing_underlay_history_need_period_changed' USING ERRCODE='22023';
    END IF;
  END LOOP;
$n$];
 replacements constant text[]:=ARRAY[
$r$  expected_end timestamptz;
  need_position integer;
  refused jsonb := '[]'::jsonb;
BEGIN
  FOR result_row, need_position IN SELECT value,ordinality::integer-1 FROM jsonb_array_elements(p_results) WITH ORDINALITY WHERE value ? 'historyNeed' ORDER BY ordinality LOOP
   BEGIN
    need := result_row->'historyNeed';
$r$,
$r$      AND (s.status IN ('active','confirmed_by_grid_owner','ended')
        OR (s.status='ending' AND s.source_end_message_id IS NOT NULL AND s.end_date IS NOT NULL
          AND isfinite(s.market_start_at) AND isfinite(s.market_end_at) AND s.market_start_at<s.market_end_at)) FOR SHARE;
$r$,
$r$      expected_end := month_end;
      IF requested_start IS DISTINCT FROM expected_start OR requested_end IS DISTINCT FROM expected_end THEN
        -- The calendar month needs its own proof: one sent and current request for that month.
        month_start := month_day::timestamp AT TIME ZONE 'Europe/Stockholm';
        month_end := (month_day + interval '1 month') AT TIME ZONE 'Europe/Stockholm';
        IF requested_start = greatest(month_start, date_trunc('milliseconds', supply.market_start_at)) AND requested_end = month_end
          AND EXISTS (SELECT FROM public.gridex_read_billing_civil_month_authority_v1(p_company_id,month_day,ARRAY[supply.id]) a
            WHERE a.period_id=supply.id AND a.source_message_id=supply.source_message_id AND a.market_start_at=supply.market_start_at) THEN
          expected_start := requested_start;
          expected_end := requested_end;
        END IF;
      END IF;
    ELSIF $r$,
$r$        date_trunc('milliseconds', supply.market_end_at));
    ELSIF supply.status IN ('ending','ended') AND isfinite(supply.market_end_at) THEN
      -- Hours outside the exact market instants had no supply.
      month_start := month_day::timestamp AT TIME ZONE 'Europe/Stockholm';
      month_end := (month_day + interval '1 month') AT TIME ZONE 'Europe/Stockholm';
      expected_start := greatest(month_start, supply.start_date::timestamp AT TIME ZONE 'Europe/Stockholm',
        CASE WHEN isfinite(supply.market_start_at) THEN date_trunc('milliseconds', supply.market_start_at) END);
      expected_end := least(month_end, (supply.end_date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm',
        date_trunc('milliseconds', supply.market_end_at));
    ELSE
$r$,
$r$      RAISE EXCEPTION 'billing_underlay_history_need_period_changed' USING ERRCODE='22023';
    END IF;
   EXCEPTION
    WHEN invalid_parameter_value THEN
      IF SQLERRM NOT IN ('billing_underlay_history_need_invalid','billing_underlay_history_need_scope_changed','billing_underlay_history_need_period_changed') THEN RAISE; END IF;
      refused := refused || jsonb_build_object('position',need_position,'reason',SQLERRM);
    WHEN lock_not_available THEN
      refused := refused || jsonb_build_object('position',need_position,'reason','billing_underlay_history_need_busy');
   END;
  END LOOP;
  IF refused <> '[]'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE=refused#>>'{0,reason}',
      DETAIL=jsonb_build_object('companyId',p_company_id,'refused',refused)::text;
  END IF;
$r$];
 before_body text;
 after_body text;
 attributes jsonb;
BEGIN
 SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT before_body,attributes FROM pg_proc p WHERE oid=target;
 after_body:=before_body;
 FOR i IN 1..array_length(needles,1) LOOP
   IF cardinality(string_to_array(after_body,needles[i]))<>2 THEN
     RAISE EXCEPTION 'exact_supply_history_need_predecessor_changed';
   END IF;
   after_body:=replace(after_body,needles[i],replacements[i]);
 END LOOP;
 EXECUTE replace(pg_get_functiondef(target),before_body,after_body);
 IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=after_body AND to_jsonb(p)-'prosrc'=attributes)
 THEN RAISE EXCEPTION 'exact_supply_history_need_attributes_changed'; END IF;
END $history$;
COMMIT;
