-- Qualify the five new audit_logs writers from 20261206100000 (portal/application
-- retention model: policy setter, closure-notice recorder, ceased-access closer,
-- access reopener, (b)/(c) purge) as owned
-- semantic consumers in the audit19 source contract. Predecessor helper is
-- 92049c39 (actual main after 20261202061100). Exactly five keys are appended to
-- the contracts map and the same five keys to the signatures map; all existing
-- values, the owned-OID list, writer CASE and sourceVersion persist. The writers
-- are NOT audit19 retention writers. Unknown helper/writer bodies, owners, headers
-- or ACLs fail closed and the whole transaction rolls back.
-- MERGE-ORDER DEPENDENCY: PR #1289 (20261205100100) also replaces this helper from
-- 92049c39. Whichever merges second must be rebased onto the other's resulting
-- helper hash (old-fingerprint assertion below fails closed otherwise).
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
 IF to_regclass('pg_temp.gridex_audit19_portal_retention_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_audit19_portal_retention_install_scope ON COMMIT DROP AS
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

DO $audit19_portal_retention_preflight$
DECLARE expected record;actual record;BEGIN
 FOR expected IN SELECT * FROM (VALUES
 ('gridex_ediel_retention.audit19_source_contract_v1(text)','92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca','gridex_ediel_retention_owner',false,ARRAY['action'],ARRAY['search_path=pg_catalog'],false),
 ('public.gridex_set_portal_application_retention_policy_v1(uuid,uuid,text,integer,text)','920ad136422522fb78054e1cca6485e17d4d4a94f7bc32dc2b49a502f6e8343e','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_category','p_retention_months','p_source'],ARRAY['search_path=""'],true),
 ('public.gridex_record_portal_access_closure_notice_v1(uuid,uuid,uuid,uuid)','edb8cbe1e6a0ddd7620593278ba0ab9cee5a16632ee3e1391cfc02aaed8897d4','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_customer_id','p_communication_log_id'],ARRAY['search_path=""'],true),
 ('public.gridex_close_ceased_portal_access_v1(uuid,uuid,boolean)','d24edf804fb161b960f9be5fa92a5b8f80d02f33ec8a224cb28156c334fe461c','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_dry_run'],ARRAY['search_path=""'],true),
 ('public.gridex_reopen_portal_access_v1(uuid,uuid,uuid,text)','ff963dc624243d995888936141b26e68be6da3f6e81fe47bbe30b4d2dcad8c29','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_closure_id','p_reason'],ARRAY['search_path=""'],true),
 ('public.gridex_purge_portal_application_records_v1(uuid,uuid,boolean)','8b6d05e9d70767ec0899a487f0874242ac03ac5a994e3e1d794a544828ba3db9','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_dry_run'],ARRAY['search_path=""'],true)
 ) AS v(signature,body_hash,owner_name,security_definer,argument_names,configuration,service_execute) LOOP
  SELECT p.* INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature);
  IF NOT FOUND
   OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname||'.'||p.proname=split_part(expected.signature,'(',1))<>1
   OR actual.proowner IS DISTINCT FROM to_regrole(expected.owner_name)::oid
   OR actual.prosecdef IS DISTINCT FROM expected.security_definer
   OR actual.proconfig IS DISTINCT FROM expected.configuration
   OR actual.proargnames IS DISTINCT FROM expected.argument_names
   OR actual.pronargs IS DISTINCT FROM cardinality(expected.argument_names)
   OR actual.pronargdefaults<>0 OR actual.proargdefaults IS NOT NULL
   OR actual.proallargtypes IS NOT NULL OR actual.proargmodes IS NOT NULL OR actual.provariadic<>0
   OR actual.prorettype IS DISTINCT FROM 'jsonb'::regtype::oid
   OR actual.proretset OR actual.proisstrict OR actual.proleakproof
   OR actual.prokind<>'f' OR actual.provolatile<>'v' OR actual.proparallel<>'u'
   OR (SELECT lanname FROM pg_language WHERE oid=actual.prolang) IS DISTINCT FROM 'plpgsql'
   OR encode(sha256(convert_to(actual.prosrc,'UTF8')),'hex') IS DISTINCT FROM expected.body_hash
   OR has_function_privilege('anon',actual.oid,'EXECUTE')
   OR has_function_privilege('authenticated',actual.oid,'EXECUTE')
   OR has_function_privilege('service_role',actual.oid,'EXECUTE') IS DISTINCT FROM expected.service_execute
   OR EXISTS(SELECT FROM aclexplode(coalesce(actual.proacl,acldefault('f',actual.proowner))) acl
     WHERE acl.privilege_type<>'EXECUTE' OR acl.grantee<>actual.proowner AND
       (NOT expected.service_execute OR acl.grantee<>'service_role'::regrole::oid OR acl.is_grantable))
  THEN RAISE EXCEPTION 'audit19_portal_retention_exact_predecessor_source_owner_acl_header_required: %',expected.signature USING ERRCODE='42501';END IF;
 END LOOP;
END $audit19_portal_retention_preflight$;

CREATE TEMPORARY TABLE gridex_audit19_portal_retention_function_scope ON COMMIT DROP AS
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) AS profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'public.gridex_set_portal_application_retention_policy_v1(uuid,uuid,text,integer,text)'::regprocedure::oid,
 'public.gridex_record_portal_access_closure_notice_v1(uuid,uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_close_ceased_portal_access_v1(uuid,uuid,boolean)'::regprocedure::oid,
 'public.gridex_reopen_portal_access_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_purge_portal_application_records_v1(uuid,uuid,boolean)'::regprocedure::oid]);

DO $audit19_portal_retention_slot$
DECLARE old_body text;new_body text;
 contracts_end constant text:='"}$contracts$';
 signatures_end constant text:='"}$signatures$';
 contracts_add constant text:='","public.gridex_set_portal_application_retention_policy_v1":"920ad136422522fb78054e1cca6485e17d4d4a94f7bc32dc2b49a502f6e8343e","public.gridex_record_portal_access_closure_notice_v1":"edb8cbe1e6a0ddd7620593278ba0ab9cee5a16632ee3e1391cfc02aaed8897d4","public.gridex_close_ceased_portal_access_v1":"d24edf804fb161b960f9be5fa92a5b8f80d02f33ec8a224cb28156c334fe461c","public.gridex_reopen_portal_access_v1":"ff963dc624243d995888936141b26e68be6da3f6e81fe47bbe30b4d2dcad8c29","public.gridex_purge_portal_application_records_v1":"8b6d05e9d70767ec0899a487f0874242ac03ac5a994e3e1d794a544828ba3db9"}$contracts$';
 signatures_add constant text:='","public.gridex_set_portal_application_retention_policy_v1":"public.gridex_set_portal_application_retention_policy_v1(uuid,uuid,text,integer,text)","public.gridex_record_portal_access_closure_notice_v1":"public.gridex_record_portal_access_closure_notice_v1(uuid,uuid,uuid,uuid)","public.gridex_close_ceased_portal_access_v1":"public.gridex_close_ceased_portal_access_v1(uuid,uuid,boolean)","public.gridex_reopen_portal_access_v1":"public.gridex_reopen_portal_access_v1(uuid,uuid,uuid,text)","public.gridex_purge_portal_application_records_v1":"public.gridex_purge_portal_application_records_v1(uuid,uuid,boolean)"}$signatures$';
BEGIN
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 IF encode(sha256(convert_to(old_body,'UTF8')),'hex')<>'92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca'
 OR length(old_body)-length(replace(old_body,contracts_end,''))<>length(contracts_end)
 OR length(old_body)-length(replace(old_body,signatures_end,''))<>length(signatures_end)
 OR strpos(old_body,'"public.gridex_set_portal_application_retention_policy_v1"')<>0 OR strpos(old_body,'"public.gridex_record_portal_access_closure_notice_v1"')<>0 OR strpos(old_body,'"public.gridex_close_ceased_portal_access_v1"')<>0 OR strpos(old_body,'"public.gridex_reopen_portal_access_v1"')<>0 OR strpos(old_body,'"public.gridex_purge_portal_application_records_v1"')<>0
 THEN RAISE EXCEPTION 'audit19_portal_retention_exact_helper_anchor_required' USING ERRCODE='42501';END IF;
 -- Five new consumers only; no owned-OID exemption or eligible retirement writer.
 new_body:=replace(replace(old_body,contracts_end,contracts_add),signatures_end,signatures_add);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>'2be992e096b2cb67be226684b76e367bd122f36694c88f44fe0b8443a789b86d'
 THEN RAISE EXCEPTION 'audit19_portal_retention_unrelated_source_change_forbidden' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS %L',new_body);
END $audit19_portal_retention_slot$;

DO $audit19_portal_retention_profiles_preserved$
DECLARE after_profiles jsonb;BEGIN
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) INTO after_profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'public.gridex_set_portal_application_retention_policy_v1(uuid,uuid,text,integer,text)'::regprocedure::oid,
 'public.gridex_record_portal_access_closure_notice_v1(uuid,uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_close_ceased_portal_access_v1(uuid,uuid,boolean)'::regprocedure::oid,
 'public.gridex_reopen_portal_access_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_purge_portal_application_records_v1(uuid,uuid,boolean)'::regprocedure::oid]);
 IF after_profiles IS DISTINCT FROM (SELECT profiles FROM pg_temp.gridex_audit19_portal_retention_function_scope)
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
 IS DISTINCT FROM '2be992e096b2cb67be226684b76e367bd122f36694c88f44fe0b8443a789b86d'
 THEN RAISE EXCEPTION 'audit19_portal_retention_function_metadata_and_exact_bodies_must_preserve' USING ERRCODE='42501';END IF;
END $audit19_portal_retention_profiles_preserved$;

-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_audit19_portal_retention_install_scope;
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
