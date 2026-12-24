-- r4456: PM.14, NY.61. A historical actor identifies the qualification,
-- not the caller of today's control. Keep the public authorization gates.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $sealed$
DECLARE
  item record;
  body text;
  definition text;
  private_name text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.gridex_match_e66_to_sent_e73_reference_v1(uuid,text,uuid,text)','1c1fc90a6702dfe61e176379bc14ca2058f23428a38b79221359783a3f4353d2','match_sealed_reference_v1'),
    ('public.gridex_read_sent_e73_period_v1(uuid,uuid,text,uuid)','576d7cd33ceb17d72fcfbedf70971a6854e7178a5730611a6d1ac11f7b902de9','read_sealed_period_v1'),
    ('gridex_e66_intake.read_mixed_e73_evidence_v1(uuid,text,uuid,uuid,text)','5fc6e9a860f6f4e7e7864ab5c0746ab26c7216ea3dacc7652ac3b1e9d641cf86','verify_sealed_e73_v1'),
    ('gridex_utilts_binding.e66_mixed_business_coverage_v1(uuid,uuid,text,tstzrange)','c7d8a314269813836cab87feaabb16539744839abd7af84f24103a497133a524',null),
    ('gridex_utilts_binding.review_partial_production_v1(uuid)','91859372e2e0e69ff0be8f7f4b3e53d3538e83067f5f16f79025569e35121db5',null)
  ) AS t(signature,digest,copy_name)
  LOOP
    SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body,definition
      FROM pg_catalog.pg_proc p WHERE oid=item.signature::regprocedure;
    IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM item.digest THEN
      RAISE EXCEPTION 'production_sealed_reader_predecessor_changed %',item.signature;
    END IF;
    IF item.copy_name IS NOT NULL THEN
      private_name:='gridex_utilts_binding.'||item.copy_name;
      definition:=replace(definition,'CREATE OR REPLACE FUNCTION '||split_part(item.signature,'(',1)||'(',
        'CREATE FUNCTION '||private_name||'(');
      IF position('CREATE FUNCTION '||private_name||'(' in definition)<>1 THEN RAISE EXCEPTION 'sealed_reader_copy_failed'; END IF;
      -- Invoker only. The original service-role check and all source checks remain.
      definition:=replace(definition,'SECURITY DEFINER','');
      IF item.copy_name='verify_sealed_e73_v1' THEN
        definition:=replace(replace(definition,'public.gridex_match_e66_to_sent_e73_reference_v1(',
          'gridex_utilts_binding.match_sealed_reference_v1('),'public.gridex_read_sent_e73_period_v1(',
          'gridex_utilts_binding.read_sealed_period_v1(');
      ELSE
        definition:=regexp_replace(definition,
          'OR public[.]gridex_actor_has_company_permission[(]p_actor_user_id, *p_company_id, *''metering.write''[)] IS DISTINCT FROM true',
          'OR p_actor_user_id IS NULL');
        IF position('gridex_actor_has_company_permission' in definition)>0 THEN RAISE EXCEPTION 'sealed_reader_guard_changed'; END IF;
      END IF;
      EXECUTE definition;
      EXECUTE 'REVOKE ALL ON FUNCTION '||private_name||substr(item.signature,strpos(item.signature,'('))||
        ' FROM PUBLIC,anon,authenticated,service_role';
    ELSE
      EXECUTE replace(definition,'gridex_e66_intake.read_mixed_e73_evidence_v1(',
        'gridex_utilts_binding.verify_sealed_e73_v1(');
    END IF;
  END LOOP;
END
$sealed$;
COMMIT;
