-- GDPR-radering av supportbilagor använder den gemensamma lagringsprövningen per
-- bilaga (gridex_case_attachment_retention_decision_v1, 20261205100000), samma som
-- gallringen och filjobbet. Tidigare raderade gridex_customer_erasure_apply_v1
-- ALLA kundens bilagor när kategorin support_attachments godkändes, och samma
-- funktion används när en radering återappliceras efter återställning
-- (gridex_reapply_customer_erasure_v1).
--  * apply: raderar/köar endast bilagor som prövningen godtar ('eligible');
--    behållna registreras i customer_erasure_attachment_retentions med
--    'retained_<skäl>' och retain_until (t.ex. retained_accounting_information).
--  * violations: en behållen bilaga räknas inte som avvikelse vid återapplicering.
--  * scope: planens bilagelista omfattar endast det som raderas; behållna visas i
--    customer_case_attachments_retained (nyckeln finns bara när något behålls, så
--    planhashen för ärenden utan behållna bilagor är oförändrad).
-- Övriga kategorier ändras inte. Radering väntar inte på gallringsjobbet.
-- Exakta föregångare (hash, ägare, header, ACL) krävs; endast de angivna
-- segmenten byts; ingen audit19-pinne berörs (funktionerna skriver inte audit_logs).
-- Befintliga audit-rader rörs inte.
BEGIN;

CREATE TABLE public.customer_erasure_attachment_retentions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  case_id uuid NOT NULL,
  attachment_id uuid NOT NULL,
  reason_codes text[] NOT NULL CHECK (cardinality(reason_codes) >= 1),
  retain_until date,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, attachment_id)
);
ALTER TABLE public.customer_erasure_attachment_retentions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_erasure_attachment_retentions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_erasure_attachment_retentions TO service_role;

DO $erasure_attachment_retention_preflight$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure) IS DISTINCT FROM '1619cd0545eb9bb9ae0c45d1529afb78130dbd406e459369bf6b70545b2dc388'
 OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname||'.'||p.proname='public.gridex_customer_erasure_apply_v1')<>1
 OR (SELECT proowner FROM pg_proc WHERE oid='public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure) IS DISTINCT FROM 'postgres'::regrole::oid
 OR (SELECT prosecdef FROM pg_proc WHERE oid='public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure)
 OR (SELECT proconfig FROM pg_proc WHERE oid='public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure) IS DISTINCT FROM ARRAY['search_path=pg_catalog']
 OR has_function_privilege('anon','public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])','EXECUTE') OR has_function_privilege('authenticated','public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])','EXECUTE')
 OR has_function_privilege('service_role','public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])','EXECUTE')
 THEN RAISE EXCEPTION 'erasure_attachment_retention_exact_predecessor_required: %','public.gridex_customer_erasure_apply_v1' USING ERRCODE='42501';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_customer_erasure_violations_v1(uuid,uuid)'::regprocedure) IS DISTINCT FROM 'aba0bfc72aed007804af9ddfae620094dc296767eb366e4affe5438384d14646'
 OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname||'.'||p.proname='public.gridex_customer_erasure_violations_v1')<>1
 OR (SELECT proowner FROM pg_proc WHERE oid='public.gridex_customer_erasure_violations_v1(uuid,uuid)'::regprocedure) IS DISTINCT FROM 'postgres'::regrole::oid
 OR (SELECT prosecdef FROM pg_proc WHERE oid='public.gridex_customer_erasure_violations_v1(uuid,uuid)'::regprocedure)
 OR (SELECT proconfig FROM pg_proc WHERE oid='public.gridex_customer_erasure_violations_v1(uuid,uuid)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=pg_catalog']
 OR has_function_privilege('anon','public.gridex_customer_erasure_violations_v1(uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','public.gridex_customer_erasure_violations_v1(uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.gridex_customer_erasure_violations_v1(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'erasure_attachment_retention_exact_predecessor_required: %','public.gridex_customer_erasure_violations_v1' USING ERRCODE='42501';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM '6667b5431a9d7f82815afcb8eda33cb00420eb3c23af7ec71e4203ddb3e68b67'
 OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname||'.'||p.proname='public.gridex_customer_erasure_scope_v1')<>1
 OR (SELECT proowner FROM pg_proc WHERE oid='public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM 'postgres'::regrole::oid
 OR (SELECT prosecdef FROM pg_proc WHERE oid='public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure)
 OR (SELECT proconfig FROM pg_proc WHERE oid='public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=pg_catalog']
 OR has_function_privilege('anon','public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)','EXECUTE') OR has_function_privilege('authenticated','public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)','EXECUTE')
 OR has_function_privilege('service_role','public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'erasure_attachment_retention_exact_predecessor_required: %','public.gridex_customer_erasure_scope_v1' USING ERRCODE='42501';END IF;
 IF to_regprocedure('public.gridex_case_attachment_retention_decision_v1(uuid,uuid,text)') IS NULL THEN
  RAISE EXCEPTION 'erasure_attachment_retention_shared_check_required' USING ERRCODE='42501';END IF;
END $erasure_attachment_retention_preflight$;

CREATE TEMPORARY TABLE gridex_erasure_attachment_retention_scope ON COMMIT DROP AS
 SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) AS profiles FROM pg_proc p
 WHERE p.oid=ANY(ARRAY['public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure::oid,
 'public.gridex_customer_erasure_violations_v1(uuid,uuid)'::regprocedure::oid,
 'public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure::oid]);

DO $erasure_attachment_retention_slot$
DECLARE old_body text;new_body text;BEGIN
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure;
 IF length(old_body)-length(replace(old_body,$seg_old$    WITH removed AS (
      DELETE FROM public.customer_case_attachments a
      WHERE a.customer_id = p_customer_id AND a.company_id = p_company_id
      RETURNING a.id, a.storage_path
    ), queued AS (
      INSERT INTO public.customer_erasure_storage_objects
        (company_id, customer_id, case_id, category, source_table, source_id, bucket, storage_path, path_sha256)
      SELECT p_company_id, p_customer_id, p_case_id, 'support_attachments', 'customer_case_attachments', r.id,$seg_old$,''))<>length($seg_old$    WITH removed AS (
      DELETE FROM public.customer_case_attachments a
      WHERE a.customer_id = p_customer_id AND a.company_id = p_company_id
      RETURNING a.id, a.storage_path
    ), queued AS (
      INSERT INTO public.customer_erasure_storage_objects
        (company_id, customer_id, case_id, category, source_table, source_id, bucket, storage_path, path_sha256)
      SELECT p_company_id, p_customer_id, p_case_id, 'support_attachments', 'customer_case_attachments', r.id,$seg_old$) THEN
  RAISE EXCEPTION 'erasure_attachment_retention_anchor_required: %','public.gridex_customer_erasure_apply_v1' USING ERRCODE='42501';END IF;
 new_body:=replace(old_body,$seg_old$    WITH removed AS (
      DELETE FROM public.customer_case_attachments a
      WHERE a.customer_id = p_customer_id AND a.company_id = p_company_id
      RETURNING a.id, a.storage_path
    ), queued AS (
      INSERT INTO public.customer_erasure_storage_objects
        (company_id, customer_id, case_id, category, source_table, source_id, bucket, storage_path, path_sha256)
      SELECT p_company_id, p_customer_id, p_case_id, 'support_attachments', 'customer_case_attachments', r.id,$seg_old$,$seg_new$    -- Gemensam lagringsprövning per bilaga (20261205100200): endast bilagor som
    -- gridex_case_attachment_retention_decision_v1 godtar raderas och köas;
    -- övriga behålls och skälen registreras på raderingsärendet.
    WITH decided AS (
      SELECT a.id, public.gridex_case_attachment_retention_decision_v1(p_company_id, a.id, 'erasure') AS d
      FROM public.customer_case_attachments a
      WHERE a.customer_id = p_customer_id AND a.company_id = p_company_id
    ), retained AS (
      INSERT INTO public.customer_erasure_attachment_retentions (company_id, customer_id, case_id, attachment_id, reason_codes, retain_until)
      SELECT p_company_id, p_customer_id, p_case_id, x.id,
        ARRAY(SELECT 'retained_' || r FROM jsonb_array_elements_text(x.d -> 'reason_codes') r), (x.d ->> 'retain_until')::date
      FROM decided x WHERE x.d ->> 'decision' = 'keep'
      ON CONFLICT (case_id, attachment_id) DO UPDATE SET reason_codes = excluded.reason_codes,
        retain_until = excluded.retain_until, recorded_at = now()
      RETURNING 1
    ), removed AS (
      DELETE FROM public.customer_case_attachments a
      WHERE a.customer_id = p_customer_id AND a.company_id = p_company_id
        AND a.id IN (SELECT x.id FROM decided x WHERE x.d ->> 'decision' = 'eligible')
      RETURNING a.id, a.storage_path
    ), queued AS (
      INSERT INTO public.customer_erasure_storage_objects
        (company_id, customer_id, case_id, category, source_table, source_id, bucket, storage_path, path_sha256)
      SELECT p_company_id, p_customer_id, p_case_id, 'support_attachments', 'customer_case_attachments', r.id,$seg_new$);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>'0387c137c3d30bcbd69987a82d7403bfc6c4928c21a21e4611cdf12d0253a826' THEN
  RAISE EXCEPTION 'erasure_attachment_retention_unrelated_change_forbidden: %','public.gridex_customer_erasure_apply_v1' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.gridex_customer_erasure_apply_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_case_id uuid, p_categories text[]) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS %L',new_body);
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='public.gridex_customer_erasure_violations_v1(uuid,uuid)'::regprocedure;
 IF length(old_body)-length(replace(old_body,$seg_old$      SELECT 1 FROM public.customer_case_attachments x WHERE x.customer_id = c.id AND x.company_id = c.company_id
        AND x.created_at <= v_executed_at) THEN
    v_found := v_found || 'support_attachments'::text;$seg_old$,''))<>length($seg_old$      SELECT 1 FROM public.customer_case_attachments x WHERE x.customer_id = c.id AND x.company_id = c.company_id
        AND x.created_at <= v_executed_at) THEN
    v_found := v_found || 'support_attachments'::text;$seg_old$) THEN
  RAISE EXCEPTION 'erasure_attachment_retention_anchor_required: %','public.gridex_customer_erasure_violations_v1' USING ERRCODE='42501';END IF;
 new_body:=replace(old_body,$seg_old$      SELECT 1 FROM public.customer_case_attachments x WHERE x.customer_id = c.id AND x.company_id = c.company_id
        AND x.created_at <= v_executed_at) THEN
    v_found := v_found || 'support_attachments'::text;$seg_old$,$seg_new$      SELECT 1 FROM public.customer_case_attachments x WHERE x.customer_id = c.id AND x.company_id = c.company_id
        AND x.created_at <= v_executed_at
        AND public.gridex_case_attachment_retention_decision_v1(c.company_id, x.id, 'erasure') ->> 'decision' = 'eligible') THEN
    v_found := v_found || 'support_attachments'::text;$seg_new$);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>'16bb73327eaaef4afa052ee0f02607423c47bc3d0bf2ed61af93e64a7f7ebbae' THEN
  RAISE EXCEPTION 'erasure_attachment_retention_unrelated_change_forbidden: %','public.gridex_customer_erasure_violations_v1' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.gridex_customer_erasure_violations_v1(p_company_id uuid, p_customer_id uuid) RETURNS text[] LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS %L',new_body);
 SELECT prosrc INTO STRICT old_body FROM pg_proc WHERE oid='public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure;
 IF length(old_body)-length(replace(old_body,$seg_old$      'customer_case_attachments', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_case_attachments x
                                    WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));$seg_old$,''))<>length($seg_old$      'customer_case_attachments', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_case_attachments x
                                    WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));$seg_old$) THEN
  RAISE EXCEPTION 'erasure_attachment_retention_anchor_required: %','public.gridex_customer_erasure_scope_v1' USING ERRCODE='42501';END IF;
 new_body:=replace(old_body,$seg_old$      'customer_case_attachments', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_case_attachments x
                                    WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));$seg_old$,$seg_new$      'customer_case_attachments', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_case_attachments x
                                    WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                                      AND public.gridex_case_attachment_retention_decision_v1(p_company_id, x.id, 'erasure') ->> 'decision' = 'eligible'))
      -- Behållna bilagor visas för granskaren (nyckeln finns bara när något behålls).
      || coalesce((SELECT jsonb_build_object('customer_case_attachments_retained', jsonb_agg(jsonb_build_object('id', x.id,
                     'reasonCodes', d -> 'reason_codes', 'retainUntil', d -> 'retain_until') ORDER BY x.id))
                   FROM public.customer_case_attachments x
                   CROSS JOIN LATERAL (SELECT public.gridex_case_attachment_retention_decision_v1(p_company_id, x.id, 'erasure') AS d) k
                   WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id AND d ->> 'decision' = 'keep'
                   HAVING count(*) > 0), '{}'::jsonb));$seg_new$);
 IF encode(sha256(convert_to(new_body,'UTF8')),'hex')<>'78437620b43d9a007f45c6dd974059b6d05618363c8dd8cc1245a9aedf833016' THEN
  RAISE EXCEPTION 'erasure_attachment_retention_unrelated_change_forbidden: %','public.gridex_customer_erasure_scope_v1' USING ERRCODE='42501';END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.gridex_customer_erasure_scope_v1(p_company_id uuid, p_customer_id uuid, p_plan jsonb, p_instruction jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS %L',new_body);
END $erasure_attachment_retention_slot$;

DO $erasure_attachment_retention_preserved$
BEGIN
 IF (SELECT jsonb_agg(to_jsonb(p)-'prosrc' ORDER BY p.oid) FROM pg_proc p WHERE p.oid=ANY(ARRAY['public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure::oid,
 'public.gridex_customer_erasure_violations_v1(uuid,uuid)'::regprocedure::oid,
 'public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure::oid]))
  IS DISTINCT FROM (SELECT profiles FROM pg_temp.gridex_erasure_attachment_retention_scope)
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure) IS DISTINCT FROM '0387c137c3d30bcbd69987a82d7403bfc6c4928c21a21e4611cdf12d0253a826'
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_customer_erasure_violations_v1(uuid,uuid)'::regprocedure) IS DISTINCT FROM '16bb73327eaaef4afa052ee0f02607423c47bc3d0bf2ed61af93e64a7f7ebbae'
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM '78437620b43d9a007f45c6dd974059b6d05618363c8dd8cc1245a9aedf833016'
 THEN RAISE EXCEPTION 'erasure_attachment_retention_metadata_and_exact_bodies_must_preserve' USING ERRCODE='42501';END IF;
END $erasure_attachment_retention_preserved$;

COMMIT;
