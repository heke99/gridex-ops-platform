-- r4456: 13.7c, PM.10, NY.63
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- The last supply day of an administrative move-out is inclusive. Use
-- the same fixed market clock for attribution, the receipt and both writes.
-- Preserve the separate civil rules for other terminations and price dates.
DO $windows$
DECLARE
 spec record;
 before_body text;
 after_body text;
 attributes jsonb;
 close_expr constant text:=$e$(period.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm'$e$;
 supply_expr constant text:=$e$(sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm'$e$;
 contract_expr constant text:=$e$(left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm'$e$;
 fallback_expr constant text:=$e$(coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm'$e$;
 market_expr constant text:=$e$(period.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00'$e$;
BEGIN
 FOR spec IN SELECT * FROM (VALUES
   ('gridex_received_sources.planned_move_out_supply_window_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)'::regprocedure,
     close_expr, market_expr),
   ('gridex_billing_source.planned_move_out_close_receipt_v1(public.customer_supply_periods,public.customer_contracts)'::regprocedure,
     close_expr, market_expr),
   ('public.gridex_metering_supply_period_match_v1(uuid,uuid,timestamptz,timestamptz)'::regprocedure,
     fallback_expr, $e$CASE WHEN sp.source='ediel_qualified_source' AND sp.source_process='supplier_switch_confirmation'
       AND sp.source_message_id IS NOT NULL AND sp.source_end_message_id IS NULL AND sp.actual_end_date IS NULL
       AND sp.status IN ('active','confirmed_by_grid_owner') AND sp.market_start_at IS NOT NULL
       AND sp.metadata->>'planned_end_source'='customer_lifecycle_close'
       AND sp.metadata->>'planned_end_reason'='move_out' AND sp.metadata->>'planned_end_recorded_at' IS NOT NULL
       THEN (sp.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00'
       ELSE $e$||fallback_expr||' END')
 ) AS changes(target,needle,replacement)
 UNION ALL
 SELECT target,needle,'CASE WHEN planned_move_out'||extra||
   $e$ THEN (sp.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00' ELSE $e$||needle||' END'
 FROM (VALUES
   ('public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)'::regprocedure),
   ('public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)'::regprocedure)
 ) AS writers(target)
 CROSS JOIN (VALUES
   (supply_expr,''),
   (contract_expr,$e$ AND left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date=sp.end_date$e$)
 ) AS bounds(needle,extra)
 LOOP
   SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT before_body,attributes FROM pg_proc p WHERE oid=spec.target;
   IF cardinality(string_to_array(before_body,spec.needle))<>2 THEN
     RAISE EXCEPTION 'planned_move_out_predecessor_changed %',spec.target;
   END IF;
   after_body:=replace(before_body,spec.needle,spec.replacement);
   EXECUTE replace(pg_get_functiondef(spec.target),before_body,after_body);
   IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=spec.target AND p.prosrc=after_body AND to_jsonb(p)-'prosrc'=attributes)
   THEN RAISE EXCEPTION 'planned_move_out_attributes_changed %',spec.target; END IF;
 END LOOP;
END $windows$;
COMMIT;
