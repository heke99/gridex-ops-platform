-- SV.11: larmmejlet ska säga att mottagaren är fel, inte att någon ska avgöra vem meddelandet gäller.
--
-- Bara valet av larmtyp ändras. Äldre larm ligger i gridex_ops_alarm_mail_queue_sources_v1 när 20261227100000 är körd,
-- annars i gridex_ops_alarm_mail_queue_v1. Ägare och rättigheter ändras inte.
DO $patch$
DECLARE
  target constant regprocedure := coalesce(to_regprocedure('public.gridex_ops_alarm_mail_queue_sources_v1()'), to_regprocedure('public.gridex_ops_alarm_mail_queue_v1()'));
  renamed constant boolean := to_regprocedure('public.gridex_ops_alarm_mail_queue_sources_v1()') IS NOT NULL;
  before_md5 constant text := CASE WHEN renamed THEN 'feb77d87cd1b785d4ca8dfc275a463fe' ELSE 'a73ea59401abca0150948ad6e171ecb6' END;
  after_md5 constant text := CASE WHEN renamed THEN 'fe373207873400ca02fffc58d664ea39' ELSE '96fc2be2a7c7f2005bd02610bb01deb1' END;
  old_text constant text := $a$= 'mandate_missing' THEN 'mandate_missing' ELSE 'party_unclear' END$a$;
  new_text constant text := $b$= 'mandate_missing' THEN 'mandate_missing' WHEN i.extracted_identifiers #>> '{responseRisk,cause}' = 'wrong_recipient' THEN 'wrong_recipient' ELSE 'party_unclear' END$b$;
  actual text;
BEGIN
  SELECT md5(prosrc) INTO actual FROM pg_catalog.pg_proc WHERE oid = target;
  IF actual = after_md5 THEN RETURN; END IF;
  IF actual IS DISTINCT FROM before_md5 THEN RAISE EXCEPTION 'ops_alarm_wrong_recipient_prerequisite_changed:%:%', target, actual USING ERRCODE = '55000'; END IF;
  EXECUTE replace(pg_get_functiondef(target), old_text, new_text);
  SELECT md5(prosrc) INTO actual FROM pg_catalog.pg_proc WHERE oid = target;
  IF actual IS DISTINCT FROM after_md5 THEN RAISE EXCEPTION 'ops_alarm_wrong_recipient_patch_failed:%:%', target, actual USING ERRCODE = '55000'; END IF;
END
$patch$;
