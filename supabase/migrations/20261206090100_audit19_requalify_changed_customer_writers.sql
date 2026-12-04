-- Requalify the two customer audit_logs writers whose audit19 pins went stale
-- (held out of 20261206090000; independent review APPROVE/REQUALIFY on PR #1291):
--  * public.gridex_anonymize_customer_v1 cb3ea8ba -> e55b976f (20261203020000:
--    re-scrub path; audit action becomes conditional 'customer.anonymization_reapplied',
--    still tenant-bound to p_company_id/p_customer_id and the same actor).
--  * public.gridex_merge_customers_v1 76a070a5 -> bf466fd9 (20261123221000:
--    self-asserted transition; audit_logs INSERT byte-identical, POA document transfer added).
-- Predecessor helper: exactly 287a09f5 (20261206090000 from main) or
-- c7b52c76 (20261206090000 after PR #1289). Only these two existing contract
-- values change; keys, signatures, owned list, writer CASE and sourceVersion persist.
-- Writer bodies/owner/secdef/config/grants must equal the repo; otherwise fail closed.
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
 IF to_regclass('pg_temp.gridex_audit19_requal_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_audit19_requal_install_scope ON COMMIT DROP AS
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
 ('public.gridex_anonymize_customer_v1(uuid,uuid,uuid)','e55b976f2973ee0dd40a5e20aa4b0de49508e557d4db99018f7d8a5e458c83c5','postgres',true,ARRAY['search_path=public, extensions, pg_catalog, pg_temp']::text[],'postgres'),
 ('public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)','bf466fd9c2bee22864a5e8af62e58b0634f9c41df8700a0ebd7fd98ba9e3acd6','postgres',true,ARRAY['search_path=public, extensions, pg_catalog, pg_temp']::text[],'postgres,service_role')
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
  NOT IN('287a09f5a826c0850ea6631ce24b886aba64b013e33a2452f41eb61c0fc3bf0c','c7b52c76878aa5432c8cb7ecb667a5440a7fad89cbfd9bd4c356f05e08e904c7')
  OR (SELECT proowner FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure) IS DISTINCT FROM 'gridex_ediel_retention_owner'::regrole::oid
  OR (SELECT proconfig FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=pg_catalog']
  OR (SELECT prosecdef FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
 THEN RAISE EXCEPTION 'audit19_requal_exact_predecessor_helper_required' USING ERRCODE='42501';END IF;
END $audit19_requal_preflight$;

CREATE TEMPORARY TABLE gridex_audit19_requal_function_scope ON COMMIT DROP AS
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) AS profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'public.gridex_anonymize_customer_v1(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)'::regprocedure::oid]);

DO $audit19_requal_slot$
DECLARE old_body text;new_body text;expected_new text;
 old_pin_0 constant text:='"public.gridex_anonymize_customer_v1":"cb3ea8bae84f19a7c0ebee45e1573894b416cf9e4e5184ecbc6a9c49a6dc1ba1"';
 new_pin_0 constant text:='"public.gridex_anonymize_customer_v1":"e55b976f2973ee0dd40a5e20aa4b0de49508e557d4db99018f7d8a5e458c83c5"';
 old_pin_1 constant text:='"public.gridex_merge_customers_v1":"76a070a53a5789bc3a64e89e8eaeca3920443a258bf1d33972504e7d318c7b67"';
 new_pin_1 constant text:='"public.gridex_merge_customers_v1":"bf466fd9c2bee22864a5e8af62e58b0634f9c41df8700a0ebd7fd98ba9e3acd6"';
BEGIN
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 expected_new:=CASE encode(sha256(convert_to(old_body,'UTF8')),'hex') WHEN '287a09f5a826c0850ea6631ce24b886aba64b013e33a2452f41eb61c0fc3bf0c' THEN 'f1edcdc071de9ab6aab9cdbd9d060aa4d2f56f8a02325289bd3c6b0b91ea5508'
  WHEN 'c7b52c76878aa5432c8cb7ecb667a5440a7fad89cbfd9bd4c356f05e08e904c7' THEN 'a6cde9c6e7a7681fab5745a15625963b6d12b59441d04d8a2bf21d4e31706391' END;
 IF expected_new IS NULL
 OR length(old_body)-length(replace(old_body,old_pin_0,''))<>length(old_pin_0)
 OR length(old_body)-length(replace(old_body,old_pin_1,''))<>length(old_pin_1)
 OR strpos(old_body,new_pin_0)<>0 OR strpos(old_body,new_pin_1)<>0
 THEN RAISE EXCEPTION 'audit19_requal_exact_helper_anchor_required' USING ERRCODE='42501';END IF;
 new_body:=replace(replace(old_body,old_pin_0,new_pin_0),old_pin_1,new_pin_1);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>expected_new
 THEN RAISE EXCEPTION 'audit19_requal_unrelated_source_change_forbidden' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS %L',new_body);
END $audit19_requal_slot$;

DO $audit19_requal_profiles_preserved$
DECLARE after_profiles jsonb;new_body text;contracts jsonb;signatures jsonb;r record;BEGIN
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) INTO after_profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'public.gridex_anonymize_customer_v1(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)'::regprocedure::oid]);
 SELECT prosrc INTO STRICT new_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 IF after_profiles IS DISTINCT FROM (SELECT profiles FROM pg_temp.gridex_audit19_requal_function_scope)
 OR encode(sha256(convert_to(new_body,'UTF8')),'hex') NOT IN('f1edcdc071de9ab6aab9cdbd9d060aa4d2f56f8a02325289bd3c6b0b91ea5508','a6cde9c6e7a7681fab5745a15625963b6d12b59441d04d8a2bf21d4e31706391')
 THEN RAISE EXCEPTION 'audit19_requal_function_metadata_and_exact_bodies_must_preserve' USING ERRCODE='42501';END IF;
 contracts:=split_part(new_body,'$contracts$',2)::jsonb;signatures:=split_part(new_body,'$signatures$',2)::jsonb;
 FOR r IN SELECT p.oid,n.nspname||'.'||p.proname AS name,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.oid=ANY(ARRAY['public.gridex_anonymize_customer_v1(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)'::regprocedure::oid]) LOOP
  IF r.oid IS DISTINCT FROM to_regprocedure(signatures->>r.name)::oid
  OR contracts->>r.name IS DISTINCT FROM encode(sha256(convert_to(r.prosrc,'UTF8')),'hex')
  THEN RAISE EXCEPTION 'audit19_requal_registration_incomplete: %',r.name USING ERRCODE='42501';END IF;
 END LOOP;
END $audit19_requal_profiles_preserved$;

-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_audit19_requal_install_scope;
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
