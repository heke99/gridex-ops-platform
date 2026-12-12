-- Releasekvittot: migreringshuvudet jämförs mot filnamnsprefixet.
-- Management API registrerar appliceringstiden som version och filnamnet som
-- name, så max(version) kan aldrig bli byggets högsta filprefix. Kvittot godtas
-- när max(left(name,14)) bland namn som börjar med 14 siffror och understreck,
-- eller max(version) som reserv, är lika med migrationHead. Ingen annan logik,
-- signatur, ACL, SECURITY DEFINER eller search_path ändras.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pin$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.ediel_record_capability_release_receipt_v1(text,text,text,text,text,jsonb)'::regprocedure)
  IS DISTINCT FROM '25b24fb876bb92a90e97d78981c2b52a229a6b644e6f3ab91f01c34ecb1f75fc'
 THEN RAISE EXCEPTION 'ediel_release_receipt_head_prerequisite_changed' USING ERRCODE='55000'; END IF;
END $pin$;

CREATE OR REPLACE FUNCTION public.ediel_record_capability_release_receipt_v1(
  p_release_sha text, p_ci_run_id text, p_deployment_id text, p_environment text,
  p_capability_fingerprint text, p_components jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE applied_head text; applied_version text; receipt_id uuid;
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
    -- Management API sätter version till appliceringstiden; filnamnets prefix är huvudet.
    EXECUTE 'SELECT max(left(name, 14)) FILTER (WHERE name ~ ''^[0-9]{14}_''), max(version) FROM supabase_migrations.schema_migrations'
      INTO applied_head, applied_version;
    IF applied_head IS DISTINCT FROM p_components->>'migrationHead'
       AND applied_version IS DISTINCT FROM p_components->>'migrationHead' THEN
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

DO $post$ DECLARE p pg_proc%rowtype; BEGIN
 SELECT * INTO p FROM pg_proc WHERE oid='public.ediel_record_capability_release_receipt_v1(text,text,text,text,text,jsonb)'::regprocedure;
 IF NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
    OR has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
    OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
    OR pg_get_userbyid(p.proowner) IS DISTINCT FROM current_user THEN
  RAISE EXCEPTION 'ediel_release_receipt_head_postcondition_failed' USING ERRCODE='55000';
 END IF;
END $post$;

COMMIT;
