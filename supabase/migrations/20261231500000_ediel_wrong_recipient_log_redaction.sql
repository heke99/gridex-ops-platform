-- SV.11, IN.09: innehållet i ett PRODAT till fel mottagare ska bort även ur ändringsloggen när meddelandet töms.
--
-- Ändringsloggens rader om originalet har hela raden före och efter varje ändring. Raderna står kvar med tid, händelse,
-- person, id och övriga fält. Bara de tre fälten med innehåll byts mot en markering med kontrollsumma, tid och skäl.
-- Det sker bara i tömningen, efter att svaret är bekräftat sänt, och bara för det meddelandet. Raderingen är fortfarande AV.
-- Ingen utlösare, behörighet eller policy på ändringsloggen ändras.
SET lock_timeout = '5s';

DO $pin$
DECLARE actual text;
BEGIN
  SELECT md5(prosrc) INTO actual FROM pg_catalog.pg_proc WHERE oid = 'public.ediel_erase_wrong_recipient_content_v1(integer)'::regprocedure;
  IF actual IS DISTINCT FROM 'c6fe49240ff993c131eb84bcb1cff8e1' AND actual IS DISTINCT FROM 'fadaa79b80ccaaa7f676824af5bfd558' THEN
    RAISE EXCEPTION 'ediel_wrong_recipient_log_redaction_prerequisite_changed:%', actual USING ERRCODE = '55000';
  END IF;
END
$pin$;

ALTER TABLE gridex_unattributed_intake.wrong_recipient_erasures ADD COLUMN IF NOT EXISTS log_redacted_at timestamptz, ADD COLUMN IF NOT EXISTS log_rows integer;

-- Fälten med innehåll i en loggad rad, utbytta mot markeringar. Tomma fält och markeringar lämnas som de är.
-- Kontrollsumman är över texten i råa meddelandet, eller över fältets JSON-text i de andra två.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.redact_wrong_recipient_values_v1(p_values jsonb, p_at timestamptz) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN jsonb_typeof(p_values) = 'object' THEN p_values || coalesce((SELECT jsonb_object_agg(f.key, jsonb_build_object(
      'removed', true, 'rule', 'SV.11', 'reason', 'Meddelandet hade fel mottagare och svaret är sänt.', 'removedAt', to_jsonb(p_at),
      'sha256', encode(sha256(convert_to(CASE WHEN jsonb_typeof(f.value) = 'string' THEN f.value #>> '{}' ELSE f.value::text END, 'UTF8')), 'hex')))
    FROM jsonb_each(p_values) f
   WHERE f.key IN ('raw_payload', 'parsed_payload', 'validation_report') AND f.value NOT IN ('null'::jsonb, '{}'::jsonb)
     AND NOT (jsonb_typeof(f.value) = 'object' AND f.value @> '{"removed": true, "rule": "SV.11"}'::jsonb)), '{}'::jsonb) ELSE p_values END
$$;

-- Anropas bara av tömningen. Kräver kvittot, att originalet är tömt och att det saknar bolag. En andra körning ändrar inget.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.redact_wrong_recipient_log_v1(p_source uuid) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_at timestamptz; v_rows integer;
BEGIN
  SELECT e.erased_at INTO v_at FROM gridex_unattributed_intake.wrong_recipient_erasures e
    JOIN public.ediel_messages m ON m.id = e.source_message_id AND m.company_id IS NULL AND m.raw_payload IS NULL
    JOIN public.ediel_messages a ON a.id = e.ack_message_id AND a.related_message_id = m.id AND a.message_sent_at IS NOT NULL
   WHERE e.source_message_id = p_source FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_wrong_recipient_log_receipt_required' USING ERRCODE = '42501'; END IF;
  UPDATE public.audit_logs l SET old_values = gridex_unattributed_intake.redact_wrong_recipient_values_v1(l.old_values, v_at),
      new_values = gridex_unattributed_intake.redact_wrong_recipient_values_v1(l.new_values, v_at)
   WHERE l.company_id IS NULL AND l.entity_type = 'ediel_messages' AND l.entity_id = p_source::text
     AND (l.old_values, l.new_values) IS DISTINCT FROM (gridex_unattributed_intake.redact_wrong_recipient_values_v1(l.old_values, v_at), gridex_unattributed_intake.redact_wrong_recipient_values_v1(l.new_values, v_at));
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  -- En rad om meddelandet under ett bolag är oväntad. Då avbryts hela tömningen i stället för att lämna en kopia.
  IF EXISTS (SELECT FROM public.audit_logs l WHERE l.company_id IS NOT NULL AND l.entity_type = 'ediel_messages' AND l.entity_id = p_source::text) THEN
    RAISE EXCEPTION 'ediel_wrong_recipient_log_scope_conflict' USING ERRCODE = '55000';
  END IF;
  UPDATE gridex_unattributed_intake.wrong_recipient_erasures SET log_redacted_at = coalesce(log_redacted_at, clock_timestamp()), log_rows = coalesce(log_rows, 0) + v_rows WHERE source_message_id = p_source;
  RETURN v_rows;
END
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.redact_wrong_recipient_values_v1(jsonb, timestamptz), gridex_unattributed_intake.redact_wrong_recipient_log_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ediel_erase_wrong_recipient_content_v1(p_limit integer DEFAULT 25) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE due record; log_rows integer; erased integer := 0; failures jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT FROM public.ediel_wrong_recipient_erasure_settings WHERE enabled) THEN RETURN jsonb_build_object('enabled', false, 'erased', 0, 'failures', failures); END IF;
  FOR due IN
    SELECT m.id, b.inbound_email_message_id mail_id, b.parse_result_id, b.payload_hash, a.id ack_id, a.message_sent_at ack_sent_at
      FROM gridex_ediel_common_header.sources s
      JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id = s.source_message_id
      JOIN public.ediel_messages m ON m.id = s.source_message_id AND m.company_id IS NULL AND m.direction = 'inbound' AND m.raw_payload IS NOT NULL
      JOIN public.ediel_messages a ON a.related_message_id = m.id AND a.company_id = s.company_id AND a.direction = 'outbound' AND a.message_family = 'APERAK'
        AND a.ack_outcome = 'negative' AND a.message_sent_at IS NOT NULL
     WHERE s.status = 'ready' AND s.evidence ->> 'basis' = 'legal_receiver_unknown'
       AND NOT EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e WHERE e.source_message_id = m.id)
       -- Ett svar som ännu inte är sänt behöver originalet.
       AND NOT EXISTS (SELECT FROM public.ediel_messages r WHERE r.related_message_id = m.id AND r.direction = 'outbound' AND r.status <> 'cancelled' AND r.message_sent_at IS NULL)
       AND (NOT m.requires_contrl OR EXISTS (SELECT FROM public.ediel_messages c WHERE c.related_message_id = m.id AND c.direction = 'outbound' AND c.message_family = 'CONTRL' AND c.message_sent_at IS NOT NULL))
       -- Mejlet får inte bära något annat meddelande.
       AND NOT EXISTS (SELECT FROM public.ediel_messages o WHERE o.inbound_email_message_id = b.inbound_email_message_id AND o.id <> m.id AND o.direction = 'inbound')
       AND NOT EXISTS (SELECT FROM public.inbound_email_messages child WHERE child.split_parent_id = b.inbound_email_message_id)
     ORDER BY a.message_sent_at, m.id
     LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
  LOOP
    BEGIN
      PERFORM FROM public.ediel_messages WHERE id = due.id FOR UPDATE;
      INSERT INTO gridex_unattributed_intake.wrong_recipient_erasures (source_message_id, inbound_email_message_id, ack_message_id, ack_sent_at, payload_sha256, raw_message_sha256)
        SELECT due.id, due.mail_id, due.ack_id, due.ack_sent_at, due.payload_hash, i.raw_message_sha256 FROM public.inbound_email_messages i WHERE i.id = due.mail_id
        ON CONFLICT DO NOTHING;
      CONTINUE WHEN NOT FOUND;
      UPDATE public.ediel_message_payloads SET raw_payload = NULL, encrypted_payload = NULL, status = 'erased', updated_at = now()
       WHERE company_id IS NULL AND (inbound_email_message_id = due.mail_id OR ediel_message_id = due.id);
      UPDATE public.inbound_email_attachments SET raw_text = NULL WHERE inbound_email_message_id = due.mail_id;
      UPDATE public.inbound_ediel_parse_results SET raw_payload = NULL, parsed_payload = '{}'::jsonb, validation_report = '{}'::jsonb WHERE inbound_email_message_id = due.mail_id;
      UPDATE public.inbound_email_messages SET raw_email = NULL, raw_edifact_payload = NULL, body_text = NULL, body_html = NULL, error_message = NULL, match_status = 'wrong_recipient_erased',
        match_payload = jsonb_build_object('sourceMessageId', due.id, 'authorizesBusinessEffect', false), updated_at = now() WHERE id = due.mail_id;
      UPDATE public.ediel_messages SET raw_payload = NULL, parsed_payload = '{}'::jsonb, validation_report = '{}'::jsonb, updated_at = now() WHERE id = due.id;
      -- Tömningen ovan skrev en sista kopia i ändringsloggen. Den och de äldre kopiorna tas bort här, i samma transaktion.
      log_rows := gridex_unattributed_intake.redact_wrong_recipient_log_v1(due.id);
      INSERT INTO public.ediel_message_events (ediel_message_id, company_id, event_type, event_status, message, payload)
        VALUES (due.id, NULL, 'manual_note', 'success', 'Innehållet är borttaget ur meddelandet, mejlet och ändringsloggen, för mottagaren var fel och svaret är sänt.',
          jsonb_build_object('rule', 'SV.11', 'payloadSha256', due.payload_hash, 'ackMessageId', due.ack_id, 'redactedLogRows', log_rows));
      erased := erased + 1;
    EXCEPTION WHEN OTHERS THEN
      failures := failures || jsonb_build_object('sourceMessageId', due.id, 'reason', left(SQLERRM, 200));
    END;
  END LOOP;
  RETURN jsonb_build_object('enabled', true, 'erased', erased, 'failures', failures);
END
$$;
