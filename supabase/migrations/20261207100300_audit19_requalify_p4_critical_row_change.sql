-- P4 steg 2b: audit19-kontraktets pin för public.gridex_audit_critical_row_change() följer den nya kroppen
-- från 20261207100100 (c83228b7… -> e774480f…). Samma konsument (inget nytt audit_logs-skrivande objekt, ingen
-- ny ägd OID, ingen ny signatur); endast ett befintligt värde i kartan ändras.
-- Föregångare: kontrakt 41ae39d2… (efter 20261205100100 från #1289, = produktionen 2026-12-05, verifierat SELECT-only).
-- Efterträdare: c91704b9…. Sammanslagningsordning: #1291 (och #1292) ändrar också kontraktets fingeravtryck. Den PR
-- som slås samman sist måste rebasas och byta sin föregångarhash (och sitt förväntade nya hash); denna migration
-- avbryter hellre än att skriva över ett annat kontrakt.
BEGIN;
-- DB05_INSTALL_OWNER_SCOPE_BEGIN
-- Same guarded atomic install capability as existing OPS part03/part11.
-- No role/owner/application capability persists outside this transaction.
DO $db05_install_preflight$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='postgres' AND NOT rolsuper AND rolinherit AND rolcreaterole AND rolbypassrls)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='gridex_ediel_retention_owner' AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND rolbypassrls)
 OR (SELECT nspowner FROM pg_namespace WHERE nspname='gridex_ediel_retention') IS DISTINCT FROM 'gridex_ediel_retention_owner'::regrole::oid
 OR EXISTS(SELECT FROM pg_auth_members WHERE roleid='gridex_ediel_retention_owner'::regrole AND member<>'postgres'::regrole)
 OR (SELECT jsonb_agg(jsonb_build_array(g.rolname,m.admin_option,m.inherit_option,m.set_option) ORDER BY g.rolname COLLATE "C") FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.grantor WHERE m.roleid='gridex_ediel_retention_owner'::regrole AND m.member='postgres'::regrole)
 IS DISTINCT FROM '[["postgres",false,false,true],["supabase_admin",true,false,false]]'::jsonb
 OR pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') IS DISTINCT FROM false
 OR pg_has_role('postgres','gridex_ediel_retention_owner','SET') IS DISTINCT FROM true
 OR pg_has_role('postgres','gridex_ediel_retention_owner','MEMBER') IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'db05_qualified_non_super_migration_owner_profile_required' USING ERRCODE='42501';END IF;
 IF to_regclass('pg_temp.gridex_audit19_p4_actor_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_audit19_p4_actor_install_scope ON COMMIT DROP AS
 SELECT (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m) AS memberships,
 (SELECT jsonb_agg(to_jsonb(r)-'rolpassword' ORDER BY r.oid) FROM pg_roles r) AS roles,
 (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.oid) FROM pg_namespace n WHERE n.nspname IN('public','gridex_ediel_retention')) AS namespaces,
 has_schema_privilege('gridex_ediel_retention_owner','public','CREATE') AS owner_public_create;
GRANT gridex_ediel_retention_owner TO postgres WITH ADMIN FALSE, INHERIT TRUE, SET TRUE GRANTED BY postgres;
DO $db05_install_capability$ BEGIN
 IF NOT pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') THEN RAISE EXCEPTION 'db05_atomic_owner_inheritance_unavailable';END IF;
 -- No new public-function owner transfer; no temporary public CREATE.
END $db05_install_capability$;
-- DB05_INSTALL_OWNER_SCOPE_END

DO $audit19_p4_actor_preflight$
DECLARE expected record;actual record;BEGIN
 FOR expected IN SELECT * FROM (VALUES
 ('gridex_ediel_retention.audit19_source_contract_v1(text)','41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029','gridex_ediel_retention_owner',false,ARRAY['action'],ARRAY['search_path=pg_catalog'],false,'jsonb'::regtype::oid),
 ('public.gridex_audit_critical_row_change()','e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0','postgres',true,NULL::text[],ARRAY['search_path=public, auth, extensions'],true,'trigger'::regtype::oid)
 ) AS v(signature,body_hash,owner_name,security_definer,argument_names,configuration,service_execute,return_type) LOOP
  SELECT p.* INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature);
  IF NOT FOUND
   OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname||'.'||p.proname=split_part(expected.signature,'(',1))<>1
   OR actual.proowner IS DISTINCT FROM to_regrole(expected.owner_name)::oid
   OR actual.prosecdef IS DISTINCT FROM expected.security_definer
   OR actual.proconfig IS DISTINCT FROM expected.configuration
   OR actual.proargnames IS DISTINCT FROM expected.argument_names
   OR actual.pronargs IS DISTINCT FROM coalesce(cardinality(expected.argument_names),0)
   OR actual.prorettype IS DISTINCT FROM expected.return_type
   OR actual.proretset OR actual.proisstrict OR actual.proleakproof
   OR actual.prokind<>'f' OR actual.provolatile<>'v'
   OR (SELECT lanname FROM pg_language WHERE oid=actual.prolang) IS DISTINCT FROM 'plpgsql'
   OR encode(sha256(convert_to(actual.prosrc,'UTF8')),'hex') IS DISTINCT FROM expected.body_hash
   OR has_function_privilege('anon',actual.oid,'EXECUTE')
   OR has_function_privilege('authenticated',actual.oid,'EXECUTE')
   OR has_function_privilege('service_role',actual.oid,'EXECUTE') IS DISTINCT FROM expected.service_execute
  THEN RAISE EXCEPTION 'audit19_p4_actor_exact_predecessor_source_owner_acl_header_required: %',expected.signature USING ERRCODE='42501';END IF;
 END LOOP;
END $audit19_p4_actor_preflight$;

DO $audit19_p4_actor_slot$
DECLARE old_body text;new_body text;
 old_pin constant text:='"public.gridex_audit_critical_row_change":"c83228b7722adb500cb341597f174afeaf88e97cc5511acaf2e190a8c8ec812c"';
 new_pin constant text:='"public.gridex_audit_critical_row_change":"e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0"';
BEGIN
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 IF encode(sha256(convert_to(old_body,'UTF8')),'hex')<>'41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029'
 OR length(old_body)-length(replace(old_body,old_pin,''))<>length(old_pin)
 OR strpos(old_body,new_pin)<>0
 THEN RAISE EXCEPTION 'audit19_p4_actor_exact_source_anchor_required' USING ERRCODE='42501';END IF;
 -- Exactly one existing value changes; same consumer, no new writer, owned-OID exemption or signature.
 new_body:=replace(old_body,old_pin,new_pin);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>'c91704b980402e2d2afef9b16d28710aec84e089fd5f7d7707379e903b405a83'
 THEN RAISE EXCEPTION 'audit19_p4_actor_unrelated_source_change_forbidden' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS %L',new_body);
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
 IS DISTINCT FROM 'c91704b980402e2d2afef9b16d28710aec84e089fd5f7d7707379e903b405a83'
 THEN RAISE EXCEPTION 'audit19_p4_actor_contract_must_match' USING ERRCODE='42501';END IF;
END $audit19_p4_actor_slot$;

-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_audit19_p4_actor_install_scope;
 -- No temporary public CREATE was introduced.
 GRANT gridex_ediel_retention_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m) IS DISTINCT FROM before_row.memberships
 OR (SELECT jsonb_agg(to_jsonb(r)-'rolpassword' ORDER BY r.oid) FROM pg_roles r) IS DISTINCT FROM before_row.roles
 OR (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.oid) FROM pg_namespace n WHERE n.nspname IN('public','gridex_ediel_retention')) IS DISTINCT FROM before_row.namespaces
 OR pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'db05_install_roles_memberships_namespaces_must_restore';END IF;
END $db05_install_restore$;
-- DB05_INSTALL_OWNER_RESTORE_END
COMMIT;
