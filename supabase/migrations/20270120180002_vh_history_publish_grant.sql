-- r4456: NY.42, R5.15
-- Extend only the two status checks in publish_grant. The permission header
-- alone never establishes access: every object/product must pass the site
-- check, including the original Z14, customer and bounded period checks.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

DO $publish$
DECLARE
 target regprocedure := 'public.ediel_service_administration_command_v1(uuid,uuid,jsonb)'::regprocedure;
 original text;
 definition text;
 properties jsonb;
 revised text;
 permission_guard constant text := $old$(permission.status IN ('active','approved','partially_approved'))$old$;
 site_guard constant text := $old$x.status IN ('approved','active')$old$;
BEGIN
 SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc'
 INTO STRICT original, definition, properties FROM pg_proc p WHERE p.oid=target;
 -- Pin the command installed by 20261223400000, including revocation handling.
 IF encode(sha256(convert_to(original,'UTF8')),'hex') <> '0bd2dd31bf69730b0484e59c84cbb2d2f8103aec44979d47ce73f406bea4d275'
    OR cardinality(string_to_array(original, permission_guard)) <> 2
    OR cardinality(string_to_array(original, site_guard)) <> 2 THEN
   RAISE EXCEPTION 'vh_history_publish_grant_command_changed';
 END IF;
 revised := replace(original, permission_guard, $new$(
      permission.status IN ('active','approved','partially_approved')
      OR (permission.status='ended' AND a.mode='VH')
    )$new$);
 revised := replace(revised, site_guard, $new$(
      (permission.status IN ('active','approved','partially_approved') AND x.status IN ('approved','active'))
      OR (a.mode='VH' AND x.status='ended' AND x.end_at IS NOT NULL AND g.data_end IS NOT NULL
          AND gridex_ediel_services.vh_history_usable_v1(p_company_id,permission.id,x.id) IS TRUE)
    )$new$);
 EXECUTE replace(definition,original,revised);
 IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=properties) THEN
   RAISE EXCEPTION 'vh_history_publish_grant_command_verification_failed';
 END IF;
END $publish$;
COMMIT;
