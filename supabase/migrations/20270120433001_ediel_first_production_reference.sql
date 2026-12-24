-- PM.13, NY.24, NY.62. Freeze only the answer to 319 at the original's
-- first qualified assessment. This is not a validation receipt or authority
-- to reply. Store line positions and known/unknown only, never point numbers.
BEGIN;
SET LOCAL check_function_bodies = on;

CREATE TABLE gridex_received_sources.production_reference_decisions (
  company_id uuid NOT NULL,
  source_message_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('test','production')),
  payload_hash text NOT NULL,
  lines jsonb NOT NULL CHECK (jsonb_array_length(lines) > 0),
  PRIMARY KEY (company_id, source_message_id),
  FOREIGN KEY (company_id, source_message_id) REFERENCES public.ediel_messages(company_id,id) ON DELETE CASCADE
);
ALTER TABLE gridex_received_sources.production_reference_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_received_sources.production_reference_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_received_sources.production_reference_decisions FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ediel_first_production_reference_v1(
  p_company_id uuid, p_message_id uuid, p_environment text, p_payload_hash text, p_commit boolean
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  saved jsonb;
  matched jsonb;
  first_result gridex_received_sources.production_reference_decisions%ROWTYPE;
BEGIN
  -- Same row and order as the PRODAT assessment writer. Check again in a
  -- separate statement after any wait, including assessments made before
  -- this migration and replies which have no provable application decision.
  IF p_commit IS TRUE THEN
    PERFORM FROM public.ediel_messages m
    WHERE m.company_id=p_company_id AND m.id=p_message_id AND m.environment=p_environment
      AND m.direction='inbound' AND m.message_standard='edifact' AND m.message_family='PRODAT' AND m.message_code='Z04'
      AND encode(sha256(convert_to(m.raw_payload,'UTF8')), 'hex')=p_payload_hash
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'production_reference_source_not_owned' USING ERRCODE='42501'; END IF;
  END IF;
  saved := public.ediel_read_production_reference_decision_v1(p_company_id,p_message_id,p_environment);
  IF saved->>'payloadHash' IS DISTINCT FROM p_payload_hash THEN
    RAISE EXCEPTION 'production_reference_source_not_owned' USING ERRCODE='42501';
  END IF;
  IF saved->'decision' <> 'null'::jsonb OR (saved->>'answered')::boolean THEN RETURN saved; END IF;
  SELECT d.* INTO first_result FROM gridex_received_sources.production_reference_decisions d
  WHERE d.company_id=p_company_id AND d.source_message_id=p_message_id;
  IF NOT FOUND THEN
    -- The database checks reception, source hash and legal recipient.
    -- No caller can supply a result.
    matched := public.ediel_match_production_reference_v1(p_company_id,p_message_id);
    IF matched->>'payloadHash' IS DISTINCT FROM p_payload_hash OR matched->>'environment' IS DISTINCT FROM p_environment
      OR coalesce(jsonb_array_length(matched->'lines'),0)=0 THEN
      RAISE EXCEPTION 'production_reference_unavailable';
    END IF;
    IF p_commit IS NOT TRUE THEN
      RETURN jsonb_set(saved, '{decision}', jsonb_build_object('payloadHash',p_payload_hash,'lines',matched->'lines'));
    END IF;
    INSERT INTO gridex_received_sources.production_reference_decisions(company_id,source_message_id,environment,payload_hash,lines)
      VALUES (p_company_id,p_message_id,p_environment,p_payload_hash,matched->'lines')
      RETURNING * INTO first_result;
  END IF;
  IF first_result.environment <> p_environment OR first_result.payload_hash <> p_payload_hash THEN
    RAISE EXCEPTION 'production_reference_source_not_owned' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_set(saved, '{decision}', jsonb_build_object('payloadHash',first_result.payload_hash,'lines',first_result.lines));
END $$;
REVOKE ALL ON FUNCTION public.ediel_first_production_reference_v1(uuid,uuid,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_first_production_reference_v1(uuid,uuid,text,text,boolean) TO service_role;
COMMIT;
