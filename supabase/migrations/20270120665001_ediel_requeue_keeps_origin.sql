-- r4456: NY.03, TR-05
-- Ett eget affärsmeddelande är bundet till sitt underlag med meddelandets id, referens och kontrollsumma: ändringen
-- bakom en Z09, bytet bakom en Z03, medgivandet bakom en Z13 och så vidare. En kopia med ny referens är en annan fil
-- och kan inte bära underlaget. NY.03 tillåter att samma meddelande sänds om när det inte kom fram.
--
-- 1. Kom filen säkert inte iväg, eller har motparten bekräftat att den saknas, köas samma rad och samma fil igen.
-- 2. Har e-postservern tagit emot filen är kvittot bundet till meddelandet. Då stoppas omsändningen med ett eget skäl.
-- 3. En kopia med ny referens stoppas för bundna meddelanden. Kvittenser och obundna meddelanden köas om som förut.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- E-postservern har tagit emot filen, eller så är den redan sänd utan journal.
CREATE FUNCTION gridex_ediel_transport.accepted_by_server_v1(p_company_id uuid, p_message_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT EXISTS (SELECT FROM gridex_ediel_transport.attempts a WHERE a.company_id = p_company_id AND a.message_id = p_message_id AND a.classification = 'accepted')
    OR EXISTS (SELECT FROM gridex_outbound_dispatch.events e WHERE e.company_id = p_company_id AND e.message_id = p_message_id
      AND e.kind = 'provider_result' AND e.facts ->> 'classification' = 'accepted')
    OR EXISTS (SELECT FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = p_message_id
      AND (m.message_sent_at IS NOT NULL OR m.status IN ('provider_accepted', 'sent', 'delivered', 'acknowledged')))
    OR EXISTS (SELECT FROM public.ediel_outbox o WHERE o.company_id = p_company_id AND o.ediel_message_id = p_message_id AND (o.sent_at IS NOT NULL OR o.status = 'sent'))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.accepted_by_server_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_ediel_transport.bound_to_origin_v1(p_company_id uuid, p_message_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT EXISTS (SELECT FROM public.ediel_messages m WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.direction = 'outbound'
    AND m.message_family IN ('PRODAT', 'UTILTS', 'AI_LIST') AND (
    -- E73 och andra begäranden till nätföretaget: begäran har ett meddelande. Som ombud (DGI) är meddelandet dessutom
    -- låst till sitt avtal. I elhandlarens roll får en begäran som servern har tagit emot köas om med ny referens som förut.
    (m.grid_owner_data_request_id IS NOT NULL AND (m.application_reference IS NOT DISTINCT FROM '23-DGI-E66-T'
      OR NOT gridex_ediel_transport.accepted_by_server_v1(p_company_id, m.id)))
    -- Z03, även med historik och från ombud, och Z03C
    OR EXISTS (SELECT FROM gridex_received_sources.switch_originals x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_received_sources.switch_brp_source_bindings x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_received_sources.switch_contract_request_bindings x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM public.supplier_switch_requests x WHERE x.outbound_z03_message_id = m.id)
    OR EXISTS (SELECT FROM gridex_switch_cancellations.origins x WHERE x.message_id = m.id)
    -- Z08
    OR EXISTS (SELECT FROM gridex_supply_rescission.outbound_operations x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_bilateral_prodat.outbound_operations x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_outbound_dispatch.originals x WHERE x.message_id = m.id)
    -- Z09
    OR EXISTS (SELECT FROM gridex_brp_changes.origins x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_received_sources.production_contract_origins x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_customer_life_events.originals x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_customer_masterdata.originals x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_requested_changes.origins x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_metering_method_changes.origins x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_metering_method_changes.recovery_receipts x WHERE x.message_id = m.id)
    -- Z13 och Z18
    OR EXISTS (SELECT FROM gridex_service_permission.origins x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM public.metering_permissions x WHERE m.id IN (x.outbound_z13_message_id, x.outbound_z18_message_id))
    OR EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests x WHERE x.outbox_message_id = m.id)
    OR EXISTS (SELECT FROM public.ediel_energy_sharing_s_relations x WHERE x.end_outbox_message_id = m.id)
    -- Rättade meddelanden och AI-listor
    OR EXISTS (SELECT FROM gridex_received_sources.prodat_recovery_messages x WHERE x.message_id = m.id)
    OR EXISTS (SELECT FROM gridex_ai_processing.outbound_origin_bindings x WHERE x.message_id = m.id)))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.bound_to_origin_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Svar: not_applicable (meddelandet är inte bundet, kopia med ny referens gäller) eller queued.
CREATE FUNCTION public.ediel_requeue_bound_outbound_v1(p_company_id uuid, p_outbox_id uuid, p_actor_user_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE o public.ediel_outbox%ROWTYPE; m public.ediel_messages%ROWTYPE; g gridex_ediel_transport.reservations%ROWTYPE;
  h gridex_outbound_dispatch.reservations%ROWTYPE; v_evidence jsonb; v_log uuid; v_previous text;
BEGIN
  IF p_company_id IS NULL OR p_outbox_id IS NULL OR p_actor_user_id IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'ediel_requeue_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.user_profiles u WHERE u.id = p_actor_user_id AND u.user_status = 'active')
     OR NOT EXISTS (SELECT FROM public.company_memberships cm WHERE cm.company_id = p_company_id AND cm.user_id = p_actor_user_id AND cm.status = 'active' AND cm.is_active)
     OR NOT (coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.send'), false)
          OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'ediel.send'), false)) THEN
    RAISE EXCEPTION 'ediel_requeue_actor_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Samma ordning på låsen som omkön med ny referens och det automatiska försöket: meddelandet, journalerna, raderna.
  LOCK TABLE public.ediel_messages IN ROW EXCLUSIVE MODE;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_requeue_outbox_not_found' USING ERRCODE = '22023'; END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR m.direction <> 'outbound' OR m.raw_payload IS NULL THEN
    RAISE EXCEPTION 'ediel_requeue_message_not_found' USING ERRCODE = '22023';
  END IF;
  IF NOT gridex_ediel_transport.bound_to_origin_v1(p_company_id, m.id) THEN RETURN jsonb_build_object('state', 'not_applicable'); END IF;
  PERFORM FROM gridex_outbound_dispatch.originals WHERE message_id = m.id FOR UPDATE;
  SELECT * INTO h FROM gridex_outbound_dispatch.reservations WHERE message_id = m.id FOR UPDATE;
  SELECT * INTO g FROM gridex_ediel_transport.reservations WHERE message_id = m.id FOR UPDATE;
  PERFORM FROM public.ediel_outbox x WHERE x.company_id = p_company_id AND x.ediel_message_id = m.id ORDER BY x.id FOR UPDATE;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id AND ediel_message_id = m.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_requeue_outbox_changed' USING ERRCODE = '40001'; END IF;
  IF o.status NOT IN ('blocked', 'failed', 'sent', 'delivery_uncertain') OR m.status = 'cancelled'
     OR EXISTS (SELECT FROM gridex_ediel_local_wait.policies_v1 p WHERE p.message_id = m.id) THEN
    RAISE EXCEPTION 'ediel_requeue_status_not_requeueable' USING ERRCODE = '22023';
  END IF;
  PERFORM FROM public.ediel_manual_review_items i WHERE i.company_id = p_company_id AND i.ediel_message_id = m.id
    AND i.issue_type IN ('ediel_withdrawal_watch', 'ediel_resend_contact') FOR SHARE;
  v_evidence := public.gridex_ediel_resend_evidence_v1(p_company_id, p_outbox_id);
  IF v_evidence IS NULL OR v_evidence ->> 'blocker' IS NOT NULL THEN
    RAISE EXCEPTION '%', coalesce(v_evidence ->> 'blocker', 'ediel_requeue_message_not_found') USING ERRCODE = '22023';
  END IF;
  IF gridex_ediel_transport.accepted_by_server_v1(p_company_id, m.id) THEN
    RAISE EXCEPTION 'ediel_requeue_accepted_by_server' USING ERRCODE = '22023';
  END IF;

  -- Det gamla försöket och dess utfall står kvar. Bara reservationen släpps, så att ett nytt försök kan börja.
  IF g.message_id IS NOT NULL AND g.state <> 'released' THEN
    UPDATE gridex_ediel_transport.reservations SET state = 'released' WHERE message_id = m.id AND attempt_id = g.attempt_id;
  END IF;
  IF h.message_id IS NOT NULL AND h.state <> 'released' THEN
    UPDATE gridex_outbound_dispatch.reservations SET state = 'released' WHERE message_id = m.id AND attempt_id = h.attempt_id;
    INSERT INTO gridex_outbound_dispatch.events (message_id, attempt_id, company_id, environment, kind, facts)
    VALUES (m.id, h.attempt_id, p_company_id, m.environment, 'released',
      jsonb_build_object('proof', CASE WHEN (v_evidence ->> 'uncertain')::boolean THEN 'counterparty_confirmed_missing' ELSE 'file_never_left' END))
    ON CONFLICT (attempt_id, kind) DO NOTHING;
  END IF;
  -- En handläggare har beslutat om ett nytt försök nu, så räkningen av misslyckade försök börjar om.
  DELETE FROM gridex_ediel_transport.unsent_retries_v1 WHERE outbox_id = o.id;
  v_previous := o.status;
  UPDATE public.ediel_outbox SET status = 'queued', queued_at = clock_timestamp(), last_error = NULL, blocked_reason = NULL, blocked_at = NULL,
      locked_at = NULL, locked_by = NULL, updated_by = p_actor_user_id, updated_at = clock_timestamp()
    WHERE id = o.id RETURNING * INTO o;
  IF NOT FOUND OR o.status <> 'queued' THEN RAISE EXCEPTION 'ediel_requeue_status_not_requeueable' USING ERRCODE = '22023'; END IF;
  -- Köhämtningen hoppar över en gammal väntan, och ärendet om osänt meddelande är besvarat.
  DELETE FROM public.ediel_smtp_throttle_waits WHERE outbox_id = o.id AND company_id = p_company_id;
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = clock_timestamp(), updated_at = clock_timestamp(),
      metadata = t.metadata || jsonb_build_object('closedBy', 'ediel_outbox_requeued')
    WHERE t.company_id = p_company_id AND t.metadata ->> 'edielMessageId' = m.id::text AND t.task_type = 'ediel_outbox_unsent'
      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required');
  IF FOUND AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'ediel_outbox_unsent'
      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required') AND t.metadata ->> 'environment' = m.environment) THEN
    UPDATE public.ediel_drift_alarms a SET status = 'resolved', resolved_at = clock_timestamp()
      WHERE a.company_id = p_company_id AND a.environment = m.environment AND a.alarm_kind = 'outbox_unsent' AND a.status = 'open';
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_outbox', o.id::text, 'ediel_outbox.requeue_same_message', jsonb_build_object('status', v_previous),
    jsonb_build_object('status', 'queued'), jsonb_build_object('rule', 'NY.03', 'reason', btrim(p_reason), 'messageId', m.id,
      'previousAttemptId', coalesce(g.attempt_id, h.attempt_id), 'mayHaveLeft', (v_evidence ->> 'uncertain')::boolean, 'contact', v_evidence -> 'contact'))
  RETURNING id INTO v_log;
  RETURN jsonb_build_object('state', 'queued', 'requeueId', v_log, 'messageId', m.id, 'outboxId', o.id, 'interchangeReference', m.interchange_reference);
END $$;
REVOKE ALL ON FUNCTION public.ediel_requeue_bound_outbound_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_requeue_bound_outbound_v1(uuid, uuid, uuid, text) TO service_role;

DO $patch$
DECLARE item record; def text; body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.gridex_ediel_resend_evidence_v1(uuid,uuid)',
     E'  ELSIF v_uncertain THEN\n',
     E'  ELSIF v_uncertain AND gridex_ediel_transport.accepted_by_server_v1(p_company_id, m.id) AND gridex_ediel_transport.bound_to_origin_v1(p_company_id, m.id) THEN\n    v_blocker := ''ediel_requeue_accepted_by_server'';\n  ELSIF v_uncertain THEN\n'),
    ('public.ediel_requeue_outbound_new_interchange_v1(uuid,uuid,uuid,text,text,text,uuid)',
     E'  -- Samma affärsinnehåll, men varje egen reserverad referens är ny.\n',
     E'  IF gridex_ediel_transport.bound_to_origin_v1(p_company_id, m.id) THEN\n    RAISE EXCEPTION ''ediel_requeue_keeps_message'' USING ERRCODE = ''22023'';\n  END IF;\n\n  -- Samma affärsinnehåll, men varje egen reserverad referens är ny.\n')
  ) AS patches(target, before, after) LOOP
    SELECT pg_get_functiondef(p.oid), p.prosrc INTO STRICT def, body FROM pg_proc p WHERE p.oid = item.target::regprocedure;
    IF array_length(string_to_array(body, item.before), 1) <> 2 THEN RAISE EXCEPTION 'ediel_requeue_predecessor_changed: %', item.target; END IF;
    EXECUTE replace(def, item.before, item.after);
  END LOOP;
END $patch$;
COMMIT;
