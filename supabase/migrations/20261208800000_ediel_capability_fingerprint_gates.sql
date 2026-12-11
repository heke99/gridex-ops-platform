-- Rättningsplanen 2026-12-07, steg 4 spår A: drift som tål deploy.
-- 1. Grindbeviset binds till förmågefingeravtrycket (regelutgåvans hash,
--    migreringshuvud och hash av Ediel-bundlen, plus scopets rulepack-hash)
--    i stället för release-SHA. En deploy med oförändrat fingeravtryck ger
--    samma beroendehash och stoppar inget. Funktionerna från
--    20260930145202 (via 20260930161907) ersätts med CREATE OR REPLACE.
--    Parametern heter fortfarande p_release_sha, eftersom PostgreSQL inte
--    tillåter att en indataparameter byter namn; den bär nu det 64 tecken
--    långa deployfingeravtrycket.
-- 2. Sex grindindata, en skrivare var: CI skriver releasekvittot, självtestet
--    skriver självtestbeviset, hälsocronen skriver bolagets beredskap,
--    adminåtgärder (med revisionslogg) skriver kapabiliteter och identitet,
--    och pilotskrivaren är ensam om LIMITED_PILOT.
-- 3. Beredskapen kontrollerar automationsaktören per bolag.
-- Alla nya funktioner är SECURITY DEFINER med låst search_path, körs bara av
-- service_role och kräver company_id där datat tillhör ett bolag.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- Releasekvittot bär förmågefingeravtrycket. Skrivare: CI via skyddad endpoint.
-- ---------------------------------------------------------------------------
ALTER TABLE public.platform_release_receipts
  ADD COLUMN IF NOT EXISTS capability_fingerprint text,
  ADD COLUMN IF NOT EXISTS capability_components jsonb;
DO $do$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'platform_release_receipts_capability_shape_check') THEN
    ALTER TABLE public.platform_release_receipts ADD CONSTRAINT platform_release_receipts_capability_shape_check CHECK (
      (capability_fingerprint IS NULL OR capability_fingerprint ~ '^[0-9a-f]{64}$')
      AND (capability_components IS NULL OR jsonb_typeof(capability_components) = 'object')
      AND ((capability_fingerprint IS NULL) = (capability_components IS NULL))
    );
  END IF;
END
$do$;
CREATE INDEX IF NOT EXISTS platform_release_receipts_capability_idx
  ON public.platform_release_receipts (environment, verified_at DESC)
  WHERE status = 'verified' AND capability_fingerprint IS NOT NULL;

-- Fingeravtrycket är sha256 av komponenterna i kanonisk JSON (sorterade nycklar),
-- exakt som lib/ediel/capabilityFingerprint.ts räknar det.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.capability_fingerprint_v1(p_components jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $fn$
  SELECT encode(sha256(convert_to(format('{"bundleHash":"%s","editionHash":"%s","migrationHead":"%s"}',
    p_components->>'bundleHash', p_components->>'editionHash', p_components->>'migrationHead'), 'UTF8')), 'hex')
$fn$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.capability_fingerprint_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ediel_record_capability_release_receipt_v1(
  p_release_sha text, p_ci_run_id text, p_deployment_id text, p_environment text,
  p_capability_fingerprint text, p_components jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE applied_head text; receipt_id uuid;
BEGIN
  IF p_release_sha IS NULL OR p_release_sha !~ '^[0-9a-f]{40}$'
     OR nullif(btrim(coalesce(p_ci_run_id, '')), '') IS NULL OR length(p_ci_run_id) > 200
     OR nullif(btrim(coalesce(p_deployment_id, '')), '') IS NULL OR length(p_deployment_id) > 200
     OR p_environment IS NULL OR p_environment NOT IN ('preview', 'staging', 'production')
     OR p_capability_fingerprint IS NULL OR p_capability_fingerprint !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(p_components) IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_components)) <> 3
     OR coalesce(p_components->>'editionHash', '') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_components->>'bundleHash', '') !~ '^[0-9a-f]{64}$'
     OR coalesce(p_components->>'migrationHead', '') !~ '^[0-9]{14}$' THEN
    RAISE EXCEPTION 'ediel_release_receipt_invalid' USING ERRCODE = '22023';
  END IF;
  IF gridex_ediel_readiness.capability_fingerprint_v1(p_components) IS DISTINCT FROM p_capability_fingerprint THEN
    RAISE EXCEPTION 'ediel_release_receipt_fingerprint_mismatch' USING ERRCODE = '22023';
  END IF;
  -- Migreringshuvudet i fingeravtrycket ska vara det som faktiskt är tillämpat.
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    EXECUTE 'SELECT max(version) FROM supabase_migrations.schema_migrations' INTO applied_head;
    IF applied_head IS DISTINCT FROM p_components->>'migrationHead' THEN
      RAISE EXCEPTION 'ediel_release_receipt_migration_head_mismatch' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.platform_release_receipts (release_sha, ci_run_id, deployment_id, environment, schema_migration_version,
    status, evidence, recorded_at, verified_at, capability_fingerprint, capability_components)
  VALUES (p_release_sha, btrim(p_ci_run_id), btrim(p_deployment_id), p_environment, p_components->>'migrationHead',
    'verified', jsonb_build_object('writer', 'ci_release_receipt_v1'), now(), now(), p_capability_fingerprint, p_components)
  ON CONFLICT (environment, release_sha, schema_migration_version) DO UPDATE
    SET ci_run_id = excluded.ci_run_id, deployment_id = excluded.deployment_id, status = 'verified', verified_at = now(),
        capability_fingerprint = excluded.capability_fingerprint, capability_components = excluded.capability_components,
        evidence = public.platform_release_receipts.evidence || excluded.evidence
    WHERE public.platform_release_receipts.status IN ('candidate', 'verified')
  RETURNING id INTO receipt_id;
  IF receipt_id IS NULL THEN RAISE EXCEPTION 'ediel_release_receipt_not_reverifiable' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_build_object('id', receipt_id, 'capabilityFingerprint', p_capability_fingerprint, 'environment', p_environment);
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_record_capability_release_receipt_v1(text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_record_capability_release_receipt_v1(text, text, text, text, text, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- Självtestbeviset. Skrivare: självtestet (plattformsnivå, inget bolagsdata).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gridex_ediel_readiness.capability_self_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  capability_fingerprint text NOT NULL CHECK (capability_fingerprint ~ '^[0-9a-f]{64}$'),
  result text NOT NULL CHECK (result IN ('passed', 'failed')),
  checks jsonb NOT NULL CHECK (jsonb_typeof(checks) = 'array'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS capability_self_tests_lookup ON gridex_ediel_readiness.capability_self_tests (environment, capability_fingerprint, recorded_at DESC);
ALTER TABLE gridex_ediel_readiness.capability_self_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_readiness.capability_self_tests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_readiness.capability_self_tests FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER capability_self_tests_no_mutation BEFORE UPDATE OR DELETE ON gridex_ediel_readiness.capability_self_tests
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.reject_mutation();

CREATE OR REPLACE FUNCTION public.ediel_record_capability_self_test_v1(p_environment text, p_capability_fingerprint text, p_checks jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE all_checks jsonb; receipt_ok boolean; outcome text; row_id uuid;
BEGIN
  IF p_environment IS NULL OR p_environment NOT IN ('test', 'production')
     OR p_capability_fingerprint IS NULL OR p_capability_fingerprint !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(p_checks) IS DISTINCT FROM 'array' OR jsonb_array_length(p_checks) = 0
     OR EXISTS (SELECT FROM jsonb_array_elements(p_checks) c WHERE jsonb_typeof(c) <> 'object'
       OR nullif(c->>'id', '') IS NULL OR jsonb_typeof(c->'ok') IS DISTINCT FROM 'boolean') THEN
    RAISE EXCEPTION 'ediel_self_test_invalid' USING ERRCODE = '22023';
  END IF;
  -- Självtestet godtar bara ett fingeravtryck som CI har kvitterat.
  SELECT EXISTS (SELECT FROM public.platform_release_receipts r WHERE r.environment = CASE WHEN p_environment = 'test' THEN 'staging' ELSE p_environment END
    AND r.status = 'verified' AND r.capability_fingerprint = p_capability_fingerprint) INTO receipt_ok;
  all_checks := p_checks || jsonb_build_array(jsonb_build_object('id', 'release_receipt', 'ok', receipt_ok));
  outcome := CASE WHEN NOT EXISTS (SELECT FROM jsonb_array_elements(all_checks) c WHERE (c->>'ok')::boolean IS NOT TRUE) THEN 'passed' ELSE 'failed' END;
  INSERT INTO gridex_ediel_readiness.capability_self_tests (environment, capability_fingerprint, result, checks)
  VALUES (p_environment, p_capability_fingerprint, outcome, all_checks) RETURNING id INTO row_id;
  RETURN jsonb_build_object('id', row_id, 'result', outcome, 'checks', all_checks);
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_record_capability_self_test_v1(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_record_capability_self_test_v1(text, text, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- LIMITED_PILOT har en skrivare: ediel_record_limited_pilot_evidence_v1.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gridex_enforce_limited_pilot_single_writer_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  IF (NEW.evidence_type = 'LIMITED_PILOT' OR (TG_OP = 'UPDATE' AND OLD.evidence_type = 'LIMITED_PILOT'))
     AND coalesce(current_setting('gridex.ediel_limited_pilot_writer', true), '') <> 'limited_pilot_v1' THEN
    RAISE EXCEPTION 'ediel_limited_pilot_single_writer' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_enforce_limited_pilot_single_writer_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS ediel_certification_evidence_limited_pilot_writer ON public.ediel_certification_evidence;
CREATE TRIGGER ediel_certification_evidence_limited_pilot_writer
  BEFORE INSERT OR UPDATE ON public.ediel_certification_evidence
  FOR EACH ROW EXECUTE FUNCTION public.gridex_enforce_limited_pilot_single_writer_v1();

CREATE OR REPLACE FUNCTION public.ediel_record_limited_pilot_evidence_v1(
  p_company_id uuid, p_message_id uuid, p_actor_user_id uuid, p_external_reference text,
  p_evidence_document_reference text, p_valid_until timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE m public.ediel_messages%rowtype; evidence_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_message_id IS NULL OR p_actor_user_id IS NULL
     OR nullif(btrim(coalesce(p_external_reference, '')), '') IS NULL
     OR nullif(btrim(coalesce(p_evidence_document_reference, '')), '') IS NULL
     OR (p_valid_until IS NOT NULL AND p_valid_until <= now()) THEN
    RAISE EXCEPTION 'ediel_limited_pilot_invalid' USING ERRCODE = '22023';
  END IF;
  -- Piloten bevisas av ett verkligt sänt produktionsmeddelande i samma bolag.
  SELECT * INTO m FROM public.ediel_messages WHERE id = p_message_id AND company_id = p_company_id FOR SHARE;
  IF NOT FOUND OR m.environment <> 'production' OR m.direction <> 'outbound'
     OR m.status NOT IN ('sent', 'delivered', 'acknowledged')
     OR m.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (m.message_family = 'UTILTS' AND m.message_code = 'ERR') THEN
    RAISE EXCEPTION 'ediel_limited_pilot_requires_real_production_send' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('gridex.ediel_limited_pilot_writer', 'limited_pilot_v1', true);
  INSERT INTO public.ediel_certification_evidence (company_id, environment, evidence_type, status, engine_schema_version,
    external_reference, evidence_document_reference, tested_at, valid_until, approved_by, approved_at, metadata, updated_at)
  VALUES (p_company_id, 'production', 'LIMITED_PILOT', 'passed', public.canonical_current_ediel_engine_schema_version(),
    btrim(p_external_reference), btrim(p_evidence_document_reference), now(), p_valid_until, p_actor_user_id, now(),
    jsonb_build_object('writer', 'limited_pilot_v1', 'messageId', m.id), now())
  ON CONFLICT (company_id, environment, evidence_type, engine_schema_version) DO UPDATE
    SET status = 'passed', external_reference = excluded.external_reference, evidence_document_reference = excluded.evidence_document_reference,
        tested_at = excluded.tested_at, valid_until = excluded.valid_until, approved_by = excluded.approved_by,
        approved_at = excluded.approved_at, metadata = excluded.metadata, updated_at = excluded.updated_at
  RETURNING id INTO evidence_id;
  PERFORM set_config('gridex.ediel_limited_pilot_writer', '', true);
  RETURN evidence_id;
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_record_limited_pilot_evidence_v1(uuid, uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_record_limited_pilot_evidence_v1(uuid, uuid, uuid, text, text, timestamptz) TO service_role;

-- ---------------------------------------------------------------------------
-- Kapabiliteter och identitet: adminåtgärd med revisionslogg (fram till steg 12).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ediel_gate_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('message_capability.set', 'actor_identifier.set', 'smtp_throttle_limit.set')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ediel_gate_admin_audit_company_idx ON public.ediel_gate_admin_audit (company_id, recorded_at DESC);
ALTER TABLE public.ediel_gate_admin_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_gate_admin_audit FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_gate_admin_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ediel_gate_admin_audit TO authenticated, service_role;
DROP POLICY IF EXISTS ediel_gate_admin_audit_company_read ON public.ediel_gate_admin_audit;
CREATE POLICY ediel_gate_admin_audit_company_read ON public.ediel_gate_admin_audit FOR SELECT TO authenticated
  USING (public.gridex_can_read_company(company_id) AND public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.production.send'));
DROP POLICY IF EXISTS ediel_gate_admin_audit_service_read ON public.ediel_gate_admin_audit;
CREATE POLICY ediel_gate_admin_audit_service_read ON public.ediel_gate_admin_audit FOR SELECT TO service_role USING (true);
-- Restriktivt bolagsskydd för alla kommandon (F-6). Klienter har bara SELECT;
-- skrivningar sker endast i SECURITY DEFINER-funktionerna.
DROP POLICY IF EXISTS ediel_gate_admin_audit_company_guard ON public.ediel_gate_admin_audit;
CREATE POLICY ediel_gate_admin_audit_company_guard ON public.ediel_gate_admin_audit AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id))
  WITH CHECK (public.gridex_can_read_company(company_id));
CREATE TRIGGER ediel_gate_admin_audit_no_mutation BEFORE UPDATE OR DELETE ON public.ediel_gate_admin_audit
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.reject_mutation();

CREATE OR REPLACE FUNCTION public.ediel_admin_set_message_capability_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_family text, p_code text, p_subtype text,
  p_direction text, p_enabled boolean, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE subtype text := coalesce(nullif(btrim(coalesce(p_subtype, '')), ''), '*'); before_rows jsonb; after_rows jsonb;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_enabled IS NULL
     OR p_environment IS NULL OR p_environment NOT IN ('test', 'production')
     OR nullif(btrim(coalesce(p_family, '')), '') IS NULL OR nullif(btrim(coalesce(p_code, '')), '') IS NULL
     OR p_direction IS NULL OR p_direction NOT IN ('inbound', 'outbound', 'both')
     OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'ediel_gate_admin_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'ediel_gate_admin_company_missing' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id), '[]') INTO before_rows FROM public.tenant_message_capabilities t
   WHERE t.company_id = p_company_id AND t.environment = p_environment AND t.message_family = p_family AND t.message_code = p_code
     AND t.transaction_subtype = subtype AND t.direction = p_direction AND t.is_enabled AND t.valid_to IS NULL;
  IF p_enabled THEN
    IF jsonb_array_length(before_rows) = 0 THEN
      INSERT INTO public.tenant_message_capabilities (company_id, environment, message_family, message_code, transaction_subtype, direction, is_enabled, valid_from, metadata)
      VALUES (p_company_id, p_environment, p_family, p_code, subtype, p_direction, true, clock_timestamp(), jsonb_build_object('writer', 'ediel_gate_admin_v1'));
    END IF;
  ELSE
    UPDATE public.tenant_message_capabilities t SET valid_to = clock_timestamp()
     WHERE t.company_id = p_company_id AND t.environment = p_environment AND t.message_family = p_family AND t.message_code = p_code
       AND t.transaction_subtype = subtype AND t.direction = p_direction AND t.is_enabled AND t.valid_to IS NULL;
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id), '[]') INTO after_rows FROM public.tenant_message_capabilities t
   WHERE t.company_id = p_company_id AND t.environment = p_environment AND t.message_family = p_family AND t.message_code = p_code
     AND t.transaction_subtype = subtype AND t.direction = p_direction AND t.is_enabled AND t.valid_to IS NULL;
  INSERT INTO public.ediel_gate_admin_audit (company_id, actor_user_id, action, reason, before_state, after_state)
  VALUES (p_company_id, p_actor_user_id, 'message_capability.set', btrim(p_reason), before_rows, after_rows);
  RETURN jsonb_build_object('companyId', p_company_id, 'active', jsonb_array_length(after_rows) > 0);
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_admin_set_message_capability_v1(uuid, uuid, text, text, text, text, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_admin_set_message_capability_v1(uuid, uuid, text, text, text, text, text, boolean, text) TO service_role;

CREATE OR REPLACE FUNCTION public.ediel_admin_set_actor_identifier_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_actor_id uuid, p_ediel_id text, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE before_rows jsonb; after_rows jsonb; value text := btrim(coalesce(p_ediel_id, ''));
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_actor_id IS NULL
     OR p_environment IS NULL OR p_environment NOT IN ('test', 'production')
     OR value !~ '^[0-9]{5,35}$' OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'ediel_gate_admin_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'ediel_gate_admin_company_missing' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id), '[]') INTO before_rows FROM public.tenant_actor_identifiers t
   WHERE t.company_id = p_company_id AND t.environment = p_environment AND t.identifier_type = 'EdielId' AND (t.valid_to IS NULL OR t.valid_to > clock_timestamp());
  -- Bolagets juridiska Ediel-id är ett: tidigare aktiva id avslutas.
  UPDATE public.tenant_actor_identifiers t SET valid_to = clock_timestamp()
   WHERE t.company_id = p_company_id AND t.environment = p_environment AND t.identifier_type = 'EdielId'
     AND (t.valid_to IS NULL OR t.valid_to > clock_timestamp())
     AND (t.identifier_value <> value OR t.actor_id <> p_actor_id OR t.subaddress IS NOT NULL);
  UPDATE public.tenant_actor_identifiers t SET actor_id = p_actor_id, valid_from = clock_timestamp(), valid_to = NULL
   WHERE t.company_id = p_company_id AND t.environment = p_environment AND t.identifier_type = 'EdielId'
     AND t.identifier_value = value AND t.subaddress IS NULL AND t.valid_to IS NOT NULL AND t.valid_to <= clock_timestamp();
  IF NOT FOUND AND NOT EXISTS (SELECT FROM public.tenant_actor_identifiers t WHERE t.company_id = p_company_id AND t.environment = p_environment
     AND t.identifier_type = 'EdielId' AND t.identifier_value = value AND t.subaddress IS NULL) THEN
    INSERT INTO public.tenant_actor_identifiers (company_id, environment, actor_id, identifier_type, identifier_value, valid_from)
    VALUES (p_company_id, p_environment, p_actor_id, 'EdielId', value, clock_timestamp());
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id), '[]') INTO after_rows FROM public.tenant_actor_identifiers t
   WHERE t.company_id = p_company_id AND t.environment = p_environment AND t.identifier_type = 'EdielId' AND (t.valid_to IS NULL OR t.valid_to > clock_timestamp());
  INSERT INTO public.ediel_gate_admin_audit (company_id, actor_user_id, action, reason, before_state, after_state)
  VALUES (p_company_id, p_actor_user_id, 'actor_identifier.set', btrim(p_reason), before_rows, after_rows);
  RETURN jsonb_build_object('companyId', p_company_id, 'edielId', value, 'actorId', p_actor_id);
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_admin_set_actor_identifier_v1(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_admin_set_actor_identifier_v1(uuid, uuid, text, uuid, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- Bolagets beredskap. Skrivare: hälsocronen. Automationsaktören prövas per bolag.
-- Varje blockerande post anger den åtgärd som stänger den.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ediel_company_gate_readiness (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  capability_fingerprint text NOT NULL CHECK (capability_fingerprint ~ '^[0-9a-f]{64}$'),
  ready boolean NOT NULL,
  checks jsonb NOT NULL CHECK (jsonb_typeof(checks) = 'array'),
  automation_actor_id uuid,
  evaluated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (company_id, environment)
);
ALTER TABLE public.ediel_company_gate_readiness ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_company_gate_readiness FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_company_gate_readiness FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ediel_company_gate_readiness TO authenticated, service_role;
DROP POLICY IF EXISTS ediel_company_gate_readiness_company_read ON public.ediel_company_gate_readiness;
CREATE POLICY ediel_company_gate_readiness_company_read ON public.ediel_company_gate_readiness FOR SELECT TO authenticated
  USING (public.gridex_can_read_company(company_id) AND public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.production.send'));
DROP POLICY IF EXISTS ediel_company_gate_readiness_service_read ON public.ediel_company_gate_readiness;
CREATE POLICY ediel_company_gate_readiness_service_read ON public.ediel_company_gate_readiness FOR SELECT TO service_role USING (true);
-- Restriktivt bolagsskydd för alla kommandon (F-6). Klienter har bara SELECT.
DROP POLICY IF EXISTS ediel_company_gate_readiness_company_guard ON public.ediel_company_gate_readiness;
CREATE POLICY ediel_company_gate_readiness_company_guard ON public.ediel_company_gate_readiness AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id))
  WITH CHECK (public.gridex_can_read_company(company_id));

-- Tenant-klassning (F-6): båda tabellerna är per bolag (company_id NOT NULL).
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('ediel_gate_admin_audit', 'tenant', 'Revisionslogg för adminåtgärder på bolagets Ediel-kapabiliteter och identitet; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261208800000'),
  ('ediel_company_gate_readiness', 'tenant', 'Bolagets Ediel-beredskap per miljö, skriven av hälsocronen; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261208800000')
ON CONFLICT (table_name) DO NOTHING;

CREATE OR REPLACE FUNCTION public.ediel_record_company_gate_readiness_v1(
  p_company_id uuid, p_environment text, p_capability_fingerprint text, p_automation_actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE checks jsonb := '[]'; ok boolean; pilot_required boolean; ready boolean;
BEGIN
  IF p_company_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test', 'production')
     OR p_capability_fingerprint IS NULL OR p_capability_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ediel_company_gate_readiness_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'ediel_company_gate_readiness_company_missing' USING ERRCODE = '22023';
  END IF;
  SELECT EXISTS (SELECT FROM public.platform_release_receipts r WHERE r.environment = CASE WHEN p_environment = 'test' THEN 'staging' ELSE p_environment END
    AND r.status = 'verified' AND r.capability_fingerprint = p_capability_fingerprint) INTO ok;
  checks := checks || jsonb_build_object('id', 'release_receipt', 'ok', ok, 'action', 'ci_release_receipt');
  SELECT coalesce((SELECT s.result = 'passed' FROM gridex_ediel_readiness.capability_self_tests s
    WHERE s.environment = p_environment AND s.capability_fingerprint = p_capability_fingerprint ORDER BY s.recorded_at DESC, s.id LIMIT 1), false) INTO ok;
  checks := checks || jsonb_build_object('id', 'self_test', 'ok', ok, 'action', 'run_capability_self_test');
  -- Automationsaktören ska vara aktiv användare, aktiv medlem i just detta bolag
  -- och ha sändbehörighet där. En medlemskap i ett annat bolag räcker inte.
  ok := p_automation_actor_id IS NOT NULL
    AND EXISTS (SELECT FROM public.user_profiles u WHERE u.id = p_automation_actor_id AND u.user_status = 'active')
    AND EXISTS (SELECT FROM public.company_memberships cm WHERE cm.company_id = p_company_id AND cm.user_id = p_automation_actor_id
      AND cm.status = 'active' AND cm.is_active)
    AND (coalesce(public.gridex_actor_has_company_permission(p_automation_actor_id, p_company_id, 'ediel.send'), false)
      OR coalesce(public.gridex_actor_has_company_permission(p_automation_actor_id, p_company_id, 'communication.send'), false));
  checks := checks || jsonb_build_object('id', 'automation_actor', 'ok', ok, 'action', 'grant_automation_actor_membership');
  SELECT EXISTS (SELECT FROM public.tenant_ediel_profiles t WHERE t.company_id = p_company_id AND t.environment = p_environment
    AND t.is_enabled AND t.valid_from <= now() AND (t.valid_to IS NULL OR t.valid_to > now())) INTO ok;
  checks := checks || jsonb_build_object('id', 'tenant_profile', 'ok', ok, 'action', 'admin_set_actor_identifier');
  IF p_environment = 'production' THEN
    SELECT EXISTS (SELECT FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.environment = 'production'
      AND m.direction = 'outbound' AND m.status = 'sent') INTO pilot_required;
    IF pilot_required THEN
      SELECT EXISTS (SELECT FROM public.ediel_certification_evidence e WHERE e.company_id = p_company_id AND e.environment = 'production'
        AND e.evidence_type = 'LIMITED_PILOT' AND e.status = 'passed' AND (e.valid_until IS NULL OR e.valid_until > now())
        AND e.metadata->>'writer' = 'limited_pilot_v1') INTO ok;
      checks := checks || jsonb_build_object('id', 'limited_pilot', 'ok', ok, 'action', 'record_limited_pilot_evidence');
    END IF;
  END IF;
  ready := NOT EXISTS (SELECT FROM jsonb_array_elements(checks) c WHERE (c->>'ok')::boolean IS NOT TRUE);
  INSERT INTO public.ediel_company_gate_readiness (company_id, environment, capability_fingerprint, ready, checks, automation_actor_id, evaluated_at)
  VALUES (p_company_id, p_environment, p_capability_fingerprint, ready, checks, p_automation_actor_id, clock_timestamp())
  ON CONFLICT (company_id, environment) DO UPDATE SET capability_fingerprint = excluded.capability_fingerprint, ready = excluded.ready,
    checks = excluded.checks, automation_actor_id = excluded.automation_actor_id, evaluated_at = excluded.evaluated_at;
  RETURN jsonb_build_object('companyId', p_company_id, 'environment', p_environment, 'ready', ready, 'checks', checks);
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_record_company_gate_readiness_v1(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_record_company_gate_readiness_v1(uuid, text, text, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- Grindfunktionerna från 20260930145202 binds till förmågefingeravtrycket.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.capture_before_route_dependencies_v1(
 p_company_id uuid,p_message_id uuid,p_legal_actor_id uuid,p_actor_role text,p_family text,p_code text,p_subtype text,
 p_assignment_id uuid,p_release_sha text,p_rulepack_hash text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,extensions SET timezone='UTC' AS $$
DECLARE m public.ediel_messages%rowtype; r public.ediel_route_profiles%rowtype; scope jsonb; deps jsonb; profile_rows jsonb; role_rows jsonb;
 identifier_rows jsonb; capability_rows jsonb; permission_rows jsonb:='[]'; assignment_rows jsonb:='[]'; certificate_rows jsonb;
 schema_parts jsonb; schema_hash text; schema_ready boolean; release_row public.platform_release_receipts%rowtype; source_tokens jsonb; family text; code text; wire_subtype text; derived jsonb; selected_profile public.ediel_message_profiles%rowtype; selected_pack public.ediel_rule_packs%rowtype;
BEGIN
 IF p_company_id IS NULL OR p_message_id IS NULL OR p_legal_actor_id IS NULL OR nullif(p_actor_role,'') IS NULL
  OR p_family IS NULL OR p_family NOT IN ('PRODAT','UTILTS','AI_LIST') OR nullif(p_code,'') IS NULL OR p_code='ERR'
  OR p_release_sha IS NULL OR p_release_sha !~ '^[0-9a-f]{64}$' OR p_rulepack_hash IS NULL OR p_rulepack_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 SELECT * INTO release_row FROM public.platform_release_receipts WHERE environment='production' AND status='verified'
  AND verified_at IS NOT NULL AND nullif(ci_run_id,'') IS NOT NULL AND nullif(deployment_id,'') IS NOT NULL AND capability_fingerprint IS NOT NULL
  ORDER BY verified_at DESC,recorded_at DESC,id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR release_row.capability_fingerprint IS DISTINCT FROM p_release_sha THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 SELECT * INTO m FROM public.ediel_messages WHERE id=p_message_id AND company_id=p_company_id AND environment='production' FOR SHARE;
 IF NOT FOUND OR m.direction<>'outbound' OR m.message_family IS DISTINCT FROM p_family OR m.message_code IS DISTINCT FROM p_code
  OR (p_family<>'AI_LIST' AND m.rule_pack_checksum IS DISTINCT FROM p_rulepack_hash) OR m.raw_payload IS NULL THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 derived:=gridex_ediel_readiness.source_scope(m);
 IF derived->>'actorId' IS DISTINCT FROM p_legal_actor_id::text OR derived->>'actorRole' IS DISTINCT FROM p_actor_role
  OR derived->>'family' IS DISTINCT FROM p_family OR derived->>'code' IS DISTINCT FROM p_code OR derived->>'subtype' IS DISTINCT FROM p_subtype
  OR derived->>'assignmentId' IS DISTINCT FROM p_assignment_id::text THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 wire_subtype:=derived#>>'{canonicalProjection,transactionReasonCode}';
 IF p_family<>'AI_LIST' THEN
  SELECT * INTO selected_profile FROM public.ediel_message_profiles mp WHERE mp.id=m.rule_profile_version_id AND mp.rule_pack_id=m.canonical_rule_pack_id AND mp.message_code=p_code
   AND mp.transaction_subtype=coalesce(p_subtype,'') AND mp.is_enabled AND mp.direction IN ('outbound','both') FOR SHARE;
  IF NOT FOUND OR (p_family='PRODAT' AND selected_profile.profile->>'reasonForTransaction' IS DISTINCT FROM wire_subtype) THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
  SELECT * INTO selected_pack FROM public.ediel_rule_packs rp WHERE rp.id=selected_profile.rule_pack_id AND rp.family=p_family AND rp.market='electricity' AND rp.status='active'
   AND rp.source_hash=p_rulepack_hash AND rp.valid_from<=current_date AND (rp.valid_to IS NULL OR rp.valid_to>=current_date) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'companyId',a.company_id,'environment',a.environment,'market',a.market,'enabled',a.is_enabled,'validFrom',a.valid_from,'validTo',a.valid_to) ORDER BY a.id),'[]') INTO profile_rows FROM public.tenant_ediel_profiles a
  WHERE a.company_id=p_company_id AND a.environment='production' AND a.market='electricity' AND a.is_enabled AND a.valid_from<=now() AND (a.valid_to IS NULL OR a.valid_to>now());
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') INTO identifier_rows FROM public.tenant_actor_identifiers a
  WHERE a.company_id=p_company_id AND a.environment='production' AND a.actor_id=p_legal_actor_id AND a.identifier_type='EdielId' AND a.valid_from<=now() AND (a.valid_to IS NULL OR a.valid_to>now());
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') INTO role_rows FROM public.tenant_actor_roles a
  WHERE a.company_id=p_company_id AND a.environment='production' AND a.actor_id=p_legal_actor_id AND a.role_code=p_actor_role AND a.valid_from<=now() AND (a.valid_to IS NULL OR a.valid_to>now());
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') INTO capability_rows FROM public.tenant_message_capabilities a
  WHERE a.company_id=p_company_id AND a.environment='production' AND a.message_family=p_family AND a.message_code=p_code AND a.transaction_subtype IN ('*',coalesce(p_subtype,''))
   AND a.direction IN ('outbound','both') AND a.is_enabled AND a.valid_from<=now() AND (a.valid_to IS NULL OR a.valid_to>now());
 IF p_family='AI_LIST' AND NOT EXISTS(SELECT FROM jsonb_array_elements(identifier_rows) x WHERE x->>'identifier_value'=split_part(m.raw_payload,';',4)) THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 IF jsonb_array_length(profile_rows)=0 OR jsonb_array_length(identifier_rows)=0 OR jsonb_array_length(role_rows)=0 OR jsonb_array_length(capability_rows)=0 THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 SELECT * INTO r FROM public.ediel_route_profiles WHERE company_id=p_company_id AND id=m.route_profile_id AND environment='production' FOR SHARE;
 IF NOT FOUND OR NOT coalesce(r.is_enabled,false) OR r.is_active=false OR r.communication_route_id IS DISTINCT FROM m.communication_route_id THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id)
   AND ((c.certificate_valid_from IS NOT NULL AND c.certificate_valid_from>now()) OR (c.certificate_valid_to IS NOT NULL AND c.certificate_valid_to<=now()))) THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'fingerprint',c.certificate_fingerprint,'validFrom',c.certificate_valid_from,'validTo',c.certificate_valid_to,'status',c.status,'encryptionStatus',c.encryption_status) ORDER BY c.id),'[]') INTO certificate_rows
  FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id);
 IF p_actor_role IN ('energy_service_company','esco','service_provider') THEN
  IF p_assignment_id IS NULL OR public.ediel_service_assignment_assessment_v1(p_company_id,p_assignment_id)->>'status' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
  SELECT jsonb_build_array(to_jsonb(a)) INTO assignment_rows FROM public.ediel_service_assignments a
   WHERE a.id=p_assignment_id AND a.company_id=p_company_id AND a.environment='production' AND a.provider_actor_id=p_legal_actor_id AND a.customer_id=m.customer_id;
  IF assignment_rows IS NULL THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('permission',to_jsonb(p),'link',to_jsonb(l),'grants',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.ediel_data_access_grants g WHERE g.company_id=p_company_id AND g.permission_link_id=l.id),'[]')) ORDER BY l.id),'[]') INTO permission_rows
   FROM public.ediel_assignment_permission_links l JOIN public.metering_permissions p ON p.id=l.permission_id AND p.company_id=l.company_id WHERE l.company_id=p_company_id AND l.assignment_id=p_assignment_id;
 ELSE
  IF p_assignment_id IS NOT NULL THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 END IF;
 -- Live schema identity for this capability's own dependency relations/functions.
 -- Unrelated UI/schema additions do not invalidate a different dependency graph.
 SELECT coalesce(is_ready,false) INTO schema_ready FROM public.platform_runtime_readiness WHERE id=true;
 IF NOT coalesce(schema_ready,false) THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 SELECT jsonb_build_object('columns',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull) ORDER BY n.nspname,c.relname,a.attnum)
  FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname=ANY(ARRAY['ediel_messages','ediel_route_profiles','ediel_certificates','tenant_ediel_profiles','tenant_actor_identifiers','tenant_actor_roles','tenant_message_capabilities',CASE WHEN p_actor_role IN ('energy_service_company','esco','service_provider') THEN 'ediel_service_assignments' END,CASE WHEN p_actor_role IN ('energy_service_company','esco','service_provider') THEN 'metering_permissions' END,CASE WHEN p_actor_role IN ('energy_service_company','esco','service_provider') THEN 'ediel_data_access_grants' END]) AND a.attnum>0 AND NOT a.attisdropped),
  'functions',(SELECT jsonb_agg(jsonb_build_array(n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),p.prosecdef,p.proconfig,pg_get_functiondef(p.oid)) ORDER BY n.nspname,p.proname,p.oid)
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='gridex_ediel_readiness' AND p.proname IN ('capture','source_scope'))) INTO schema_parts;
 schema_hash:=encode(digest(convert_to(schema_parts::text,'UTF8'),'sha256'),'hex');
 scope:=jsonb_build_object('companyId',p_company_id,'actorId',p_legal_actor_id,'actorRole',p_actor_role,'market','electricity','environment','production','family',p_family,'code',p_code,'subtype',p_subtype,'assignmentId',p_assignment_id);
 deps:=jsonb_build_object('capabilityFingerprint',encode(digest(convert_to(p_release_sha||':'||p_rulepack_hash,'UTF8'),'sha256'),'hex'),'deploymentCapabilityFingerprint',p_release_sha,'capabilityComponents',release_row.capability_components,'schemaFingerprint',schema_hash,'rulepackHash',p_rulepack_hash,'wireTransactionReason',wire_subtype,'technicalFormatVersion',CASE WHEN p_family='AI_LIST' THEN 'Ver20140401' ELSE NULL END,'rulepackId',m.canonical_rule_pack_id,'ruleProfileVersionId',m.rule_profile_version_id,
   'canonicalProjection',derived->'canonicalProjection','canonicalProjectionHash',derived->'canonicalProjectionHash','transportRelation',derived->'transportRelation','transportEdielId',derived->'transportEdielId','transportIdentifiers',derived->'transportIdentifiers',
   'normativeProjection',CASE WHEN p_family='AI_LIST' THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('packId',selected_pack.id,'sourceHash',selected_pack.source_hash,'status',selected_pack.status,'guideVersion',selected_pack.guide_version,'guideRevision',selected_pack.guide_revision,'validFrom',selected_pack.valid_from,'validTo',selected_pack.valid_to,'profileId',selected_profile.id,'profileKey',selected_profile.profile_key,'subtype',selected_profile.transaction_subtype,'profile',selected_profile.profile)) END,
  'tenantRuleProfileVersion',coalesce((SELECT jsonb_build_object('id',rv.id,'version',rv.version,'status',rv.status,'checksum',rv.checksum,'sourceRevision',rv.source_revision)
    FROM public.ediel_rule_profile_versions rv WHERE rv.company_id=p_company_id AND rv.id=m.rule_profile_version_id), '{}'::jsonb),
  'profile',profile_rows,'legalIdentifiers' ,identifier_rows,'actorRole',role_rows,'capability',capability_rows,
  'route',jsonb_build_object('id',r.id,'communicationRouteId',r.communication_route_id,'routeVersion',to_jsonb(r)->'route_version','senderEdielId',r.sender_ediel_id,'receiverEdielId',r.receiver_ediel_id,'senderSubaddress',coalesce(r.sender_sub_address,r.sender_subaddress),'receiverSubaddress',coalesce(r.receiver_sub_address,r.receiver_subaddress),'mailboxId',r.mailbox_id,'transportProfileId',r.transport_profile_id,'certificateId',r.certificate_id,'receiverCertificateId',r.receiver_certificate_id,'enabled',r.is_enabled,'active',r.is_active),
  'certificates',certificate_rows,'assignments',assignment_rows,'permissions',permission_rows);
 RETURN jsonb_build_object('authorityVersion',1,'scope',scope,'dependencies',deps,'dependencyHash',encode(digest(convert_to(jsonb_build_object('scope',scope,'dependencies',deps)::text,'UTF8'),'sha256'),'hex'));
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.capture_before_route_dependencies_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Sändgrinden läser det senast kvitterade fingeravtrycket, inte release-SHA.
-- Föreskrivna kvittenser (CONTRL/APERAK/UTILTS-ERR) spärras aldrig.
CREATE OR REPLACE FUNCTION public.ediel_require_scoped_capability_for_message_v1(p_company_id uuid,p_message_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,gridex_ediel_readiness AS $$
DECLARE m public.ediel_messages%rowtype; proof gridex_ediel_readiness.evidence%rowtype; release_sha text; current_evidence jsonb; derived jsonb;
BEGIN
 IF p_company_id IS NULL OR p_message_id IS NULL THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 SELECT * INTO m FROM public.ediel_messages WHERE id=p_message_id AND company_id=p_company_id FOR SHARE;
 IF NOT FOUND OR m.direction<>'outbound' THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 IF m.environment<>'production' OR m.message_family IN ('CONTRL','APERAK','UTILTS_ERR') OR (m.message_family='UTILTS' AND m.message_code='ERR') THEN RETURN; END IF;
 IF m.message_family NOT IN ('PRODAT','UTILTS','AI_LIST') THEN RETURN; END IF;
 derived:=gridex_ediel_readiness.source_scope(m);
 SELECT r.capability_fingerprint INTO release_sha FROM public.platform_release_receipts r WHERE r.environment='production' AND r.status='verified' AND r.verified_at IS NOT NULL AND r.capability_fingerprint IS NOT NULL ORDER BY r.verified_at DESC,r.recorded_at DESC,r.id LIMIT 1 FOR SHARE;
 FOR proof IN SELECT e.* FROM gridex_ediel_readiness.evidence e WHERE e.company_id=p_company_id AND e.scope->>'actorId'=derived->>'actorId'
  AND e.scope->>'actorRole'=derived->>'actorRole' AND e.scope->>'family'=derived->>'family' AND e.scope->>'code'=derived->>'code'
  AND e.scope->>'subtype' IS NOT DISTINCT FROM derived->>'subtype' AND e.scope->>'assignmentId' IS NOT DISTINCT FROM derived->>'assignmentId'
  AND e.expires_at>clock_timestamp() ORDER BY e.verified_at DESC,e.id LOOP
  BEGIN
   current_evidence:=public.ediel_scoped_capability_readiness_v1(p_company_id,m.id,(derived->>'actorId')::uuid,derived->>'actorRole',derived->>'family',derived->>'code',derived->>'subtype',(derived->>'assignmentId')::uuid,release_sha,CASE WHEN m.message_family='AI_LIST' THEN proof.dependencies->>'rulepackHash' ELSE m.rule_pack_checksum END);
   IF current_evidence->'ready'='true'::jsonb THEN RETURN; END IF;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN CONTINUE;
  END;
 END LOOP;
 RAISE EXCEPTION 'ediel_scoped_capability_evidence_required';
END $$;
REVOKE ALL ON FUNCTION public.ediel_require_scoped_capability_for_message_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_require_scoped_capability_for_message_v1(uuid,uuid) TO service_role;

-- Certifieringstester binds till fingeravtrycket i stället för kandidat-SHA.
CREATE OR REPLACE FUNCTION public.ediel_record_scoped_capability_evidence_v1(
 p_company_id uuid,p_message_id uuid,p_legal_actor_id uuid,p_actor_role text,p_family text,p_code text,p_subtype text,p_assignment_id uuid,p_release_sha text,p_rulepack_hash text,
 p_expected_dependency_hash text,p_certification_evidence_ids uuid[],p_expires_at timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,gridex_ediel_readiness AS $$
DECLARE current_evidence jsonb; records jsonb; required text[]:=ARRAY['TGT','AGT','SHADOW_PRODUCTION','LIVE_TENANT_INTEGRITY','RESTORE_REPLAY']; proof_id uuid;
BEGIN
 current_evidence:=gridex_ediel_readiness.capture(p_company_id,p_message_id,p_legal_actor_id,p_actor_role,p_family,p_code,p_subtype,p_assignment_id,p_release_sha,p_rulepack_hash);
 IF p_expected_dependency_hash IS DISTINCT FROM current_evidence->>'dependencyHash' OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp() OR cardinality(p_certification_evidence_ids) IS NULL THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 IF EXISTS(SELECT FROM public.ediel_messages WHERE company_id=p_company_id AND environment='production' AND direction='outbound' AND message_family=p_family AND message_code=p_code AND status='sent') THEN required:=required||'LIMITED_PILOT'::text; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]') INTO records FROM public.ediel_certification_evidence e
  WHERE e.id=ANY(p_certification_evidence_ids) AND e.company_id=p_company_id AND e.environment='production' AND e.status='passed'
   AND e.external_reference IS NOT NULL AND e.evidence_document_reference IS NOT NULL AND e.approved_by IS NOT NULL AND e.approved_at IS NOT NULL
   AND e.tested_at IS NOT NULL AND e.tested_at<=clock_timestamp() AND (e.valid_until IS NULL OR e.valid_until>=p_expires_at)
   AND e.metadata->'edielScopedReadiness'->'scope'=current_evidence->'scope'
   AND e.metadata->'edielScopedReadiness'->>'dependencyHash'=p_expected_dependency_hash
   AND jsonb_typeof(e.metadata#>'{edielScopedReadiness,tests}')='array'
   AND jsonb_array_length(e.metadata#>'{edielScopedReadiness,tests}')>0
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(e.metadata#>'{edielScopedReadiness,tests}') t WHERE jsonb_typeof(t)<>'object'
     OR nullif(t->>'testId','') IS NULL OR nullif(t->>'sourceRevision','') IS NULL OR nullif(t->>'evidenceReference','') IS NULL
     OR t->>'capabilityFingerprint' IS DISTINCT FROM p_release_sha OR t->>'result' IS DISTINCT FROM 'passed' OR coalesce(t->>'payloadSha256','') !~ '^[0-9a-f]{64}$');
 IF jsonb_array_length(records)<>cardinality(p_certification_evidence_ids) OR EXISTS(SELECT FROM unnest(required) k WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(records) e WHERE e->>'evidence_type'=k)) THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 INSERT INTO gridex_ediel_readiness.evidence(company_id,scope,dependency_hash,dependencies,certification_records,expires_at)
 VALUES(p_company_id,current_evidence->'scope',p_expected_dependency_hash,current_evidence->'dependencies',records,p_expires_at)
 ON CONFLICT(company_id,scope,dependency_hash,expires_at) DO NOTHING RETURNING id INTO proof_id;
 IF proof_id IS NULL THEN SELECT id INTO proof_id FROM gridex_ediel_readiness.evidence WHERE company_id=p_company_id AND scope=current_evidence->'scope' AND dependency_hash=p_expected_dependency_hash AND expires_at=p_expires_at; END IF;
 RETURN proof_id;
END $$;
REVOKE ALL ON FUNCTION public.ediel_record_scoped_capability_evidence_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,uuid[],timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_record_scoped_capability_evidence_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,uuid[],timestamptz) TO service_role;
COMMIT;
