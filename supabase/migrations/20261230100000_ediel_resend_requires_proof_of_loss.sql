-- NY.03, IN.14, E10, AV15: ett meddelande får bara sändas igen när det är bevisat att filen uteblev.
--
-- 1. gridex_ediel_transport.uncertain_delivery_at_v1: tiden för det senaste försök där filen kan ha
--    lämnat oss. Läses ur försöksjournalerna och kontaktärendena, inte ur radens status.
-- 2. gridex_ediel_resend_evidence_v1: om omsändningen är styrkt, och annars varför inte. Samma svar
--    används av omsändningen och av sidan.
-- 3. gridex_record_ediel_withdrawal_fact_v1 kräver kanal och vad motparten bekräftade. Saknas
--    återkallelsebevakning (CONTRL, eller ett tidigare osäkert försök) skapas ett kontaktärende.
-- 4. ediel_requeue_outbound_new_interchange_v1 kräver att motparten saknar filen. Ett mottaget svar
--    på originalet stoppar alltid. Kontakten sparas i omsändningens oföränderliga journal.
-- 5. gridex_read_ediel_outbox_reconciliation_attempt_v1 öppnar även en misslyckad eller blockerad
--    rad med ett tidigare osäkert försök, så att kontakten kan registreras där.
-- Funktionernas övriga kroppar är oförändrade. Behörigheterna behålls av CREATE OR REPLACE.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.ediel_outbound_requeues ADD COLUMN counterparty_contact jsonb;
-- Äldre omsändningar saknar kontakt och ändras inte. Därför prövas bara nya rader.
ALTER TABLE public.ediel_outbound_requeues ADD CONSTRAINT ediel_outbound_requeues_proof_of_loss
  CHECK ((original_status <> 'delivery_uncertain' AND counterparty_contact IS NULL) OR coalesce(counterparty_contact ->> 'outcome' = 'missing', false)) NOT VALID;
COMMENT ON COLUMN public.ediel_outbound_requeues.counterparty_contact IS
  'Kontakten där motparten bekräftade att filen saknas (NY.03). Null när filen aldrig kan ha lämnat oss.';

CREATE FUNCTION gridex_ediel_transport.uncertain_delivery_at_v1(p_company_id uuid, p_message_id uuid) RETURNS timestamptz
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT max(at) FROM (
    -- Säkert nekade försök räknas inte. Ett försök som började utan sparat utfall är osäkert.
    SELECT coalesce(a.observed_at, a.entered_at) AS at FROM gridex_ediel_transport.attempts a
      WHERE a.company_id = p_company_id AND a.message_id = p_message_id
        AND (a.classification IN ('accepted', 'partial', 'unknown') OR (a.entered_at IS NOT NULL AND a.observed_at IS NULL))
    UNION ALL
    SELECT coalesce(r.observed_at, e.observed_at) FROM gridex_outbound_dispatch.events e
      LEFT JOIN gridex_outbound_dispatch.events r ON r.attempt_id = e.attempt_id AND r.company_id = e.company_id AND r.message_id = e.message_id AND r.kind = 'provider_result'
      WHERE e.company_id = p_company_id AND e.message_id = p_message_id AND e.kind = 'provider_call_entered'
        AND (r.facts ->> 'classification' IN ('all_rejected', 'explicit_negative', 'pre_connect_negative')) IS NOT TRUE
    UNION ALL
    SELECT (a ->> 'uncertainAt')::timestamptz FROM public.ediel_manual_review_items i CROSS JOIN LATERAL jsonb_array_elements(i.payload -> 'attempts') a
      WHERE i.company_id = p_company_id AND i.ediel_message_id = p_message_id AND i.issue_type IN ('ediel_withdrawal_watch', 'ediel_resend_contact')
  ) uncertain
$$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.uncertain_delivery_at_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- blocker är null när en omsändning är styrkt. uncertain är true när filen kan ha lämnat oss.
CREATE FUNCTION public.gridex_ediel_resend_evidence_v1(p_company_id uuid, p_outbox_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE o public.ediel_outbox%ROWTYPE; m public.ediel_messages%ROWTYPE; v_current boolean; v_at timestamptz; v_uncertain boolean; v_contact jsonb; v_blocker text;
BEGIN
  SELECT * INTO o FROM public.ediel_outbox x WHERE x.id = p_outbox_id AND x.company_id = p_company_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO m FROM public.ediel_messages x WHERE x.id = o.ediel_message_id AND x.company_id = p_company_id AND x.direction = 'outbound';
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_current := 'delivery_uncertain' IN (o.status, m.status);
  v_at := gridex_ediel_transport.uncertain_delivery_at_v1(p_company_id, m.id);
  -- Radens status räcker inte: en misslyckad eller blockerad rad kan ha ett tidigare osäkert försök.
  v_uncertain := v_current OR (o.status IN ('failed', 'blocked') AND v_at IS NOT NULL);

  IF EXISTS (SELECT FROM public.ediel_outbound_requeues q WHERE q.company_id = p_company_id AND q.original_message_id = m.id) THEN
    v_blocker := 'ediel_requeue_already_superseded';
  -- Ett svar visar att filen kom fram. Ett positivt svar avslutar; ett negativt kräver ett rättat meddelande.
  ELSIF coalesce(m.contrl_status IN ('received', 'accepted', 'rejected', 'failed'), false)
     OR coalesce(m.aperak_status IN ('received', 'accepted', 'rejected', 'failed'), false)
     OR coalesce(m.utilts_err_status IN ('received', 'failed'), false)
     OR EXISTS (SELECT FROM public.ediel_messages a WHERE a.company_id = m.company_id AND a.environment = m.environment AND a.direction = 'inbound'
          AND (a.related_message_id = m.id OR a.original_message_id = m.id::text)) THEN
    v_blocker := 'ediel_requeue_acknowledged';
  ELSIF v_uncertain THEN
    -- Kontakten ska vara tagen efter det senaste osäkra försöket och, för en osäker rad, gälla just det försöket.
    SELECT i.payload -> 'contact' INTO v_contact FROM public.ediel_manual_review_items i
      WHERE i.company_id = p_company_id AND i.ediel_message_id = m.id AND i.issue_type IN ('ediel_withdrawal_watch', 'ediel_resend_contact')
        AND i.payload #>> '{contact,recordedBy}' IS NOT NULL AND i.payload #>> '{contact,channel}' IS NOT NULL
        AND i.payload #>> '{contact,confirmation}' IS NOT NULL
        AND (NOT v_current OR EXISTS (SELECT FROM jsonb_array_elements(i.payload -> 'attempts') a WHERE a ->> 'outboxId' = o.id::text
          AND a ->> 'attemptId' IS NOT DISTINCT FROM o.current_send_attempt_id::text))
        AND (i.payload #>> '{contact,contactedAt}')::timestamptz >= v_at
      ORDER BY (i.payload #>> '{contact,contactedAt}')::timestamptz DESC LIMIT 1;
    IF v_contact IS NULL THEN v_blocker := 'ediel_requeue_contact_required';
    ELSIF v_contact ->> 'outcome' IS DISTINCT FROM 'missing' THEN v_blocker := 'ediel_requeue_contact_not_sufficient';
    END IF;
  END IF;
  RETURN jsonb_build_object('messageId', m.id, 'attemptId', o.current_send_attempt_id, 'uncertain', v_uncertain, 'blocker', v_blocker, 'contact', v_contact);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_resend_evidence_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_resend_evidence_v1(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_record_ediel_withdrawal_fact_v1(p_company_id uuid, p_message_id uuid, p_kind text, p_facts jsonb, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_now constant timestamptz := clock_timestamp();
  item public.ediel_manual_review_items%ROWTYPE;
  v_text text;
  v_entry jsonb;
  v_uncertain jsonb;
  v_earlier timestamptz;
BEGIN
  IF p_actor_user_id IS NULL OR (public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE
     AND public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.write') IS NOT TRUE) THEN
    RAISE EXCEPTION 'withdrawal_watch_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('deadline','contact') OR jsonb_typeof(p_facts) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023';
  END IF;
  FOREACH v_text IN ARRAY CASE p_kind WHEN 'deadline' THEN ARRAY['expiresAt','agreementReference'] ELSE ARRAY['contactedAt','channel','counterpartyContact','reference','outcome','confirmation'] END LOOP
    IF nullif(btrim(p_facts ->> v_text), '') IS NULL OR length(p_facts ->> v_text) > 500 THEN
      RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023', DETAIL = v_text;
    END IF;
  END LOOP;
  IF p_kind = 'deadline' AND (jsonb_typeof(p_facts -> 'prescribed') IS DISTINCT FROM 'boolean' OR (p_facts ->> 'expiresAt')::timestamptz IS NULL) THEN
    RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023', DETAIL = 'prescribed';
  END IF;
  IF p_kind = 'contact' AND (p_facts ->> 'outcome' NOT IN ('received','missing','unknown') OR (p_facts ->> 'contactedAt')::timestamptz > v_now
     OR (p_facts ->> 'outcome' = 'received') IS DISTINCT FROM (nullif(p_facts ->> 'reportedReceivedAt', '') IS NOT NULL)
     OR (p_facts ->> 'reportedReceivedAt')::timestamptz > (p_facts ->> 'contactedAt')::timestamptz) THEN
    RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023', DETAIL = 'outcome';
  END IF;
  -- IN.14: hur kontakten togs och vad motparten bekräftade.
  IF p_kind = 'contact' AND (p_facts ->> 'channel' NOT IN ('phone','email','ediel_portal','other') OR length(btrim(p_facts ->> 'confirmation')) < 3) THEN
    RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023', DETAIL = 'confirmation';
  END IF;
  SELECT * INTO item FROM public.ediel_manual_review_items i
    WHERE i.company_id = p_company_id AND i.ediel_message_id = p_message_id AND i.issue_type = 'ediel_withdrawal_watch' FOR UPDATE;
  -- En CONTRL, en post utan sändningsförsök och en rad med ett tidigare osäkert försök kan sakna
  -- återkallelsebevakning. Kontakten registreras då i ett eget ärende för samma original.
  IF NOT FOUND AND p_kind = 'contact' THEN
    v_earlier := gridex_ediel_transport.uncertain_delivery_at_v1(p_company_id, p_message_id);
    SELECT jsonb_agg(jsonb_build_object('outboxId', o.id, 'attemptId', o.current_send_attempt_id,
        'uncertainAt', CASE WHEN 'delivery_uncertain' IN (o.status, m.status) THEN o.updated_at ELSE v_earlier END) ORDER BY o.updated_at, o.id)
      INTO v_uncertain FROM public.ediel_outbox o JOIN public.ediel_messages m ON m.id = o.ediel_message_id AND m.company_id = o.company_id
      WHERE o.company_id = p_company_id AND o.ediel_message_id = p_message_id AND m.direction = 'outbound'
        AND ('delivery_uncertain' IN (o.status, m.status) OR (o.status IN ('failed', 'blocked') AND v_earlier IS NOT NULL));
    IF v_uncertain IS NOT NULL THEN
      INSERT INTO public.ediel_manual_review_items AS i (company_id, ediel_message_id, issue_type, title, description, status, payload)
      SELECT m.company_id, m.id, 'ediel_resend_contact', 'Osäker leverans: kontakt före ny sändning',
          'Registrera kontakten med motparten. Den krävs innan meddelandet kan köas om.', 'open',
          jsonb_build_object('environment', m.environment, 'attempts', v_uncertain, 'history', '[]'::jsonb)
        FROM public.ediel_messages m WHERE m.id = p_message_id AND m.company_id = p_company_id
      -- Ett tidigare registrerat försök behåller sin tid; bara nya försök läggs till.
      ON CONFLICT (ediel_message_id, issue_type) DO UPDATE
        SET payload = jsonb_set(i.payload, '{attempts}', (i.payload -> 'attempts') || (SELECT coalesce(jsonb_agg(a), '[]'::jsonb) FROM jsonb_array_elements(v_uncertain) a
              WHERE NOT (i.payload -> 'attempts') @> jsonb_build_array(a - 'uncertainAt')))
        WHERE i.company_id = excluded.company_id
      RETURNING * INTO item;
    END IF;
  END IF;
  IF item.id IS NULL THEN RAISE EXCEPTION 'withdrawal_watch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_kind = 'contact' AND (p_facts ->> 'contactedAt')::timestamptz < (item.payload #>> '{attempts,0,uncertainAt}')::timestamptz THEN
    RAISE EXCEPTION 'withdrawal_watch_contact_before_attempt' USING ERRCODE = '22023';
  END IF;
  -- Ett dubbelt inskick av samma uppgift ger ingen ny historikrad.
  IF (item.payload -> p_kind) - ARRAY['recordedAt','recordedBy'] = p_facts THEN RETURN item.payload; END IF;
  v_entry := p_facts || jsonb_build_object('recordedAt', v_now, 'recordedBy', p_actor_user_id);
  UPDATE public.ediel_manual_review_items i
    SET status = 'in_review', updated_at = v_now,
        payload = i.payload || jsonb_build_object(p_kind, v_entry,
          'history', coalesce(i.payload -> 'history', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('kind', p_kind, 'facts', v_entry)))
    WHERE i.id = item.id RETURNING * INTO item;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_manual_review_item', item.id::text, 'ediel_withdrawal_' || p_kind || '_recorded', p_facts,
    jsonb_build_object('ediel_message_id', p_message_id, 'attempts', item.payload -> 'attempts'));
  RETURN item.payload;
END;
$$;

CREATE OR REPLACE FUNCTION public.ediel_requeue_outbound_new_interchange_v1(p_company_id uuid, p_outbox_id uuid, p_actor_user_id uuid, p_new_raw_payload text, p_new_interchange_reference text, p_reason text, p_owner_witness_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE o public.ediel_outbox%rowtype; m public.ediel_messages%rowtype; rec jsonb; cols text; k text;
  old_keys jsonb; new_keys jsonb; value_map jsonb := '{}'; restored text; i integer;
  new_message_id uuid := gen_random_uuid(); new_outbox_id uuid := gen_random_uuid(); journal_id uuid;
  v_evidence jsonb;
BEGIN
  IF p_company_id IS NULL OR p_outbox_id IS NULL OR p_actor_user_id IS NULL OR p_new_raw_payload IS NULL
     OR coalesce(p_new_interchange_reference, '') !~ '^[A-Za-z0-9]{1,14}$' OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'ediel_requeue_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.user_profiles u WHERE u.id = p_actor_user_id AND u.user_status = 'active')
     OR NOT EXISTS (SELECT FROM public.company_memberships cm WHERE cm.company_id = p_company_id AND cm.user_id = p_actor_user_id AND cm.status = 'active' AND cm.is_active)
     OR NOT (coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.send'), false)
          OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'ediel.send'), false)) THEN
    RAISE EXCEPTION 'ediel_requeue_actor_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Svar kopplas under ett tabellås på ediel_messages. Samma lås här, före radlåsen, ordnar de två:
  -- antingen ser omsändningen svaret, eller så är omsändningen klar innan svaret kopplas.
  LOCK TABLE public.ediel_messages IN ROW EXCLUSIVE MODE;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_requeue_outbox_not_found' USING ERRCODE = '22023'; END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR m.direction <> 'outbound' OR m.raw_payload IS NULL THEN
    RAISE EXCEPTION 'ediel_requeue_message_not_found' USING ERRCODE = '22023';
  END IF;
  IF NOT (o.status IN ('blocked', 'failed', 'delivery_uncertain') OR m.status = 'delivery_uncertain') THEN
    RAISE EXCEPTION 'ediel_requeue_status_not_requeueable' USING ERRCODE = '22023';
  END IF;

  -- NY.03, IN.14 och E10: beviset prövas efter radlåsen. Kontakten låses så att den inte ändras under tiden.
  PERFORM FROM public.ediel_manual_review_items i WHERE i.company_id = p_company_id AND i.ediel_message_id = m.id
    AND i.issue_type IN ('ediel_withdrawal_watch', 'ediel_resend_contact') FOR SHARE;
  v_evidence := public.gridex_ediel_resend_evidence_v1(p_company_id, p_outbox_id);
  IF v_evidence IS NULL OR v_evidence ->> 'blocker' IS NOT NULL THEN
    RAISE EXCEPTION '%', coalesce(v_evidence ->> 'blocker', 'ediel_requeue_message_not_found')
      USING ERRCODE = CASE WHEN v_evidence ->> 'blocker' = 'ediel_requeue_already_superseded' THEN '23505' ELSE '22023' END;
  END IF;

  -- Samma affärsinnehåll, men varje egen reserverad referens är ny.
  old_keys := gridex_ediel_wire_namespace.keys(m.raw_payload);
  new_keys := gridex_ediel_wire_namespace.keys(p_new_raw_payload);
  IF jsonb_array_length(old_keys) <> jsonb_array_length(new_keys) OR new_keys->0->>'kind' <> 'UNB'
     OR new_keys->0->>'value' IS DISTINCT FROM p_new_interchange_reference THEN
    RAISE EXCEPTION 'ediel_requeue_wire_references_not_new' USING ERRCODE = '22023';
  END IF;
  restored := p_new_raw_payload;
  FOR i IN 0 .. jsonb_array_length(old_keys) - 1 LOOP
    IF old_keys->i->>'kind' IS DISTINCT FROM new_keys->i->>'kind'
       OR (old_keys->i->>'kind' <> 'UNH' AND old_keys->i->>'application' IS DISTINCT FROM new_keys->i->>'application')
       OR old_keys->i->>'sender' IS DISTINCT FROM new_keys->i->>'sender'
       OR strpos(m.raw_payload, new_keys->i->>'value') > 0 THEN
      RAISE EXCEPTION 'ediel_requeue_wire_references_not_new' USING ERRCODE = '22023';
    END IF;
    restored := replace(restored, new_keys->i->>'value', old_keys->i->>'value');
    value_map := value_map || jsonb_build_object(old_keys->i->>'value', new_keys->i->>'value');
  END LOOP;
  IF restored IS DISTINCT FROM m.raw_payload THEN
    RAISE EXCEPTION 'ediel_requeue_business_content_changed' USING ERRCODE = '22023';
  END IF;

  -- Nytt meddelande: kopia utan identitet, tider, kvittens och sändresultat.
  -- related_message_id behålls; ersättningen markeras i requeue_of_message_id.
  rec := to_jsonb(m) - ARRAY['id', 'created_at', 'updated_at', 'sent_at', 'received_at', 'ack_status', 'processing_status',
      'mailbox_message_id', 'immutable_payload_hash', 'immutable_rendered_at', 'validation_report', 'last_error', 'requeue_of_message_id'];
  FOR k IN SELECT key FROM jsonb_each(rec) WHERE jsonb_typeof(value) = 'string' AND value_map ? (value #>> '{}') LOOP
    rec := jsonb_set(rec, ARRAY[k], to_jsonb(value_map->>(rec->>k)));
  END LOOP;
  rec := rec || jsonb_build_object('id', new_message_id, 'raw_payload', p_new_raw_payload, 'status', 'queued', 'requeue_of_message_id', m.id);
  -- Ersättaren bär sitt eget ägarvittne, aldrig originalets.
  IF m.message_family IN ('PRODAT', 'UTILTS', 'APERAK', 'UTILTS_ERR') THEN
    IF p_owner_witness_id IS NULL THEN RAISE EXCEPTION 'ediel_requeue_owner_witness_required' USING ERRCODE = '22023'; END IF;
    rec := jsonb_set(rec, '{execution_context_snapshot}',
      (CASE WHEN jsonb_typeof(rec->'execution_context_snapshot') = 'object' THEN rec->'execution_context_snapshot' ELSE '{}'::jsonb END)
        || jsonb_build_object('outboundOwnerWitnessId', p_owner_witness_id));
  ELSIF p_owner_witness_id IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_requeue_owner_witness_not_applicable' USING ERRCODE = '22023';
  END IF;
  SELECT string_agg(quote_ident(key), ',') INTO cols FROM jsonb_object_keys(rec) key;
  EXECUTE format('INSERT INTO public.ediel_messages(%s) SELECT %s FROM jsonb_populate_record(NULL::public.ediel_messages, $1)', cols, cols) USING rec;

  rec := (to_jsonb(o) - ARRAY['id', 'created_at', 'updated_at', 'sent_at', 'last_error', 'attempts', 'locked_at', 'locked_by'])
    || jsonb_build_object('id', new_outbox_id, 'ediel_message_id', new_message_id, 'status', 'queued', 'queued_at', now(),
      'lock_key', 'requeue:' || new_message_id::text, 'created_by', p_actor_user_id, 'updated_by', p_actor_user_id,
      'payload', coalesce(o.payload, '{}'::jsonb) || jsonb_build_object('requeueOfMessageId', m.id, 'requeueOfOutboxId', o.id));
  SELECT string_agg(quote_ident(key), ',') INTO cols FROM jsonb_object_keys(rec) key;
  EXECUTE format('INSERT INTO public.ediel_outbox(%s) SELECT %s FROM jsonb_populate_record(NULL::public.ediel_outbox, $1)', cols, cols) USING rec;

  INSERT INTO public.ediel_outbound_requeues (company_id, original_message_id, original_outbox_id, original_status, original_interchange_reference,
    new_message_id, new_outbox_id, new_interchange_reference, actor_user_id, reason, counterparty_contact)
  VALUES (p_company_id, m.id, o.id, CASE WHEN m.status = 'delivery_uncertain' THEN 'delivery_uncertain' ELSE o.status END, old_keys->0->>'value',
    new_message_id, new_outbox_id, p_new_interchange_reference, p_actor_user_id, btrim(p_reason), nullif(v_evidence -> 'contact', 'null'::jsonb))
  RETURNING id INTO journal_id;
  RETURN jsonb_build_object('requeueId', journal_id, 'messageId', new_message_id, 'outboxId', new_outbox_id,
    'interchangeReference', p_new_interchange_reference, 'renewedReferences', value_map);
END
$_$;

CREATE OR REPLACE FUNCTION public.gridex_read_ediel_outbox_reconciliation_attempt_v1(p_outbox_id uuid, p_claim_id uuid, p_company_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT jsonb_build_object(
    'outboxId', o.id, 'claimId', o.current_send_attempt_id,
    'messageId', o.ediel_message_id, 'environment', o.environment,
    'journalStatus', CASE
      WHEN j.matched = 0 THEN 'not_recorded'
      WHEN j.matched <> 1 THEN 'ambiguous'
      WHEN j.classification = 'accepted' AND j.entered IS NOT NULL AND j.observed IS NOT NULL THEN 'provider_accepted'
      WHEN j.entered IS NOT NULL THEN 'entered'
      ELSE 'prepared'
    END,
    'journalId', CASE WHEN j.matched = 1 THEN j.attempt_id END,
    'enteredAt', CASE WHEN j.matched = 1 THEN j.entered END,
    'observedAt', CASE WHEN j.matched = 1 THEN j.observed END)
  FROM public.ediel_outbox o
  CROSS JOIN LATERAL (
    SELECT count(*) AS matched, min(a.id::text) AS attempt_id, max(a.classification) AS classification,
           max(a.entered_at) AS entered, max(a.observed_at) AS observed
    FROM gridex_ediel_transport.attempts a
    WHERE a.company_id = o.company_id AND a.environment = o.environment
      AND a.message_id = o.ediel_message_id
      AND a.owner @> jsonb_build_object('kind','worker','outboxId',o.id,'sendAttemptId',o.current_send_attempt_id)
  ) j
  WHERE o.id = p_outbox_id AND o.current_send_attempt_id = p_claim_id
    AND o.company_id IS NOT NULL AND (p_company_id IS NULL OR o.company_id = p_company_id)
    AND (o.status = 'delivery_uncertain' OR (o.status IN ('failed', 'blocked')
      AND gridex_ediel_transport.uncertain_delivery_at_v1(o.company_id, o.ediel_message_id) IS NOT NULL))
$$;
