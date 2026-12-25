-- r4456: PM.10, NY.63. Delivery stops at the exclusive market instant.
-- Date-only periods keep their inclusive end. The previous statement
-- remains in scope even when a correction removes the whole month.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
 scope_fn regprocedure:='gridex_production_settings.compensation_scope_v1(uuid,text,uuid)';
 inputs_fn regprocedure:='gridex_production_settings.compensation_inputs_v1(uuid,text,uuid)';
 scope text:=pg_get_functiondef(scope_fn);
 inputs text:=pg_get_functiondef(inputs_fn);
 old_start text:='coalesce(p.actual_start_date,p.start_date)';
 old_end text:='coalesce(p.actual_end_date,p.end_date';
 old_proof text:='proof WHERE NOT p.cancelled';
 old_overlap text:=$old$AND coalesce(other.actual_start_date,other.start_date)<=p.last_day
      AND coalesce(other.actual_end_date,other.end_date,p.last_day)>=p.first_day$old$;
BEGIN
 IF cardinality(string_to_array(scope,old_start))<>3 OR cardinality(string_to_array(scope,old_end))<>3
  OR cardinality(string_to_array(inputs,old_proof))<>2 OR cardinality(string_to_array(inputs,old_overlap))<>2
 THEN RAISE EXCEPTION 'production_delivery_window_source_changed'; END IF;

 -- Calculate the local day of the last delivered instant for both the
 -- month selector and its date range. No fixed 24-hour day is assumed.
 scope:=replace(scope,old_start,$new$coalesce((p.market_start_at AT TIME ZONE 'Europe/Stockholm')::date,p.actual_start_date,p.start_date)$new$);
 scope:=replace(scope,old_end,$new$coalesce(((p.market_end_at-interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm')::date,p.actual_end_date,p.end_date$new$);
 EXECUTE scope;

 -- A partial day cannot qualify a complete day of measurements. Leave
 -- the statement visible for review without making its values eligible.
 inputs:=replace(inputs,old_proof,old_proof||$new$
    AND EXISTS (SELECT FROM public.customer_supply_periods own
     WHERE own.company_id=p_company_id AND own.id=p.id
      AND (own.market_start_at IS NULL OR own.market_start_at<=p.from_at)
      AND (own.market_end_at IS NULL OR own.market_end_at>=p.until_at))$new$);
 -- During a handover, adjacent periods touch but do not overlap.
 EXECUTE replace(inputs,old_overlap,$new$AND coalesce(other.market_start_at,
        coalesce(other.actual_start_date,other.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm')<p.until_at
      AND coalesce(other.market_end_at,
        (coalesce(other.actual_end_date,other.end_date,p.last_day)+1)::timestamp AT TIME ZONE 'Europe/Stockholm')>p.from_at$new$);
END $migration$;
COMMIT;
