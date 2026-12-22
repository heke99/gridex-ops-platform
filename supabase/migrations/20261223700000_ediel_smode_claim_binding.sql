-- R44.3 rad 145 och 149 (D43.1, D43.5), granskning av delivery2 punkt 3: sändningsreservationen
-- för Z13S (gridex_ediel_smode_outbox_claim_v1, senast 20261222100400) och Z18S
-- (gridex_ediel_smode_z18s_outbox_claim_v1, 20261222100300) prövade bara meddelandekoden. Nu jämförs
-- det förberedda meddelandets egen tråd med posten i SQL innan det binds: exakt ett LIN och ett BGM
-- med rätt kod, F207/F208 (NAD+FR/DO), F223 = S19 (CCI++Z13 + CAV+S19), F226 (RFF+LI), för Z13S
-- F302 (DTM+90) och för Z18S F209, F260, F324, F325 och F327, samt meddelandets kund. Ett
-- meddelande för en annan kund, motpart eller referens binds aldrig; 21-dagarsregeln räknas
-- därmed alltid för postens egen kund.
-- 20261222100000–20261222100500 är tillämpade och skrivs aldrig om. Den här filen ersätter bara
-- funktionerna (CREATE OR REPLACE) och är idempotent; övrigt beteende är oförändrat.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- EDIFACT-tråden som segmentlista (UNA tas bort, segmentslut ' utan frisläppningstecken ?).
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_wire_v1(p_raw text) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT coalesce(array_agg(t.s ORDER BY t.n), '{}'::text[]) FROM (
    SELECT pg_catalog.btrim(x.s, E'\r\n') AS s, x.n
      FROM pg_catalog.regexp_split_to_table(
        CASE WHEN pg_catalog.left(coalesce(p_raw, ''), 3) = 'UNA' THEN pg_catalog.substr(p_raw, 10) ELSE coalesce(p_raw, '') END,
        '(?<!\?)''') WITH ORDINALITY AS x(s, n)
  ) t WHERE t.s <> ''
$$;

-- Sant när segmentet b står direkt efter segmentet a någonstans i tråden.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_wire_pair_v1(p_wire text[], p_a text, p_b text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT EXISTS (SELECT FROM pg_catalog.generate_subscripts(p_wire, 1) i WHERE p_wire[i] = p_a AND p_wire[i + 1] = p_b)
$$;

-- Sant när tråden har exakt en part med rollen och den bär id:t.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_wire_party_v1(p_wire text[], p_role text, p_id text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT (SELECT count(*) FROM pg_catalog.unnest(p_wire) s WHERE pg_catalog.left(s, 5 + pg_catalog.length(p_role)) = 'NAD+' || p_role || '+') = 1
    AND EXISTS (SELECT FROM pg_catalog.unnest(p_wire) s WHERE pg_catalog.split_part(s, ':', 1) = 'NAD+' || p_role || '+' || p_id)
$$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_z13s_message_matches_v1(
  p_message public.ediel_messages, p_request public.ediel_energy_sharing_s_requests
) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT p_message.customer_id IS NOT NULL AND p_message.customer_id = p_request.customer_id
    AND (SELECT count(*) FROM pg_catalog.unnest(w) s WHERE pg_catalog.split_part(s, '+', 1) = 'LIN') = 1
    AND (SELECT count(*) FROM pg_catalog.unnest(w) s WHERE pg_catalog.split_part(s, '+', 1) = 'BGM') = 1
    AND EXISTS (SELECT FROM pg_catalog.unnest(w) s WHERE pg_catalog.left(s, 8) = 'BGM+Z13+')
    AND public.gridex_ediel_smode_wire_party_v1(w, 'FR', p_request.principal)
    AND public.gridex_ediel_smode_wire_party_v1(w, 'DO', p_request.counterpart)
    AND public.gridex_ediel_smode_wire_pair_v1(w, 'CCI++Z13', 'CAV+S19')
    AND (SELECT count(*) FROM pg_catalog.unnest(w) s WHERE pg_catalog.left(s, 7) = 'RFF+LI:') = 1
    AND 'RFF+LI:' || p_request.reference = ANY (w)
    AND (SELECT count(*) FROM pg_catalog.unnest(w) s WHERE pg_catalog.left(s, 7) = 'DTM+90:') = 1
    AND 'DTM+90:' || p_request.requested_start || ':203' = ANY (w)
  FROM (SELECT public.gridex_ediel_smode_wire_v1(p_message.raw_payload) AS w) x
$$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_z18s_message_matches_v1(
  p_message public.ediel_messages, p_rel public.ediel_energy_sharing_s_relations, p_request public.ediel_energy_sharing_s_requests
) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT p_message.customer_id IS NOT NULL AND p_message.customer_id = p_request.customer_id
    AND (SELECT count(*) FROM pg_catalog.unnest(w) s WHERE pg_catalog.split_part(s, '+', 1) = 'LIN') = 1
    AND (SELECT count(*) FROM pg_catalog.unnest(w) s WHERE pg_catalog.split_part(s, '+', 1) = 'BGM') = 1
    AND EXISTS (SELECT FROM pg_catalog.unnest(w) s WHERE pg_catalog.left(s, 8) = 'BGM+Z18+')
    AND public.gridex_ediel_smode_wire_party_v1(w, 'FR', p_request.principal)
    AND public.gridex_ediel_smode_wire_party_v1(w, 'DO', p_request.counterpart)
    AND EXISTS (SELECT FROM pg_catalog.unnest(w) s WHERE pg_catalog.split_part(s, '+', 1) = 'LIN'
      AND pg_catalog.split_part(pg_catalog.split_part(s, '+', 4), ':', 1) = p_rel.metering_point_id)
    AND public.gridex_ediel_smode_wire_pair_v1(w, 'CCI++Z13', 'CAV+S19')
    AND public.gridex_ediel_smode_wire_pair_v1(w, 'CCI++Z25', 'CAV+' || p_rel.end_reason)
    AND (SELECT count(*) FROM pg_catalog.unnest(w) s WHERE pg_catalog.left(s, 7) = 'RFF+LI:') = 1
    AND 'RFF+LI:' || p_rel.end_reference = ANY (w)
    AND 'RFF+Z05:' || p_rel.grid_area = ANY (w)
    AND 'RFF+Z09:' || p_rel.permission_ref = ANY (w)
    AND 'DTM+164:' || p_rel.end_time || ':203' = ANY (w)
  FROM (SELECT public.gridex_ediel_smode_wire_v1(p_message.raw_payload) AS w) x
$$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_outbox_claim_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_message_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_message public.ediel_messages%ROWTYPE;
  v_until date;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  -- Låset före radlåset (samma ordning som i 20261222100000); motpart och kund ändras aldrig.
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id FOR UPDATE;
  IF v_row.outbox_message_id IS NOT NULL AND v_row.outbox_message_id IS DISTINCT FROM p_message_id THEN
    RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
  END IF;
  IF v_row.status IN ('sent', 'approved', 'denied') THEN
    RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row), 'activation', to_jsonb(v_activation));
  END IF;
  IF v_row.status <> 'ready' THEN RAISE EXCEPTION 'ediel_smode_request_not_ready' USING ERRCODE = '55000'; END IF;
  SELECT * INTO v_message FROM public.ediel_messages m
    WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.environment = p_environment
      AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z13'
      AND m.status IN ('draft', 'prepared', 'queued')
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_outbox_message_invalid' USING ERRCODE = '42501'; END IF;
  IF NOT public.gridex_ediel_smode_z13s_message_matches_v1(v_message, v_row) THEN
    RAISE EXCEPTION 'ediel_smode_outbox_message_mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_row.outbox_message_id IS NULL THEN
    IF EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests b
        WHERE b.company_id = p_company_id AND b.outbox_message_id = p_message_id AND b.id <> v_row.id) THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END IF;
    -- Sändningsreservationen prövar F302 och 21-dagarsregeln på nytt. En bakåtdaterad start
    -- (Sak.S07) passerar bara med handläggarens registrerade godkännande för just denna post.
    IF substr(v_row.requested_start, 1, 8) < to_char(v_day, 'YYYYMMDD') AND v_row.retro_decision IS DISTINCT FROM 'approved' THEN
      UPDATE public.ediel_energy_sharing_s_requests r SET status = 'held', hold_reason = 'retroactive_sak_s07', hold_until = NULL
        WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    ELSE
      v_until := public.gridex_ediel_smode_repeat_until_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id, v_row.id);
      IF v_until > v_day THEN
        UPDATE public.ediel_energy_sharing_s_requests r SET status = 'held', hold_reason = 'repeat_21_days', hold_until = v_until
          WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
      END IF;
    END IF;
    IF v_row.status = 'held' THEN
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'held', v_row.hold_reason, p_actor_user_id, v_now);
      RETURN jsonb_build_object('result', 'held', 'request', to_jsonb(v_row), 'activation', to_jsonb(v_activation));
    END IF;
    BEGIN
      UPDATE public.ediel_energy_sharing_s_requests r SET outbox_message_id = p_message_id, reserved_at = v_now
        WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END;
    INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
    VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'claimed', 'outbox_message', p_actor_user_id, v_now);
  END IF;
  RETURN jsonb_build_object('result', 'claimed', 'request', to_jsonb(v_row), 'activation', to_jsonb(v_activation));
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_z18s_outbox_claim_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_relation_id uuid, p_message_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
  v_request public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_message public.ediel_messages%ROWTYPE;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  SELECT * INTO v_rel FROM public.ediel_energy_sharing_s_relations x
    WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.id = p_relation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_relation_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_rel.end_outbox_message_id IS NOT NULL AND v_rel.end_outbox_message_id IS DISTINCT FROM p_message_id THEN
    RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
  END IF;
  IF v_rel.end_outbox_item_id IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'existing', 'relation', to_jsonb(v_rel), 'activation', to_jsonb(v_activation));
  END IF;
  IF v_rel.end_source IS DISTINCT FROM 'Z18S' OR v_rel.end_confirmed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_smode_end_not_pending' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_message FROM public.ediel_messages m
    WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.environment = p_environment
      AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z18'
      AND m.status IN ('draft', 'prepared', 'queued')
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_outbox_message_invalid' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_request FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.id = v_rel.request_id;
  IF NOT public.gridex_ediel_smode_z18s_message_matches_v1(v_message, v_rel, v_request) THEN
    RAISE EXCEPTION 'ediel_smode_outbox_message_mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_rel.end_outbox_message_id IS NULL THEN
    IF EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests b WHERE b.company_id = p_company_id AND b.outbox_message_id = p_message_id) THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END IF;
    BEGIN
      UPDATE public.ediel_energy_sharing_s_relations x SET end_outbox_message_id = p_message_id
        WHERE x.company_id = p_company_id AND x.id = v_rel.id RETURNING * INTO v_rel;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END;
    INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, relation_id, profile, outcome, reason, actor_user_id, decided_at)
    VALUES (p_company_id, p_environment, v_rel.request_id, v_rel.id, 'Z18S', 'claimed', 'outbox_message', p_actor_user_id, v_now);
  END IF;
  RETURN jsonb_build_object('result', 'claimed', 'relation', to_jsonb(v_rel), 'activation', to_jsonb(v_activation));
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_wire_v1(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_wire_pair_v1(text[], text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_wire_party_v1(text[], text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_z13s_message_matches_v1(public.ediel_messages, public.ediel_energy_sharing_s_requests) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_z18s_message_matches_v1(public.ediel_messages, public.ediel_energy_sharing_s_relations, public.ediel_energy_sharing_s_requests) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_outbox_claim_v1(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_z18s_outbox_claim_v1(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_outbox_claim_v1(uuid, uuid, text, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_z18s_outbox_claim_v1(uuid, uuid, text, uuid, uuid) TO service_role;
