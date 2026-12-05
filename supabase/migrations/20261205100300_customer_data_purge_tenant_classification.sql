-- Klassificering av gallringens tabeller i platform_table_classification
-- (tenant-isolation F-6) och bolagsavgränsad unik nyckel för behållna bilagor
-- vid radering (F-8/F-10).
--
-- 20261205100000/100200 skapade fem nya public-tabeller utan klassificering. De
-- fyra bolagsägda tabellerna klassas 'tenant'; customer_data_purge_policies klassas
-- 'mixed' eftersom company_id NULL betyder plattformens standardpolicy.
-- customer_erasure_attachment_retentions får UNIQUE (company_id, case_id,
-- attachment_id) i stället för (case_id, attachment_id); ON CONFLICT-målet i
-- gridex_customer_erasure_apply_v1 byts exakt (hash före/efter krävs). Inga
-- rättigheter, ägare eller headers ändras. Avbryts (fail closed) vid avvikelse.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $purge_classification_preflight$
BEGIN
  IF to_regclass('public.customer_case_attachment_retention_classes') IS NULL
     OR to_regclass('public.customer_case_attachment_archive_copies') IS NULL
     OR to_regclass('public.customer_data_purge_policies') IS NULL
     OR to_regclass('public.customer_erasure_attachment_retentions') IS NULL
     OR to_regclass('public.customer_data_purge_storage_queue') IS NULL THEN
    RAISE EXCEPTION 'purge_classification_tables_required' USING ERRCODE = '42P01';
  END IF;
  IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_proc
      WHERE oid = 'public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure)
     IS DISTINCT FROM '0387c137c3d30bcbd69987a82d7403bfc6c4928c21a21e4611cdf12d0253a826'
     OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.customer_erasure_attachment_retentions'::regclass
                    AND conname = 'customer_erasure_attachment_retention_case_id_attachment_id_key' AND contype = 'u') THEN
    RAISE EXCEPTION 'purge_classification_exact_predecessor_required' USING ERRCODE = '42501';
  END IF;
END $purge_classification_preflight$;

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('customer_case_attachment_retention_classes', 'tenant', 'Per-company retention class of a customer case attachment (customer data purge).', NULL, 'migration:customer_data_purge'),
  ('customer_case_attachment_archive_copies', 'tenant', 'Per-company verified archive copy of a customer case attachment (customer data purge).', NULL, 'migration:customer_data_purge'),
  ('customer_data_purge_storage_queue', 'tenant', 'Per-company queue of storage objects awaiting verified purge deletion.', NULL, 'migration:customer_data_purge'),
  ('customer_erasure_attachment_retentions', 'tenant', 'Per-company record of attachments retained during a customer erasure.', NULL, 'migration:customer_data_purge'),
  ('customer_data_purge_policies', 'mixed', 'Holds platform default purge policies and per-company overrides.', 'NULL = the platform default retention policy for the category.', 'migration:customer_data_purge')
ON CONFLICT (table_name) DO NOTHING;

ALTER TABLE public.customer_erasure_attachment_retentions
  ADD CONSTRAINT customer_erasure_attachment_retentions_company_case_attachment_key UNIQUE (company_id, case_id, attachment_id);

DO $purge_classification_apply_conflict_target$
DECLARE old_body text; new_body text;
BEGIN
  SELECT prosrc INTO STRICT old_body FROM pg_proc
  WHERE oid = 'public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure;
  IF length(old_body) - length(replace(old_body, 'ON CONFLICT (case_id, attachment_id)', '')) <> length('ON CONFLICT (case_id, attachment_id)') THEN
    RAISE EXCEPTION 'purge_classification_conflict_target_anchor_required' USING ERRCODE = '42501';
  END IF;
  new_body := replace(old_body, 'ON CONFLICT (case_id, attachment_id)', 'ON CONFLICT (company_id, case_id, attachment_id)');
  IF encode(sha256(convert_to(new_body, 'UTF8')), 'hex') <> '5b111c7e07e9f18bb77efb4500aa341018fc6e8283d8ce2acadce3591c087f00' THEN
    RAISE EXCEPTION 'purge_classification_unrelated_change_forbidden' USING ERRCODE = '42501';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION public.gridex_customer_erasure_apply_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_case_id uuid, p_categories text[]) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS %L', new_body);
END $purge_classification_apply_conflict_target$;

ALTER TABLE public.customer_erasure_attachment_retentions
  DROP CONSTRAINT customer_erasure_attachment_retention_case_id_attachment_id_key;

DO $purge_classification_postcheck$
BEGIN
  IF (SELECT count(*) FROM public.platform_table_classification WHERE table_name IN (
        'customer_case_attachment_retention_classes', 'customer_case_attachment_archive_copies',
        'customer_data_purge_storage_queue', 'customer_erasure_attachment_retentions', 'customer_data_purge_policies')) <> 5
     OR (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_proc
         WHERE oid = 'public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure)
        IS DISTINCT FROM '5b111c7e07e9f18bb77efb4500aa341018fc6e8283d8ce2acadce3591c087f00' THEN
    RAISE EXCEPTION 'purge_classification_postcheck_failed' USING ERRCODE = '42501';
  END IF;
END $purge_classification_postcheck$;
COMMIT;
