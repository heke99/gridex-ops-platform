-- r4456: SV.10 NY.45. No activation or changes to previously stored requests.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.ediel_energy_sharing_s_requests
  DROP CONSTRAINT ediel_energy_sharing_s_requests_hold,
  DROP CONSTRAINT ediel_energy_sharing_s_requests_hold_reason_check,
  ADD CONSTRAINT ediel_energy_sharing_s_requests_hold CHECK (
    (status='held')=(hold_reason IS NOT NULL) AND
    (hold_until IS NOT NULL)=(hold_reason IN ('repeat_21_days','repeat_answer_pending','future_start'))),
  ADD CONSTRAINT ediel_energy_sharing_s_requests_hold_reason_check CHECK (
    hold_reason IN ('repeat_21_days','repeat_answer_pending','retroactive_sak_s07','future_start'));

CREATE FUNCTION public.gridex_ediel_smode_start_hold_v1(r public.ediel_energy_sharing_s_requests,d date)
RETURNS TABLE(hold_reason text,hold_until date) LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
  network date;
  w jsonb;
BEGIN
  WITH starts AS MATERIALIZED (
    SELECT public.gridex_energy_sharing_network_start_v1(a.company_id,a.id) AS start_day
    FROM public.energy_sharing_service_links l
    JOIN public.ediel_service_assignments a ON (a.company_id,a.id)=(l.company_id,l.assignment_id)
    WHERE (l.company_id,l.case_id,a.environment,a.customer_id)=(r.company_id,r.case_id,r.environment,r.customer_id)
      AND a.mode='V' AND a.status NOT IN ('revoked','ended')
      AND EXISTS (SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.dso_actor_id
        AND i.is_verified AND lower(i.identifier_type) IN ('edielid','ediel_id') AND i.identifier_value=r.counterpart
        AND (i.valid_from IS NULL OR i.valid_from<=d) AND (i.valid_to IS NULL OR i.valid_to>=d))
  )
  SELECT CASE WHEN count(*)=count(start_day) THEN max(start_day) END INTO network FROM starts;
  IF network IS NOT NULL THEN
    w:=public.gridex_energy_sharing_start_window_v1(to_date(left(r.requested_start,8),'YYYYMMDD'),d,network);
  END IF;
  IF w->>'result'='ok' THEN RETURN; END IF;
  IF w->>'result'='wait' THEN
    RETURN QUERY SELECT 'future_start'::text,(w->>'sendDay')::date;
  ELSE
    -- Existing operator queue. Approval alone never bypasses the window.
    RETURN QUERY SELECT 'retroactive_sak_s07'::text,NULL::date;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_start_hold_v1(public.ediel_energy_sharing_s_requests,date)
  FROM PUBLIC,anon,authenticated,service_role;

DO $pin$
DECLARE p record;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('public.gridex_ediel_smode_prepare_z13s_v1(uuid,uuid,text,uuid,jsonb)','90ce1ba05037676cebb0b019a46976da9a471cbaa5352c7c3dfeb9434b0d160f','c776e4855e15167a575c347cad8842e42b848b0b9be60a1ce29941e5d76ce9d3'),
    ('public.gridex_ediel_smode_outbox_claim_v1(uuid,uuid,text,uuid,uuid)','9149871aba9a66428b347ce62f3df33c8d280b69fdb574e13b8d6de2ba36dbb0','2f6f6b147e1eb59eb23bed51e643b0862b1e741c8bf8a6d3563daa3367668008'),
    ('public.gridex_ediel_smode_release_holds_v1(uuid,uuid,text)','6bda841a6cbdb31f2c470ba4e4fac7102507005d0e19d0980f58e3eedcbc4ff2','59e5119bba6e5e66b239e2ee143f517718c28a697197213e00e7d8e4de36f110'),
    ('public.gridex_ediel_smode_decide_retroactive_v1(uuid,uuid,text,uuid,text,text)','94ab4f31d53b28e5fd535ee92c58226d543f02dff013095e1710903988cdbbd8','64c3aec35f7a7d6b03a66f5e977ab6472e7890e9f146fd2ef8da936d3dfebdc7'),
    ('public.gridex_ediel_smode_decide_repeat_hold_v1(uuid,uuid,text,uuid,text,text)','a8fcebb005cd9d765bfeaf0c4e66a16701c280582c346447787c99294e136d02','772906a3acb426cd23a5e10d46a6b5a518477bfbda16759f6af4ed95c53e3b81')
  ) v(signature,before_hash,after_hash) LOOP
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=p.signature::regprocedure)
      IS DISTINCT FROM p.before_hash THEN RAISE EXCEPTION 'smode_window_changed %',p.signature; END IF;
  END LOOP;
END
$pin$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_prepare_z13s_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_case_id uuid, p_fields jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_probe public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_customer uuid;
  v_status text := 'ready';
  v_hold text;
  v_until date;
  f jsonb := p_fields;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF f IS NULL OR jsonb_typeof(f) <> 'object' OR p_case_id IS NULL
     OR EXISTS (SELECT FROM jsonb_each(f) e WHERE jsonb_typeof(e.value) <> 'string'
       OR e.value #>> '{}' !~ '^[^[:cntrl:]]{1,35}$' OR e.value #>> '{}' <> btrim(e.value #>> '{}')) THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  IF f->>'223' = 'S18' THEN
    RAISE EXCEPTION 'ediel_smode_history_is_not_s' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT FROM jsonb_object_keys(f) k WHERE k NOT IN ('207', '208', '217', '222', '223', '226', '261', '302', '321', '323', '506', '513')) THEN
    RAISE EXCEPTION 'ediel_smode_field_not_allowed' USING ERRCODE = '22023';
  END IF;
  IF f->>'223' IS DISTINCT FROM 'S19' OR f->>'217' IS DISTINCT FROM 'Z04'
     OR coalesce(f->>'222', '') NOT IN ('D', 'W', 'M', 'Q', 'Y') OR f->>'506' IS DISTINCT FROM '8716867000030'
     OR coalesce(f->>'513', '') NOT IN ('E17', 'E18', 'E19') OR f->>'226' IS NULL OR f->>'208' IS NULL OR f->>'261' IS NULL
     OR (f ? '323' AND f->>'323' NOT IN ('B71', 'B72', 'B73', 'B74', 'B75', 'B76'))
     OR public.gridex_ediel_smode_minute_v1(f->>'302') IS NULL
     OR (f ? '321' AND (public.gridex_ediel_smode_minute_v1(f->>'321') IS NULL OR f->>'321' <= f->>'302')) THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  IF f->>'207' IS DISTINCT FROM v_activation.dgi_ediel_id OR f->>'208' = f->>'207' THEN
    RAISE EXCEPTION 'ediel_smode_parties_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT c.customer_id INTO v_customer FROM public.energy_sharing_cases c
    WHERE c.company_id = p_company_id AND c.id = p_case_id AND c.status = 'bekraftad' AND c.customer_id IS NOT NULL
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ediel_smode_case_not_confirmed' USING ERRCODE = '42501';
  END IF;
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, f->>'208', v_customer);

  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.reference = f->>'226' FOR UPDATE;
  IF FOUND THEN
    IF v_row.fields = f AND v_row.case_id = p_case_id THEN
      RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row));
    END IF;
    RAISE EXCEPTION 'ediel_smode_reference_conflict' USING ERRCODE = '23505';
  END IF;

  v_probe.company_id := p_company_id; v_probe.environment := p_environment; v_probe.case_id := p_case_id;
  v_probe.counterpart := f->>'208'; v_probe.customer_id := v_customer; v_probe.requested_start := f->>'302';
  IF public.gridex_ediel_smode_duplicate_v1(v_probe) THEN
    RAISE EXCEPTION 'ediel_smode_duplicate' USING ERRCODE='23505';
  END IF;
  SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_start_hold_v1(v_probe, v_day) h;
  IF v_hold IS NULL THEN
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_probe, v_day) h;
  END IF;
  IF v_hold IS NOT NULL THEN v_status := 'held'; END IF;

  INSERT INTO public.ediel_energy_sharing_s_requests (company_id, environment, case_id, activation_id, reference, principal,
    counterpart, customer_id, agreement, requested_start, fixed_end, frequency, product, direction, measurement_method,
    customer_purpose, fields, queue_key, status, hold_reason, hold_until, prepared_at, prepared_by)
  VALUES (p_company_id, p_environment, p_case_id, v_activation.id, f->>'226', f->>'207', f->>'208', v_customer, f->>'261',
    f->>'302', f->>'321', f->>'222', f->>'506', f->>'513', f->>'217', f->>'323', f,
    'smode-z13s-' || encode(sha256(convert_to(p_company_id::text || '|' || p_environment || '|' || (f->>'226'), 'UTF8')), 'hex'),
    v_status, v_hold, v_until, v_now, p_actor_user_id)
  RETURNING * INTO v_row;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, fields, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S', v_status, v_hold, f, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', 'created', 'request', to_jsonb(v_row));
END;
$_$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_outbox_claim_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_message_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_message public.ediel_messages%ROWTYPE;
  v_hold text;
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
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_start_hold_v1(v_row, v_day) h;
    IF v_hold IS NULL THEN
      SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, v_day) h;
    END IF;
    IF v_hold IS NOT NULL THEN
      UPDATE public.ediel_energy_sharing_s_requests r SET status = 'held', hold_reason = v_hold, hold_until = v_until
        WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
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

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_release_holds_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_candidate record;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_hold text;
  v_until date;
  v_count integer := 0;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  FOR v_candidate IN SELECT r.id, r.counterpart, r.customer_id FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.status = 'held'
        AND (r.hold_reason = 'repeat_answer_pending' OR (r.hold_reason IN ('repeat_21_days','future_start') AND r.hold_until <= v_day))
      ORDER BY r.prepared_at, r.id LOOP
    PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_candidate.counterpart, v_candidate.customer_id);
    SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.id = v_candidate.id AND r.status = 'held'
        AND (r.hold_reason = 'repeat_answer_pending' OR (r.hold_reason IN ('repeat_21_days','future_start') AND r.hold_until <= v_day)) FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_start_hold_v1(v_row, v_day) h;
    IF v_hold IS NULL THEN
      SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, v_day) h;
    END IF;
    IF v_hold IS NOT NULL THEN
      CONTINUE WHEN v_hold = v_row.hold_reason AND v_until = v_row.hold_until;
      UPDATE public.ediel_energy_sharing_s_requests r SET hold_reason = v_hold, hold_until = v_until
        WHERE r.company_id = p_company_id AND r.id = v_row.id;
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'held', v_hold, p_actor_user_id, v_now);
    ELSE
      UPDATE public.ediel_energy_sharing_s_requests r SET status = 'ready', hold_reason = NULL, hold_until = NULL
        WHERE r.company_id = p_company_id AND r.id = v_row.id;
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'released', v_row.hold_reason, p_actor_user_id, v_now);
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_decision text, p_decision_ref text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_review public.ediel_rule_reviews%ROWTYPE;
  v_hold text;
  v_until date;
  v_note text;
  v_resolved integer := 0;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected')
     OR p_decision_ref IS NULL OR p_decision_ref !~ '^[^[:cntrl:]]{1,200}$' OR p_decision_ref <> btrim(p_decision_ref) THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id FOR UPDATE;
  IF v_row.retro_decision IS NOT NULL THEN
    IF v_row.retro_decision = p_decision AND v_row.retro_decision_ref = p_decision_ref THEN
      RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row));
    END IF;
    RAISE EXCEPTION 'ediel_smode_retroactive_already_decided' USING ERRCODE = '55000';
  END IF;
  IF v_row.status <> 'held' OR v_row.hold_reason IS DISTINCT FROM 'retroactive_sak_s07' THEN
    RAISE EXCEPTION 'ediel_smode_retroactive_not_held' USING ERRCODE = '55000';
  END IF;

  -- Postens egen prövning, om den redan avgjorts, måste bygga på samma besked.
  SELECT * INTO v_review FROM public.ediel_rule_reviews v
    WHERE v.company_id = p_company_id AND v.rule_id = 'Sak.S07' AND v.subject_type = 'sharing_start'
      AND v.subject_key = v_row.case_id::text || ':' || v_row.id::text FOR UPDATE;
  IF FOUND AND v_review.status = 'resolved' AND v_review.resolution_reference IS DISTINCT FROM p_decision_ref THEN
    RAISE EXCEPTION 'ediel_smode_s07_reference_mismatch' USING ERRCODE = '55000';
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.ediel_energy_sharing_s_requests r SET status = 'withdrawn', hold_reason = NULL, hold_until = NULL,
      retro_decision = 'rejected', retro_decision_ref = p_decision_ref, retro_decided_by = p_actor_user_id, retro_decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  ELSE
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_start_hold_v1(v_row, v_day) h;
    IF v_hold IS NOT NULL THEN RAISE EXCEPTION 'ediel_smode_start_unverified' USING ERRCODE='23514'; END IF;
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, v_day) h;
    UPDATE public.ediel_energy_sharing_s_requests r
      SET status = CASE WHEN v_hold IS NULL THEN 'ready' ELSE 'held' END, hold_reason = v_hold, hold_until = v_until,
          retro_decision = 'approved', retro_decision_ref = p_decision_ref, retro_decided_by = p_actor_user_id, retro_decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  END IF;

  -- Samma beslut avgör de öppna Sak.S07-prövningarna för samma fråga.
  v_note := 'Avgjort genom S-lägets beslut om bakåtdaterad start (' || p_decision || ') för Z13S ' || v_row.reference || '.';
  IF EXISTS (SELECT FROM public.ediel_rule_reviews v
      WHERE v.company_id = p_company_id AND v.rule_id = 'Sak.S07' AND v.subject_type = 'sharing_start'
        AND v.status IN ('watch', 'action_required', 'late', 'observed')
        AND (v.subject_key = v_row.case_id::text || ':' || v_row.id::text
          OR (v.subject_key = v_row.case_id::text AND v.locked_facts ->> 'requestedStart' = v_row.requested_start)))
     AND NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write'), false) THEN
    RAISE EXCEPTION 'ediel_smode_s07_review_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.set_config('gridex.smode_s07_decision', v_row.id::text, true);
  FOR v_review IN
    UPDATE public.ediel_rule_reviews v SET status = 'resolved', resolved_at = now(), resolved_by = p_actor_user_id,
        resolution = v_note, resolution_reference = p_decision_ref, responsible_user_id = coalesce(v.responsible_user_id, p_actor_user_id)
      WHERE v.company_id = p_company_id AND v.rule_id = 'Sak.S07' AND v.subject_type = 'sharing_start'
        AND v.status IN ('watch', 'action_required', 'late', 'observed')
        AND (v.subject_key = v_row.case_id::text || ':' || v_row.id::text
          OR (v.subject_key = v_row.case_id::text AND v.locked_facts ->> 'requestedStart' = v_row.requested_start))
      RETURNING v.*
  LOOP
    INSERT INTO public.ediel_rule_review_events (company_id, review_id, event_type, actor_user_id, status, input_refs, outcome,
      documentation, rule_edition, responsible_user_id, note, reference)
    VALUES (p_company_id, v_review.id, 'resolved', p_actor_user_id, v_review.status, v_review.input_refs, v_review.outcome,
      v_review.documentation, v_review.rule_edition, v_review.responsible_user_id, v_note, p_decision_ref);
    v_resolved := v_resolved + 1;
  END LOOP;
  PERFORM pg_catalog.set_config('gridex.smode_s07_decision', '', true);

  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, source_reference, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S',
    CASE WHEN v_row.status = 'ready' THEN 'released' WHEN v_row.status = 'held' THEN 'held' ELSE 'recorded' END,
    'retroactive_decision:' || p_decision, NULL, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', p_decision, 'request', to_jsonb(v_row), 'reviewsResolved', v_resolved);
END;
$_$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_decide_repeat_hold_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_decision text, p_decision_ref text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_hold text;
  v_until date;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF p_decision IS NULL OR p_decision NOT IN ('release', 'withdraw')
     OR p_decision_ref IS NULL OR p_decision_ref !~ '^[^[:cntrl:]]{1,200}$' OR p_decision_ref <> btrim(p_decision_ref) THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id FOR UPDATE;
  IF v_row.repeat_decision IS NOT NULL THEN
    IF v_row.repeat_decision = p_decision AND v_row.repeat_decision_ref = p_decision_ref THEN
      RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row));
    END IF;
    RAISE EXCEPTION 'ediel_smode_repeat_already_decided' USING ERRCODE = '55000';
  END IF;
  IF v_row.status <> 'held' OR v_row.hold_reason IS DISTINCT FROM 'repeat_answer_pending' THEN
    RAISE EXCEPTION 'ediel_smode_repeat_not_held_for_person' USING ERRCODE = '55000';
  END IF;
  IF p_decision = 'withdraw' THEN
    UPDATE public.ediel_energy_sharing_s_requests r SET status = 'withdrawn', hold_reason = NULL, hold_until = NULL,
      repeat_decision = 'withdraw', repeat_decision_ref = p_decision_ref, repeat_decided_by = p_actor_user_id, repeat_decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  ELSE
    v_row.repeat_decision := 'release';
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_start_hold_v1(v_row, v_day) h;
    IF v_hold IS NOT NULL THEN RAISE EXCEPTION 'ediel_smode_start_unverified' USING ERRCODE='23514'; END IF;
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, v_day) h;
    UPDATE public.ediel_energy_sharing_s_requests r
      SET status = CASE WHEN v_hold IS NULL THEN 'ready' ELSE 'held' END, hold_reason = v_hold, hold_until = v_until,
          repeat_decision = 'release', repeat_decision_ref = p_decision_ref, repeat_decided_by = p_actor_user_id, repeat_decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  END IF;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S',
    CASE v_row.status WHEN 'ready' THEN 'released' WHEN 'held' THEN 'held' ELSE 'recorded' END,
    'repeat_person:' || p_decision, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', p_decision, 'request', to_jsonb(v_row));
END;
$_$;

DO $pin$
DECLARE p record;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('public.gridex_ediel_smode_prepare_z13s_v1(uuid,uuid,text,uuid,jsonb)','90ce1ba05037676cebb0b019a46976da9a471cbaa5352c7c3dfeb9434b0d160f','c776e4855e15167a575c347cad8842e42b848b0b9be60a1ce29941e5d76ce9d3'),
    ('public.gridex_ediel_smode_outbox_claim_v1(uuid,uuid,text,uuid,uuid)','9149871aba9a66428b347ce62f3df33c8d280b69fdb574e13b8d6de2ba36dbb0','2f6f6b147e1eb59eb23bed51e643b0862b1e741c8bf8a6d3563daa3367668008'),
    ('public.gridex_ediel_smode_release_holds_v1(uuid,uuid,text)','6bda841a6cbdb31f2c470ba4e4fac7102507005d0e19d0980f58e3eedcbc4ff2','59e5119bba6e5e66b239e2ee143f517718c28a697197213e00e7d8e4de36f110'),
    ('public.gridex_ediel_smode_decide_retroactive_v1(uuid,uuid,text,uuid,text,text)','94ab4f31d53b28e5fd535ee92c58226d543f02dff013095e1710903988cdbbd8','64c3aec35f7a7d6b03a66f5e977ab6472e7890e9f146fd2ef8da936d3dfebdc7'),
    ('public.gridex_ediel_smode_decide_repeat_hold_v1(uuid,uuid,text,uuid,text,text)','a8fcebb005cd9d765bfeaf0c4e66a16701c280582c346447787c99294e136d02','772906a3acb426cd23a5e10d46a6b5a518477bfbda16759f6af4ed95c53e3b81')
  ) v(signature,before_hash,after_hash) LOOP
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=p.signature::regprocedure)
      IS DISTINCT FROM p.after_hash THEN RAISE EXCEPTION 'smode_window_changed %',p.signature; END IF;
  END LOOP;
END
$pin$;

COMMIT;
