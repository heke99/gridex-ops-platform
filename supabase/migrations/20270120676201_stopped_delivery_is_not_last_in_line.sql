-- r4456, 25.30c: när en leverans i mitten av kön stoppades (Ångra eller ignorera) räknades den fortfarande som väntare. Nästa
-- leverans fick då ingen att vänta på och gick före den första. Bara väntare som själva kan levereras räknas. Bygger på 20270120670311.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;
DO $change$
DECLARE
  v_body text := pg_get_functiondef('gridex_invoice_file_archive.keep_partner_order_tg_v1()'::regprocedure);
  v_old constant text := 'WHERE f.waits_for = x.id)';
BEGIN
  IF cardinality(string_to_array(v_body,v_old)) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'partner_invoice_line_predecessor_changed' USING ERRCODE='55000';
  END IF;
  EXECUTE replace(v_body,v_old,'WHERE f.waits_for = x.id AND f.status IN (''queued'', ''failed'', ''processing'', ''blocked_tenant_state''))');
END $change$;
COMMIT;
