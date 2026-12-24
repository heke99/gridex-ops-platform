-- r4456: NY.42, NY.46. Only compare customer identities for candidates
-- that still participate in the period. Storage rechecks the linked grant.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
 target regprocedure:='gridex_ediel_services.periodic_reason_projection_v1(uuid,text,uuid)';
 original text; revised text; definition text; props jsonb;
 guard constant text:=$s$IF window_state='review' OR (outside_window AND
      (pending_window OR (window_customer IS NOT NULL AND window_customer IS DISTINCT FROM a.customer_id))) THEN$s$;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid),to_jsonb(p)-'prosrc' INTO STRICT original,definition,props FROM pg_proc p WHERE oid=target;
 IF encode(sha256(convert_to(original,'UTF8')),'hex')<>'2c51931609f90c258a9ef54f237cd016beeea3b50ff45dbf86186587f77fc34d'
    OR cardinality(string_to_array(original,guard))<>2
 THEN RAISE EXCEPTION 'periodic_customer_predecessor_changed'; END IF;
 revised:=replace(original,guard,$s$IF window_state='review' OR (outside_window AND pending_window)
      OR (window_state<>'outside' AND window_customer IS NOT NULL AND window_customer IS DISTINCT FROM a.customer_id) THEN$s$);
 revised:=replace(revised,$s$window_customer:=a.customer_id;
   IF window_state='outside' THEN CONTINUE; END IF;$s$,
 $s$IF window_state='outside' THEN CONTINUE; END IF;
   window_customer:=a.customer_id;$s$);
 IF position($s$IF window_state='outside' THEN CONTINUE; END IF;
   window_customer:=a.customer_id;$s$ in revised)=0
 THEN RAISE EXCEPTION 'periodic_customer_order_changed'; END IF;
 EXECUTE replace(definition,original,revised);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=props)
 THEN RAISE EXCEPTION 'periodic_customer_catalog_changed'; END IF;
END $migration$;
COMMIT;
