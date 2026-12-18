-- T 24.A rev 7 §§4.2.1, 5.2.4 and U 25.A-5 F311, F509.
-- Keep shared request ranges unchanged until durable E66 writers
-- can enforce the same role and legal parties at commit time.
BEGIN;
SET LOCAL lock_timeout='3s';

-- Only the standard SVK/260 parties for the existing point contract.
-- Do not infer the legal parties from the interchange sender or receiver.
CREATE FUNCTION gridex_utilts_binding.e73_reply_parties_v1(raw text, environment text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $parties$
DECLARE
  tokens jsonb := gridex_utilts_binding.wire_tokens_v1(raw);
  parties jsonb;
  app text;
  sender text;
  receiver text;
  first_ide integer;
  bgm integer;
BEGIN
  SELECT min((t->>'index')::integer) INTO first_ide FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='IDE';
  SELECT min((t->>'index')::integer) INTO bgm FROM jsonb_array_elements(tokens) t
    WHERE t->>'tag'='BGM' HAVING count(*)=1;
  app := tokens#>>'{0,elements,7,0}';
  IF first_ide IS NULL OR bgm IS NULL OR bgm<2 OR bgm>=first_ide
    OR tokens#>>'{1,tag}' IS DISTINCT FROM 'UNH'
    OR (tokens->bgm)#>>'{elements,1,0}' IS DISTINCT FROM 'E73'
    OR environment NOT IN ('test','production')
    OR jsonb_array_length(tokens#>'{0,elements}')>12
    OR coalesce(tokens#>'{0,elements,11}', '[""]'::jsonb) IS DISTINCT FROM
      (CASE WHEN environment='test' THEN '["1"]'::jsonb ELSE '[""]'::jsonb END)
    OR tokens#>>'{0,tag}' IS DISTINCT FROM 'UNB'
    OR tokens#>'{0,elements,7}' IS DISTINCT FROM jsonb_build_array(app)
    OR app IS NULL OR app NOT IN ('23-DDQ-E66-S','23-DDQ-E66-T','23-DGI-E66-S','23-DGI-E66-T')
  THEN RETURN NULL; END IF;
  SELECT jsonb_agg(t->'elements' ORDER BY (t->>'index')::integer) INTO parties
    FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='NAD';
  sender := parties#>>'{0,2,0}';
  receiver := parties#>>'{1,2,0}';
  IF coalesce(sender,'') !~ '^[0-9]{5}$' OR coalesce(receiver,'') !~ '^[0-9]{5}$'
     OR parties IS DISTINCT FROM jsonb_build_array(
       jsonb_build_array(ARRAY['NAD'],ARRAY['MS'],ARRAY[sender,'SVK','260']),
       jsonb_build_array(ARRAY['NAD'],ARRAY['MR'],ARRAY[receiver,'SVK','260']),
       jsonb_build_array(ARRAY['NAD'],ARRAY[split_part(app,'-',2)]))
     OR EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='NAD' AND (t->>'index')::integer NOT BETWEEN bgm+1 AND first_ide-1)
  THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('legalSender',sender,'legalReceiver',receiver,
    'applicationReference',app,'role',split_part(app,'-',2));
END
$parties$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.e73_reply_parties_v1(text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.gridex_read_sent_e73_period_v1(
  p_company_id uuid,
  p_request_id uuid,
  p_environment text,
  p_actor_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path TO pg_catalog
SET TimeZone TO 'UTC'
AS $period$
DECLARE
  sent_range tstzrange;
  ids uuid[];
  sent public.ediel_messages%ROWTYPE;
  binding jsonb;
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role'
    OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write') IS DISTINCT FROM true
  THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ediel_sent_e73_period_forbidden';
  END IF;
  IF p_request_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test', 'production') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'ediel_sent_e73_period_invalid_scope';
  END IF;
  -- Do not filter by expected role or reference before counting candidates.
  ids := gridex_utilts_binding.e73_request_candidate_ids_v1(p_company_id,p_request_id,p_environment);
  IF cardinality(ids) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
  SELECT * INTO sent FROM public.ediel_messages m
    WHERE (m.company_id,m.environment,m.grid_owner_data_request_id,m.id)
          =(p_company_id,p_environment,p_request_id,ids[1])
      AND m.direction='outbound' AND m.message_code='E73' AND m.message_family='UTILTS'
      AND m.message_standard='edifact' AND m.status IN ('sent','acknowledged')
      AND m.message_sent_at IS NOT NULL FOR SHARE;
  IF NOT FOUND OR sent.raw_payload IS NULL OR sent.immutable_payload_hash IS DISTINCT FROM
    encode(sha256(convert_to(sent.raw_payload,'UTF8')),'hex') THEN RETURN NULL; END IF;

  -- Reuse the owner, current acceptance, point and period checks on that locked original.
  sent_range := gridex_utilts_binding.e73_sent_request_range_v1(p_company_id, p_request_id, p_environment);
  IF sent_range IS NULL OR ids IS DISTINCT FROM
     gridex_utilts_binding.e73_request_candidate_ids_v1(p_company_id,p_request_id,p_environment)
  THEN RETURN NULL; END IF;
  binding := gridex_utilts_binding.e73_reply_parties_v1(sent.raw_payload,p_environment);
  IF binding IS NULL THEN RETURN NULL; END IF;

  RETURN jsonb_build_object('requestedFrom',lower(sent_range),'requestedUntil',upper(sent_range),
    'replyBinding',binding || jsonb_build_object(
      'companyId',p_company_id,'environment',p_environment,'requestId',p_request_id,
      'sourceId',sent.id,'sourceHash',sent.immutable_payload_hash));
END
$period$;

REVOKE ALL ON FUNCTION public.gridex_read_sent_e73_period_v1(uuid, uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_read_sent_e73_period_v1(uuid, uuid, text, uuid)
  TO service_role;

COMMIT;
