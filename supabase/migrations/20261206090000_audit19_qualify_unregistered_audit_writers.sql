-- Qualify the 33 audit_logs writers that were added to the repository after the
-- audit19 source contract was last extended but were never registered in it.
-- Read-only production evidence (2026-12-04): the audit19 consumer scan in
-- gridex_ediel_retention.audit19_source_contract_v1 rejects 35 functions with
-- audit19_unowned_or_changed_semantic_consumer. All 35 prod bodies are
-- byte-identical to supabase/schema.sql (CI capture of the repo migrations).
--  * 33 are NEW consumers (no key in the contracts map). Each is defined by a
--    repo migration; this forward registers exactly those 33.
--  * 2 are CHANGED vs an existing pin and are deliberately NOT blessed here:
--    public.gridex_anonymize_customer_v1 (pin cb3ea8ba, actual e55b976f via
--    20261203020000: audit action becomes conditional 'customer.anonymization_reapplied')
--    public.gridex_merge_customers_v1 (pin 76a070a5, actual bf466fd9 via
--    20261123221000: audit INSERT byte-identical, POA document transfer added).
--    They need an owner/reviewer semantic qualification in a separate forward,
--    so the audit19 scan still fails closed on them after this migration.
-- Predecessor helper: exactly one of
--    92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca (main after 20261202061100), or
--    41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029 (after PR #1289's 20261205100100, purge consumers).
-- This forward is ordered after 20261205100100 and accepts either; the post
-- image is the matching exact hash. Thirty-three keys are appended to the
-- contracts map and the same keys to the signatures map; existing values,
-- owned-OID list, writer CASE and sourceVersion persist. None of these writers
-- is an audit19 retention writer. Every writer must match its repo body hash,
-- owner, SECURITY DEFINER flag, proconfig and exact EXECUTE grantee set, else
-- the transaction fails closed. Not live legal authority.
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
 IF to_regclass('pg_temp.gridex_audit19_unreg_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_audit19_unreg_install_scope ON COMMIT DROP AS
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

DO $audit19_unreg_preflight$
DECLARE expected record;actual record;BEGIN
 FOR expected IN SELECT * FROM (VALUES
 ('gridex_billing_source.create_price_series_neutral_file_v1(uuid,uuid,uuid,text)','b56191b6370440911362d6564b4d968e8e8053983645886531d1db26e8da576b','postgres',false,ARRAY['search_path=pg_catalog']::text[],'postgres'),
 ('gridex_invoice_file_archive.create_file(uuid,text,text,uuid,jsonb,text,uuid,timestamp with time zone,text,jsonb)','3ac57a98172255e3f98b47001c8f6fa0be1388f6fbdc473e5d07c259d82e8a46','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres'),
 ('gridex_invoice_groups.issue_test_replacement_group_v1(uuid,uuid,uuid,uuid,text,text)','4304ed2230a949e0c28add00d0893bdef720332e36e2afd357e290578fcd640b','postgres',true,ARRAY['search_path=pg_catalog','TimeZone=UTC','lock_timeout=750ms']::text[],'postgres'),
 ('gridex_unattributed_intake.retained_smime_queue_actor_v1(uuid,text,uuid,uuid,text,timestamp with time zone)','34686ad6429c27018075c6fa5b9024435c126c64067124a4332c26c1a3ff7b44','postgres',false,ARRAY['search_path=pg_catalog']::text[],'postgres'),
 ('public.gridex_admin_webhook_command_v1(uuid,uuid,uuid,uuid,text,text,text)','35416cba13e1e671b6c8d08c76835ca7d3e7fbc1642c13043cb8b6a11d37ae7f','postgres',false,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_apply_required_payment_period_v1(uuid,uuid,uuid,text)','ed9cc7c6d8faf6d00db77748b41f284b8472fb352be57796f7ceefde51c401a2','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_approve_ediel_restriction_exception_v1(uuid,uuid,uuid,jsonb)','c93cce98d13d60db33d0cf0d9e8626891c6a9b0a82459636c10e4c26cfd0bb6c','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_approve_invoice_test_item_v1(uuid,uuid,jsonb)','a74c5529a6f934a821a16133b576da769b725867bd3f1b6323bf6d73910656d1','postgres',true,ARRAY['search_path=pg_catalog','lock_timeout=5s']::text[],'postgres,service_role'),
 ('public.gridex_create_consolidated_invoice_neutral_file_v1(uuid,uuid,uuid,text)','57b3b37afbeb4d093a2159e8185c7327e7bcfcad047c290dbcc5263b38c855e0','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_customer_erasure_audit_v1(uuid,uuid,text,uuid,text,jsonb)','fd2fc81433da425b9c64cfbf3a0ada35f1031f2f83d027e2ab6a5329131276e5','postgres',false,ARRAY['search_path=pg_catalog']::text[],'postgres'),
 ('public.gridex_customer_erasure_plan_v1(uuid,uuid)','8a54d493e29dfa83a7ac56dcafa3fa80872cc42f3c259bb6c9aa46cb56cf6839','postgres',false,ARRAY['search_path=pg_catalog']::text[],'postgres'),
 ('public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamp with time zone,date,date)','b9d4c6d0bbe08098fe6827a7e7a992e736ba48517687a61f47578e9cebb3462b','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_ediel_restriction_case_tg_v1()','cca0893d4bb6eeb954c8f978d99f89e2263f7e784146ec21d27b96a21fd2b7d3','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres'),
 ('public.gridex_invoice_export_hold_audit_v1(uuid,uuid,text,uuid,text,jsonb)','38f00998c4a42219bfe7969d552668ba99cf0d6aaf7bc1136c59ff22e89e6eb8','postgres',false,ARRAY['search_path=pg_catalog']::text[],'postgres'),
 ('public.gridex_issue_group_full_credit_test_v1(uuid,uuid,uuid,text,uuid)','a16605d21fdaad245717212bf559af300f621fc6a6599e5c8cc3709c284b220c','postgres',true,ARRAY['search_path=pg_catalog','TimeZone=UTC']::text[],'postgres,service_role'),
 ('public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid)','5f7ab407c6b7ef5c86a2e8dc77b859fa2073519d7039b6931c2bce7d2b683578','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb)','08e97903b1af877e1f5d081697b54226db0d164a1550db14963c1bb51c463050','postgres',true,ARRAY['search_path=pg_catalog','TimeZone=UTC']::text[],'postgres,service_role'),
 ('public.gridex_queue_billing_export_run(uuid,uuid,uuid)','685a8c35ccbde1e29be5de476ee8562d6d83ec2e907b8d158615a414ab4b6885','postgres',true,ARRAY['search_path=public, extensions, pg_temp']::text[],'postgres,service_role'),
 ('public.gridex_reconcile_metering_period_gap_v1(uuid,uuid,uuid,text)','d81b8471bec765a6320c3b9fc82a5fc320c976f09d12fe9969951d3193d8872b','postgres',true,ARRAY['search_path=pg_catalog','lock_timeout=5s']::text[],'postgres,service_role'),
 ('public.gridex_reconcile_partner_export_case_v1(uuid,uuid,uuid)','db6305b8e4443b2e86a21f2913d350b7020aa618bd78deca5abe98d133978ec8','postgres',false,ARRAY['search_path=pg_catalog','lock_timeout=5s']::text[],'postgres,service_role'),
 ('public.gridex_reconcile_withdrawal_email_acceptance_v1(uuid,uuid,uuid,uuid,uuid)','2fc1bd137fdb14f95135792c3f95268c410e34594a2aa06ab5ac773d40286dc6','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_record_group_full_credit_finance_decision_v1(uuid,uuid,uuid,text,text,text)','663155762f65c87ccfe017f41e88dec670f3ab88b6bcda3c8b4df785838c26a9','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_record_website_facility_request_v1(uuid,uuid,uuid,uuid,text,jsonb)','69de9b0c474d0d34a26eaa2e0406c623ded294a483538fe17ca358f30b481678','postgres',false,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)','9612c55e0a2fea108b7117f2aecce7174868cd53c3ddabbe0d7c47d17ec4bc9b','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_register_ediel_functional_contact_v1(uuid,uuid,text,text)','9a29797951e222f5e7ed7bbe6fcee77ec59aed79057bf6d0d9319314c6c19b24','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_release_customer_restriction_outbound_holds_v1(uuid,uuid)','0962023d3f00d007d1aacc0e043c90ff8fb94d6d02ae716bd7b41339d11f1282','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_requalify_planned_move_out_metering_value_v1(uuid,uuid,text,uuid)','22f0bcfd61f7cc0290055ab2c1896a31f39ce236b506c7d72d3eec6560c7ae85','postgres',true,ARRAY['search_path=pg_catalog','TimeZone=UTC']::text[],'postgres,service_role'),
 ('public.gridex_request_group_full_credit_review_v1(uuid,uuid,uuid,text,text,text)','0e652a128b1fbf14a066b05647732127c165f3f9ccff5dbe9980910092b4838c','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_resolve_legacy_outbound_route_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,uuid,text)','52622154844f9ded3b7a3083b345842dee70e79f865db7742509d163c710984a','postgres',false,ARRAY['search_path=""']::text[],'postgres,service_role'),
 ('public.gridex_retry_supplier_switch_outbound_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,text,timestamp with time zone)','1e5d1e2b02262af4b5d5961bdf3973a1c8c6d079d77633047b9c6e366bce71f4','postgres',true,ARRAY['search_path=""']::text[],'authenticated,postgres'),
 ('public.gridex_revoke_invoice_due_day_deviation_v1(uuid,uuid,uuid,text)','994be15e7947ee541c4c89a102439c188a1cc6416f3cc164f95e9d101d35187c','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_save_company_billing_settings_v1(uuid,uuid,integer,jsonb)','326c6693b664b581d031abb8a52e28770736fd980f5b13c03199685499084b76','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role'),
 ('public.gridex_submit_portal_move_out_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,date,text)','f33a43ab16b3a4b9b6148a199f8368efb0d066dcd90a7cfa91ca1a8907ae33f6','postgres',true,ARRAY['search_path=pg_catalog']::text[],'postgres,service_role')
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
  THEN RAISE EXCEPTION 'audit19_unreg_exact_repo_source_owner_acl_header_required: %',expected.signature USING ERRCODE='42501';END IF;
 END LOOP;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
  NOT IN('92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca','41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029')
  OR (SELECT proowner FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure) IS DISTINCT FROM 'gridex_ediel_retention_owner'::regrole::oid
  OR (SELECT proconfig FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=pg_catalog']
  OR (SELECT prosecdef FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
 THEN RAISE EXCEPTION 'audit19_unreg_exact_predecessor_helper_required' USING ERRCODE='42501';END IF;
END $audit19_unreg_preflight$;

CREATE TEMPORARY TABLE gridex_audit19_unreg_function_scope ON COMMIT DROP AS
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) AS profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'gridex_billing_source.create_price_series_neutral_file_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'gridex_invoice_file_archive.create_file(uuid,text,text,uuid,jsonb,text,uuid,timestamp with time zone,text,jsonb)'::regprocedure::oid,
 'gridex_invoice_groups.issue_test_replacement_group_v1(uuid,uuid,uuid,uuid,text,text)'::regprocedure::oid,
 'gridex_unattributed_intake.retained_smime_queue_actor_v1(uuid,text,uuid,uuid,text,timestamp with time zone)'::regprocedure::oid,
 'public.gridex_admin_webhook_command_v1(uuid,uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_apply_required_payment_period_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_approve_ediel_restriction_exception_v1(uuid,uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_approve_invoice_test_item_v1(uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_create_consolidated_invoice_neutral_file_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_customer_erasure_audit_v1(uuid,uuid,text,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_customer_erasure_plan_v1(uuid,uuid)'::regprocedure::oid,
 'public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamp with time zone,date,date)'::regprocedure::oid,
 'public.gridex_ediel_restriction_case_tg_v1()'::regprocedure::oid,
 'public.gridex_invoice_export_hold_audit_v1(uuid,uuid,text,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_issue_group_full_credit_test_v1(uuid,uuid,uuid,text,uuid)'::regprocedure::oid,
 'public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid)'::regprocedure::oid,
 'public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_queue_billing_export_run(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_reconcile_metering_period_gap_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_reconcile_partner_export_case_v1(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_reconcile_withdrawal_email_acceptance_v1(uuid,uuid,uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_record_group_full_credit_finance_decision_v1(uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_record_website_facility_request_v1(uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)'::regprocedure::oid,
 'public.gridex_register_ediel_functional_contact_v1(uuid,uuid,text,text)'::regprocedure::oid,
 'public.gridex_release_customer_restriction_outbound_holds_v1(uuid,uuid)'::regprocedure::oid,
 'public.gridex_requalify_planned_move_out_metering_value_v1(uuid,uuid,text,uuid)'::regprocedure::oid,
 'public.gridex_request_group_full_credit_review_v1(uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_resolve_legacy_outbound_route_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,uuid,text)'::regprocedure::oid,
 'public.gridex_retry_supplier_switch_outbound_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,text,timestamp with time zone)'::regprocedure::oid,
 'public.gridex_revoke_invoice_due_day_deviation_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_save_company_billing_settings_v1(uuid,uuid,integer,jsonb)'::regprocedure::oid,
 'public.gridex_submit_portal_move_out_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,date,text)'::regprocedure::oid]);

DO $audit19_unreg_slot$
DECLARE old_body text;new_body text;old_hash text;expected_new text;
 contracts_end constant text:='"}$contracts$';
 signatures_end constant text:='"}$signatures$';
 contracts_add constant text:='","gridex_billing_source.create_price_series_neutral_file_v1":"b56191b6370440911362d6564b4d968e8e8053983645886531d1db26e8da576b","gridex_invoice_file_archive.create_file":"3ac57a98172255e3f98b47001c8f6fa0be1388f6fbdc473e5d07c259d82e8a46","gridex_invoice_groups.issue_test_replacement_group_v1":"4304ed2230a949e0c28add00d0893bdef720332e36e2afd357e290578fcd640b","gridex_unattributed_intake.retained_smime_queue_actor_v1":"34686ad6429c27018075c6fa5b9024435c126c64067124a4332c26c1a3ff7b44","public.gridex_admin_webhook_command_v1":"35416cba13e1e671b6c8d08c76835ca7d3e7fbc1642c13043cb8b6a11d37ae7f","public.gridex_apply_required_payment_period_v1":"ed9cc7c6d8faf6d00db77748b41f284b8472fb352be57796f7ceefde51c401a2","public.gridex_approve_ediel_restriction_exception_v1":"c93cce98d13d60db33d0cf0d9e8626891c6a9b0a82459636c10e4c26cfd0bb6c","public.gridex_approve_invoice_test_item_v1":"a74c5529a6f934a821a16133b576da769b725867bd3f1b6323bf6d73910656d1","public.gridex_create_consolidated_invoice_neutral_file_v1":"57b3b37afbeb4d093a2159e8185c7327e7bcfcad047c290dbcc5263b38c855e0","public.gridex_customer_erasure_audit_v1":"fd2fc81433da425b9c64cfbf3a0ada35f1031f2f83d027e2ab6a5329131276e5","public.gridex_customer_erasure_plan_v1":"8a54d493e29dfa83a7ac56dcafa3fa80872cc42f3c259bb6c9aa46cb56cf6839","public.gridex_document_invoice_due_day_deviation_v1":"b9d4c6d0bbe08098fe6827a7e7a992e736ba48517687a61f47578e9cebb3462b","public.gridex_ediel_restriction_case_tg_v1":"cca0893d4bb6eeb954c8f978d99f89e2263f7e784146ec21d27b96a21fd2b7d3","public.gridex_invoice_export_hold_audit_v1":"38f00998c4a42219bfe7969d552668ba99cf0d6aaf7bc1136c59ff22e89e6eb8","public.gridex_issue_group_full_credit_test_v1":"a16605d21fdaad245717212bf559af300f621fc6a6599e5c8cc3709c284b220c","public.gridex_issue_nordfin_invoice_numbers_v1":"5f7ab407c6b7ef5c86a2e8dc77b859fa2073519d7039b6931c2bce7d2b683578","public.gridex_prepare_mixed_invoice_month_file_v1":"08e97903b1af877e1f5d081697b54226db0d164a1550db14963c1bb51c463050","public.gridex_queue_billing_export_run":"685a8c35ccbde1e29be5de476ee8562d6d83ec2e907b8d158615a414ab4b6885","public.gridex_reconcile_metering_period_gap_v1":"d81b8471bec765a6320c3b9fc82a5fc320c976f09d12fe9969951d3193d8872b","public.gridex_reconcile_partner_export_case_v1":"db6305b8e4443b2e86a21f2913d350b7020aa618bd78deca5abe98d133978ec8","public.gridex_reconcile_withdrawal_email_acceptance_v1":"2fc1bd137fdb14f95135792c3f95268c410e34594a2aa06ab5ac773d40286dc6","public.gridex_record_group_full_credit_finance_decision_v1":"663155762f65c87ccfe017f41e88dec670f3ab88b6bcda3c8b4df785838c26a9","public.gridex_record_website_facility_request_v1":"69de9b0c474d0d34a26eaa2e0406c623ded294a483538fe17ca358f30b481678","public.gridex_register_contract_withdrawal_case_v1":"9612c55e0a2fea108b7117f2aecce7174868cd53c3ddabbe0d7c47d17ec4bc9b","public.gridex_register_ediel_functional_contact_v1":"9a29797951e222f5e7ed7bbe6fcee77ec59aed79057bf6d0d9319314c6c19b24","public.gridex_release_customer_restriction_outbound_holds_v1":"0962023d3f00d007d1aacc0e043c90ff8fb94d6d02ae716bd7b41339d11f1282","public.gridex_requalify_planned_move_out_metering_value_v1":"22f0bcfd61f7cc0290055ab2c1896a31f39ce236b506c7d72d3eec6560c7ae85","public.gridex_request_group_full_credit_review_v1":"0e652a128b1fbf14a066b05647732127c165f3f9ccff5dbe9980910092b4838c","public.gridex_resolve_legacy_outbound_route_v1":"52622154844f9ded3b7a3083b345842dee70e79f865db7742509d163c710984a","public.gridex_retry_supplier_switch_outbound_v1":"1e5d1e2b02262af4b5d5961bdf3973a1c8c6d079d77633047b9c6e366bce71f4","public.gridex_revoke_invoice_due_day_deviation_v1":"994be15e7947ee541c4c89a102439c188a1cc6416f3cc164f95e9d101d35187c","public.gridex_save_company_billing_settings_v1":"326c6693b664b581d031abb8a52e28770736fd980f5b13c03199685499084b76","public.gridex_submit_portal_move_out_v1":"f33a43ab16b3a4b9b6148a199f8368efb0d066dcd90a7cfa91ca1a8907ae33f6"}$contracts$';
 signatures_add constant text:='","gridex_billing_source.create_price_series_neutral_file_v1":"gridex_billing_source.create_price_series_neutral_file_v1(uuid,uuid,uuid,text)","gridex_invoice_file_archive.create_file":"gridex_invoice_file_archive.create_file(uuid,text,text,uuid,jsonb,text,uuid,timestamp with time zone,text,jsonb)","gridex_invoice_groups.issue_test_replacement_group_v1":"gridex_invoice_groups.issue_test_replacement_group_v1(uuid,uuid,uuid,uuid,text,text)","gridex_unattributed_intake.retained_smime_queue_actor_v1":"gridex_unattributed_intake.retained_smime_queue_actor_v1(uuid,text,uuid,uuid,text,timestamp with time zone)","public.gridex_admin_webhook_command_v1":"public.gridex_admin_webhook_command_v1(uuid,uuid,uuid,uuid,text,text,text)","public.gridex_apply_required_payment_period_v1":"public.gridex_apply_required_payment_period_v1(uuid,uuid,uuid,text)","public.gridex_approve_ediel_restriction_exception_v1":"public.gridex_approve_ediel_restriction_exception_v1(uuid,uuid,uuid,jsonb)","public.gridex_approve_invoice_test_item_v1":"public.gridex_approve_invoice_test_item_v1(uuid,uuid,jsonb)","public.gridex_create_consolidated_invoice_neutral_file_v1":"public.gridex_create_consolidated_invoice_neutral_file_v1(uuid,uuid,uuid,text)","public.gridex_customer_erasure_audit_v1":"public.gridex_customer_erasure_audit_v1(uuid,uuid,text,uuid,text,jsonb)","public.gridex_customer_erasure_plan_v1":"public.gridex_customer_erasure_plan_v1(uuid,uuid)","public.gridex_document_invoice_due_day_deviation_v1":"public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamp with time zone,date,date)","public.gridex_ediel_restriction_case_tg_v1":"public.gridex_ediel_restriction_case_tg_v1()","public.gridex_invoice_export_hold_audit_v1":"public.gridex_invoice_export_hold_audit_v1(uuid,uuid,text,uuid,text,jsonb)","public.gridex_issue_group_full_credit_test_v1":"public.gridex_issue_group_full_credit_test_v1(uuid,uuid,uuid,text,uuid)","public.gridex_issue_nordfin_invoice_numbers_v1":"public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid)","public.gridex_prepare_mixed_invoice_month_file_v1":"public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb)","public.gridex_queue_billing_export_run":"public.gridex_queue_billing_export_run(uuid,uuid,uuid)","public.gridex_reconcile_metering_period_gap_v1":"public.gridex_reconcile_metering_period_gap_v1(uuid,uuid,uuid,text)","public.gridex_reconcile_partner_export_case_v1":"public.gridex_reconcile_partner_export_case_v1(uuid,uuid,uuid)","public.gridex_reconcile_withdrawal_email_acceptance_v1":"public.gridex_reconcile_withdrawal_email_acceptance_v1(uuid,uuid,uuid,uuid,uuid)","public.gridex_record_group_full_credit_finance_decision_v1":"public.gridex_record_group_full_credit_finance_decision_v1(uuid,uuid,uuid,text,text,text)","public.gridex_record_website_facility_request_v1":"public.gridex_record_website_facility_request_v1(uuid,uuid,uuid,uuid,text,jsonb)","public.gridex_register_contract_withdrawal_case_v1":"public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)","public.gridex_register_ediel_functional_contact_v1":"public.gridex_register_ediel_functional_contact_v1(uuid,uuid,text,text)","public.gridex_release_customer_restriction_outbound_holds_v1":"public.gridex_release_customer_restriction_outbound_holds_v1(uuid,uuid)","public.gridex_requalify_planned_move_out_metering_value_v1":"public.gridex_requalify_planned_move_out_metering_value_v1(uuid,uuid,text,uuid)","public.gridex_request_group_full_credit_review_v1":"public.gridex_request_group_full_credit_review_v1(uuid,uuid,uuid,text,text,text)","public.gridex_resolve_legacy_outbound_route_v1":"public.gridex_resolve_legacy_outbound_route_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,uuid,text)","public.gridex_retry_supplier_switch_outbound_v1":"public.gridex_retry_supplier_switch_outbound_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,text,timestamp with time zone)","public.gridex_revoke_invoice_due_day_deviation_v1":"public.gridex_revoke_invoice_due_day_deviation_v1(uuid,uuid,uuid,text)","public.gridex_save_company_billing_settings_v1":"public.gridex_save_company_billing_settings_v1(uuid,uuid,integer,jsonb)","public.gridex_submit_portal_move_out_v1":"public.gridex_submit_portal_move_out_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,date,text)"}$signatures$';
BEGIN
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 old_hash:=encode(sha256(convert_to(old_body,'UTF8')),'hex');
 expected_new:=CASE old_hash WHEN '92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca' THEN '287a09f5a826c0850ea6631ce24b886aba64b013e33a2452f41eb61c0fc3bf0c'
  WHEN '41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029' THEN 'c7b52c76878aa5432c8cb7ecb667a5440a7fad89cbfd9bd4c356f05e08e904c7' END;
 IF expected_new IS NULL
 OR length(old_body)-length(replace(old_body,contracts_end,''))<>length(contracts_end)
 OR length(old_body)-length(replace(old_body,signatures_end,''))<>length(signatures_end)
 OR strpos(old_body,'"gridex_billing_source.create_price_series_neutral_file_v1"')<>0 OR strpos(old_body,'"gridex_invoice_file_archive.create_file"')<>0 OR strpos(old_body,'"gridex_invoice_groups.issue_test_replacement_group_v1"')<>0 OR strpos(old_body,'"gridex_unattributed_intake.retained_smime_queue_actor_v1"')<>0 OR strpos(old_body,'"public.gridex_admin_webhook_command_v1"')<>0 OR strpos(old_body,'"public.gridex_apply_required_payment_period_v1"')<>0 OR strpos(old_body,'"public.gridex_approve_ediel_restriction_exception_v1"')<>0 OR strpos(old_body,'"public.gridex_approve_invoice_test_item_v1"')<>0 OR strpos(old_body,'"public.gridex_create_consolidated_invoice_neutral_file_v1"')<>0 OR strpos(old_body,'"public.gridex_customer_erasure_audit_v1"')<>0 OR strpos(old_body,'"public.gridex_customer_erasure_plan_v1"')<>0 OR strpos(old_body,'"public.gridex_document_invoice_due_day_deviation_v1"')<>0 OR strpos(old_body,'"public.gridex_ediel_restriction_case_tg_v1"')<>0 OR strpos(old_body,'"public.gridex_invoice_export_hold_audit_v1"')<>0 OR strpos(old_body,'"public.gridex_issue_group_full_credit_test_v1"')<>0 OR strpos(old_body,'"public.gridex_issue_nordfin_invoice_numbers_v1"')<>0 OR strpos(old_body,'"public.gridex_prepare_mixed_invoice_month_file_v1"')<>0 OR strpos(old_body,'"public.gridex_queue_billing_export_run"')<>0 OR strpos(old_body,'"public.gridex_reconcile_metering_period_gap_v1"')<>0 OR strpos(old_body,'"public.gridex_reconcile_partner_export_case_v1"')<>0 OR strpos(old_body,'"public.gridex_reconcile_withdrawal_email_acceptance_v1"')<>0 OR strpos(old_body,'"public.gridex_record_group_full_credit_finance_decision_v1"')<>0 OR strpos(old_body,'"public.gridex_record_website_facility_request_v1"')<>0 OR strpos(old_body,'"public.gridex_register_contract_withdrawal_case_v1"')<>0 OR strpos(old_body,'"public.gridex_register_ediel_functional_contact_v1"')<>0 OR strpos(old_body,'"public.gridex_release_customer_restriction_outbound_holds_v1"')<>0 OR strpos(old_body,'"public.gridex_requalify_planned_move_out_metering_value_v1"')<>0 OR strpos(old_body,'"public.gridex_request_group_full_credit_review_v1"')<>0 OR strpos(old_body,'"public.gridex_resolve_legacy_outbound_route_v1"')<>0 OR strpos(old_body,'"public.gridex_retry_supplier_switch_outbound_v1"')<>0 OR strpos(old_body,'"public.gridex_revoke_invoice_due_day_deviation_v1"')<>0 OR strpos(old_body,'"public.gridex_save_company_billing_settings_v1"')<>0 OR strpos(old_body,'"public.gridex_submit_portal_move_out_v1"')<>0
 THEN RAISE EXCEPTION 'audit19_unreg_exact_helper_anchor_required' USING ERRCODE='42501';END IF;
 new_body:=replace(replace(old_body,contracts_end,contracts_add),signatures_end,signatures_add);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>expected_new
 THEN RAISE EXCEPTION 'audit19_unreg_unrelated_source_change_forbidden' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS %L',new_body);
END $audit19_unreg_slot$;

DO $audit19_unreg_profiles_preserved$
DECLARE after_profiles jsonb;new_body text;contracts jsonb;signatures jsonb;r record;BEGIN
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) INTO after_profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure::oid,
 'gridex_billing_source.create_price_series_neutral_file_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'gridex_invoice_file_archive.create_file(uuid,text,text,uuid,jsonb,text,uuid,timestamp with time zone,text,jsonb)'::regprocedure::oid,
 'gridex_invoice_groups.issue_test_replacement_group_v1(uuid,uuid,uuid,uuid,text,text)'::regprocedure::oid,
 'gridex_unattributed_intake.retained_smime_queue_actor_v1(uuid,text,uuid,uuid,text,timestamp with time zone)'::regprocedure::oid,
 'public.gridex_admin_webhook_command_v1(uuid,uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_apply_required_payment_period_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_approve_ediel_restriction_exception_v1(uuid,uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_approve_invoice_test_item_v1(uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_create_consolidated_invoice_neutral_file_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_customer_erasure_audit_v1(uuid,uuid,text,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_customer_erasure_plan_v1(uuid,uuid)'::regprocedure::oid,
 'public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamp with time zone,date,date)'::regprocedure::oid,
 'public.gridex_ediel_restriction_case_tg_v1()'::regprocedure::oid,
 'public.gridex_invoice_export_hold_audit_v1(uuid,uuid,text,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_issue_group_full_credit_test_v1(uuid,uuid,uuid,text,uuid)'::regprocedure::oid,
 'public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid)'::regprocedure::oid,
 'public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_queue_billing_export_run(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_reconcile_metering_period_gap_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_reconcile_partner_export_case_v1(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_reconcile_withdrawal_email_acceptance_v1(uuid,uuid,uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_record_group_full_credit_finance_decision_v1(uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_record_website_facility_request_v1(uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)'::regprocedure::oid,
 'public.gridex_register_ediel_functional_contact_v1(uuid,uuid,text,text)'::regprocedure::oid,
 'public.gridex_release_customer_restriction_outbound_holds_v1(uuid,uuid)'::regprocedure::oid,
 'public.gridex_requalify_planned_move_out_metering_value_v1(uuid,uuid,text,uuid)'::regprocedure::oid,
 'public.gridex_request_group_full_credit_review_v1(uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_resolve_legacy_outbound_route_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,uuid,text)'::regprocedure::oid,
 'public.gridex_retry_supplier_switch_outbound_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,text,timestamp with time zone)'::regprocedure::oid,
 'public.gridex_revoke_invoice_due_day_deviation_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_save_company_billing_settings_v1(uuid,uuid,integer,jsonb)'::regprocedure::oid,
 'public.gridex_submit_portal_move_out_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,date,text)'::regprocedure::oid]);
 SELECT prosrc INTO STRICT new_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 IF after_profiles IS DISTINCT FROM (SELECT profiles FROM pg_temp.gridex_audit19_unreg_function_scope)
 OR encode(sha256(convert_to(new_body,'UTF8')),'hex') NOT IN('287a09f5a826c0850ea6631ce24b886aba64b013e33a2452f41eb61c0fc3bf0c','c7b52c76878aa5432c8cb7ecb667a5440a7fad89cbfd9bd4c356f05e08e904c7')
 THEN RAISE EXCEPTION 'audit19_unreg_function_metadata_and_exact_bodies_must_preserve' USING ERRCODE='42501';END IF;
 contracts:=split_part(new_body,'$contracts$',2)::jsonb;signatures:=split_part(new_body,'$signatures$',2)::jsonb;
 -- Each registered writer now satisfies the consumer scan's exact OID+hash rule.
 FOR r IN SELECT p.oid,n.nspname||'.'||p.proname AS name,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.oid=ANY(ARRAY['gridex_billing_source.create_price_series_neutral_file_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'gridex_invoice_file_archive.create_file(uuid,text,text,uuid,jsonb,text,uuid,timestamp with time zone,text,jsonb)'::regprocedure::oid,
 'gridex_invoice_groups.issue_test_replacement_group_v1(uuid,uuid,uuid,uuid,text,text)'::regprocedure::oid,
 'gridex_unattributed_intake.retained_smime_queue_actor_v1(uuid,text,uuid,uuid,text,timestamp with time zone)'::regprocedure::oid,
 'public.gridex_admin_webhook_command_v1(uuid,uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_apply_required_payment_period_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_approve_ediel_restriction_exception_v1(uuid,uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_approve_invoice_test_item_v1(uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_create_consolidated_invoice_neutral_file_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_customer_erasure_audit_v1(uuid,uuid,text,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_customer_erasure_plan_v1(uuid,uuid)'::regprocedure::oid,
 'public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamp with time zone,date,date)'::regprocedure::oid,
 'public.gridex_ediel_restriction_case_tg_v1()'::regprocedure::oid,
 'public.gridex_invoice_export_hold_audit_v1(uuid,uuid,text,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_issue_group_full_credit_test_v1(uuid,uuid,uuid,text,uuid)'::regprocedure::oid,
 'public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid)'::regprocedure::oid,
 'public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb)'::regprocedure::oid,
 'public.gridex_queue_billing_export_run(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_reconcile_metering_period_gap_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_reconcile_partner_export_case_v1(uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_reconcile_withdrawal_email_acceptance_v1(uuid,uuid,uuid,uuid,uuid)'::regprocedure::oid,
 'public.gridex_record_group_full_credit_finance_decision_v1(uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_record_website_facility_request_v1(uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure::oid,
 'public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)'::regprocedure::oid,
 'public.gridex_register_ediel_functional_contact_v1(uuid,uuid,text,text)'::regprocedure::oid,
 'public.gridex_release_customer_restriction_outbound_holds_v1(uuid,uuid)'::regprocedure::oid,
 'public.gridex_requalify_planned_move_out_metering_value_v1(uuid,uuid,text,uuid)'::regprocedure::oid,
 'public.gridex_request_group_full_credit_review_v1(uuid,uuid,uuid,text,text,text)'::regprocedure::oid,
 'public.gridex_resolve_legacy_outbound_route_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,uuid,text)'::regprocedure::oid,
 'public.gridex_retry_supplier_switch_outbound_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,text,timestamp with time zone)'::regprocedure::oid,
 'public.gridex_revoke_invoice_due_day_deviation_v1(uuid,uuid,uuid,text)'::regprocedure::oid,
 'public.gridex_save_company_billing_settings_v1(uuid,uuid,integer,jsonb)'::regprocedure::oid,
 'public.gridex_submit_portal_move_out_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,date,text)'::regprocedure::oid]) LOOP
  IF r.oid IS DISTINCT FROM to_regprocedure(signatures->>r.name)::oid
  OR contracts->>r.name IS DISTINCT FROM encode(sha256(convert_to(r.prosrc,'UTF8')),'hex')
  THEN RAISE EXCEPTION 'audit19_unreg_registration_incomplete: %',r.name USING ERRCODE='42501';END IF;
 END LOOP;
END $audit19_unreg_profiles_preserved$;

-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_audit19_unreg_install_scope;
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
