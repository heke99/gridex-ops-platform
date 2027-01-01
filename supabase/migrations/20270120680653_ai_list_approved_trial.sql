-- Ingen start eller sändning. Bara verkliga, redan godkända prov får bindas till en anläggningslista.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE gridex_ediel_readiness.ai_list_trials (
  evidence_id uuid PRIMARY KEY REFERENCES gridex_ediel_readiness.evidence(id),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  actor_user_id uuid NOT NULL,
  tested_on date NOT NULL,
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 200),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_ediel_readiness.ai_list_trials ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_readiness.ai_list_trials FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_readiness.ai_list_trials FROM PUBLIC,anon,authenticated,service_role;

-- Bara ett registrerat prov i samma bolag kan ge klartecken. Samtliga gamla spärrar,
-- inklusive återkallade intyg, aktuell förmåga och giltighetstid, är kvar.
DO $change$
DECLARE
  target regprocedure := 'public.ediel_scoped_capability_readiness_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text)'::regprocedure;
  body text;
  original constant text := 'IF FOUND AND NOT EXISTS(SELECT FROM jsonb_array_elements(proof.certification_records)';
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> 'f418383e3d8963254b6ab0bf99beae686cbb82e4085989f7ab4730a5b5916f97'
      OR array_length(string_to_array(body,original),1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'ai_list_readiness_changed';
  END IF;
  EXECUTE replace(pg_get_functiondef(target),original,
    $patch$IF FOUND AND (p_family<>'AI_LIST' OR EXISTS (
      SELECT FROM gridex_ediel_readiness.ai_list_trials t WHERE t.company_id=p_company_id AND t.evidence_id=proof.id
    )) AND NOT EXISTS(SELECT FROM jsonb_array_elements(proof.certification_records)$patch$);
END
$change$;

CREATE FUNCTION public.ediel_register_ai_list_trial_v1(
  p_company_id uuid, p_actor_user_id uuid, p_message_id uuid, p_legal_actor_id uuid,
  p_release_sha text, p_rulepack_hash text, p_expected_dependency_hash text,
  p_tested_on date, p_reference text, p_valid_through date
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET timezone TO 'UTC'
AS $fn$
DECLARE
  receipt uuid;
  certificates uuid[];
  scope_snapshot jsonb;
  expires timestamptz := (p_valid_through + 1)::timestamp AT TIME ZONE 'Europe/Stockholm';
  current_proof jsonb;
  ref text := btrim(p_reference);
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role'
    OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'ai_list_superadmin_required' USING ERRCODE='42501';
  END IF;
  IF (length(ref) BETWEEN 1 AND 200 AND ref !~ '[[:cntrl:]]'
      AND isfinite(p_tested_on) AND p_tested_on <= (clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date
      AND isfinite(expires) AND expires>clock_timestamp()) IS NOT TRUE THEN
    RAISE EXCEPTION 'ai_list_real_trial_required';
  END IF;
  scope_snapshot:=gridex_ediel_readiness.capture(p_company_id,p_message_id,p_legal_actor_id,'electricity_supplier',
    'AI_LIST','AI',NULL,NULL,p_release_sha,p_rulepack_hash);
  IF p_expected_dependency_hash IS DISTINCT FROM scope_snapshot->>'dependencyHash' THEN
    RAISE EXCEPTION 'ai_list_scope_changed';
  END IF;
  -- Datum och extern referens avser det godkända aktörsprovet. De fyra övriga
  -- intygen måste styrka samma bolag, version och ändamål i drift.
  SELECT array_agg(chosen.id ORDER BY chosen.id) INTO certificates FROM (
    SELECT DISTINCT ON (e.evidence_type) e.id FROM public.ediel_certification_evidence e
    WHERE e.company_id=p_company_id AND e.environment='production' AND e.status='passed'
      AND e.evidence_type IN ('TGT','AGT','SHADOW_PRODUCTION','LIVE_TENANT_INTEGRITY','RESTORE_REPLAY')
      AND (e.evidence_type<>'AGT' OR (e.external_reference=ref
        AND (e.tested_at AT TIME ZONE 'Europe/Stockholm')::date=p_tested_on))
      AND nullif(btrim(e.external_reference),'') IS NOT NULL AND nullif(btrim(e.evidence_document_reference),'') IS NOT NULL
      AND e.approved_by IS NOT NULL AND e.approved_at BETWEEN e.tested_at AND clock_timestamp()
      AND (e.valid_until IS NULL OR e.valid_until>=expires)
      AND e.metadata#>'{edielScopedReadiness,scope}'=scope_snapshot->'scope'
      AND e.metadata#>>'{edielScopedReadiness,dependencyHash}'=p_expected_dependency_hash
    ORDER BY e.evidence_type,e.approved_at DESC,e.id
  ) chosen;
  IF cardinality(certificates) IS DISTINCT FROM 5 THEN RAISE EXCEPTION 'ai_list_evidence_missing'; END IF;
  receipt:=public.ediel_record_scoped_capability_evidence_v1(p_company_id,p_message_id,p_legal_actor_id,
    'electricity_supplier','AI_LIST','AI',NULL,NULL,p_release_sha,p_rulepack_hash,p_expected_dependency_hash,certificates,expires);
  IF NOT EXISTS (SELECT FROM gridex_ediel_readiness.evidence e WHERE e.id=receipt AND e.company_id=p_company_id
    AND (SELECT array_agg((record->>'id')::uuid ORDER BY (record->>'id')::uuid)
      FROM jsonb_array_elements(e.certification_records) record)=certificates) THEN
    RAISE EXCEPTION 'ai_list_evidence_mismatch';
  END IF;
  INSERT INTO gridex_ediel_readiness.ai_list_trials(evidence_id,company_id,actor_user_id,tested_on,reference)
    VALUES(receipt,p_company_id,p_actor_user_id,p_tested_on,ref) ON CONFLICT(evidence_id) DO NOTHING;
  current_proof:=public.ediel_scoped_capability_readiness_v1(p_company_id,p_message_id,p_legal_actor_id,
    'electricity_supplier','AI_LIST','AI',NULL,NULL,p_release_sha,p_rulepack_hash);
  IF current_proof->>'evidenceId' IS DISTINCT FROM receipt::text OR current_proof->>'ready' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'ai_list_evidence_unconfirmed';
  END IF;
  RETURN receipt;
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_register_ai_list_trial_v1(uuid,uuid,uuid,uuid,text,text,text,date,text,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_register_ai_list_trial_v1(uuid,uuid,uuid,uuid,text,text,text,date,text,date) TO service_role;
COMMIT;
