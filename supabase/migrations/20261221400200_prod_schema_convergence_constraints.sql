-- Prod-konvergens mot main (constraints (FK på company_id, FK delete-actions, CHECK-varianter inkl. supplier switch H, price_areas_pkey id->code), index, truncate-guard-triggers och kolumnen customer_invoice_lines.customer_id).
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
-- Objekt per typ: col-absent=1, con-absent=20, con-exact=14, con-prefix=2, idx-absent=18, idx-prefix=3, trg-absent=6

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
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoice_lines$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.customer_invoice_lines ADD COLUMN customer_id uuid$q$, NULL, $q$col:public.customer_invoice_lines.customer_id$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_internal_notes$q$, $q$customer_internal_notes_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.customer_internal_notes ADD CONSTRAINT customer_internal_notes_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.customer_internal_notes c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.customer_internal_notes.customer_internal_notes_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_invoice_lines$q$, $q$customer_invoice_lines_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.customer_invoice_lines ADD CONSTRAINT customer_invoice_lines_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.customer_invoice_lines c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.customer_invoice_lines.customer_invoice_lines_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_invoice_lines$q$, $q$customer_invoice_lines_customer_company_fk$q$, $q$e16ed37a71c66599d1ce2b640d19f372$q$, $q$e16ed37a71c66599d1ce2b640d19f372$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.customer_invoice_lines ADD CONSTRAINT customer_invoice_lines_customer_company_fk FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id) ON UPDATE CASCADE ON DELETE SET NULL$q$, $q$SELECT count(*) FROM public.customer_invoice_lines c WHERE c.customer_id IS NOT NULL AND c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers r WHERE r.id = c.customer_id AND r.company_id = c.company_id)$q$, $q$con:public.customer_invoice_lines.customer_invoice_lines_customer_company_fk$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_portal_write_idempotency$q$, $q$customer_portal_write_idempot_company_id_api_client_id_cust_key$q$, $q$a69080af4d33311b65a15d6f41031062$q$, $q$a69080af4d33311b65a15d6f41031062$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.customer_portal_write_idempotency ADD CONSTRAINT customer_portal_write_idempot_company_id_api_client_id_cust_key UNIQUE (company_id, api_client_id, customer_id, route, idempotency_key)$q$, $q$SELECT (SELECT count(*) FROM (SELECT 1 FROM public.customer_portal_write_idempotency WHERE company_id IS NOT NULL AND api_client_id IS NOT NULL AND customer_id IS NOT NULL AND route IS NOT NULL AND idempotency_key IS NOT NULL GROUP BY company_id, api_client_id, customer_id, route, idempotency_key HAVING count(*) > 1) d)$q$, $q$con:public.customer_portal_write_idempotency.customer_portal_write_idempot_company_id_api_client_id_cust_key$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_portal_write_idempotency$q$, $q$customer_portal_write_idempotency_customer_company_fk$q$, $q$8b985c87c518cf8f46ff1c6be8c65832$q$, $q$8b985c87c518cf8f46ff1c6be8c65832$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.customer_portal_write_idempotency ADD CONSTRAINT customer_portal_write_idempotency_customer_company_fk FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id) ON UPDATE CASCADE ON DELETE CASCADE$q$, $q$SELECT count(*) FROM public.customer_portal_write_idempotency c WHERE c.customer_id IS NOT NULL AND c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers r WHERE r.id = c.customer_id AND r.company_id = c.company_id)$q$, $q$con:public.customer_portal_write_idempotency.customer_portal_write_idempotency_customer_company_fk$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_portal_write_idempotency$q$, $q$customer_portal_write_idempotency_customer_id_fkey$q$, $q$8b0db4fe4d105e20369fb731c71eed71$q$, $q$8b0db4fe4d105e20369fb731c71eed71$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.customer_portal_write_idempotency ADD CONSTRAINT customer_portal_write_idempotency_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE$q$, $q$SELECT count(*) FROM public.customer_portal_write_idempotency c WHERE c.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers r WHERE r.id = c.customer_id)$q$, $q$con:public.customer_portal_write_idempotency.customer_portal_write_idempotency_customer_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_aperak_error_details$q$, $q$ediel_aperak_error_details_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_aperak_error_details ADD CONSTRAINT ediel_aperak_error_details_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.ediel_aperak_error_details c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.ediel_aperak_error_details.ediel_aperak_error_details_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_aperak_error_rules$q$, $q$ediel_aperak_error_rules_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_aperak_error_rules ADD CONSTRAINT ediel_aperak_error_rules_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.ediel_aperak_error_rules c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.ediel_aperak_error_rules.ediel_aperak_error_rules_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_inbound_cases$q$, $q$ediel_inbound_cases_match_confidence_range$q$, $q$be834cf15ca405faeb4be19926a229bb$q$, $q$be834cf15ca405faeb4be19926a229bb$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_inbound_cases ADD CONSTRAINT ediel_inbound_cases_match_confidence_range CHECK (((match_confidence IS NULL) OR ((match_confidence >= (0)::numeric) AND (match_confidence <= (100)::numeric))))$q$, $q$SELECT count(*) FROM public.ediel_inbound_cases WHERE (((match_confidence IS NULL) OR ((match_confidence >= (0)::numeric) AND (match_confidence <= (100)::numeric)))) IS FALSE$q$, $q$con:public.ediel_inbound_cases.ediel_inbound_cases_match_confidence_range$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_inbound_cases$q$, $q$ediel_inbound_cases_review_pair$q$, $q$ced48ebc791be2da517c45a8f28bd0f8$q$, $q$ced48ebc791be2da517c45a8f28bd0f8$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_inbound_cases ADD CONSTRAINT ediel_inbound_cases_review_pair CHECK (((reviewed_at IS NULL) = (reviewed_by IS NULL)))$q$, $q$SELECT count(*) FROM public.ediel_inbound_cases WHERE (((reviewed_at IS NULL) = (reviewed_by IS NULL))) IS FALSE$q$, $q$con:public.ediel_inbound_cases.ediel_inbound_cases_review_pair$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_message_rules$q$, $q$ediel_message_rules_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_message_rules ADD CONSTRAINT ediel_message_rules_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.ediel_message_rules c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.ediel_message_rules.ediel_message_rules_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_message_validation_issues$q$, $q$ediel_message_validation_issues_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_message_validation_issues ADD CONSTRAINT ediel_message_validation_issues_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.ediel_message_validation_issues c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.ediel_message_validation_issues.ediel_message_validation_issues_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_message_validation_issues$q$, $q$ediel_message_validation_issues_ediel_message_id_fkey$q$, $q$71adb13bafb50563bb1d49b243a3d251$q$, $q$71adb13bafb50563bb1d49b243a3d251$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_message_validation_issues ADD CONSTRAINT ediel_message_validation_issues_ediel_message_id_fkey FOREIGN KEY (ediel_message_id) REFERENCES public.ediel_messages(id) ON DELETE RESTRICT$q$, $q$SELECT count(*) FROM public.ediel_message_validation_issues c WHERE c.ediel_message_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.ediel_messages r WHERE r.id = c.ediel_message_id)$q$, $q$con:public.ediel_message_validation_issues.ediel_message_validation_issues_ediel_message_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_tgt_test_data$q$, $q$ediel_tgt_test_data_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_tgt_test_data ADD CONSTRAINT ediel_tgt_test_data_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.ediel_tgt_test_data c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.ediel_tgt_test_data.ediel_tgt_test_data_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$ediel_tgt_test_data$q$, $q$ediel_tgt_test_data_company_id_test_suite_test_case_code_da_key$q$, $q$7f6a8c0e90da0a0ce5f8d246d67c76e3$q$, $q$7f6a8c0e90da0a0ce5f8d246d67c76e3$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.ediel_tgt_test_data ADD CONSTRAINT ediel_tgt_test_data_company_id_test_suite_test_case_code_da_key UNIQUE (company_id, test_suite, test_case_code, data_key)$q$, $q$SELECT (SELECT count(*) FROM (SELECT 1 FROM public.ediel_tgt_test_data WHERE company_id IS NOT NULL AND test_suite IS NOT NULL AND test_case_code IS NOT NULL AND data_key IS NOT NULL GROUP BY company_id, test_suite, test_case_code, data_key HAVING count(*) > 1) d)$q$, $q$con:public.ediel_tgt_test_data.ediel_tgt_test_data_company_id_test_suite_test_case_code_da_key$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$outbound_dispatch_events$q$, $q$outbound_dispatch_events_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.outbound_dispatch_events ADD CONSTRAINT outbound_dispatch_events_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.outbound_dispatch_events c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.outbound_dispatch_events.outbound_dispatch_events_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$platform_actor_routes$q$, $q$platform_actor_routes_registry_market_check$q$, $q$978bfa9f7ff3f16851d9341a7d26a55f$q$, $q$978bfa9f7ff3f16851d9341a7d26a55f$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.platform_actor_routes ADD CONSTRAINT platform_actor_routes_registry_market_check CHECK ((registry_market = ANY (ARRAY['EL'::text, 'GAS'::text])))$q$, $q$SELECT count(*) FROM public.platform_actor_routes WHERE ((registry_market = ANY (ARRAY['EL'::text, 'GAS'::text]))) IS FALSE$q$, $q$con:public.platform_actor_routes.platform_actor_routes_registry_market_check$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$power_of_attorney_scopes_company_id_fkey$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$995d1a0f0d1b58d162599dab5057ac92$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.power_of_attorney_scopes ADD CONSTRAINT power_of_attorney_scopes_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id)$q$, $q$SELECT count(*) FROM public.power_of_attorney_scopes c WHERE c.company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies r WHERE r.id = c.company_id)$q$, $q$con:public.power_of_attorney_scopes.power_of_attorney_scopes_company_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$power_of_attorney_scopes_power_of_attorney_id_fkey$q$, $q$0928588d9b5797e8d6a29b535a4ed9bb$q$, $q$0928588d9b5797e8d6a29b535a4ed9bb$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.power_of_attorney_scopes ADD CONSTRAINT power_of_attorney_scopes_power_of_attorney_id_fkey FOREIGN KEY (power_of_attorney_id) REFERENCES public.powers_of_attorney(id) ON DELETE RESTRICT$q$, $q$SELECT count(*) FROM public.power_of_attorney_scopes c WHERE c.power_of_attorney_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.powers_of_attorney r WHERE r.id = c.power_of_attorney_id)$q$, $q$con:public.power_of_attorney_scopes.power_of_attorney_scopes_power_of_attorney_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$tenant_ediel_profiles$q$, $q$tenant_ediel_profiles_validity_order$q$, $q$7b0e20ee7a121a0cc476993e1a54d2c2$q$, $q$7b0e20ee7a121a0cc476993e1a54d2c2$q$, $q$absent$q$, NULL, $q$ALTER TABLE public.tenant_ediel_profiles ADD CONSTRAINT tenant_ediel_profiles_validity_order CHECK (((valid_to IS NULL) OR (valid_to >= valid_from)))$q$, $q$SELECT count(*) FROM public.tenant_ediel_profiles WHERE (((valid_to IS NULL) OR (valid_to >= valid_from))) IS FALSE$q$, $q$con:public.tenant_ediel_profiles.tenant_ediel_profiles_validity_order$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$communication_log_events$q$, $q$idx_communication_log_events_company_id$q$, $q$f2a9556b2f57cd3c39ee0e16c8a0fc4e$q$, $q$f2a9556b2f57cd3c39ee0e16c8a0fc4e$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_communication_log_events_company_id ON public.communication_log_events USING btree (company_id, occurred_at DESC)$q$, NULL, $q$idx:public.communication_log_events.idx_communication_log_events_company_id$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$communication_log_events$q$, $q$idx_communication_log_events_event_type$q$, $q$823e1672c66e019577c4a689a0ecc985$q$, $q$823e1672c66e019577c4a689a0ecc985$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_communication_log_events_event_type ON public.communication_log_events USING btree (event_type, occurred_at DESC)$q$, NULL, $q$idx:public.communication_log_events.idx_communication_log_events_event_type$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$communication_log_events$q$, $q$idx_communication_log_events_log_id$q$, $q$b69e137b32df946fede25ac81ac531d4$q$, $q$b69e137b32df946fede25ac81ac531d4$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_communication_log_events_log_id ON public.communication_log_events USING btree (communication_log_id, occurred_at DESC)$q$, NULL, $q$idx:public.communication_log_events.idx_communication_log_events_log_id$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$communication_log_events$q$, $q$idx_communication_log_events_provider_event_id$q$, $q$ab8f697faab7a56712d3434357363039$q$, $q$ab8f697faab7a56712d3434357363039$q$, $q$absent$q$, NULL, $q$CREATE UNIQUE INDEX idx_communication_log_events_provider_event_id ON public.communication_log_events USING btree (provider, provider_event_id) WHERE (provider_event_id IS NOT NULL)$q$, NULL, $q$idx:public.communication_log_events.idx_communication_log_events_provider_event_id$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$communication_log_events$q$, $q$idx_communication_log_events_provider_message_id$q$, $q$56c91e85123286266bbc6a2f035987f1$q$, $q$56c91e85123286266bbc6a2f035987f1$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_communication_log_events_provider_message_id ON public.communication_log_events USING btree (provider, provider_message_id)$q$, NULL, $q$idx:public.communication_log_events.idx_communication_log_events_provider_message_id$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$customer_internal_notes$q$, $q$idx_fk_customer_internal_notes_7539678d755e$q$, $q$4b6a774f6da19d1e507191dfa138f83e$q$, $q$4b6a774f6da19d1e507191dfa138f83e$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_customer_internal_notes_7539678d755e ON public.customer_internal_notes USING btree (customer_id)$q$, NULL, $q$idx:public.customer_internal_notes.idx_fk_customer_internal_notes_7539678d755e$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$customer_portal_write_idempotency$q$, $q$idx_fk_customer_portal_write_idempote_d37cbda8472f$q$, $q$cc701fdc9a8be5b51163892a427d48f8$q$, $q$cc701fdc9a8be5b51163892a427d48f8$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_customer_portal_write_idempote_d37cbda8472f ON public.customer_portal_write_idempotency USING btree (customer_id)$q$, NULL, $q$idx:public.customer_portal_write_idempotency.idx_fk_customer_portal_write_idempote_d37cbda8472f$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$ediel_aperak_error_details$q$, $q$idx_fk_ediel_aperak_error_details_959c2acfe927$q$, $q$474c749026bd9efb1a358937f5a832bd$q$, $q$474c749026bd9efb1a358937f5a832bd$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_ediel_aperak_error_details_959c2acfe927 ON public.ediel_aperak_error_details USING btree (company_id)$q$, NULL, $q$idx:public.ediel_aperak_error_details.idx_fk_ediel_aperak_error_details_959c2acfe927$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$ediel_aperak_error_rules$q$, $q$idx_fk_ediel_aperak_error_rules_b25f1c0d3bfb$q$, $q$2bd8210c98c721276ae21ed1d8f7bb19$q$, $q$2bd8210c98c721276ae21ed1d8f7bb19$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_ediel_aperak_error_rules_b25f1c0d3bfb ON public.ediel_aperak_error_rules USING btree (company_id)$q$, NULL, $q$idx:public.ediel_aperak_error_rules.idx_fk_ediel_aperak_error_rules_b25f1c0d3bfb$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$ediel_message_rules$q$, $q$idx_fk_ediel_message_rules_875e2dd1802f$q$, $q$f4b28d9c38ddc28d4bf597c3cea71c56$q$, $q$f4b28d9c38ddc28d4bf597c3cea71c56$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_ediel_message_rules_875e2dd1802f ON public.ediel_message_rules USING btree (company_id)$q$, NULL, $q$idx:public.ediel_message_rules.idx_fk_ediel_message_rules_875e2dd1802f$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$ediel_message_validation_issues$q$, $q$idx_fk_ediel_message_validation_issue_373250446351$q$, $q$05c2d48b67468c90376c6962fbecad50$q$, $q$05c2d48b67468c90376c6962fbecad50$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_ediel_message_validation_issue_373250446351 ON public.ediel_message_validation_issues USING btree (ediel_message_id)$q$, NULL, $q$idx:public.ediel_message_validation_issues.idx_fk_ediel_message_validation_issue_373250446351$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$ediel_message_validation_issues$q$, $q$idx_fk_ediel_message_validation_issue_d2f6957e0d55$q$, $q$a9e3325d4362409eab8e9c2cb8a7815c$q$, $q$a9e3325d4362409eab8e9c2cb8a7815c$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_ediel_message_validation_issue_d2f6957e0d55 ON public.ediel_message_validation_issues USING btree (company_id)$q$, NULL, $q$idx:public.ediel_message_validation_issues.idx_fk_ediel_message_validation_issue_d2f6957e0d55$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$ediel_test_artifacts$q$, $q$idx_fk_ediel_test_artifacts_ea1a932d1ad5$q$, $q$9ee6b940ca482aac206154881f2f4549$q$, $q$9ee6b940ca482aac206154881f2f4549$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_ediel_test_artifacts_ea1a932d1ad5 ON public.ediel_test_artifacts USING btree (test_run_id)$q$, NULL, $q$idx:public.ediel_test_artifacts.idx_fk_ediel_test_artifacts_ea1a932d1ad5$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$outbound_dispatch_events$q$, $q$idx_fk_outbound_dispatch_events_7cd0523731d0$q$, $q$8ff920a6322475aa7fd4dcf38827773a$q$, $q$8ff920a6322475aa7fd4dcf38827773a$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_outbound_dispatch_events_7cd0523731d0 ON public.outbound_dispatch_events USING btree (outbound_request_id)$q$, NULL, $q$idx:public.outbound_dispatch_events.idx_fk_outbound_dispatch_events_7cd0523731d0$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$outbound_dispatch_events$q$, $q$idx_fk_outbound_dispatch_events_b3a4141c278a$q$, $q$f7430ccd26aedffdb4dc100677e5abe2$q$, $q$f7430ccd26aedffdb4dc100677e5abe2$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_outbound_dispatch_events_b3a4141c278a ON public.outbound_dispatch_events USING btree (company_id)$q$, NULL, $q$idx:public.outbound_dispatch_events.idx_fk_outbound_dispatch_events_b3a4141c278a$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$idx_fk_power_of_attorney_scopes_3776412a3611$q$, $q$e962f245b981097fb20896d011330735$q$, $q$e962f245b981097fb20896d011330735$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_power_of_attorney_scopes_3776412a3611 ON public.power_of_attorney_scopes USING btree (company_id)$q$, NULL, $q$idx:public.power_of_attorney_scopes.idx_fk_power_of_attorney_scopes_3776412a3611$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$idx_fk_power_of_attorney_scopes_696a66fd2655$q$, $q$d37a3671519d38d2385aa23194c9362d$q$, $q$d37a3671519d38d2385aa23194c9362d$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_power_of_attorney_scopes_696a66fd2655 ON public.power_of_attorney_scopes USING btree (power_of_attorney_id)$q$, NULL, $q$idx:public.power_of_attorney_scopes.idx_fk_power_of_attorney_scopes_696a66fd2655$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$price_area_localities$q$, $q$idx_fk_price_area_localities_71f435a12eb8$q$, $q$faeef1337b23c9e153e6b8f175354b22$q$, $q$faeef1337b23c9e153e6b8f175354b22$q$, $q$absent$q$, NULL, $q$CREATE INDEX idx_fk_price_area_localities_71f435a12eb8 ON public.price_area_localities USING btree (price_area_code)$q$, NULL, $q$idx:public.price_area_localities.idx_fk_price_area_localities_71f435a12eb8$q$]::text[],
    ARRAY[$q$trg$q$, $q$public$q$, $q$customer_invoice_lines$q$, $q$gridex_history_truncate_guard$q$, $q$153e14c1b1a18417c5664a0ba35cdc6d$q$, $q$153e14c1b1a18417c5664a0ba35cdc6d$q$, $q$absent$q$, NULL, $q$CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.customer_invoice_lines FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_guard_history_truncate_v1()$q$, NULL, $q$trg:public.customer_invoice_lines.gridex_history_truncate_guard$q$]::text[],
    ARRAY[$q$trg$q$, $q$public$q$, $q$ediel_aperak_error_details$q$, $q$gridex_history_truncate_guard$q$, $q$547909f250c11c5d1a1d5d8a5f12e806$q$, $q$547909f250c11c5d1a1d5d8a5f12e806$q$, $q$absent$q$, NULL, $q$CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.ediel_aperak_error_details FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_guard_history_truncate_v1()$q$, NULL, $q$trg:public.ediel_aperak_error_details.gridex_history_truncate_guard$q$]::text[],
    ARRAY[$q$trg$q$, $q$public$q$, $q$ediel_aperak_error_rules$q$, $q$gridex_history_truncate_guard$q$, $q$d54d40728499df5a70187333096aef85$q$, $q$d54d40728499df5a70187333096aef85$q$, $q$absent$q$, NULL, $q$CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.ediel_aperak_error_rules FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_guard_history_truncate_v1()$q$, NULL, $q$trg:public.ediel_aperak_error_rules.gridex_history_truncate_guard$q$]::text[],
    ARRAY[$q$trg$q$, $q$public$q$, $q$ediel_message_rules$q$, $q$gridex_history_truncate_guard$q$, $q$ae1d61501eae0a169a3dbe2af4aece4d$q$, $q$ae1d61501eae0a169a3dbe2af4aece4d$q$, $q$absent$q$, NULL, $q$CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.ediel_message_rules FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_guard_history_truncate_v1()$q$, NULL, $q$trg:public.ediel_message_rules.gridex_history_truncate_guard$q$]::text[],
    ARRAY[$q$trg$q$, $q$public$q$, $q$ediel_message_validation_issues$q$, $q$gridex_history_truncate_guard$q$, $q$bae5967017f07346224b70acc8683162$q$, $q$bae5967017f07346224b70acc8683162$q$, $q$absent$q$, NULL, $q$CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.ediel_message_validation_issues FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_guard_history_truncate_v1()$q$, NULL, $q$trg:public.ediel_message_validation_issues.gridex_history_truncate_guard$q$]::text[],
    ARRAY[$q$trg$q$, $q$public$q$, $q$outbound_dispatch_events$q$, $q$gridex_history_truncate_guard$q$, $q$d1266c84bcbd7e7503f7567612a1e7f7$q$, $q$d1266c84bcbd7e7503f7567612a1e7f7$q$, $q$absent$q$, NULL, $q$CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON public.outbound_dispatch_events FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_guard_history_truncate_v1()$q$, NULL, $q$trg:public.outbound_dispatch_events.gridex_history_truncate_guard$q$]::text[],
    ARRAY[$q$con$q$, $q$gridex_received_sources$q$, $q$sources$q$, $q$received_source_hash_check$q$, $q$c7c818287fabf95495480c9e35f41190$q$, $q$c7c818287fabf95495480c9e35f41190$q$, $q$prefix$q$, $q$c|CHECK (raw_payload IS NULL AND payload_hash IS NULL OR raw_payload IS NOT NULL AND payload_hash IS NOT NULL AND payload_hash ~ '^[a-f0-9]{64}$'::text AND payload_hash = encode(sha256(convert_to(raw_$q$, $q$ALTER TABLE gridex_received_sources.sources DROP CONSTRAINT received_source_hash_check
;;
ALTER TABLE gridex_received_sources.sources ADD CONSTRAINT received_source_hash_check CHECK ((((raw_payload IS NULL) AND (payload_hash IS NULL) AND (retention_purged_at IS NULL)) OR ((raw_payload IS NOT NULL) AND (payload_hash = encode(sha256(convert_to(raw_payload, 'UTF8'::name)), 'hex'::text)) AND (retention_purged_at IS NULL)) OR ((raw_payload IS NULL) AND (payload_hash ~ '^[a-f0-9]{64}$'::text) AND (retention_byte_length > 0) AND (retention_purged_at IS NOT NULL))))$q$, $q$SELECT count(*) FROM gridex_received_sources.sources WHERE ((((raw_payload IS NULL) AND (payload_hash IS NULL) AND (retention_purged_at IS NULL)) OR ((raw_payload IS NOT NULL) AND (payload_hash = encode(sha256(convert_to(raw_payload, 'UTF8'::name)), 'hex'::text)) AND (retention_purged_at IS NULL)) OR ((raw_payload IS NULL) AND (payload_hash ~ '^[a-f0-9]{64}$'::text) AND (retention_byte_length > 0) AND (retention_purged_at IS NOT NULL)))) IS FALSE$q$, $q$con:gridex_received_sources.sources.received_source_hash_check$q$]::text[],
    ARRAY[$q$con$q$, $q$gridex_utilts_binding$q$, $q$contracts$q$, $q$contracts_contract_version_check$q$, $q$0be6ce5cb7a6ff20628ba424afc0857c$q$, $q$0be6ce5cb7a6ff20628ba424afc0857c$q$, $q$exact$q$, $q$c|CHECK (contract_version = 1)|t$q$, $q$ALTER TABLE gridex_utilts_binding.contracts DROP CONSTRAINT contracts_contract_version_check
;;
ALTER TABLE gridex_utilts_binding.contracts ADD CONSTRAINT contracts_contract_version_check CHECK ((contract_version = ANY (ARRAY[1, 2])))$q$, $q$SELECT count(*) FROM gridex_utilts_binding.contracts WHERE ((contract_version = ANY (ARRAY[1, 2]))) IS FALSE$q$, $q$con:gridex_utilts_binding.contracts.contracts_contract_version_check$q$]::text[],
    ARRAY[$q$con$q$, $q$gridex_utilts_binding$q$, $q$receipts$q$, $q$receipts_contract_version_check$q$, $q$0be6ce5cb7a6ff20628ba424afc0857c$q$, $q$0be6ce5cb7a6ff20628ba424afc0857c$q$, $q$exact$q$, $q$c|CHECK (contract_version = 1)|t$q$, $q$ALTER TABLE gridex_utilts_binding.receipts DROP CONSTRAINT receipts_contract_version_check
;;
ALTER TABLE gridex_utilts_binding.receipts ADD CONSTRAINT receipts_contract_version_check CHECK ((contract_version = ANY (ARRAY[1, 2])))$q$, $q$SELECT count(*) FROM gridex_utilts_binding.receipts WHERE ((contract_version = ANY (ARRAY[1, 2]))) IS FALSE$q$, $q$con:gridex_utilts_binding.receipts.receipts_contract_version_check$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$backfill_run_items$q$, $q$backfill_run_items_backfill_run_id_fkey$q$, $q$0f5bdf28c0d12207cb08432d8c82441f$q$, $q$0f5bdf28c0d12207cb08432d8c82441f$q$, $q$exact$q$, $q$f|FOREIGN KEY (backfill_run_id) REFERENCES backfill_runs(id) ON DELETE CASCADE|t$q$, $q$ALTER TABLE public.backfill_run_items DROP CONSTRAINT backfill_run_items_backfill_run_id_fkey
;;
ALTER TABLE public.backfill_run_items ADD CONSTRAINT backfill_run_items_backfill_run_id_fkey FOREIGN KEY (backfill_run_id) REFERENCES public.backfill_runs(id) ON DELETE RESTRICT$q$, NULL, $q$con:public.backfill_run_items.backfill_run_items_backfill_run_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$communication_logs$q$, $q$communication_logs_customer_company_fk$q$, $q$e16ed37a71c66599d1ce2b640d19f372$q$, $q$e16ed37a71c66599d1ce2b640d19f372$q$, $q$exact$q$, $q$f|FOREIGN KEY (customer_id, company_id) REFERENCES customers(id, company_id) ON UPDATE CASCADE ON DELETE CASCADE|t$q$, $q$ALTER TABLE public.communication_logs DROP CONSTRAINT communication_logs_customer_company_fk
;;
ALTER TABLE public.communication_logs ADD CONSTRAINT communication_logs_customer_company_fk FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id) ON UPDATE CASCADE ON DELETE SET NULL$q$, NULL, $q$con:public.communication_logs.communication_logs_customer_company_fk$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$company_memberships$q$, $q$company_memberships_role_check$q$, $q$e23190079ee9f0e7131b1087081cd03e$q$, $q$e23190079ee9f0e7131b1087081cd03e$q$, $q$exact$q$, $q$c|CHECK (membership_role = ANY (ARRAY['company_admin'::text, 'member'::text, 'viewer'::text, 'owner'::text, 'admin'::text, 'operations'::text, 'support'::text]))|t$q$, $q$ALTER TABLE public.company_memberships DROP CONSTRAINT company_memberships_role_check
;;
ALTER TABLE public.company_memberships ADD CONSTRAINT company_memberships_role_check CHECK ((membership_role = ANY (ARRAY['owner'::text, 'admin'::text, 'company_admin'::text, 'operations'::text, 'support'::text, 'member'::text, 'viewer'::text])))$q$, $q$SELECT count(*) FROM public.company_memberships WHERE ((membership_role = ANY (ARRAY['owner'::text, 'admin'::text, 'company_admin'::text, 'operations'::text, 'support'::text, 'member'::text, 'viewer'::text]))) IS FALSE$q$, $q$con:public.company_memberships.company_memberships_role_check$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_info_requests$q$, $q$customer_info_requests_status_check$q$, $q$52e131d99ca0169cbe8f802dee2c8ae7$q$, $q$52e131d99ca0169cbe8f802dee2c8ae7$q$, $q$prefix$q$, $q$c|CHECK (status = ANY (ARRAY['draft'::text, 'ready_to_send'::text, 'sent'::text, 'waiting_response'::text, 'received'::text, 'partially_received'::text, 'rejected'::text, 'failed'::text, 'cancelled'::$q$, $q$ALTER TABLE public.customer_info_requests DROP CONSTRAINT customer_info_requests_status_check
;;
ALTER TABLE public.customer_info_requests ADD CONSTRAINT customer_info_requests_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'missing_authorization'::text, 'ready_to_send'::text, 'z01_prepared'::text, 'route_missing'::text, 'sent_to_grid_owner'::text, 'waiting_for_contrl'::text, 'waiting_for_aperak'::text, 'waiting_for_z02'::text, 'z02_received'::text, 'negative_aperak'::text, 'manual_review_required'::text, 'missing_binding_info'::text, 'missing_termination_info'::text, 'ready_for_switch'::text, 'cancelled'::text, 'rejected'::text, 'completed'::text, 'blocked'::text])))$q$, $q$SELECT count(*) FROM public.customer_info_requests WHERE ((status = ANY (ARRAY['draft'::text, 'missing_authorization'::text, 'ready_to_send'::text, 'z01_prepared'::text, 'route_missing'::text, 'sent_to_grid_owner'::text, 'waiting_for_contrl'::text, 'waiting_for_aperak'::text, 'waiting_for_z02'::text, 'z02_received'::text, 'negative_aperak'::text, 'manual_review_required'::text, 'missing_binding_info'::text, 'missing_termination_info'::text, 'ready_for_switch'::text, 'cancelled'::text, 'rejected'::text, 'completed'::text, 'blocked'::text]))) IS FALSE$q$, $q$con:public.customer_info_requests.customer_info_requests_status_check$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_internal_notes$q$, $q$customer_internal_notes_customer_id_fkey$q$, $q$751778c4475013a3dd6cbbe71eb080a2$q$, $q$751778c4475013a3dd6cbbe71eb080a2$q$, $q$exact$q$, $q$f|FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE|t$q$, $q$ALTER TABLE public.customer_internal_notes DROP CONSTRAINT customer_internal_notes_customer_id_fkey
;;
ALTER TABLE public.customer_internal_notes ADD CONSTRAINT customer_internal_notes_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE RESTRICT$q$, NULL, $q$con:public.customer_internal_notes.customer_internal_notes_customer_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$customer_lifecycle_decisions$q$, $q$customer_lifecycle_decisions_decision_type_check$q$, $q$7ab0ed30c6d5149152777c3b6cc128ee$q$, $q$7ab0ed30c6d5149152777c3b6cc128ee$q$, $q$exact$q$, $q$c|CHECK (decision_type = ANY (ARRAY['withdrawal'::text, 'cancelled'::text, 'rejected'::text]))|t$q$, $q$ALTER TABLE public.customer_lifecycle_decisions DROP CONSTRAINT customer_lifecycle_decisions_decision_type_check
;;
ALTER TABLE public.customer_lifecycle_decisions ADD CONSTRAINT customer_lifecycle_decisions_decision_type_check CHECK ((decision_type = ANY (ARRAY['withdrawal'::text, 'rejected'::text])))$q$, $q$SELECT count(*) FROM public.customer_lifecycle_decisions WHERE ((decision_type = ANY (ARRAY['withdrawal'::text, 'rejected'::text]))) IS FALSE$q$, $q$con:public.customer_lifecycle_decisions.customer_lifecycle_decisions_decision_type_check$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$duplicate_group_members$q$, $q$duplicate_group_members_duplicate_group_id_fkey$q$, $q$d0abcbe46c80ab9383af1cbd11763a74$q$, $q$d0abcbe46c80ab9383af1cbd11763a74$q$, $q$exact$q$, $q$f|FOREIGN KEY (duplicate_group_id) REFERENCES duplicate_groups(id) ON DELETE CASCADE|t$q$, $q$ALTER TABLE public.duplicate_group_members DROP CONSTRAINT duplicate_group_members_duplicate_group_id_fkey
;;
ALTER TABLE public.duplicate_group_members ADD CONSTRAINT duplicate_group_members_duplicate_group_id_fkey FOREIGN KEY (duplicate_group_id) REFERENCES public.duplicate_groups(id) ON DELETE RESTRICT$q$, NULL, $q$con:public.duplicate_group_members.duplicate_group_members_duplicate_group_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$outbound_dispatch_events$q$, $q$outbound_dispatch_events_outbound_request_id_fkey$q$, $q$7bdbb7888dc8c869c18cf2d296d9105c$q$, $q$7bdbb7888dc8c869c18cf2d296d9105c$q$, $q$exact$q$, $q$f|FOREIGN KEY (outbound_request_id) REFERENCES outbound_requests(id) ON DELETE CASCADE|t$q$, $q$ALTER TABLE public.outbound_dispatch_events DROP CONSTRAINT outbound_dispatch_events_outbound_request_id_fkey
;;
ALTER TABLE public.outbound_dispatch_events ADD CONSTRAINT outbound_dispatch_events_outbound_request_id_fkey FOREIGN KEY (outbound_request_id) REFERENCES public.outbound_requests(id) ON DELETE RESTRICT$q$, NULL, $q$con:public.outbound_dispatch_events.outbound_dispatch_events_outbound_request_id_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$price_area_localities$q$, $q$price_area_localities_price_area_code_fkey$q$, $q$12a7033d9950064e4790356a9b66d7f5$q$, $q$12a7033d9950064e4790356a9b66d7f5$q$, $q$exact$q$, $q$f|FOREIGN KEY (price_area_code) REFERENCES price_areas(code) ON UPDATE CASCADE ON DELETE CASCADE|t$q$, $q$ALTER TABLE public.price_area_localities DROP CONSTRAINT price_area_localities_price_area_code_fkey
;;
ALTER TABLE public.price_area_localities ADD CONSTRAINT price_area_localities_price_area_code_fkey FOREIGN KEY (price_area_code) REFERENCES public.price_areas(code)$q$, NULL, $q$con:public.price_area_localities.price_area_localities_price_area_code_fkey$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$supplier_switch_requests_prodat_variant_check$q$, $q$47e4c27412509ea4b437c4ca797bba93$q$, $q$47e4c27412509ea4b437c4ca797bba93$q$, $q$exact$q$, $q$c|CHECK (prodat_variant IS NULL OR (prodat_variant = ANY (ARRAY['L'::text, 'LK'::text])))|t$q$, $q$ALTER TABLE public.supplier_switch_requests DROP CONSTRAINT supplier_switch_requests_prodat_variant_check
;;
ALTER TABLE public.supplier_switch_requests ADD CONSTRAINT supplier_switch_requests_prodat_variant_check CHECK (((prodat_variant IS NULL) OR (prodat_variant = ANY (ARRAY['L'::text, 'LK'::text, 'H'::text]))))$q$, $q$SELECT count(*) FROM public.supplier_switch_requests WHERE (((prodat_variant IS NULL) OR (prodat_variant = ANY (ARRAY['L'::text, 'LK'::text, 'H'::text])))) IS FALSE$q$, $q$con:public.supplier_switch_requests.supplier_switch_requests_prodat_variant_check$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$supplier_switch_requests_z03_variant_check$q$, $q$adc0a21b2c2afed69d14d80d0a55e5b0$q$, $q$adc0a21b2c2afed69d14d80d0a55e5b0$q$, $q$exact$q$, $q$c|CHECK (z03_variant IS NULL OR (z03_variant = ANY (ARRAY['L'::text, 'LK'::text])))|t$q$, $q$ALTER TABLE public.supplier_switch_requests DROP CONSTRAINT supplier_switch_requests_z03_variant_check
;;
ALTER TABLE public.supplier_switch_requests ADD CONSTRAINT supplier_switch_requests_z03_variant_check CHECK (((z03_variant IS NULL) OR (z03_variant = ANY (ARRAY['L'::text, 'LK'::text, 'H'::text]))))$q$, $q$SELECT count(*) FROM public.supplier_switch_requests WHERE (((z03_variant IS NULL) OR (z03_variant = ANY (ARRAY['L'::text, 'LK'::text, 'H'::text])))) IS FALSE$q$, $q$con:public.supplier_switch_requests.supplier_switch_requests_z03_variant_check$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$user_profiles$q$, $q$user_profiles_last_auth_email_action_check$q$, $q$67d0a0e1df67253a4e32ebbdcf42c256$q$, $q$67d0a0e1df67253a4e32ebbdcf42c256$q$, $q$exact$q$, $q$c|CHECK (last_auth_email_action IS NULL OR length(last_auth_email_action) <= 120 AND last_auth_email_action ~ '^[a-z0-9_:.]+$'::text)|t$q$, $q$ALTER TABLE public.user_profiles DROP CONSTRAINT user_profiles_last_auth_email_action_check
;;
ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_last_auth_email_action_check CHECK (((last_auth_email_action IS NULL) OR (last_auth_email_action = ANY (ARRAY['invite_sent'::text, 'password_reset_sent'::text, 'confirmation_sent'::text, 'email_confirmed'::text, 'password_updated'::text, 'auth_callback_completed'::text, 'auth_callback_failed'::text]))))$q$, $q$SELECT count(*) FROM public.user_profiles WHERE (((last_auth_email_action IS NULL) OR (last_auth_email_action = ANY (ARRAY['invite_sent'::text, 'password_reset_sent'::text, 'confirmation_sent'::text, 'email_confirmed'::text, 'password_updated'::text, 'auth_callback_completed'::text, 'auth_callback_failed'::text])))) IS FALSE$q$, $q$con:public.user_profiles.user_profiles_last_auth_email_action_check$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$customer_notifications$q$, $q$customer_notifications_public_reference_lookup_idx$q$, $q$e81113442243e466c6e51f667453eafc$q$, $q$e81113442243e466c6e51f667453eafc$q$, $q$prefix$q$, $q$CREATE INDEX customer_notifications_public_reference_lookup_idx ON public.customer_notifications USING btree (company_id, customer_id, (('notification_'::text || "left"(translate(encode(digest(((('gri$q$, $q$DROP INDEX public.customer_notifications_public_reference_lookup_idx
;;
CREATE INDEX customer_notifications_public_reference_lookup_idx ON public.customer_notifications USING btree (company_id, customer_id, (('notification_'::text || "left"(translate(encode(extensions.digest(((('gridex-public-reference:v1:'::text || (company_id)::text) || ':notification:'::text) || (id)::text), 'sha256'::text), 'base64'::text), '+/'::text, '-_'::text), 32))))$q$, NULL, $q$idx:public.customer_notifications.customer_notifications_public_reference_lookup_idx$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$customers$q$, $q$customers_staff_public_reference_idx$q$, $q$9f39a054e8efd7d039f7a9b79f286fc6$q$, $q$9f39a054e8efd7d039f7a9b79f286fc6$q$, $q$prefix$q$, $q$CREATE INDEX customers_staff_public_reference_idx ON public.customers USING btree (company_id, (('customer_'::text || substr(translate(rtrim(encode(digest(((('gridex-public-reference:v1:'::text || (co$q$, $q$DROP INDEX public.customers_staff_public_reference_idx
;;
CREATE INDEX customers_staff_public_reference_idx ON public.customers USING btree (company_id, (('customer_'::text || substr(translate(rtrim(encode(extensions.digest(((('gridex-public-reference:v1:'::text || (company_id)::text) || ':customer:'::text) || (id)::text), 'sha256'::text), 'base64'::text), '='::text), '+/'::text, '-_'::text), 1, 32))))$q$, NULL, $q$idx:public.customers.customers_staff_public_reference_idx$q$]::text[],
    ARRAY[$q$idx$q$, $q$public$q$, $q$user_roles$q$, $q$user_roles_company_user_role_active_uidx$q$, $q$28914566013be5bd64663ac13900f9f8$q$, $q$28914566013be5bd64663ac13900f9f8$q$, $q$prefix$q$, $q$CREATE UNIQUE INDEX user_roles_company_user_role_active_uidx ON public.user_roles USING btree (company_id, user_id, role_id) WHERE ((company_id IS NOT NULL) AND (user_id IS NOT NULL) AND (role_id IS N$q$, $q$DROP INDEX public.user_roles_company_user_role_active_uidx
;;
CREATE UNIQUE INDEX user_roles_company_user_role_active_uidx ON public.user_roles USING btree (company_id, user_id, role_id) WHERE ((company_id IS NOT NULL) AND (user_id IS NOT NULL) AND (role_id IS NOT NULL) AND (COALESCE(status, 'active'::text) = 'active'::text) AND COALESCE(is_active, true))$q$, NULL, $q$idx:public.user_roles.user_roles_company_user_role_active_uidx$q$]::text[],
    ARRAY[$q$con$q$, $q$public$q$, $q$price_areas$q$, $q$price_areas_pkey$q$, $q$c2b63f7efd65d32ebdab30aaee73cb96$q$, $q$c2b63f7efd65d32ebdab30aaee73cb96$q$, $q$exact$q$, $q$p|PRIMARY KEY (id)|t$q$, $q$DO $pa$
DECLARE
  n integer;
  v_mp boolean;
  v_sites boolean;
BEGIN
  -- Prod-only FK:er mot price_areas(id) (metering_points, sites) behålls: de flyttas till ett
  -- eget UNIQUE (id) innan primärnyckeln byts till code. Andra beroenden stoppar migreringen.
  SELECT count(*) INTO n FROM pg_catalog.pg_constraint c
   WHERE c.confrelid = 'public.price_areas'::regclass AND c.contype = 'f'
     AND c.conindid = 'public.price_areas_pkey'::regclass
     AND (c.conrelid::regclass::text, c.conname) NOT IN (('metering_points', 'metering_points_price_area_id_fkey'), ('sites', 'sites_price_area_id_fkey'));
  IF n <> 0 THEN RAISE EXCEPTION 'prod_schema_convergence_price_areas_unexpected_dependants: %', n; END IF;
  IF to_regclass('public.price_areas_code_key') IS NULL THEN RAISE EXCEPTION 'prod_schema_convergence_price_areas_code_key_missing'; END IF;
  v_mp := EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'metering_points_price_area_id_fkey' AND conrelid = to_regclass('public.metering_points')
                    AND pg_catalog.pg_get_constraintdef(oid) = 'FOREIGN KEY (price_area_id) REFERENCES price_areas(id)');
  v_sites := EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'sites_price_area_id_fkey' AND conrelid = to_regclass('public.sites')
                       AND pg_catalog.pg_get_constraintdef(oid) = 'FOREIGN KEY (price_area_id) REFERENCES price_areas(id)');
  ALTER TABLE public.price_areas ADD CONSTRAINT price_areas_id_key UNIQUE (id);
  IF v_mp THEN ALTER TABLE public.metering_points DROP CONSTRAINT metering_points_price_area_id_fkey; END IF;
  IF v_sites THEN ALTER TABLE public.sites DROP CONSTRAINT sites_price_area_id_fkey; END IF;
  ALTER TABLE public.price_areas DROP CONSTRAINT price_areas_pkey;
  ALTER TABLE public.price_areas ADD CONSTRAINT price_areas_pkey PRIMARY KEY (code);
  IF v_mp THEN
    ALTER TABLE public.metering_points ADD CONSTRAINT metering_points_price_area_id_fkey FOREIGN KEY (price_area_id) REFERENCES public.price_areas(id);
  END IF;
  IF v_sites THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_price_area_id_fkey FOREIGN KEY (price_area_id) REFERENCES public.price_areas(id);
  END IF;
END $pa$$q$, $q$SELECT (SELECT count(*) FROM (SELECT 1 FROM public.price_areas WHERE code IS NOT NULL GROUP BY code HAVING count(*) > 1) d) + (SELECT count(*) FROM public.price_areas WHERE code IS NULL)$q$, $q$con:public.price_areas.price_areas_pkey$q$]::text[]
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
  RAISE NOTICE 'prod_schema_convergence %: % av % objekt åtgärdade', 'structure', cardinality(v_apply), v_n;
END
$conv$;

DROP FUNCTION pg_temp.gridex_prod_conv_repr(text, text, text, text, boolean);
