-- K23 follow-up (owner decision 2026-12-02): the customer API and the customer
-- portal share ONE rule. A company, customer and site (supply point) has at
-- most one active move-out submission (status submitted, in_review or
-- accepted). An identical retry under the same Idempotency-Key (API) or the
-- same attempt (portal) returns the earlier receipt; any other submission
-- while one is active is refused with 'move_out_already_active' (HTTP 409).
--
-- Before: the API command inserted a second active submission for another
-- date and coalesced a new key with the same date into the earlier receipt;
-- the portal coalesced a new attempt for the same date into the earlier
-- receipt.
--
-- 1. gridex_require_no_active_move_out_v1: the shared rule. It locks the
--    tenant- and customer-scoped site row FOR UPDATE and then checks for an
--    active move-out, so concurrent API and portal calls serialize on the
--    site and at most one of them inserts.
-- 2. gridex_submit_portal_move_out_v1: the reuse branch is replaced by the
--    shared rule. Tenant, session, owner-account, site and contract checks,
--    the attempt replay and the date check are unchanged and run first.
-- 3. gridex_submit_customer_move_out_v2: the API entry point. It takes the
--    same advisory key lock as v1, sends a known Idempotency-Key straight to
--    v1 (replay or idempotency conflict), keeps v1's date and not-found
--    errors first, applies the shared rule for the customer's own site and
--    then runs the unchanged v1 command in the same transaction. The body of
--    v1 (and its audit19 source pin 15cdf0d4) is not modified.

CREATE OR REPLACE FUNCTION public.gridex_require_no_active_move_out_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_site_id uuid
) RETURNS void
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $$
BEGIN
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_site_id IS NULL THEN
    RAISE EXCEPTION 'move_out_invalid_command' USING ERRCODE = '22023';
  END IF;
  -- Serializes every move-out writer for this supply point until commit.
  PERFORM FROM public.customer_sites s
  WHERE s.id = p_site_id AND s.company_id = p_company_id AND s.customer_id = p_customer_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'move_out_site_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
    SELECT FROM public.customer_portal_completions completion
    WHERE completion.company_id = p_company_id AND completion.customer_id = p_customer_id
      AND completion.site_id = p_site_id AND completion.completion_type = 'move_out'
      AND completion.status IN ('submitted', 'in_review', 'accepted')
  ) THEN
    RAISE EXCEPTION 'move_out_already_active' USING ERRCODE = '23505',
      DETAIL = 'An active move-out submission already exists for this supply point.';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.gridex_require_no_active_move_out_v1(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_submit_portal_move_out_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_user_id uuid,
  p_session_id uuid,
  p_attempt_id uuid,
  p_site_id uuid,
  p_contract_id uuid,
  p_requested_move_out_date date,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $$
DECLARE
  v_attempt gridex_portal_intake.portal_attempts%rowtype;
  v_saved public.customer_portal_completions%rowtype;
  v_site public.customer_sites%rowtype;
  v_contract_status text;
  v_active_company_id uuid;
  v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_payload jsonb;
  v_digest bytea;
  v_case_id uuid;
  v_event_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_user_id IS NULL OR p_session_id IS NULL
     OR p_attempt_id IS NULL OR p_site_id IS NULL OR p_requested_move_out_date IS NULL
     OR length(coalesce(v_reason, '')) > 500 THEN
    RAISE EXCEPTION 'portal_move_out_invalid_command' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('portal-move-out', p_company_id, p_customer_id, p_user_id, p_attempt_id)::text, 0));

  PERFORM FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id
    AND c.merged_into_customer_id IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal_move_out_forbidden' USING ERRCODE = '42501'; END IF;

  PERFORM FROM auth.users u JOIN auth.sessions s ON s.user_id = u.id
  WHERE u.id = p_user_id AND s.id = p_session_id AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp())
    AND (s.not_after IS NULL OR s.not_after > clock_timestamp()) FOR SHARE OF u, s;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal_move_out_forbidden' USING ERRCODE = '42501'; END IF;

  -- Same account lock order as the other portal intake commands. Only the
  -- customer's owner account may end supply; billing and viewer accounts may not.
  PERFORM FROM public.customer_portal_accounts a WHERE a.user_id = p_user_id ORDER BY a.id FOR SHARE;
  SELECT coalesce(a.company_id, c.company_id) INTO v_active_company_id
  FROM public.customer_portal_accounts a JOIN public.customers c ON c.id = a.customer_id
  WHERE a.user_id = p_user_id AND a.is_active AND coalesce(a.company_id, c.company_id) IS NOT NULL
  ORDER BY a.activated_at DESC NULLS LAST, a.id LIMIT 1;
  IF v_active_company_id IS DISTINCT FROM p_company_id OR NOT EXISTS (
    SELECT FROM public.customer_portal_accounts a
    WHERE a.user_id = p_user_id AND a.customer_id = p_customer_id AND a.is_active AND a.status = 'active'
      AND a.role = 'owner' AND (a.company_id IS NULL OR a.company_id = p_company_id)
  ) THEN RAISE EXCEPTION 'portal_move_out_forbidden' USING ERRCODE = '42501'; END IF;
  PERFORM public.ediel_require_portal_retention_access_v1(p_company_id, p_customer_id);

  SELECT * INTO v_site FROM public.customer_sites s
  WHERE s.id = p_site_id AND s.company_id = p_company_id AND s.customer_id = p_customer_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal_move_out_forbidden' USING ERRCODE = '42501'; END IF;

  IF p_contract_id IS NOT NULL THEN
    SELECT ct.status INTO v_contract_status FROM public.customer_contracts ct
    WHERE ct.id = p_contract_id AND ct.company_id = p_company_id AND ct.customer_id = p_customer_id
      AND coalesce(ct.customer_site_id, ct.site_id) = v_site.id
    FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'portal_move_out_forbidden' USING ERRCODE = '42501'; END IF;
    IF v_contract_status NOT IN ('signed', 'active', 'pending_activation', 'pending_switch') THEN
      RAISE EXCEPTION 'portal_move_out_contract_status_invalid' USING ERRCODE = '23514';
    END IF;
  END IF;

  v_payload := jsonb_build_object(
    'portal_submission_kind', 'move_out',
    'site_id', v_site.id,
    'facility_reference', v_site.facility_reference,
    'customer_contract_id', p_contract_id,
    'requested_move_out_date', p_requested_move_out_date,
    'reason', v_reason);
  v_digest := sha256(convert_to(jsonb_build_array('move_out', v_payload)::text, 'UTF8'));

  SELECT * INTO v_attempt FROM gridex_portal_intake.portal_attempts
  WHERE company_id = p_company_id AND customer_id = p_customer_id AND user_id = p_user_id AND attempt_id = p_attempt_id;
  IF FOUND THEN
    IF v_digest IS DISTINCT FROM v_attempt.request_hash THEN
      RAISE EXCEPTION 'portal_move_out_attempt_conflict' USING ERRCODE = '23505';
    END IF;
    SELECT * INTO STRICT v_saved FROM public.customer_portal_completions
    WHERE id = v_attempt.completion_id AND company_id = p_company_id AND customer_id = p_customer_id FOR SHARE;
    RETURN jsonb_build_object('receipt', v_saved.completion_reference, 'caseId', v_saved.linked_case_id,
      'requestedMoveOutDate', p_requested_move_out_date, 'replayed', true);
  END IF;

  -- Validated after the replay so a receipt stays readable on a later day.
  IF p_requested_move_out_date < v_today OR p_requested_move_out_date > v_today + 730 THEN
    RAISE EXCEPTION 'portal_move_out_date_invalid' USING ERRCODE = '22023';
  END IF;

  -- Shared rule with the customer API: at most one active move-out per
  -- company, customer and site. The helper re-locks the site row this command
  -- already holds FOR UPDATE, so portal and API submissions serialize on it.
  PERFORM public.gridex_require_no_active_move_out_v1(p_company_id, p_customer_id, v_site.id);

  INSERT INTO public.customer_portal_completions(company_id, customer_id, site_id, completion_type, status,
    submitted_payload, result_payload, created_by_user_id)
  VALUES (p_company_id, p_customer_id, v_site.id, 'move_out', 'submitted', v_payload,
    jsonb_build_object('requested_move_out_date', p_requested_move_out_date, 'workflow_status', 'submitted'), p_user_id)
  RETURNING * INTO STRICT v_saved;

  INSERT INTO public.customer_cases(company_id, customer_id, site_id, customer_contract_id, case_type, status, priority,
    title, description, reason_category, next_action, source, metadata)
  VALUES (p_company_id, p_customer_id, v_site.id, p_contract_id, 'other', 'open', 'normal',
    'Utflyttningsanmälan', 'Kunden har anmält utflyttning i kundportalen.', 'portal_move_out',
    'review_move_out_submission', 'customer_portal',
    jsonb_build_object('completionId', v_saved.id, 'completionType', 'move_out', 'support_case', true,
      'completion_reference', v_saved.completion_reference, 'facility_reference', v_site.facility_reference,
      'requested_move_out_date', p_requested_move_out_date))
  RETURNING id INTO STRICT v_case_id;

  UPDATE public.customer_portal_completions SET linked_case_id = v_case_id, updated_at = clock_timestamp()
  WHERE id = v_saved.id AND company_id = p_company_id AND customer_id = p_customer_id
  RETURNING * INTO STRICT v_saved;

  INSERT INTO public.domain_events(company_id, event_type, aggregate_type, aggregate_id, subject_customer_id,
    source, idempotency_key, payload)
  VALUES (p_company_id, 'customer.move_out_submitted', 'customer_move_out', v_saved.completion_reference, p_customer_id,
    'customer_portal', 'customer-move-out-portal:' || p_company_id::text || ':' || p_user_id::text || ':' || p_attempt_id::text,
    jsonb_build_object('completion_reference', v_saved.completion_reference, 'facility_reference', v_site.facility_reference,
      'requested_move_out_date', p_requested_move_out_date, 'status', 'submitted'))
  RETURNING id INTO v_event_id;
  INSERT INTO public.event_outbox(company_id, domain_event_id, destination_type, destination_key, payload)
  VALUES (p_company_id, v_event_id, 'internal', 'customer.move_out_submitted',
    jsonb_build_object('event_reference', v_event_id, 'completion_reference', v_saved.completion_reference))
  ON CONFLICT DO NOTHING;

  INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_user_id, 'customer_move_out', v_saved.completion_reference, 'customer.move_out_submitted',
    jsonb_build_object('facility_reference', v_site.facility_reference, 'requested_move_out_date', p_requested_move_out_date,
      'status', 'submitted'),
    jsonb_build_object('channel', 'customer_portal', 'case_id', v_case_id));

  INSERT INTO gridex_portal_intake.portal_attempts VALUES (p_company_id, p_customer_id, p_user_id, p_attempt_id, v_digest, v_saved.id);
  RETURN jsonb_build_object('receipt', v_saved.completion_reference, 'caseId', v_case_id,
    'requestedMoveOutDate', p_requested_move_out_date, 'replayed', false);
END
$$;

REVOKE ALL ON FUNCTION public.gridex_submit_portal_move_out_v1(uuid, uuid, uuid, uuid, uuid, uuid, uuid, date, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_submit_portal_move_out_v1(uuid, uuid, uuid, uuid, uuid, uuid, uuid, date, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_submit_customer_move_out_v2(p_command jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $$
DECLARE
  v_company_id uuid;
  v_customer_id uuid;
  v_api_client_id uuid;
  v_idempotency_key text;
  v_facility_reference text;
  v_requested_date date;
  v_today date;
  v_site_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'customer_move_out_service_role_required' USING ERRCODE = '42501';
  END IF;
  -- Same parsing as v1; invalid input is left to v1's canonical errors.
  v_company_id := nullif(p_command->>'company_id', '')::uuid;
  v_customer_id := nullif(p_command->>'customer_id', '')::uuid;
  v_api_client_id := nullif(p_command->>'api_client_id', '')::uuid;
  v_idempotency_key := nullif(btrim(coalesce(p_command->>'idempotency_key', '')), '');
  v_facility_reference := nullif(btrim(coalesce(p_command->>'facility_reference', '')), '');
  v_requested_date := nullif(p_command->>'requested_move_out_date', '')::date;
  IF v_company_id IS NULL OR v_customer_id IS NULL OR v_api_client_id IS NULL
     OR v_idempotency_key IS NULL OR length(v_idempotency_key) NOT BETWEEN 8 AND 200
     OR v_facility_reference IS NULL OR v_requested_date IS NULL THEN
    RETURN public.gridex_submit_customer_move_out_v1(p_command);
  END IF;

  -- The same transaction lock v1 takes (re-entrant), so a concurrent retry
  -- of this key waits and then replays instead of meeting the rule below.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    v_company_id::text || ':' || v_api_client_id::text || ':' ||
      v_customer_id::text || ':' || v_idempotency_key,
    0
  ));
  IF EXISTS (
    SELECT FROM public.customer_portal_completions completion
    WHERE completion.company_id = v_company_id AND completion.api_client_id = v_api_client_id
      AND completion.customer_id = v_customer_id AND completion.completion_type = 'move_out'
      AND completion.idempotency_key = v_idempotency_key
  ) THEN
    -- Identical retry replays the earlier receipt; another payload is an
    -- idempotency conflict. Both are decided by v1.
    RETURN public.gridex_submit_customer_move_out_v1(p_command);
  END IF;

  v_today := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  IF v_requested_date >= v_today AND v_requested_date <= v_today + 730 THEN
    SELECT site.id INTO v_site_id
    FROM public.customer_sites site
    JOIN public.customers customer
      ON customer.id = site.customer_id AND customer.company_id = site.company_id
    WHERE site.company_id = v_company_id AND site.customer_id = v_customer_id
      AND site.facility_reference = v_facility_reference;
    -- Only the verified customer's own site is checked; anything else keeps
    -- v1's not-found errors and reveals nothing about other customers.
    IF FOUND THEN
      PERFORM public.gridex_require_no_active_move_out_v1(v_company_id, v_customer_id, v_site_id);
    END IF;
  END IF;

  RETURN public.gridex_submit_customer_move_out_v1(p_command);
END
$$;

REVOKE ALL ON FUNCTION public.gridex_submit_customer_move_out_v2(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_submit_customer_move_out_v2(jsonb) TO service_role;

COMMENT ON FUNCTION public.gridex_submit_customer_move_out_v2(jsonb) IS
  'Customer API move-out entry point: one active move-out per company, customer and site (shared with the portal), then the unchanged v1 command. Identical Idempotency-Key retries replay.';
