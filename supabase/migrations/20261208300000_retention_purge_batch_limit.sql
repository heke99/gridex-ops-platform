-- Batchgräns för gallring av härledda kunddata (granskningsfynd 2a "Batchgräns",
-- Medel; ägargodkänt 2026-12-07). Tidigare raderade
-- public.gridex_purge_customer_derived_data_v1 alla gallringsbara rader per
-- kategori i ett enda anrop/en transaktion. Nu:
--  1. Ny parameter p_limit integer DEFAULT 5000 (1..50000, annars
--     customer_data_purge_invalid_arguments): högst p_limit rader per kategori
--     och anrop, i stigande record_id-ordning. Svaret får 'limit' och
--     'more_remaining' (totalt) samt 'more_remaining' per summary-rad; alla
--     tidigare nycklar finns kvar. Anrop med fyra namngivna argument fungerar
--     oförändrat (standardvärdet gäller). Appen loopar medan more_remaining.
--  2. Bilagor som redan ligger i gallringskön (customer_data_purge_storage_queue)
--     räknas inte in i batchen; köinsättningen var redan ON CONFLICT DO NOTHING,
--     så effekten är densamma men loopen kan inte fastna på redan köade bilagor.
--  3. Dry-run är oförändrad (ren läsning, inga skrivningar, ingen audit-rad).
--  4. Urvalet (gridex_customer_data_purge_candidates_v1) med legal hold,
--     behandlingsbegränsning, fakturaunderlag, rättelsekedjor, lagstadgad
--     rapportering, bevarandetid och BFL-klassning av bilagor är oförändrat.
--     Audit: en rad per kategori och anrop med affected > 0, samma action,
--     entity och metadata-nycklar som tidigare (nu per batch).
--  5. SECURITY DEFINER, search_path = '', ägare postgres och EXECUTE endast för
--     service_role bevaras. Signaturen ändras (femte argumentet), därför DROP +
--     CREATE av exakt en funktion och omkvalificering av audit19-pinnen
--     (kroppshash 455ceaff -> 6e99479c och signatur) i hjälparen
--     3b85cfa6 -> 68cfb03e. Inga andra nycklar, signaturer, owned-lista,
--     writer CASE eller sourceVersion ändras.
--  6. Index på FK-kolumner som refererar public.normalized_metering_values och
--     saknade ledande index (raderingens FK-kontroll/ON DELETE CASCADE annars
--     sekventiell skanning per raderad rad), samt uppslaget
--     billing_adjustment_cases(company_id, source_normalized_metering_value_id)
--     som kandidaturvalet gör per mätvärde. Tabellerna är tomma i staging och
--     produktion 2026-12-07 (count(*) = 0), så vanlig CREATE INDEX i
--     transaktionen är kortvarig.
-- Okänd kropp/ägare/ACL/hjälpare avbryter hela transaktionen (fail closed).
-- Not live legal authority.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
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
 IF to_regclass('pg_temp.gridex_audit19_purge_batch_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_audit19_purge_batch_install_scope ON COMMIT DROP AS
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

DO $purge_batch_preflight$
DECLARE actual record;BEGIN
 SELECT p.* INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure('public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean)');
 IF NOT FOUND
  OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='gridex_purge_customer_derived_data_v1')<>1
  OR actual.proowner IS DISTINCT FROM 'postgres'::regrole::oid
  OR NOT actual.prosecdef
  OR actual.proconfig IS DISTINCT FROM ARRAY['search_path=""']
  OR encode(sha256(convert_to(actual.prosrc,'UTF8')),'hex') IS DISTINCT FROM '455ceaff07a04c55dee5d22149385796bfdd5cf813d3c78793d965bea5a15b79'
  OR (SELECT string_agg(g.name,',' ORDER BY g.name COLLATE "C") FROM (SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END AS name
      FROM aclexplode(coalesce(actual.proacl,acldefault('f',actual.proowner))) a) g) IS DISTINCT FROM 'postgres,service_role'
  OR EXISTS(SELECT FROM aclexplode(coalesce(actual.proacl,acldefault('f',actual.proowner))) a
    WHERE a.privilege_type<>'EXECUTE' OR a.is_grantable OR a.grantor<>actual.proowner)
 THEN RAISE EXCEPTION 'purge_batch_exact_predecessor_source_owner_acl_header_required' USING ERRCODE='42501';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
  <>'3b85cfa69337f011d232a97079179bd1adc5b9dee4114dd65c7fecac847fc7f6'
  OR (SELECT proowner FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure) IS DISTINCT FROM 'gridex_ediel_retention_owner'::regrole::oid
  OR (SELECT proconfig FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=pg_catalog']
  OR (SELECT prosecdef FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
 THEN RAISE EXCEPTION 'audit19_requal_exact_predecessor_helper_required' USING ERRCODE='42501';END IF;
END $purge_batch_preflight$;

CREATE TEMPORARY TABLE gridex_audit19_purge_batch_helper_scope ON COMMIT DROP AS
 SELECT to_jsonb(p)-'prosrc' AS profile FROM pg_proc p
 WHERE p.oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;

DROP FUNCTION public.gridex_purge_customer_derived_data_v1(uuid, uuid, text[], boolean);

CREATE FUNCTION public.gridex_purge_customer_derived_data_v1(
  p_company_id uuid, p_actor_user_id uuid, p_categories text[], p_dry_run boolean, p_limit integer DEFAULT 5000)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  run_id uuid := gen_random_uuid();
  cat text;
  ids uuid[];
  affected integer;
  summary jsonb := '[]'::jsonb;
  records jsonb;
  v_cat_more boolean;
  v_more boolean := false;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR p_categories IS NULL OR cardinality(p_categories) = 0
     OR NOT p_categories <@ ARRAY['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 50000 THEN
    RAISE EXCEPTION 'customer_data_purge_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'customer_data_purge_company_not_found' USING ERRCODE = '42501';
  END IF;

  IF p_dry_run THEN
    -- Ren läsning: inga raderingar, ingen kö, ingen audit-rad.
    SELECT coalesce(jsonb_agg(jsonb_build_object('category', c.category, 'decision', c.decision,
             'reason_code', c.reason_code, 'records', c.n) ORDER BY c.category, c.decision, c.reason_code), '[]'::jsonb)
    INTO summary FROM (
      SELECT x.category, CASE WHEN cardinality(x.reason_codes) = 0 THEN 'would_purge' ELSE 'blocked' END AS decision,
             coalesce(x.reason_codes[1], 'eligible') AS reason_code, count(*) AS n
      FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, p_categories) x GROUP BY 1, 2, 3) c;
    SELECT coalesce(jsonb_agg(jsonb_build_object('category', x.category, 'record_id', x.record_id,
             'decision', CASE WHEN cardinality(x.reason_codes) = 0 THEN 'would_purge' ELSE 'blocked' END,
             'reason_codes', to_jsonb(x.reason_codes)) ORDER BY x.category, x.record_id), '[]'::jsonb)
    INTO records FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, p_categories) x;
    RETURN jsonb_build_object('mode', 'dry_run', 'company_id', p_company_id, 'summary', summary, 'records', records);
  END IF;

  IF p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'customer_data_purge_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('customer_data_purge:' || p_company_id::text, 0));

  FOREACH cat IN ARRAY ARRAY['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments'] LOOP
    CONTINUE WHEN NOT cat = ANY (p_categories);
    -- Högst p_limit poster per kategori och anrop; en extra post visar att mer återstår.
    -- Redan köade bilagor hoppas över (köinsättningen skulle ändå vara en no-op).
    SELECT coalesce(array_agg(b.record_id ORDER BY b.record_id), '{}') INTO ids
    FROM (SELECT x.record_id
          FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, ARRAY[cat]) x
          WHERE cardinality(x.reason_codes) = 0
            AND NOT (cat = 'customer_case_attachments' AND EXISTS (
                  SELECT FROM public.customer_data_purge_storage_queue q
                  WHERE q.company_id = p_company_id AND q.source_table = 'customer_case_attachments' AND q.source_id = x.record_id))
          ORDER BY x.record_id
          LIMIT p_limit + 1) b;
    v_cat_more := cardinality(ids) > p_limit;
    IF v_cat_more THEN
      ids := ids[1:p_limit];
    END IF;
    v_more := v_more OR v_cat_more;
    affected := 0;
    IF cat = 'customer_monthly_metrics' AND cardinality(ids) > 0 THEN
      DELETE FROM public.customer_monthly_metrics WHERE company_id = p_company_id AND id = ANY (ids);
      GET DIAGNOSTICS affected = ROW_COUNT;
    ELSIF cat = 'normalized_metering_values' AND cardinality(ids) > 0 THEN
      DELETE FROM public.normalized_metering_values WHERE company_id = p_company_id AND id = ANY (ids);
      GET DIAGNOSTICS affected = ROW_COUNT;
    ELSIF cat = 'customer_case_attachments' AND cardinality(ids) > 0 THEN
      -- Bilageraden behålls tills filjobbet verifierat att objektet är borta.
      INSERT INTO public.customer_data_purge_storage_queue (company_id, customer_id, run_id, source_table, source_id, bucket, storage_path, path_sha256)
      SELECT a.company_id, a.customer_id, run_id, 'customer_case_attachments', a.id, 'support-case-attachments', a.storage_path,
             encode(sha256(convert_to(a.storage_path, 'UTF8')), 'hex')
      FROM public.customer_case_attachments a WHERE a.company_id = p_company_id AND a.id = ANY (ids)
      ON CONFLICT (company_id, source_table, source_id) DO NOTHING;
      GET DIAGNOSTICS affected = ROW_COUNT;
    END IF;
    IF affected > 0 THEN
      INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
      VALUES (p_company_id, p_actor_user_id, 'customer_data_purge_run', run_id::text,
        CASE WHEN cat = 'customer_case_attachments' THEN 'customer_data.file_purge_queued' ELSE 'customer_data.purged' END,
        jsonb_build_object('category', cat, 'count', affected,
          'record_ids_sha256', encode(sha256(convert_to(array_to_string(ids, ','), 'UTF8')), 'hex'),
          'retention_months', public.gridex_customer_data_purge_retention_months_v1(p_company_id, cat)));
    END IF;
    summary := summary || jsonb_build_object('category', cat,
      CASE WHEN cat = 'customer_case_attachments' THEN 'queued' ELSE 'purged' END, affected,
      'more_remaining', v_cat_more);
  END LOOP;
  RETURN jsonb_build_object('mode', 'execute', 'company_id', p_company_id, 'run_id', run_id, 'summary', summary,
    'limit', p_limit, 'more_remaining', v_more);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_purge_customer_derived_data_v1(uuid, uuid, text[], boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_customer_derived_data_v1(uuid, uuid, text[], boolean, integer) TO service_role;

DO $audit19_purge_batch_slot$
DECLARE old_body text;new_body text;expected_new text;
 old_pin_0 constant text:='"public.gridex_purge_customer_derived_data_v1":"455ceaff07a04c55dee5d22149385796bfdd5cf813d3c78793d965bea5a15b79"';
 new_pin_0 constant text:='"public.gridex_purge_customer_derived_data_v1":"6e99479c989aa5008df507786834af7c2f149e30db0eeb0e57461b2bc5003a86"';
 old_sig_0 constant text:='"public.gridex_purge_customer_derived_data_v1":"public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean)"';
 new_sig_0 constant text:='"public.gridex_purge_customer_derived_data_v1":"public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean,integer)"';
BEGIN
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 expected_new:=CASE encode(sha256(convert_to(old_body,'UTF8')),'hex') WHEN '3b85cfa69337f011d232a97079179bd1adc5b9dee4114dd65c7fecac847fc7f6' THEN '68cfb03edd1fc9fb2e9fd4d4b08e801ac772a0cf217a9f3feaf354cded165b67' END;
 IF expected_new IS NULL
 OR length(old_body)-length(replace(old_body,old_pin_0,''))<>length(old_pin_0)
 OR length(old_body)-length(replace(old_body,old_sig_0,''))<>length(old_sig_0)
 OR strpos(old_body,new_pin_0)<>0 OR strpos(old_body,new_sig_0)<>0
 THEN RAISE EXCEPTION 'audit19_requal_exact_helper_anchor_required' USING ERRCODE='42501';END IF;
 new_body:=replace(replace(old_body,old_pin_0,new_pin_0),old_sig_0,new_sig_0);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>expected_new
 THEN RAISE EXCEPTION 'audit19_requal_unrelated_source_change_forbidden' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS %L',new_body);
END $audit19_purge_batch_slot$;

DO $purge_batch_postflight$
DECLARE actual record;new_body text;contracts jsonb;signatures jsonb;BEGIN
 SELECT p.* INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure('public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean,integer)');
 IF NOT FOUND
  OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='gridex_purge_customer_derived_data_v1')<>1
  OR actual.proowner IS DISTINCT FROM 'postgres'::regrole::oid
  OR NOT actual.prosecdef
  OR actual.proconfig IS DISTINCT FROM ARRAY['search_path=""']
  OR actual.proargnames IS DISTINCT FROM ARRAY['p_company_id','p_actor_user_id','p_categories','p_dry_run','p_limit']
  OR actual.pronargdefaults<>1 OR actual.prorettype IS DISTINCT FROM 'jsonb'::regtype::oid OR actual.proretset
  OR actual.provolatile<>'v'
  OR encode(sha256(convert_to(actual.prosrc,'UTF8')),'hex') IS DISTINCT FROM '6e99479c989aa5008df507786834af7c2f149e30db0eeb0e57461b2bc5003a86'
  OR (SELECT string_agg(g.name,',' ORDER BY g.name COLLATE "C") FROM (SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END AS name
      FROM aclexplode(coalesce(actual.proacl,acldefault('f',actual.proowner))) a) g) IS DISTINCT FROM 'postgres,service_role'
  OR EXISTS(SELECT FROM aclexplode(coalesce(actual.proacl,acldefault('f',actual.proowner))) a
    WHERE a.privilege_type<>'EXECUTE' OR a.is_grantable OR a.grantor<>actual.proowner)
  OR has_function_privilege('anon',actual.oid,'EXECUTE') OR has_function_privilege('authenticated',actual.oid,'EXECUTE')
  OR NOT has_function_privilege('service_role',actual.oid,'EXECUTE')
 THEN RAISE EXCEPTION 'purge_batch_function_owner_acl_header_must_preserve' USING ERRCODE='42501';END IF;
 SELECT prosrc INTO STRICT new_body FROM pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure;
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure)
    IS DISTINCT FROM (SELECT profile FROM pg_temp.gridex_audit19_purge_batch_helper_scope)
 OR encode(sha256(convert_to(new_body,'UTF8')),'hex')<>'68cfb03edd1fc9fb2e9fd4d4b08e801ac772a0cf217a9f3feaf354cded165b67'
 THEN RAISE EXCEPTION 'audit19_requal_function_metadata_and_exact_bodies_must_preserve' USING ERRCODE='42501';END IF;
 contracts:=split_part(new_body,'$contracts$',2)::jsonb;signatures:=split_part(new_body,'$signatures$',2)::jsonb;
 IF actual.oid IS DISTINCT FROM to_regprocedure(signatures->>'public.gridex_purge_customer_derived_data_v1')::oid
 OR contracts->>'public.gridex_purge_customer_derived_data_v1' IS DISTINCT FROM encode(sha256(convert_to(actual.prosrc,'UTF8')),'hex')
 THEN RAISE EXCEPTION 'audit19_requal_registration_incomplete: public.gridex_purge_customer_derived_data_v1' USING ERRCODE='42501';END IF;
END $purge_batch_postflight$;

-- FK-kolumner mot public.normalized_metering_values utan ledande index.
CREATE INDEX IF NOT EXISTS correction_journal_new_normalized_value_id_idx
  ON gridex_billing_source.correction_journal (new_normalized_value_id);
CREATE INDEX IF NOT EXISTS correction_journal_previous_normalized_value_id_idx
  ON gridex_billing_source.correction_journal (previous_normalized_value_id);
CREATE INDEX IF NOT EXISTS mixed_billing_correction_holds_new_normalized_value_id_idx
  ON gridex_e66_intake.mixed_billing_correction_holds (new_normalized_value_id);
CREATE INDEX IF NOT EXISTS mixed_billing_correction_holds_previous_normalized_value_id_idx
  ON gridex_e66_intake.mixed_billing_correction_holds (previous_normalized_value_id);
CREATE INDEX IF NOT EXISTS effects_normalized_id_idx
  ON gridex_e66_metering_stage.effects (normalized_id);
CREATE INDEX IF NOT EXISTS metering_value_sources_normalized_metering_value_id_idx
  ON public.metering_value_sources (normalized_metering_value_id);
-- Kandidaturvalets rättelseuppslag per mätvärde (inte FK, samma radering).
CREATE INDEX IF NOT EXISTS billing_adjustment_cases_company_source_nmv_idx
  ON public.billing_adjustment_cases (company_id, source_normalized_metering_value_id);

-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_audit19_purge_batch_install_scope;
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
