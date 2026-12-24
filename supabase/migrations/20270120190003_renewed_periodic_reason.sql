-- r4456: NY.42, NY.46
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Distinguish a proven interval from an active assignment still awaiting
-- permission. Keep the existing pending path when no old end is present.
DO $migration$
DECLARE
 target regprocedure;
 original text; revised text; definition text; props jsonb;
BEGIN
 FOREACH target IN ARRAY ARRAY[
  'gridex_ediel_services.periodic_window_v1(public.ediel_service_assignments,text,text,timestamptz,timestamptz)'::regprocedure,
  'gridex_ediel_services.periodic_reason_projection_v1(uuid,text,uuid)'::regprocedure]
 LOOP
  SELECT prosrc,pg_get_functiondef(oid),to_jsonb(p)-'prosrc' INTO STRICT original,definition,props FROM pg_proc p WHERE oid=target;
  CASE encode(sha256(convert_to(original,'UTF8')),'hex')
   WHEN 'e30900b77103933924a4baef408fd116918456738ad27637f1eee0f80f8a62ce' THEN
    revised:=replace(original,$s$current_assignment THEN 'eligible'$s$,$s$current_assignment THEN 'pending'$s$);
   WHEN 'c0adc3b31a5501af74a7e52cb162eea80cdd2895ea6e70862cab8b56101a5c87' THEN
    revised:=replace(original,'outside_window boolean;', 'outside_window boolean; pending_window boolean; window_customer uuid;');
    revised:=replace(revised,'outside_window:=false;', 'outside_window:=false;pending_window:=false;window_customer:=NULL;');
    revised:=replace(revised,$s$IF window_state='review' OR (window_state='eligible' AND outside_window) OR (window_state='outside' AND reason IS NOT NULL) THEN$s$,
$s$IF window_state='inactive' THEN CONTINUE; END IF;
   IF window_state='outside' THEN outside_window:=true; END IF;
   IF window_state='pending' THEN pending_window:=true; END IF;
   IF window_state='review' OR (outside_window AND
      (pending_window OR (window_customer IS NOT NULL AND window_customer IS DISTINCT FROM a.customer_id))) THEN$s$);
    revised:=replace(revised,$s$IF window_state='outside' THEN outside_window:=true; END IF;
   IF window_state IS DISTINCT FROM 'eligible' THEN CONTINUE; END IF;$s$,
$s$window_customer:=a.customer_id;
   IF window_state='outside' THEN CONTINUE; END IF;$s$);
   ELSE RAISE EXCEPTION 'renewed_periodic_reason_predecessor_changed';
  END CASE;
  EXECUTE replace(definition,original,revised);
  IF revised=original OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=props)
  THEN RAISE EXCEPTION 'renewed_periodic_reason_catalog_changed'; END IF;
 END LOOP;
END $migration$;
COMMIT;
