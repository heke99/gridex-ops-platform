-- r4456: 25.17. Mottagna meddelanden som väntar på svar.
-- En körning tar dem som hinner behandlas. Resten väntar här och tas i nästa körning, inte efter en växande väntetid.
BEGIN;
CREATE SCHEMA gridex_inbound_answers;
REVOKE ALL ON SCHEMA gridex_inbound_answers FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE gridex_inbound_answers.waiting (
  ediel_message_id uuid PRIMARY KEY REFERENCES public.ediel_messages(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test','production')),
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claimed_until timestamptz,
  claim_token uuid,
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX waiting_environment_queued_idx ON gridex_inbound_answers.waiting(environment,queued_at);
ALTER TABLE gridex_inbound_answers.waiting ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_inbound_answers.waiting FROM PUBLIC,anon,authenticated,service_role;

-- Lägger till nya meddelanden och tar de som ska behandlas nu. Bolagen turas om, äldst först inom bolaget.
-- En annan körnings meddelanden tas först när dess tid har gått ut (längre än en körning får pågå).
CREATE FUNCTION public.gridex_claim_inbound_answers_v1(p_environment text,p_sources uuid[],p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE token uuid:=gen_random_uuid(); picked uuid[];
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' AND current_user<>'service_role' AND session_user<>'service_role'
  THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_sources IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000
  THEN RAISE EXCEPTION 'inbound_answers_scope_required' USING ERRCODE='22023'; END IF;
  INSERT INTO gridex_inbound_answers.waiting(ediel_message_id,environment)
    SELECT m.id,m.environment FROM public.ediel_messages m
    WHERE m.id=ANY(p_sources) AND m.environment=p_environment AND m.direction='inbound'
    ORDER BY m.id ON CONFLICT DO NOTHING;
  -- Ett meddelande som har avbrutit fem körningar lämnas till brevlådans ordinarie omtag.
  DELETE FROM gridex_inbound_answers.waiting w WHERE w.environment=p_environment AND w.attempts>=5
    AND (w.claimed_until IS NULL OR w.claimed_until<=clock_timestamp());
  WITH ranked AS (
    SELECT w.ediel_message_id AS id,row_number() OVER (PARTITION BY m.company_id ORDER BY w.queued_at,w.ediel_message_id) AS turn,w.queued_at
    FROM gridex_inbound_answers.waiting w JOIN public.ediel_messages m ON m.id=w.ediel_message_id
    WHERE w.environment=p_environment AND (w.claimed_until IS NULL OR w.claimed_until<=clock_timestamp())
  ), chosen AS (
    SELECT w.ediel_message_id AS id,r.turn,r.queued_at FROM ranked r JOIN gridex_inbound_answers.waiting w ON w.ediel_message_id=r.id
    WHERE w.claimed_until IS NULL OR w.claimed_until<=clock_timestamp()
    ORDER BY r.turn,r.queued_at,r.id LIMIT p_limit FOR UPDATE OF w SKIP LOCKED
  ), taken AS (
    UPDATE gridex_inbound_answers.waiting w SET claimed_until=clock_timestamp()+interval '6 minutes',claim_token=token,attempts=w.attempts+1
    FROM chosen c WHERE w.ediel_message_id=c.id RETURNING c.id,c.turn,c.queued_at
  ) SELECT coalesce(array_agg(t.id ORDER BY t.turn,t.queued_at,t.id),'{}') INTO picked FROM taken t;
  RETURN jsonb_build_object('token',token,'sources',to_jsonb(picked));
END $$;

-- Behandlade meddelanden lämnar kön. De som tiden inte räckte till väntar kvar, och det räknas inte som ett försök.
CREATE FUNCTION public.gridex_finish_inbound_answers_v1(p_token uuid,p_done uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE kept integer;
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' AND current_user<>'service_role' AND session_user<>'service_role'
  THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF p_token IS NULL OR p_done IS NULL THEN RAISE EXCEPTION 'inbound_answers_scope_required' USING ERRCODE='22023'; END IF;
  DELETE FROM gridex_inbound_answers.waiting w WHERE w.claim_token=p_token AND w.ediel_message_id=ANY(p_done);
  UPDATE gridex_inbound_answers.waiting w SET claimed_until=NULL,claim_token=NULL,attempts=greatest(0,w.attempts-1) WHERE w.claim_token=p_token;
  GET DIAGNOSTICS kept=ROW_COUNT;
  RETURN kept;
END $$;
REVOKE ALL ON FUNCTION public.gridex_claim_inbound_answers_v1(text,uuid[],integer),public.gridex_finish_inbound_answers_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_claim_inbound_answers_v1(text,uuid[],integer),public.gridex_finish_inbound_answers_v1(uuid,uuid[]) TO service_role;
COMMIT;
