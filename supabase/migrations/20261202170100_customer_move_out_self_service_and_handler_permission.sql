-- K23 (owner decision): customers report a move-out themselves in the customer
-- portal and through the customer/partner API. Inside OPS only case handlers
-- (handläggare) register a move-out.
--
-- 1. gridex_submit_portal_move_out_v1: the portal's own domain command. The
--    signed-in owner account, its live session, the tenant and the customer's
--    own site (and optional own agreement) are verified under locks before one
--    completion, one linked case, one event and one audit row are written. The
--    same attempt replays; another payload under it is a conflict. An active
--    move-out for the same site and date is reused, another date is refused.
-- 2. customers.move_out.register: the explicit handler permission the staff
--    move-out command requires in addition to masterdata.write.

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

  -- The locked site serializes portal and API submissions for this facility.
  SELECT * INTO v_saved FROM public.customer_portal_completions completion
  WHERE completion.company_id = p_company_id AND completion.customer_id = p_customer_id
    AND completion.site_id = v_site.id AND completion.completion_type = 'move_out'
    AND completion.status IN ('submitted', 'in_review', 'accepted')
  ORDER BY completion.created_at, completion.id LIMIT 1;
  IF FOUND THEN
    IF v_saved.submitted_payload->'requested_move_out_date' IS DISTINCT FROM to_jsonb(p_requested_move_out_date) THEN
      RAISE EXCEPTION 'portal_move_out_active_submission_conflict' USING ERRCODE = '23505';
    END IF;
    -- portal_attempts.completion_id is UNIQUE (one attempt owns a completion), so
    -- a reuse records no second attempt row. The locked site and this check make
    -- every later call with the same date return the same receipt.
    RETURN jsonb_build_object('receipt', v_saved.completion_reference, 'caseId', v_saved.linked_case_id,
      'requestedMoveOutDate', p_requested_move_out_date, 'replayed', true);
  END IF;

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

-- Preserve an existing catalogue row, including an explicitly disabled key.
INSERT INTO public.permissions (key, name, description, category, is_active)
VALUES ('customers.move_out.register', 'Registrera utflytt (handläggare)',
  'Handläggare kan registrera en kunds utflytt eller avslut i OPS. Kunder anmäler själva i kundportalen eller via API.',
  'Kund', true)
ON CONFLICT (key) DO NOTHING;

-- Case-handler roles receive the permission; other roles need an explicit grant.
INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key, effect)
SELECT r.id, r.key, p.id, p.key, 'allow'
FROM public.roles r
JOIN public.permissions p ON p.key = 'customers.move_out.register'
WHERE r.key IN ('operations_manager', 'operations_agent')
  AND NOT EXISTS (
    SELECT 1 FROM public.role_permissions existing
    WHERE existing.role_id = r.id AND (existing.permission_id = p.id OR existing.permission_key = p.key)
  );
