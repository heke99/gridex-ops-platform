-- r4456: NY.03, TR-05
-- Ett eget affärsmeddelande är bundet till sitt underlag med meddelandets id, referens och kontrollsumma: ändringen
-- bakom en Z09, bytet bakom en Z03, medgivandet bakom en Z13 och så vidare. En kopia med ny referens är en annan fil
-- och kan inte bära underlaget. NY.03 tillåter att samma meddelande sänds om när det inte kom fram.
--
-- 1. Kom filen säkert inte iväg, eller har motparten bekräftat att den saknas, köas samma rad och samma fil igen.
-- 2. Det gäller också när vår e-postserver har tagit emot filen (P27 avsnitt 4.1). Det gamla försöket och dess kvitto ändras
--    aldrig. Omkön får en egen rad, och nästa sändning får ett eget försök med ett eget kvitto.
-- 3. Svarar motparten innan den omköade filen har sänts, stoppas sändningen under samma lås som försöket.
-- 4. Efter motpartens besked räknas bara nya försök när systemet bedömer om filen kan ha lämnat oss.
-- 5. En nekande CONTRL efter en ny sändning med samma referens kan gälla en dubblett (T avsnitt 4.2.1). En person avgör.
-- 6. En UTILTS-fil sänds om bara efter överenskommelse (U avsnitt 3.6.13).
-- 7. En kopia med ny referens stoppas för bundna meddelanden. Kvittenser och obundna meddelanden köas om som förut.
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

-- En rad per omkö av samma fil. may_have_left: filen kan ha lämnat oss, och motparten har bekräftat att den saknas.
CREATE TABLE gridex_ediel_transport.same_file_requeues_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.ediel_messages(id) ON DELETE CASCADE,
  outbox_id uuid NOT NULL,
  may_have_left boolean NOT NULL,
  previous_attempt_id uuid,
  previous_sent_at timestamptz,
  actor_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  stopped_at timestamptz
);
CREATE INDEX same_file_requeues_v1_message_idx ON gridex_ediel_transport.same_file_requeues_v1 (company_id, message_id, created_at);
ALTER TABLE gridex_ediel_transport.same_file_requeues_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_transport.same_file_requeues_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_transport.same_file_requeues_v1 FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE gridex_ediel_transport.same_file_requeues_v1 IS
  'Omkö av samma fil. Stopped_at anges när motparten svarade innan filen sändes igen.';

-- När motpartens senaste besked om att filen saknas ledde till en omkö. Tidigare försök är avgjorda.
CREATE FUNCTION gridex_ediel_transport.confirmed_missing_at_v1(p_company_id uuid, p_message_id uuid) RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT max(q.created_at) FROM gridex_ediel_transport.same_file_requeues_v1 q
    WHERE q.company_id = p_company_id AND q.message_id = p_message_id AND q.may_have_left AND q.stopped_at IS NULL
$$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.confirmed_missing_at_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Som uncertain_delivery_at_v1, men försök före motpartens besked är avgjorda och räknas inte.
CREATE FUNCTION gridex_ediel_transport.uncertain_since_confirmed_v1(p_company_id uuid, p_message_id uuid) RETURNS timestamptz
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_confirmed timestamptz := gridex_ediel_transport.confirmed_missing_at_v1(p_company_id, p_message_id);
BEGIN
  IF v_confirmed IS NULL THEN RETURN gridex_ediel_transport.uncertain_delivery_at_v1(p_company_id, p_message_id); END IF;
  RETURN (SELECT max(x.at) FROM (
    SELECT coalesce(a.observed_at, a.entered_at) AS at FROM gridex_ediel_transport.attempts a
      WHERE a.company_id = p_company_id AND a.message_id = p_message_id
        AND (a.classification IN ('accepted', 'partial', 'unknown') OR (a.entered_at IS NOT NULL AND a.observed_at IS NULL))
    UNION ALL
    SELECT coalesce(r.observed_at, e.observed_at) FROM gridex_outbound_dispatch.events e
      LEFT JOIN gridex_outbound_dispatch.events r ON r.attempt_id = e.attempt_id AND r.company_id = e.company_id AND r.message_id = e.message_id AND r.kind = 'provider_result'
      WHERE e.company_id = p_company_id AND e.message_id = p_message_id AND e.kind = 'provider_call_entered'
        AND (r.facts ->> 'classification' IN ('all_rejected', 'explicit_negative', 'pre_connect_negative')) IS NOT TRUE
    UNION ALL
    SELECT m.message_sent_at FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = p_message_id
    UNION ALL
    SELECT o.sent_at FROM public.ediel_outbox o WHERE o.company_id = p_company_id AND o.ediel_message_id = p_message_id
    UNION ALL
    SELECT o.updated_at FROM public.ediel_outbox o WHERE o.company_id = p_company_id AND o.ediel_message_id = p_message_id AND o.status = 'delivery_uncertain'
  ) x WHERE x.at > v_confirmed);
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.uncertain_since_confirmed_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Motparten saknar filen, och e-postservern har inte tagit emot den igen.
CREATE FUNCTION gridex_ediel_transport.resend_pending_v1(p_company_id uuid, p_message_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT c.at IS NOT NULL
    AND NOT EXISTS (SELECT FROM gridex_ediel_transport.attempts a WHERE a.company_id = p_company_id AND a.message_id = p_message_id
      AND a.classification = 'accepted' AND a.observed_at > c.at)
    AND NOT EXISTS (SELECT FROM gridex_outbound_dispatch.events e WHERE e.company_id = p_company_id AND e.message_id = p_message_id
      AND e.kind = 'provider_result' AND e.facts ->> 'classification' = 'accepted' AND e.observed_at > c.at)
  FROM (SELECT gridex_ediel_transport.confirmed_missing_at_v1(p_company_id, p_message_id) AS at) c
$$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.resend_pending_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Kvittot som gäller: det nya när filen är sänd igen, annars det senaste. Utan omkö är listan orörd.
CREATE FUNCTION gridex_ediel_transport.current_receipts_v1(p_company_id uuid, p_message_id uuid, p_receipts jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_confirmed timestamptz := gridex_ediel_transport.confirmed_missing_at_v1(p_company_id, p_message_id); v_new jsonb;
BEGIN
  IF v_confirmed IS NULL THEN RETURN p_receipts; END IF;
  SELECT jsonb_agg(v) INTO v_new FROM jsonb_array_elements(p_receipts) v WHERE (v ->> 'observedAt')::timestamptz > v_confirmed;
  RETURN coalesce(v_new, (SELECT jsonb_build_array(v) FROM jsonb_array_elements(p_receipts) v ORDER BY (v ->> 'observedAt')::timestamptz DESC LIMIT 1), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.current_receipts_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Prövas direkt före sändningen, i samma transaktion som försöket. Låset hindrar att ett svar sparas samtidigt.
-- Gäller bara omköade meddelanden, som samma fil eller som kopia med ny referens.
CREATE FUNCTION gridex_ediel_transport.require_requeue_unanswered_v1(p_company_id uuid, p_message_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM gridex_ediel_transport.same_file_requeues_v1 q WHERE q.company_id = p_company_id AND q.message_id = p_message_id)
     AND NOT EXISTS (SELECT FROM public.ediel_messages m WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.requeue_of_message_id IS NOT NULL) THEN
    RETURN;
  END IF;
  LOCK TABLE public.ediel_messages IN SHARE ROW EXCLUSIVE MODE;
  IF gridex_ediel_transport.counterparty_answered_v1(p_company_id, p_message_id) THEN
    RAISE EXCEPTION 'ediel_requeue_answered' USING ERRCODE = 'GX665';
  END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.require_requeue_unanswered_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Arbetarens fråga om en omköad rad som den håller. Svar: none (inte omköad), pending (motparten saknar filen, sänd den),
-- requeued (omköad av annat skäl), stopped (motparten har svarat, raden är avslutad) eller not_owned.
CREATE FUNCTION public.gridex_settle_ediel_requeue_v1(p_company_id uuid, p_outbox_id uuid, p_send_attempt_id uuid, p_worker_id text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE o public.ediel_outbox%ROWTYPE; m public.ediel_messages%ROWTYPE; q gridex_ediel_transport.same_file_requeues_v1%ROWTYPE; v_sent timestamptz;
BEGIN
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id;
  IF NOT FOUND THEN RETURN 'not_owned'; END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_owned'; END IF;
  PERFORM FROM gridex_outbound_dispatch.originals WHERE message_id = m.id FOR UPDATE;
  PERFORM FROM gridex_outbound_dispatch.reservations WHERE message_id = m.id FOR UPDATE;
  PERFORM FROM gridex_ediel_transport.reservations WHERE message_id = m.id FOR UPDATE;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id FOR UPDATE;
  IF o.status IS DISTINCT FROM 'sending' OR o.current_send_attempt_id IS DISTINCT FROM p_send_attempt_id OR o.locked_by IS DISTINCT FROM p_worker_id THEN
    RETURN 'not_owned';
  END IF;
  SELECT * INTO q FROM gridex_ediel_transport.same_file_requeues_v1 x
    WHERE x.company_id = p_company_id AND x.message_id = m.id AND x.outbox_id = o.id AND x.stopped_at IS NULL ORDER BY x.created_at DESC LIMIT 1;
  IF NOT FOUND AND m.requeue_of_message_id IS NULL THEN RETURN 'none'; END IF;
  -- Har den nya filen redan sänts, eller är det oklart, gäller de vanliga reglerna för försöket.
  IF q.id IS NOT NULL AND EXISTS (SELECT FROM gridex_ediel_transport.uncertain_since_confirmed_v1(p_company_id, m.id) u WHERE u > q.created_at) THEN RETURN 'requeued'; END IF;
  IF q.id IS NULL AND gridex_ediel_transport.uncertain_delivery_at_v1(p_company_id, m.id) IS NOT NULL THEN RETURN 'requeued'; END IF;
  IF NOT gridex_ediel_transport.counterparty_answered_v1(p_company_id, m.id) THEN
    RETURN CASE WHEN gridex_ediel_transport.resend_pending_v1(p_company_id, m.id) THEN 'pending' ELSE 'requeued' END;
  END IF;

  -- Den första filen kom fram. Den nya sänds inte, och den gamla sändningen gäller igen.
  UPDATE gridex_ediel_transport.reservations r SET state = 'released' FROM gridex_ediel_transport.attempts a
    WHERE r.message_id = m.id AND r.state = 'prepared' AND a.id = r.attempt_id AND a.entered_at IS NULL AND a.owner ->> 'sendAttemptId' = p_send_attempt_id::text;
  INSERT INTO gridex_outbound_dispatch.events (message_id, attempt_id, company_id, environment, kind, facts)
    SELECT m.id, r.attempt_id, p_company_id, m.environment, 'released', jsonb_build_object('proof', 'entry_never_committed')
      FROM gridex_outbound_dispatch.reservations r JOIN gridex_outbound_dispatch.attempts a ON a.id = r.attempt_id
      WHERE r.message_id = m.id AND r.state = 'prepared' AND a.owner ->> 'sendAttemptId' = p_send_attempt_id::text
    ON CONFLICT (attempt_id, kind) DO NOTHING;
  UPDATE gridex_outbound_dispatch.reservations r SET state = 'released' FROM gridex_outbound_dispatch.attempts a
    WHERE r.message_id = m.id AND r.state = 'prepared' AND a.id = r.attempt_id AND a.owner ->> 'sendAttemptId' = p_send_attempt_id::text;
  UPDATE gridex_ediel_transport.same_file_requeues_v1 SET stopped_at = clock_timestamp()
    WHERE company_id = p_company_id AND message_id = m.id AND stopped_at IS NULL AND created_at >= coalesce(q.created_at, 'infinity');
  v_sent := q.previous_sent_at;
  UPDATE public.ediel_outbox SET status = CASE WHEN v_sent IS NULL THEN 'superseded' ELSE 'sent' END, sent_at = v_sent,
      last_error = 'Motparten har svarat. Filen sändes inte igen.', locked_at = NULL, locked_by = NULL, updated_at = clock_timestamp()
    WHERE id = o.id;
  DELETE FROM public.ediel_smtp_throttle_waits WHERE outbox_id = o.id AND company_id = p_company_id;
  INSERT INTO public.audit_logs (company_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, 'ediel_outbox', o.id::text, 'ediel_outbox.requeue_answered', jsonb_build_object('status', o.status),
    jsonb_build_object('status', CASE WHEN v_sent IS NULL THEN 'superseded' ELSE 'sent' END),
    jsonb_build_object('rule', 'NY.03', 'messageId', m.id, 'requeueId', q.id, 'system_actor', 'ediel_outbox'));
  RETURN 'stopped';
END $$;
REVOKE ALL ON FUNCTION public.gridex_settle_ediel_requeue_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_settle_ediel_requeue_v1(uuid, uuid, uuid, text) TO service_role;

-- Uppgiften ska synas även när meddelandet saknar kund.
CREATE UNIQUE INDEX customer_operation_tasks_ediel_contrl_after_resend_uidx ON public.customer_operation_tasks (company_id, (metadata ->> 'inboundEdielMessageId'))
  WHERE task_type = 'ediel_contrl_after_resend';
DO $task$
DECLARE previous text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO STRICT previous FROM pg_constraint
    WHERE conrelid = 'public.customer_operation_tasks'::regclass AND conname = 'customer_operation_tasks_customer_id_state_check';
  EXECUTE format('ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check,
    ADD CONSTRAINT customer_operation_tasks_customer_id_state_check CHECK ((%s) OR (company_id IS NOT NULL AND task_type = ''ediel_contrl_after_resend''
      AND metadata ->> ''source'' IS NOT DISTINCT FROM ''ediel_contrl_after_resend'' AND metadata ->> ''inboundEdielMessageId'' IS NOT NULL)) NOT VALID', previous);
END $task$;
ALTER TABLE public.customer_operation_tasks VALIDATE CONSTRAINT customer_operation_tasks_customer_id_state_check;

-- T avsnitt 4.2.1: mottagaren avvisar den senaste av två filer med samma referens. En nekande CONTRL efter att samma fil
-- har sänts igen kan därför betyda att den första togs emot. Svar: null (vanlig avvisning), open, rejected eller first_received.
CREATE FUNCTION public.gridex_hold_contrl_after_resend_v1(p_company_id uuid, p_ack_message_id uuid, p_message_id uuid, p_outbound_request_id uuid, p_context jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_message uuid := p_message_id; v_confirmed timestamptz; v_outbox uuid; v_attempt uuid; v_decision text;
BEGIN
  IF v_message IS NULL THEN
    SELECT m.id INTO v_message FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.direction = 'outbound' AND m.outbound_request_id = p_outbound_request_id
      AND m.message_family NOT IN ('CONTRL', 'APERAK', 'UTILTS_ERR') ORDER BY m.message_sent_at DESC NULLS LAST, m.id DESC LIMIT 1;
  END IF;
  v_confirmed := gridex_ediel_transport.confirmed_missing_at_v1(p_company_id, v_message);
  IF v_confirmed IS NULL OR gridex_ediel_transport.uncertain_since_confirmed_v1(p_company_id, v_message) IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT FROM public.ediel_messages a WHERE a.id = p_ack_message_id AND a.company_id = p_company_id AND a.direction = 'inbound' AND a.message_family = 'CONTRL') THEN
    RAISE EXCEPTION 'ediel_contrl_hold_answer_required' USING ERRCODE = '22023';
  END IF;
  SELECT o.id, o.current_send_attempt_id INTO v_outbox, v_attempt FROM gridex_ediel_transport.same_file_requeues_v1 q JOIN public.ediel_outbox o ON o.id = q.outbox_id AND o.company_id = q.company_id
    WHERE q.company_id = p_company_id AND q.message_id = v_message ORDER BY q.created_at DESC LIMIT 1;
  INSERT INTO public.ediel_manual_review_items (company_id, ediel_message_id, issue_type, title, description, status, payload)
  VALUES (p_company_id, p_ack_message_id, 'ediel_contrl_after_resend', 'Nekande CONTRL efter ny sändning',
    'Samma fil har sänts två gånger. Den första kan ha tagits emot. Kontakta motparten och avgör svaret på sidan för sändningsförsöket.', 'open',
    jsonb_build_object('originalMessageId', v_message, 'outboxId', v_outbox, 'sendAttemptId', v_attempt, 'context', coalesce(p_context, '{}'::jsonb)))
  ON CONFLICT (ediel_message_id, issue_type) DO NOTHING;
  SELECT i.payload #>> '{decision,outcome}' INTO v_decision FROM public.ediel_manual_review_items i
    WHERE i.company_id = p_company_id AND i.ediel_message_id = p_ack_message_id AND i.issue_type = 'ediel_contrl_after_resend';
  IF v_decision IS NULL THEN
    INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, metadata)
    SELECT p_company_id, c.id, 'ediel_contrl_after_resend', 'open', 'urgent', 'Nekande CONTRL efter ny sändning: avgör om den första filen togs emot',
      'Samma fil har sänts två gånger, eftersom motparten saknade den. Den första kan ha tagits emot ändå, och då avvisas den andra som en dubblett. Kontakta motparten och avgör svaret. Tills dess räknas inget som avvisat.',
      jsonb_build_object('source', 'ediel_contrl_after_resend', 'inboundEdielMessageId', p_ack_message_id, 'edielMessageId', v_message, 'outboxId', v_outbox, 'sendAttemptId', v_attempt)
    FROM public.ediel_messages m LEFT JOIN public.customers c ON c.id = m.customer_id AND c.company_id = m.company_id
    WHERE m.id = v_message AND m.company_id = p_company_id
    ON CONFLICT (company_id, (metadata ->> 'inboundEdielMessageId')) WHERE task_type = 'ediel_contrl_after_resend' DO NOTHING;
  END IF;
  RETURN coalesce(v_decision, 'open');
END $$;
REVOKE ALL ON FUNCTION public.gridex_hold_contrl_after_resend_v1(uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_hold_contrl_after_resend_v1(uuid, uuid, uuid, uuid, jsonb) TO service_role;

-- Den fysiska CONTRL-filen avgör. En nekande CONTRL efter en ny sändning får inte avvisa något utan ett beslut.
CREATE FUNCTION gridex_ediel_transport.require_decided_contrl_v1(p_company_id uuid, p_ack_message_id uuid, p_message_id uuid) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF gridex_ediel_transport.confirmed_missing_at_v1(p_company_id, p_message_id) IS NOT NULL
     AND gridex_ediel_transport.uncertain_since_confirmed_v1(p_company_id, p_message_id) IS NOT NULL
     AND EXISTS (SELECT FROM public.ediel_messages a WHERE a.id = p_ack_message_id AND a.company_id = p_company_id AND a.message_family = 'CONTRL'
       AND gridex_ack_authority.wire_v1(a.raw_payload) ->> 'uciAction' = '4')
     AND NOT EXISTS (SELECT FROM public.ediel_manual_review_items i WHERE i.company_id = p_company_id AND i.ediel_message_id = p_ack_message_id
       AND i.issue_type = 'ediel_contrl_after_resend' AND i.payload #>> '{decision,outcome}' = 'rejected') THEN
    RAISE EXCEPTION 'ediel_contrl_after_resend_undecided' USING ERRCODE = 'GX665';
  END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.require_decided_contrl_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Personens beslut. first_received: den första filen togs emot, så inget är avvisat. rejected: motparten avvisar innehållet.
-- Samma beslut får upprepas, så att en avbruten avvisning kan slutföras. Ett annat beslut nekas.
CREATE FUNCTION public.gridex_decide_contrl_after_resend_v1(p_company_id uuid, p_ack_message_id uuid, p_actor_user_id uuid, p_outcome text, p_note text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE i public.ediel_manual_review_items%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR NOT EXISTS (SELECT FROM public.user_profiles u WHERE u.id = p_actor_user_id AND u.user_status = 'active')
     OR NOT EXISTS (SELECT FROM public.company_memberships cm WHERE cm.company_id = p_company_id AND cm.user_id = p_actor_user_id AND cm.status = 'active' AND cm.is_active)
     OR NOT (coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.send'), false)
          OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'ediel.send'), false)) THEN
    RAISE EXCEPTION 'ediel_contrl_decision_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('first_received', 'rejected') OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ediel_contrl_decision_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.ediel_manual_review_items x
    WHERE x.company_id = p_company_id AND x.ediel_message_id = p_ack_message_id AND x.issue_type = 'ediel_contrl_after_resend' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_contrl_decision_not_found' USING ERRCODE = 'P0002'; END IF;
  IF i.payload #>> '{decision,outcome}' IS NOT NULL THEN
    IF i.payload #>> '{decision,outcome}' <> p_outcome THEN RAISE EXCEPTION 'ediel_contrl_decision_made' USING ERRCODE = '22023'; END IF;
    RETURN i.payload;
  END IF;
  UPDATE public.ediel_manual_review_items x SET status = 'resolved', updated_at = clock_timestamp(),
      payload = x.payload || jsonb_build_object('decision', jsonb_build_object('outcome', p_outcome, 'note', btrim(p_note), 'decidedBy', p_actor_user_id, 'decidedAt', clock_timestamp()))
    WHERE x.id = i.id RETURNING * INTO i;
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE t.company_id = p_company_id AND t.task_type = 'ediel_contrl_after_resend' AND t.metadata ->> 'inboundEdielMessageId' = p_ack_message_id::text
      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required');
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_manual_review_item', i.id::text, 'ediel_contrl_after_resend_decided', jsonb_build_object('outcome', p_outcome),
    jsonb_build_object('note', btrim(p_note), 'ackMessageId', p_ack_message_id, 'messageId', i.payload ->> 'originalMessageId'));
  RETURN i.payload;
END $$;
REVOKE ALL ON FUNCTION public.gridex_decide_contrl_after_resend_v1(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_decide_contrl_after_resend_v1(uuid, uuid, uuid, text, text) TO service_role;

-- Bevakningen av affärssvaret räknas från den nya sändningen. Bindningen till den första står kvar oförändrad.
CREATE FUNCTION gridex_business_expectations.reanchor_after_resend_v1(p_message public.ediel_messages, p_expectation_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE v_receipt jsonb; v_plan jsonb; v_at timestamptz; v_due timestamptz;
BEGIN
  IF gridex_ediel_transport.confirmed_missing_at_v1(p_message.company_id, p_message.id) IS NULL THEN RETURN; END IF;
  v_receipt := gridex_ediel_transport.accepted_source_projection_current_v1(p_message);
  v_at := (v_receipt ->> 'observedAt')::timestamptz; v_plan := v_receipt -> 'businessExpectationPlan';
  IF v_at IS NULL OR NOT EXISTS (SELECT FROM public.ediel_business_expectations x WHERE x.id = p_expectation_id AND x.company_id = p_message.company_id
      AND v_at > (x.metadata ->> 'anchorAt')::timestamptz) THEN RETURN; END IF;
  IF jsonb_typeof(v_plan) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'ediel_expectation_prepared_policy_missing'; END IF;
  IF v_plan ->> 'timerKind' = 'internal_sender_watch' THEN
    v_due := CASE v_plan ->> 'unit' WHEN 'minutes' THEN v_at + make_interval(mins => (v_plan ->> 'offset')::integer)
      WHEN 'calendar_days' THEN ((v_at AT TIME ZONE 'Europe/Stockholm') + make_interval(days => (v_plan ->> 'offset')::integer)) AT TIME ZONE 'Europe/Stockholm' END;
    IF v_due IS NULL THEN RAISE EXCEPTION 'ediel_expectation_timer_unit_invalid'; END IF;
    IF v_plan ->> 'holidayShift' = 'sfs1930_173' THEN v_due := gridex_business_expectations.shift_due_to_business_day_v1(v_due, v_plan -> 'nonWorkingDates');
    ELSIF v_plan ->> 'holidayShift' IS NOT NULL THEN RAISE EXCEPTION 'ediel_expectation_holiday_shift_invalid'; END IF;
  END IF;
  UPDATE public.ediel_business_expectations x SET due_at = v_due, updated_at = clock_timestamp(),
      status = CASE WHEN x.status = 'manual_review' AND x.metadata ? 'expiredAt' THEN 'pending' ELSE x.status END,
      metadata = (x.metadata - 'expiredAt') || jsonb_build_object('anchorAt', v_at, 'transportAttemptId', v_receipt ->> 'attemptId', 'preparedPolicy', v_plan -> 'policy', 'previousAnchorAt', x.metadata -> 'anchorAt')
    WHERE x.id = p_expectation_id;
END $$;
REVOKE ALL ON FUNCTION gridex_business_expectations.reanchor_after_resend_v1(public.ediel_messages, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Svar: not_applicable (meddelandet är inte bundet, kopia med ny referens gäller) eller queued.
CREATE FUNCTION public.ediel_requeue_bound_outbound_v1(p_company_id uuid, p_outbox_id uuid, p_actor_user_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE o public.ediel_outbox%ROWTYPE; m public.ediel_messages%ROWTYPE; g gridex_ediel_transport.reservations%ROWTYPE;
  h gridex_outbound_dispatch.reservations%ROWTYPE; v_evidence jsonb; v_log uuid; v_previous text; v_sent timestamptz; v_left boolean; v_requeue uuid;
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
  -- Utan motpartens besked kommer bara en fil som säkert är kvar hos oss hit.
  v_left := (v_evidence ->> 'uncertain')::boolean;

  -- Det gamla försöket och dess utfall står kvar. Bara reservationen släpps, så att ett nytt försök kan börja.
  IF g.message_id IS NOT NULL AND g.state <> 'released' THEN
    UPDATE gridex_ediel_transport.reservations SET state = 'released' WHERE message_id = m.id AND attempt_id = g.attempt_id;
  END IF;
  IF h.message_id IS NOT NULL AND h.state <> 'released' THEN
    UPDATE gridex_outbound_dispatch.reservations SET state = 'released' WHERE message_id = m.id AND attempt_id = h.attempt_id;
    INSERT INTO gridex_outbound_dispatch.events (message_id, attempt_id, company_id, environment, kind, facts)
    VALUES (m.id, h.attempt_id, p_company_id, m.environment, 'released',
      jsonb_build_object('proof', CASE WHEN v_left THEN 'counterparty_confirmed_missing' ELSE 'file_never_left' END))
    ON CONFLICT (attempt_id, kind) DO NOTHING;
  END IF;
  -- En handläggare har beslutat om ett nytt försök nu, så räkningen av misslyckade försök börjar om.
  DELETE FROM gridex_ediel_transport.unsent_retries_v1 WHERE outbox_id = o.id;
  v_previous := o.status; v_sent := coalesce(o.sent_at, CASE WHEN o.status = 'sent' THEN m.message_sent_at END);
  INSERT INTO gridex_ediel_transport.same_file_requeues_v1 (company_id, message_id, outbox_id, may_have_left, previous_attempt_id, previous_sent_at, actor_user_id)
  VALUES (p_company_id, m.id, o.id, v_left, coalesce(g.attempt_id, h.attempt_id), v_sent, p_actor_user_id) RETURNING id INTO v_requeue;
  UPDATE public.ediel_outbox SET status = 'queued', sent_at = NULL, payload = coalesce(payload, '{}'::jsonb) || jsonb_build_object('requeueId', v_requeue), queued_at = clock_timestamp(), last_error = NULL, blocked_reason = NULL, blocked_at = NULL,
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
  VALUES (p_company_id, p_actor_user_id, 'ediel_outbox', o.id::text, 'ediel_outbox.requeue_same_message', jsonb_build_object('status', v_previous, 'sent_at', v_sent),
    jsonb_build_object('status', 'queued'), jsonb_build_object('rule', 'NY.03', 'reason', btrim(p_reason), 'messageId', m.id,
      'previousAttemptId', coalesce(g.attempt_id, h.attempt_id), 'mayHaveLeft', v_left, 'contact', v_evidence -> 'contact'))
  RETURNING id INTO v_log;
  RETURN jsonb_build_object('state', 'queued', 'requeueId', v_log, 'messageId', m.id, 'outboxId', o.id, 'interchangeReference', m.interchange_reference);
END $$;
REVOKE ALL ON FUNCTION public.ediel_requeue_bound_outbound_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_requeue_bound_outbound_v1(uuid, uuid, uuid, text) TO service_role;

DO $patch$
DECLARE item record; def text; body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    -- Bara försök efter motpartens besked räknas.
    ('public.gridex_ediel_resend_evidence_v1(uuid,uuid)', 'gridex_ediel_transport.uncertain_delivery_at_v1(', 'gridex_ediel_transport.uncertain_since_confirmed_v1('),
    ('public.gridex_ediel_outbox_possibly_delivered_v1(uuid[],uuid)', 'gridex_ediel_transport.uncertain_delivery_at_v1(', 'gridex_ediel_transport.uncertain_since_confirmed_v1('),
    ('gridex_ediel_transport.retry_unsent_v1(uuid,uuid,text,text,boolean)', 'gridex_ediel_transport.uncertain_delivery_at_v1(', 'gridex_ediel_transport.uncertain_since_confirmed_v1('),
    -- U avsnitt 3.6.13: en UTILTS-fil sänds om bara efter överenskommelse.
    ('public.gridex_ediel_resend_evidence_v1(uuid,uuid)',
     E'v_blocker := ''ediel_requeue_contact_not_sufficient'';\n',
     E'v_blocker := ''ediel_requeue_contact_not_sufficient'';\n    ELSIF m.message_family IN (''UTILTS'', ''UTILTS_ERR'') AND v_contact ->> ''resendAgreed'' IS DISTINCT FROM ''true'' THEN v_blocker := ''ediel_requeue_agreement_required'';\n'),
    ('public.ediel_requeue_outbound_new_interchange_v1(uuid,uuid,uuid,text,text,text,uuid)',
     E'  -- Samma affärsinnehåll, men varje egen reserverad referens är ny.\n',
     E'  IF gridex_ediel_transport.bound_to_origin_v1(p_company_id, m.id) THEN\n    RAISE EXCEPTION ''ediel_requeue_keeps_message'' USING ERRCODE = ''22023'';\n  END IF;\n\n  -- Samma affärsinnehåll, men varje egen reserverad referens är ny.\n'),
    -- Svar från motparten prövas direkt före varje sändning av ett omköat meddelande.
    ('gridex_ediel_transport.mutate_v1(jsonb)', E'AND r->>''proceed''=''true'' THEN\n',
     E'AND r->>''proceed''=''true'' THEN\n  PERFORM gridex_ediel_transport.require_requeue_unanswered_v1((p_input->>''companyId'')::uuid,(p_input->>''messageId'')::uuid);\n'),
    ('gridex_outbound_dispatch.mutate_v1(jsonb)', E'AND r->>''proceed''=''true'' THEN\n',
     E'AND r->>''proceed''=''true'' THEN\n  PERFORM gridex_ediel_transport.require_requeue_unanswered_v1((p_input->>''companyId'')::uuid,(p_input->>''messageId'')::uuid);\n'),
    -- Kvittot som gäller efter en ny sändning.
    ('gridex_ediel_transport.accepted_source_projection_current_v1(public.ediel_messages)', E'  LIMIT 2\n',
     E'  LIMIT (CASE WHEN gridex_ediel_transport.confirmed_missing_at_v1(p_company_id,p_message_id) IS NULL THEN 2 END)\n'),
    ('gridex_ediel_transport.accepted_source_projection_current_v1(public.ediel_messages)', E' IF jsonb_array_length(candidates)=0 THEN RETURN NULL;END IF;\n',
     E' candidates:=gridex_ediel_transport.current_receipts_v1(p_company_id,p_message_id,candidates);\n IF jsonb_array_length(candidates)=0 THEN RETURN NULL;END IF;\n'),
    ('public.gridex_ediel_accepted_transport_projection_v1(uuid,text,uuid,uuid)', E' RETURN gridex_ediel_transport.accepted_source_basis_v1(m);\n',
     E' IF gridex_ediel_transport.resend_pending_v1(p_company_id,p_message_id) THEN RETURN NULL;END IF;\n RETURN gridex_ediel_transport.accepted_source_basis_v1(m);\n'),
    ('gridex_ediel_transport.mutate_before_national_rescission_v1(jsonb)', 'OR gridex_ediel_transport.accepted_source_basis_v1(m) IS NOT NULL THEN',
     'OR (gridex_ediel_transport.accepted_source_basis_v1(m) IS NOT NULL AND NOT gridex_ediel_transport.resend_pending_v1(c,mid)) THEN'),
    ('gridex_ediel_transport.mutate_before_recovery_execution_phase_v1(jsonb)', 'OR gridex_ediel_transport.accepted_source_basis_v1(m) IS NOT NULL THEN',
     'OR (gridex_ediel_transport.accepted_source_basis_v1(m) IS NOT NULL AND NOT gridex_ediel_transport.resend_pending_v1(c,mid)) THEN'),
    -- Bevakningarna av affärssvaret.
    ('gridex_business_expectations.mutate_v1(jsonb)', E'   PERFORM gridex_business_expectations.reconcile_v1(b.expectation_id);\n',
     E'   PERFORM gridex_business_expectations.reanchor_after_resend_v1(m,b.expectation_id);\n   PERFORM gridex_business_expectations.reconcile_v1(b.expectation_id);\n'),
    ('gridex_business_expectations.mutate_v1(jsonb)', 'AND entered_at IS NOT NULL ORDER BY observed_at,id LIMIT 1;',
     'AND entered_at IS NOT NULL AND (observed_at > gridex_ediel_transport.confirmed_missing_at_v1(c,mid)) IS NOT FALSE ORDER BY observed_at,id LIMIT 1;'),
    ('gridex_method_expectations.mutate_before_requested_method_original_v1(jsonb)', 'AND own.accepted_basis=accepted)',
     'AND (own.accepted_basis=accepted OR (own.accepted_basis->>''observedAt'')::timestamptz < gridex_ediel_transport.confirmed_missing_at_v1(c,mid)))'),
    -- En nekande CONTRL efter en ny sändning avvisar inget förrän en person har avgjort den.
    ('gridex_ack_authority.apply_v1(uuid,text,uuid,uuid,uuid)', E' result:=gridex_ack_authority.apply_before_physical_outcomes_v1(',
     E' PERFORM gridex_ediel_transport.require_decided_contrl_v1(c,ack_id,source_id);\n result:=gridex_ack_authority.apply_before_physical_outcomes_v1(')
  ) AS patches(target, before, after) LOOP
    SELECT pg_get_functiondef(p.oid), p.prosrc INTO STRICT def, body FROM pg_proc p WHERE p.oid = item.target::regprocedure;
    IF array_length(string_to_array(body, item.before), 1) <> 2 THEN RAISE EXCEPTION 'ediel_requeue_predecessor_changed: %', item.target; END IF;
    EXECUTE replace(def, item.before, item.after);
  END LOOP;
END $patch$;
COMMIT;
