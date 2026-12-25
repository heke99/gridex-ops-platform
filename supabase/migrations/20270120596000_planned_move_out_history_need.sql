-- r4456: 13.7d, PM.10, NY.54, NY.63
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Missing values before an announced move-out must be checked against the same
-- fixed market clock as attribution and both writes (20270120577101).
-- Every other supply period keeps its present rule. No check is removed.
DO $history$
DECLARE
 target constant regprocedure:='gridex_underlay_generation.require_history_needs_v1(uuid,jsonb,jsonb)'::regprocedure;
 needle constant text:=$n$      expected_end := month_end;
    ELSE
$n$;
 replacement constant text:=$r$      expected_end := month_end;
    ELSIF supply.source='ediel_qualified_source' AND supply.source_process='supplier_switch_confirmation'
      AND supply.source_message_id IS NOT NULL AND supply.source_end_message_id IS NULL AND supply.actual_end_date IS NULL
      AND supply.status IN ('active','confirmed_by_grid_owner') AND supply.market_start_at IS NOT NULL AND isfinite(supply.market_start_at)
      AND supply.metadata->>'planned_end_source'='customer_lifecycle_close'
      AND supply.metadata->>'planned_end_reason'='move_out' AND supply.metadata->>'planned_end_recorded_at' IS NOT NULL
      AND supply.end_date IS NOT NULL THEN
      -- The announced day is the last day of supply. An earlier market end still limits it.
      month_start := month_day::timestamp AT TIME ZONE INTERVAL '+01:00';
      month_end := (month_day + interval '1 month') AT TIME ZONE INTERVAL '+01:00';
      expected_start := greatest(month_start, date_trunc('milliseconds', supply.market_start_at));
      expected_end := least(month_end, (supply.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00',
        date_trunc('milliseconds', supply.market_end_at));
    ELSE
$r$;
 before_body text;
 after_body text;
 attributes jsonb;
BEGIN
 SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT before_body,attributes FROM pg_proc p WHERE oid=target;
 IF cardinality(string_to_array(before_body,needle))<>2 THEN
   RAISE EXCEPTION 'planned_move_out_history_need_predecessor_changed';
 END IF;
 after_body:=replace(before_body,needle,replacement);
 EXECUTE replace(pg_get_functiondef(target),before_body,after_body);
 IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=after_body AND to_jsonb(p)-'prosrc'=attributes)
 THEN RAISE EXCEPTION 'planned_move_out_history_need_attributes_changed'; END IF;
END $history$;
COMMIT;
