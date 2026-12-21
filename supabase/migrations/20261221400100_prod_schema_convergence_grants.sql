-- Prod-konvergens mot main (tabell- och funktionsrättigheter (anon/PUBLIC läggs aldrig till)).
--
-- Produktion (Gridex Ops Dev) har glidit från main; staging och en ren replay har redan
-- mains definitioner. Varje objekt nedan klassificeras först:
--   * katalogen är redan main (eller dokumenterat mål)        -> no-op
--   * katalogen är exakt den förväntade prodavvikelsen         -> åtgärdas
--     (jämförs mot den read-only-avläsning av prod som gjordes 2026-12-21; för
--      definitioner längre än 200 tecken jämförs de första 200 tecknen)
--   * något annat                                             -> hela migreringen stoppas
-- Ny eller skärpt constraint kräver att befintliga rader redan uppfyller den (räknas,
-- annars stopp). Ingen data ändras. Efter åtgärd verifieras varje objekt mot main.
-- Objekt per typ: fgr-exact=6, rgr-exact=7, rgr-prefix=24

-- Prod: vänta högst 5 s på lås; vid konflikt avbryts hela filen i stället för att köa trafik.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.gridex_prod_conv_repr(p_kind text, p_sch text, p_rel text, p_obj text, p_canon boolean)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO public, extensions
AS $repr$
DECLARE
  v_rel oid;
  v_out text;
BEGIN
  IF p_kind = 'fgr' THEN
    SELECT coalesce(string_agg(g, ',' ORDER BY g COLLATE "C"), '') INTO v_out
      FROM (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
              FROM pg_catalog.pg_proc p,
                   LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
             WHERE p.oid = pg_catalog.to_regprocedure(p_rel)
               AND a.grantee <> p.proowner
               AND (a.grantee = 0 OR pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin'))) z
     WHERE pg_catalog.to_regprocedure(p_rel) IS NOT NULL;
    IF pg_catalog.to_regprocedure(p_rel) IS NULL THEN RETURN NULL; END IF;
    RETURN v_out;
  END IF;

  IF p_kind = 'fn' THEN
    IF pg_catalog.to_regprocedure(p_rel) IS NULL THEN RETURN NULL; END IF;
    RETURN md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(p_rel)));
  END IF;

  SELECT c.oid INTO v_rel FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = p_sch AND c.relname = p_rel;
  IF v_rel IS NULL THEN RETURN NULL; END IF;

  IF p_kind = 'col' THEN
    SELECT concat_ws('|', pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull,
                     coalesce(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid, true), ''), a.attidentity, a.attgenerated)
      INTO v_out
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
     WHERE a.attrelid = v_rel AND a.attname = p_obj AND a.attnum > 0 AND NOT a.attisdropped;
  ELSIF p_kind = 'con' THEN
    SELECT concat_ws('|', con.contype, pg_catalog.pg_get_constraintdef(con.oid, true), con.convalidated) INTO v_out
      FROM pg_catalog.pg_constraint con WHERE con.conrelid = v_rel AND con.conname = p_obj;
  ELSIF p_kind = 'idx' THEN
    SELECT pg_catalog.pg_get_indexdef(i.indexrelid) INTO v_out
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
     WHERE i.indrelid = v_rel AND ic.relname = p_obj;
  ELSIF p_kind = 'trg' THEN
    SELECT pg_catalog.pg_get_triggerdef(t.oid, true) || '|' || t.tgenabled::text INTO v_out
      FROM pg_catalog.pg_trigger t WHERE t.tgrelid = v_rel AND t.tgname = p_obj AND NOT t.tgisinternal;
  ELSIF p_kind IN ('pol', 'polw') THEN
    SELECT concat_ws('|', p.polcmd, p.polpermissive,
                     coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid, true), ''),
                     coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid, true), ''),
                     CASE WHEN p_canon THEN
                       (SELECT string_agg(rn, ',' ORDER BY rn COLLATE "C") FROM
                          (SELECT CASE WHEN x = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x) END AS rn
                             FROM unnest(p.polroles) x) rr)
                     ELSE
                       (SELECT string_agg(CASE WHEN x = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x) END, ',' ORDER BY 1)
                          FROM unnest(p.polroles) x)
                     END)
      INTO v_out
      FROM pg_catalog.pg_policy p WHERE p.polrelid = v_rel AND p.polname = p_obj;
  ELSIF p_kind = 'rgr' THEN
    SELECT CASE WHEN p_canon THEN
             coalesce((SELECT string_agg(g, ',' ORDER BY g COLLATE "C") FROM
               (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
                  FROM pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
                 WHERE a.grantee <> c.relowner AND pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin')) z), '')
           ELSE
             coalesce((SELECT string_agg(g, ',' ORDER BY g) FROM
               (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
                  FROM pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
                 WHERE a.grantee <> c.relowner AND pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin')) z), '')
           END INTO v_out
      FROM pg_catalog.pg_class c WHERE c.oid = v_rel;
  ELSE
    RAISE EXCEPTION 'prod_schema_convergence_unknown_kind: %', p_kind;
  END IF;
  RETURN v_out;
END
$repr$;

DO $conv$
DECLARE
  v_items text[] := ARRAY[
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.canonical_company_capability_enabled(uuid,text)$q$, $q$$q$, $q$e190a86b9c628d7ba853e678c774c859$q$, $q$e190a86b9c628d7ba853e678c774c859$q$, $q$exact$q$, $q$PUBLIC:EXECUTE,anon:EXECUTE,authenticated:EXECUTE,service_role:EXECUTE$q$, $q$PUBLIC:EXECUTE,authenticated:EXECUTE,service_role:EXECUTE$q$, NULL, $q$fgr:canonical_company_capability_enabled(uuid,text)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.canonical_current_ediel_engine_schema_version()$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$exact$q$, $q$authenticated:EXECUTE,service_role:EXECUTE$q$, $q$service_role:EXECUTE$q$, NULL, $q$fgr:canonical_current_ediel_engine_schema_version()$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_customer_contracts_auto_renew_guard()$q$, $q$$q$, $q$b8634468f0fbcd76e0e3b2c1ecf0727a$q$, $q$b8634468f0fbcd76e0e3b2c1ecf0727a$q$, $q$exact$q$, $q$PUBLIC:EXECUTE,authenticated:EXECUTE,service_role:EXECUTE$q$, $q$PUBLIC:EXECUTE,service_role:EXECUTE$q$, NULL, $q$fgr:gridex_customer_contracts_auto_renew_guard()$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_default_customer_number_prefix(uuid)$q$, $q$$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$exact$q$, $q$service_role:EXECUTE$q$, $q$authenticated:EXECUTE,service_role:EXECUTE$q$, NULL, $q$fgr:gridex_default_customer_number_prefix(uuid)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_new_external_tenant_reference()$q$, $q$$q$, $q$e190a86b9c628d7ba853e678c774c859$q$, $q$e190a86b9c628d7ba853e678c774c859$q$, $q$exact$q$, $q$PUBLIC:EXECUTE,anon:EXECUTE,authenticated:EXECUTE,service_role:EXECUTE$q$, $q$PUBLIC:EXECUTE,authenticated:EXECUTE,service_role:EXECUTE$q$, NULL, $q$fgr:gridex_new_external_tenant_reference()$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_user_has_white_label_admin_membership(uuid)$q$, $q$$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$exact$q$, $q$authenticated:EXECUTE,authenticator:EXECUTE,dashboard_user:EXECUTE,service_role:EXECUTE,supabase_privileged_role:EXECUTE$q$, $q$authenticated:EXECUTE,service_role:EXECUTE$q$, NULL, $q$fgr:gridex_user_has_white_label_admin_membership(uuid)$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$auth_email_events$q$, $q$$q$, $q$5d611cfbf036835e88b21607848b0819$q$, $q$ad9570edb0a99c1bc3c8f7f77fe899c0$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.auth_email_events$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$batch4c_security_checks$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.batch4c_security_checks$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$company_customer_number_sequences$q$, $q$$q$, $q$5d611cfbf036835e88b21607848b0819$q$, $q$ad9570edb0a99c1bc3c8f7f77fe899c0$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.company_customer_number_sequences$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$customer_duplicate_resolution_events$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.customer_duplicate_resolution_events$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$customer_import_batches$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.customer_import_batches$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$customer_import_rows$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.customer_import_rows$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$customer_lifecycle_decisions$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.customer_lifecycle_decisions$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$customer_merge_events$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.customer_merge_events$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$customer_readiness_snapshots$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.customer_readiness_snapshots$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$document_ai_extractions$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.document_ai_extractions$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_assignment_permission_links$q$, $q$$q$, $q$55272346abacd45d491eb488252e8253$q$, $q$55272346abacd45d491eb488252e8253$q$, $q$exact$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, $q$service_role:SELECT$q$, NULL, $q$rgr:public.ediel_assignment_permission_links$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_business_expectations$q$, $q$$q$, $q$d41d8cd98f00b204e9800998ecf8427e$q$, $q$d41d8cd98f00b204e9800998ecf8427e$q$, $q$exact$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, $q$$q$, NULL, $q$rgr:public.ediel_business_expectations$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_data_access_grants$q$, $q$$q$, $q$55272346abacd45d491eb488252e8253$q$, $q$55272346abacd45d491eb488252e8253$q$, $q$exact$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, $q$service_role:SELECT$q$, NULL, $q$rgr:public.ediel_data_access_grants$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_permissions$q$, $q$$q$, $q$ad9570edb0a99c1bc3c8f7f77fe899c0$q$, $q$ad9570edb0a99c1bc3c8f7f77fe899c0$q$, $q$exact$q$, $q$authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.ediel_permissions$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_service_assignments$q$, $q$$q$, $q$55272346abacd45d491eb488252e8253$q$, $q$55272346abacd45d491eb488252e8253$q$, $q$exact$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, $q$service_role:SELECT$q$, NULL, $q$rgr:public.ediel_service_assignments$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_service_evidence$q$, $q$$q$, $q$55272346abacd45d491eb488252e8253$q$, $q$55272346abacd45d491eb488252e8253$q$, $q$exact$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, $q$service_role:SELECT$q$, NULL, $q$rgr:public.ediel_service_evidence$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_service_history$q$, $q$$q$, $q$9aaad88dd0db571a9ef9dfedbed71a9b$q$, $q$9aaad88dd0db571a9ef9dfedbed71a9b$q$, $q$exact$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, $q$service_role:INSERT,service_role:SELECT$q$, NULL, $q$rgr:public.ediel_service_history$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_test_customers$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.ediel_test_customers$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_test_expected_acks$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.ediel_test_expected_acks$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_test_expected_values$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.ediel_test_expected_values$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_test_facilities$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.ediel_test_facilities$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_test_field_values$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.ediel_test_field_values$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$ediel_test_metering_points$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.ediel_test_metering_points$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$gridex_automation_control_center_v$q$, $q$$q$, $q$2ce15701065b503af418a20a1885e4de$q$, $q$2ce15701065b503af418a20a1885e4de$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.gridex_automation_control_center_v$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$gridex_batch_2b_live_control_tower_v$q$, $q$$q$, $q$2ce15701065b503af418a20a1885e4de$q$, $q$2ce15701065b503af418a20a1885e4de$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.gridex_batch_2b_live_control_tower_v$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$gridex_batch_2c_control_tower_summary_v$q$, $q$$q$, $q$2ce15701065b503af418a20a1885e4de$q$, $q$2ce15701065b503af418a20a1885e4de$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.gridex_batch_2c_control_tower_summary_v$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$inbound_processing_jobs$q$, $q$$q$, $q$5d611cfbf036835e88b21607848b0819$q$, $q$ad9570edb0a99c1bc3c8f7f77fe899c0$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.inbound_processing_jobs$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$production_route_wizard_runs$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.production_route_wizard_runs$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$tenant_governance_events$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.tenant_governance_events$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$white_label_platform_memberships$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.white_label_platform_memberships$q$]::text[],
    ARRAY[$q$rgr$q$, $q$public$q$, $q$white_label_platforms$q$, $q$$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$7a7e770e23aa377f6a27f029b0a05b5a$q$, $q$prefix$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:MAINTAIN,authenticated:REFERENCES,authenticated:SELECT,authenticated:TRIGGER,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,servic$q$, $q$authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:MAINTAIN,service_role:REFERENCES,service_role:SELECT,service_role:TRIGGER,service_role:TRUNCATE,service_role:UPDATE$q$, NULL, $q$rgr:public.white_label_platforms$q$]::text[]
  ];
  v_n integer := array_length(v_items, 1);
  v_cur text;
  v_canon text;
  v_hash text;
  v_match boolean;
  v_apply integer[] := '{}';
  v_bad text[] := '{}';
  v_viol text[] := '{}';
  v_cnt bigint;
  v_stmt text;
  v_g text;
  v_have text[];
  v_want text[];
  v_obj text;
  i integer;
BEGIN
  -- 1. Klassificera varje objekt: redan main/mål (no-op), exakt förväntad prodavvikelse (åtgärda) eller okänt (stopp).
  FOR i IN 1 .. v_n LOOP
    v_cur := pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], false);
    v_canon := pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true);
    v_hash := md5(coalesce(v_canon, '<absent>'));
    CONTINUE WHEN v_hash = v_items[i][5] OR v_hash = v_items[i][6];
    v_cur := translate(v_cur, E'\n\r\t', '   ');
    v_match := CASE v_items[i][7]
      WHEN 'absent' THEN v_cur IS NULL
      WHEN 'exact' THEN v_cur = v_items[i][8]
      WHEN 'prefix' THEN left(v_cur, 200) = v_items[i][8]
      WHEN 'any' THEN true
      ELSE false END;
    IF NOT coalesce(v_match, false) THEN
      v_bad := v_bad || format('%s => %s', v_items[i][11], coalesce(left(v_cur, 240), '<absent>'));
      CONTINUE;
    END IF;
    IF v_items[i][1] = 'polw' THEN
      -- Prod-only-policy: tas bara bort om den gäller någon annan roll än service_role (BYPASSRLS).
      CONTINUE WHEN NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_policy p
         WHERE p.polrelid = format('%I.%I', v_items[i][2], v_items[i][3])::regclass
           AND p.polname = v_items[i][4]
           AND (0 = ANY (p.polroles) OR EXISTS (SELECT 1 FROM unnest(p.polroles) r
                                                 WHERE pg_catalog.pg_get_userbyid(r) <> 'service_role')));
    END IF;
    v_apply := v_apply || i;
  END LOOP;
  IF cardinality(v_bad) > 0 THEN
    RAISE EXCEPTION 'prod_schema_convergence_unexpected_definition (% objekt): %', cardinality(v_bad), array_to_string(v_bad, E'\n');
  END IF;

  -- 2. Åtgärda i ordning. Före varje ny eller skärpt constraint räknas rader som bryter mot
  --    den; sådana objekt hoppas över och hela migreringen avbryts efter loopen med full lista
  --    (transaktionen rullas tillbaka; ingen data ändras).
  FOREACH i IN ARRAY v_apply LOOP
    IF v_items[i][10] IS NOT NULL THEN
      EXECUTE v_items[i][10] INTO v_cnt;
      IF v_cnt <> 0 THEN
        v_viol := v_viol || format('%s: %s rader', v_items[i][11], v_cnt);
        CONTINUE;
      END IF;
    END IF;
    IF v_items[i][1] IN ('rgr', 'fgr') THEN
      v_obj := CASE WHEN v_items[i][1] = 'rgr' THEN format('TABLE %I.%I', v_items[i][2], v_items[i][3])
                    ELSE format('FUNCTION %s', pg_catalog.to_regprocedure(v_items[i][3])::text) END;
      v_have := string_to_array(nullif(pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true), ''), ',');
      v_want := string_to_array(nullif(v_items[i][9], ''), ',');
      FOREACH v_g IN ARRAY coalesce(v_have, '{}') LOOP
        CONTINUE WHEN v_g = ANY (coalesce(v_want, '{}'));
        EXECUTE format('REVOKE %s ON %s FROM %s', split_part(v_g, ':', 2), v_obj,
                       CASE WHEN split_part(v_g, ':', 1) = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(split_part(v_g, ':', 1)) END);
      END LOOP;
      FOREACH v_g IN ARRAY coalesce(v_want, '{}') LOOP
        CONTINUE WHEN v_g = ANY (coalesce(v_have, '{}'));
        EXECUTE format('GRANT %s ON %s TO %s', split_part(v_g, ':', 2), v_obj,
                       CASE WHEN split_part(v_g, ':', 1) = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(split_part(v_g, ':', 1)) END);
      END LOOP;
    ELSE
      FOREACH v_stmt IN ARRAY string_to_array(v_items[i][9], E'\n;;\n') LOOP
        EXECUTE v_stmt;
      END LOOP;
    END IF;
  END LOOP;

  IF cardinality(v_viol) > 0 THEN
    RAISE EXCEPTION 'prod_schema_convergence_data_violates_constraint: %', array_to_string(v_viol, E'\n');
  END IF;

  -- 3. Efterkontroll: varje åtgärdat objekt ska nu vara exakt main (eller dokumenterat mål).
  FOREACH i IN ARRAY v_apply LOOP
    v_hash := md5(coalesce(pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true), '<absent>'));
    IF v_hash <> v_items[i][6] THEN
      RAISE EXCEPTION 'prod_schema_convergence_postcondition_failed: %', v_items[i][11];
    END IF;
  END LOOP;
  RAISE NOTICE 'prod_schema_convergence %: % av % objekt åtgärdade', 'grant', cardinality(v_apply), v_n;
END
$conv$;

DROP FUNCTION pg_temp.gridex_prod_conv_repr(text, text, text, text, boolean);

RESET lock_timeout;
