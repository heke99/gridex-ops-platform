-- Requalify the audit19 pin of public.gridex_register_contract_withdrawal_case_v1
-- after 20261213200000 replaced exactly one comparison in its body: 9612c55e ->
-- 5078399b. The verified Website withdrawal cutoff is now compared after moving
-- its last day to the next Swedish weekday (lag 1930:173), via the new immutable
-- public.gridex_withdrawal_business_day_end_v1. Its audit_logs-facing contract
-- (tenant-bound to p_company_id / p_customer_id / p_contract_id, same actions and
-- entity) is unchanged.
-- Predecessor helper: exactly 68cfb03e (20261208300000); post image exactly
-- ff859cab. Only this one contract value changes; keys, signatures,
-- owned list, writer CASE and sourceVersion persist.
-- Writer body/owner/secdef/config/grants must equal the repo; otherwise fail closed.
-- Not live legal authority.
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
 IF to_regclass('pg_temp.gridex_audit19_withdrawal_requal_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_audit19_withdrawal_requal_install_scope ON COMMIT DROP AS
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

DO $audit19_requal_preflight$
DECLARE expected record;actual record;BEGIN
 FOR expected IN SELECT * FROM (VALUES
 ('public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)','5078399b53f66bf602581310cf298bf9814008490f004b95a186714dad394177','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role')
 ) AS v(signature,body_hash,owner_name,security_definer,configuration,grantees) LOOP
  SELECT p.* INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature);
  IF NOT FOUND
   OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname||'.'||p.proname=split_part(expected.signature,'(',1))<>1
   OR actual.proowner IS DISTINCT FROM to_regrole(expected.owner_name)::oid
   OR actual.prosecdef IS DISTINCT FROM expected.security_definer
   OR actual.proconfig IS DISTINCT FROM expected.configuration
   OR encode(sha256(convert_to(actual.prosrc,'UTF8')),'hex') IS DISTINCT FROM expected.body_hash
   OR (SELECT string_agg(g.name,',' ORDER BY g.name COLLATE "C") FROM (SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END AS name
       FROM aclexplode(coalesce(actual.proacl,acldefault('f',actual.proowner))) a) g) IS DISTINCT FROM expected.grantees
   OR EXISTS(SELECT FROM aclexplode(coalesce(actual.proacl,acldefault('f',actual.proowner))) a
     WHERE a.privilege_type<>'EXECUTE' OR a.is_grantable OR a.grantor<>actual.proowner)
  THEN RAISE EXCEPTION 'audit19_requal_exact_repo_source_owner_acl_header_required: %',expected.signature USING ERRCODE='42501';END IF;
 END LOOP;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
  <>'68cfb03edd1fc9fb2e9fd4d4b08e801ac772a0cf217a9f3feaf354cded165b67'
  OR (SELECT proowner FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure) IS DISTINCT FROM 'gridex_ediel_retention_owner'::regrole::oid
  OR (SELECT proconfig FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=pg_catalog']
  OR (SELECT prosecdef FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
 THEN RAISE EXCEPTION 'audit19_requal_exact_predecessor_helper_required' USING ERRCODE='42501';END IF;
END $audit19_requal_preflight$;

CREATE TEMPORARY TABLE gridex_audit19_withdrawal_requal_function_scope ON COMMIT DROP AS
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) AS profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)'::regprocedure::oid]);

DO $audit19_requal_slot$
DECLARE old_body text;new_body text;expected_new text;
 old_pin_0 constant text:='"public.gridex_register_contract_withdrawal_case_v1":"9612c55e0a2fea108b7117f2aecce7174868cd53c3ddabbe0d7c47d17ec4bc9b"';
 new_pin_0 constant text:='"public.gridex_register_contract_withdrawal_case_v1":"5078399b53f66bf602581310cf298bf9814008490f004b95a186714dad394177"';
BEGIN
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 expected_new:=CASE encode(sha256(convert_to(old_body,'UTF8')),'hex') WHEN '68cfb03edd1fc9fb2e9fd4d4b08e801ac772a0cf217a9f3feaf354cded165b67' THEN 'ff859cabc65d6e5ea224936732752ececb00f6aacc6cc6371306e414d51b22ec' END;
 IF expected_new IS NULL
 OR length(old_body)-length(replace(old_body,old_pin_0,''))<>length(old_pin_0)
 OR strpos(old_body,new_pin_0)<>0
 THEN RAISE EXCEPTION 'audit19_requal_exact_helper_anchor_required' USING ERRCODE='42501';END IF;
 new_body:=replace(old_body,old_pin_0,new_pin_0);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>expected_new
 THEN RAISE EXCEPTION 'audit19_requal_unrelated_source_change_forbidden' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS %L',new_body);
END $audit19_requal_slot$;

DO $audit19_requal_profiles_preserved$
DECLARE after_profiles jsonb;new_body text;contracts jsonb;signatures jsonb;r record;BEGIN
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) INTO after_profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)'::regprocedure::oid]);
 SELECT prosrc INTO STRICT new_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 IF after_profiles IS DISTINCT FROM (SELECT profiles FROM pg_temp.gridex_audit19_withdrawal_requal_function_scope)
 OR encode(sha256(convert_to(new_body,'UTF8')),'hex') <>'ff859cabc65d6e5ea224936732752ececb00f6aacc6cc6371306e414d51b22ec'
 THEN RAISE EXCEPTION 'audit19_requal_function_metadata_and_exact_bodies_must_preserve' USING ERRCODE='42501';END IF;
 contracts:=split_part(new_body,'$contracts$',2)::jsonb;signatures:=split_part(new_body,'$signatures$',2)::jsonb;
 FOR r IN SELECT p.oid,n.nspname||'.'||p.proname AS name,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.oid=ANY(ARRAY['public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)'::regprocedure::oid]) LOOP
  IF r.oid IS DISTINCT FROM to_regprocedure(signatures->>r.name)::oid
  OR contracts->>r.name IS DISTINCT FROM encode(sha256(convert_to(r.prosrc,'UTF8')),'hex')
  THEN RAISE EXCEPTION 'audit19_requal_registration_incomplete: %',r.name USING ERRCODE='42501';END IF;
 END LOOP;
END $audit19_requal_profiles_preserved$;

-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_audit19_withdrawal_requal_install_scope;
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
