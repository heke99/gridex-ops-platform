-- Qualify the five new audit_logs writers from 20261205100000 (customer derived
-- data purge: purge run, policy setter, file deletion outcome, attachment
-- retention class setter, verified archive copy setter) as owned semantic
-- consumers in the audit19 source contract. Predecessor helper is 92049c39 (after
-- 20261202061100). Exactly five keys are appended to the contracts map and the
-- same five keys to the signatures map; all existing values, the owned-OID list,
-- writer CASE and sourceVersion persist. The writers are NOT audit19 retention
-- writers. Unknown helper/writer bodies, owners, headers or ACLs fail closed and
-- the whole transaction rolls back. Not live legal authority.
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
 IF to_regclass('pg_temp.gridex_audit19_purge_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_audit19_purge_install_scope ON COMMIT DROP AS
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

DO $audit19_purge_preflight$
DECLARE expected record;actual record;BEGIN
 FOR expected IN SELECT * FROM (VALUES
 ('gridex_ediel_retention.audit19_source_contract_v1(text)','92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca','gridex_ediel_retention_owner',false,ARRAY['action'],ARRAY['search_path=pg_catalog'],false),
 ('public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean)','455ceaff07a04c55dee5d22149385796bfdd5cf813d3c78793d965bea5a15b79','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_categories','p_dry_run'],ARRAY['search_path=""'],true),
 ('public.gridex_set_customer_data_purge_policy_v1(uuid,uuid,text,text,integer,text)','c97200fd6e5acbf4c008083d2d3d0786883c4a6a3f52560021f24c1283dda746','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_category','p_actor_role','p_retention_months','p_source'],ARRAY['search_path=""'],true),
 ('public.gridex_customer_data_purge_file_outcome_v1(uuid,uuid,uuid,text,text)','ac4a1ebc11ff0c51eef516bbab360dd070040d053af1623bc22a7ed941080cce','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_queue_id','p_outcome','p_error_code'],ARRAY['search_path=""'],true),
 ('public.gridex_set_case_attachment_retention_class_v1(uuid,uuid,uuid,text,date,date,text,uuid,text)','ed4463c5af0bf5c3c7f615bddf155c2d2438678f02addc304f3fb5909b185d00','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_attachment_id','p_retention_class','p_bookkeeping_event_date','p_fiscal_year_end','p_voucher_reference','p_voucher_id','p_rationale'],ARRAY['search_path=""'],true),
 ('public.gridex_record_case_attachment_archive_copy_v1(uuid,uuid,uuid,text,text)','fbfc5671273e5e2ed71851c4ba88f4b354ed5e00eb5d67a0a7569a9233b07096','postgres',true,ARRAY['p_company_id','p_actor_user_id','p_attachment_id','p_archive_location_ref','p_archive_content_sha256'],ARRAY['search_path=""'],true)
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
  THEN RAISE EXCEPTION 'audit19_purge_exact_predecessor_source_owner_acl_header_required: %',expected.signature USING ERRCODE='42501';END IF;
 END LOOP;
END $audit19_purge_preflight$;

CREATE TEMPORARY TABLE gridex_audit19_purge_function_scope ON COMMIT DROP AS
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) AS profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean)'::regprocedure::oid,
 'public.gridex_set_customer_data_purge_policy_v1(uuid,uuid,text,text,integer,text)'::regprocedure::oid,
 'public.gridex_customer_data_purge_file_outcome_v1(uuid,uuid,uuid,text,text)'::regprocedure::oid,
 'public.gridex_set_case_attachment_retention_class_v1(uuid,uuid,uuid,text,date,date,text,uuid,text)'::regprocedure::oid,
 'public.gridex_record_case_attachment_archive_copy_v1(uuid,uuid,uuid,text,text)'::regprocedure::oid]);

DO $audit19_purge_slot$
DECLARE old_body text;new_body text;
 contracts_end constant text:='"}$contracts$';
 signatures_end constant text:='"}$signatures$';
 contracts_add constant text:='","public.gridex_purge_customer_derived_data_v1":"455ceaff07a04c55dee5d22149385796bfdd5cf813d3c78793d965bea5a15b79","public.gridex_set_customer_data_purge_policy_v1":"c97200fd6e5acbf4c008083d2d3d0786883c4a6a3f52560021f24c1283dda746","public.gridex_customer_data_purge_file_outcome_v1":"ac4a1ebc11ff0c51eef516bbab360dd070040d053af1623bc22a7ed941080cce","public.gridex_set_case_attachment_retention_class_v1":"ed4463c5af0bf5c3c7f615bddf155c2d2438678f02addc304f3fb5909b185d00","public.gridex_record_case_attachment_archive_copy_v1":"fbfc5671273e5e2ed71851c4ba88f4b354ed5e00eb5d67a0a7569a9233b07096"}$contracts$';
 signatures_add constant text:='","public.gridex_purge_customer_derived_data_v1":"public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean)","public.gridex_set_customer_data_purge_policy_v1":"public.gridex_set_customer_data_purge_policy_v1(uuid,uuid,text,text,integer,text)","public.gridex_customer_data_purge_file_outcome_v1":"public.gridex_customer_data_purge_file_outcome_v1(uuid,uuid,uuid,text,text)","public.gridex_set_case_attachment_retention_class_v1":"public.gridex_set_case_attachment_retention_class_v1(uuid,uuid,uuid,text,date,date,text,uuid,text)","public.gridex_record_case_attachment_archive_copy_v1":"public.gridex_record_case_attachment_archive_copy_v1(uuid,uuid,uuid,text,text)"}$signatures$';
BEGIN
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 IF encode(sha256(convert_to(old_body,'UTF8')),'hex')<>'92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca'
 OR length(old_body)-length(replace(old_body,contracts_end,''))<>length(contracts_end)
 OR length(old_body)-length(replace(old_body,signatures_end,''))<>length(signatures_end)
 OR strpos(old_body,'"public.gridex_purge_customer_derived_data_v1"')<>0 OR strpos(old_body,'"public.gridex_set_customer_data_purge_policy_v1"')<>0 OR strpos(old_body,'"public.gridex_customer_data_purge_file_outcome_v1"')<>0 OR strpos(old_body,'"public.gridex_set_case_attachment_retention_class_v1"')<>0 OR strpos(old_body,'"public.gridex_record_case_attachment_archive_copy_v1"')<>0
 THEN RAISE EXCEPTION 'audit19_purge_exact_helper_anchor_required' USING ERRCODE='42501';END IF;
 -- Five new consumers only; no owned-OID exemption or eligible retirement writer.
 new_body:=replace(replace(old_body,contracts_end,contracts_add),signatures_end,signatures_add);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>'54bb35889ff2c97566f6dafa8b6a667cd13b0e1cd7de518beb9ddc893bf3dbb1'
 THEN RAISE EXCEPTION 'audit19_purge_unrelated_source_change_forbidden' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS %L',new_body);
END $audit19_purge_slot$;

DO $audit19_purge_profiles_preserved$
DECLARE after_profiles jsonb;BEGIN
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) INTO after_profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean)'::regprocedure::oid,
 'public.gridex_set_customer_data_purge_policy_v1(uuid,uuid,text,text,integer,text)'::regprocedure::oid,
 'public.gridex_customer_data_purge_file_outcome_v1(uuid,uuid,uuid,text,text)'::regprocedure::oid,
 'public.gridex_set_case_attachment_retention_class_v1(uuid,uuid,uuid,text,date,date,text,uuid,text)'::regprocedure::oid,
 'public.gridex_record_case_attachment_archive_copy_v1(uuid,uuid,uuid,text,text)'::regprocedure::oid]);
 IF after_profiles IS DISTINCT FROM (SELECT profiles FROM pg_temp.gridex_audit19_purge_function_scope)
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
 IS DISTINCT FROM '54bb35889ff2c97566f6dafa8b6a667cd13b0e1cd7de518beb9ddc893bf3dbb1'
 THEN RAISE EXCEPTION 'audit19_purge_function_metadata_and_exact_bodies_must_preserve' USING ERRCODE='42501';END IF;
END $audit19_purge_profiles_preserved$;

-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_audit19_purge_install_scope;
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
