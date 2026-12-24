-- SV.11, IN.09: innehållet i ett PRODAT till fel mottagare ska bort även ur ändringsloggen när meddelandet töms.
--
-- Ändringsloggens rader om originalet har hela raden före och efter varje ändring. Raderna står kvar med tid, händelse,
-- person, id och övriga fält. Bara de tre fälten med innehåll byts mot en markering med kontrollsumma, tid och skäl.
-- Det sker bara i tömningen, efter att svaret är bekräftat sänt, och bara för det meddelandet. Raderingen är fortfarande AV.
-- Ingen utlösare, behörighet eller policy på ändringsloggen ändras.
SET lock_timeout = '5s';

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
   WHERE e.source_message_id = p_source AND NOT e.is_copy FOR UPDATE OF e;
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
  UPDATE gridex_unattributed_intake.wrong_recipient_erasures SET log_redacted_at = coalesce(log_redacted_at, clock_timestamp()), log_rows = coalesce(log_rows, 0) + v_rows WHERE source_message_id = p_source AND NOT is_copy;
  RETURN v_rows;
END
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.redact_wrong_recipient_values_v1(jsonb, timestamptz), gridex_unattributed_intake.redact_wrong_recipient_log_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Räknar delar av ett mejl som är exakt meddelandet. NULL betyder att mejlet bär något annat, eller att det inte kan
-- läsas säkert: text, en annan bilaga, ett okänt format eller rader som inte är rubriker. Tomma delar räknas inte.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.message_parts_v1(m public.inbound_email_messages, p_part text, p_wire text, p_depth integer DEFAULT 0) RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE wire constant text := gridex_unattributed_intake.wire_view_v1(p_wire); source text := replace(p_part, E'\r\n', E'\n'); split integer; head text; body text; boundary text; encoding text; pieces text[]; piece text; n integer; total integer := 0;
BEGIN
  IF source IS NULL OR nullif(wire, '') IS NULL OR p_depth > 4 THEN RETURN NULL; END IF;
  IF gridex_unattributed_intake.wire_view_v1(source) = wire THEN RETURN 1; END IF;
  IF source ~ '^\s*$' THEN RETURN 0; END IF;
  split := CASE WHEN left(source, 1) = E'\n' THEN 1 ELSE strpos(source, E'\n\n') END;
  head := CASE WHEN split = 0 THEN source ELSE left(source, split) END;
  body := CASE split WHEN 0 THEN '' WHEN 1 THEN substr(source, 2) ELSE substr(source, split + 2) END;
  IF head ~ E'(^|\n)(?![!-9;-~]+:|[ \t]+[^ \t\n]|\n|$)' THEN RETURN NULL; END IF;
  head := regexp_replace(head, E'\n[ \t]+', ' ', 'g');
  IF head ~* E'(^|\n)content-type:[ \t]*multipart/' THEN
    IF head ~* E'(^|\n)content-type:[ \t]*multipart/(encrypted|signed)' THEN RETURN NULL; END IF;
    boundary := coalesce(substring(head FROM E'(?i)(?:^|\n)content-type:[^\n]*;[ \t]*boundary="([^"\n]+)"'), substring(head FROM E'(?i)(?:^|\n)content-type:[^\n]*;[ \t]*boundary=([^";\\s]+)'));
    IF boundary IS NULL THEN RETURN NULL; END IF;
    boundary := '--' || regexp_replace(boundary, '([^A-Za-z0-9])', '\\\1', 'g');
    pieces := regexp_split_to_array(E'\n' || body || E'\n', E'\n' || boundary || E'--[ \t]*(?=\n)');
    IF cardinality(pieces) <> 2 OR pieces[2] !~ '^\s*$' THEN RETURN NULL; END IF;
    pieces := regexp_split_to_array(pieces[1] || E'\n', E'\n' || boundary || E'[ \t]*(?=\n)');
    -- Texten före första delen visas inte av ett mejlprogram. Bara den vanliga standardraden godtas.
    IF pieces[1] !~* '^\s*(this is a multi-?part message in mime format\.?)?\s*$' THEN RETURN NULL; END IF;
    FOREACH piece IN ARRAY pieces[2:] LOOP
      n := gridex_unattributed_intake.message_parts_v1(m, substr(piece, 2), p_wire, p_depth + 1);
      IF n IS NULL THEN RETURN NULL; END IF;
      total := total + n;
    END LOOP;
    RETURN total;
  END IF;
  IF body ~ '^\s*$' THEN RETURN 0; END IF;
  encoding := lower(substring(head FROM E'(?i)(?:^|\n)content-transfer-encoding:[ \t]*([a-z0-9-]+)'));
  IF encoding IN ('base64', 'quoted-printable') THEN
    -- Samma avkodning som i mottagningen, prövad på bara den här delen.
    m.raw_email := 'content-transfer-encoding: ' || encoding || E'\n\n' || body;
    IF ltrim(gridex_unattributed_intake.encoded_wire_view_v1(m, wire), E'\x01') = wire THEN RETURN 1; END IF;
    RETURN NULL;
  END IF;
  IF gridex_unattributed_intake.wire_view_v1(body) = wire THEN RETURN 1; END IF;
  RETURN NULL;
END
$$;

-- Sant bara när mejlet inte bär något annat än meddelandet. Ett krypterat mejl prövas i klartext, och brevet får då inte
-- ha någon annan del än den krypterade.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.mail_is_only_message_v1(p_mail uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE m public.inbound_email_messages%rowtype; source text; plain text[]; split integer;
BEGIN
  SELECT * INTO m FROM public.inbound_email_messages WHERE id = p_mail;
  source := replace(m.raw_email, E'\r\n', E'\n');
  split := strpos(source, E'\n\n');
  IF split > 0 AND regexp_replace(left(source, split), E'\n[ \t]+', ' ', 'g') ~* E'(^|\n)content-type:[ \t]*application/(x-)?pkcs7-mime' THEN
    IF substr(source, split + 2) !~ '^[A-Za-z0-9+/=\s]*$' THEN RETURN false; END IF;
    SELECT array_agg(a.raw_text) INTO plain FROM public.inbound_email_attachments a
     WHERE a.inbound_email_message_id = m.id AND a.filename = 'smime.p7m' AND a.mime_type = 'application/pkcs7-mime' AND nullif(a.raw_text, '') IS NOT NULL
       AND a.metadata ->> 'securityStatus' = 'decrypted' AND a.metadata ->> 'encryptedPayloadRef' = 'inbound-smime://' || left(gridex_unattributed_intake.sha_v1(m.raw_email), 32);
    IF cardinality(plain) IS DISTINCT FROM 1 THEN RETURN false; END IF;
    source := plain[1];
  END IF;
  RETURN coalesce(gridex_unattributed_intake.message_parts_v1(m, source, m.raw_edifact_payload) > 0, false);
END
$$;

-- Id för ärendet om ett mejl som ska ligga kvar. Samma mejl ger alltid samma id.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.wrong_recipient_kept_case_v1(p_mail uuid) RETURNS uuid
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$ SELECT overlay(overlay(md5('ediel_wrong_recipient_mail_kept:' || p_mail::text) PLACING '5' FROM 13) PLACING 'a' FROM 17)::uuid $$;

-- Mejlen vars svar är bekräftat sända och vars innehåll finns kvar: originalets mejl och omsända kopior av samma
-- utväxling. Samma urval används för kön och en gång till under lås. ours: mottagaren har blivit vår sedan svaret.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.wrong_recipient_erasure_due_v1(p_mail uuid DEFAULT NULL) RETURNS TABLE(mail_id uuid, source_id uuid, is_copy boolean, payload_hash text, ack_id uuid, ack_sent_at timestamptz, ours boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  WITH answered AS (
    SELECT m.id, m.raw_payload, b.inbound_email_message_id mail_id, b.payload_hash, a.id ack_id, a.message_sent_at ack_sent_at, s.evidence #>> '{identities,legalReceiver,id}' receiver
      FROM gridex_ediel_common_header.sources s
      JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id = s.source_message_id
      JOIN public.ediel_messages m ON m.id = s.source_message_id AND m.company_id IS NULL AND m.direction = 'inbound'
      JOIN public.ediel_messages a ON a.related_message_id = m.id AND a.company_id = s.company_id AND a.direction = 'outbound' AND a.message_family = 'APERAK'
        AND a.ack_outcome = 'negative' AND a.message_sent_at IS NOT NULL
     WHERE s.status = 'ready' AND s.evidence ->> 'basis' = 'legal_receiver_unknown'
       -- Ett svar som ännu inte är sänt, eller vars körad inte är avslutad, behöver originalet.
       AND NOT EXISTS (SELECT FROM public.ediel_messages r WHERE r.related_message_id = m.id AND r.direction = 'outbound' AND r.status <> 'cancelled' AND r.message_sent_at IS NULL)
       AND NOT EXISTS (SELECT FROM public.ediel_messages r JOIN public.ediel_outbox o ON o.ediel_message_id = r.id WHERE r.related_message_id = m.id AND r.direction = 'outbound' AND o.status NOT IN ('sent', 'superseded'))
       AND (NOT m.requires_contrl OR EXISTS (SELECT FROM public.ediel_messages c WHERE c.related_message_id = m.id AND c.direction = 'outbound' AND c.message_family = 'CONTRL' AND c.message_sent_at IS NOT NULL))
  ), mails AS (
    SELECT x.mail_id, x.id, false is_copy, x.payload_hash, x.ack_id, x.ack_sent_at, x.receiver FROM answered x WHERE x.raw_payload IS NOT NULL
       -- Mejlet får inte bära något annat meddelande.
       AND NOT EXISTS (SELECT FROM public.ediel_messages o WHERE o.inbound_email_message_id = x.mail_id AND o.id <> x.id AND o.direction = 'inbound')
    UNION ALL
    SELECT copy, x.id, true, x.payload_hash, x.ack_id, x.ack_sent_at, x.receiver FROM answered x CROSS JOIN LATERAL gridex_unattributed_intake.wrong_recipient_copies_v1(x.id) copy
  )
  SELECT q.mail_id, q.id, q.is_copy, q.payload_hash, q.ack_id, q.ack_sent_at, gridex_unattributed_intake.own_party_v1(q.receiver) IS NOT FALSE
    FROM mails q
   WHERE (p_mail IS NULL OR q.mail_id = p_mail)
     AND NOT EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e WHERE e.inbound_email_message_id = q.mail_id)
     AND NOT EXISTS (SELECT FROM public.inbound_email_messages child WHERE child.split_parent_id = q.mail_id)
     -- Ett mejl som ska ligga kvar har redan fått sitt ärende.
     AND NOT EXISTS (SELECT FROM public.ediel_unresolved_items k WHERE k.id = gridex_unattributed_intake.wrong_recipient_kept_case_v1(q.mail_id))
$$;

-- Tömmer de mejl och original vars alla svar är bekräftat sända. Säker att köra om. Ett mejl som inte går att tömma
-- stoppar inte de andra. Bär mejlet annat än meddelandet, eller är mottagaren numera vår, rörs det inte och blir ett ärende.
CREATE OR REPLACE FUNCTION public.ediel_erase_wrong_recipient_content_v1(p_limit integer DEFAULT 25) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE candidate record; due record; log_rows integer; erased integer := 0; kept integer := 0; failures jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT FROM public.ediel_wrong_recipient_erasure_settings WHERE enabled) THEN RETURN jsonb_build_object('enabled', false, 'erased', 0, 'kept', 0, 'failures', failures); END IF;
  FOR candidate IN
    SELECT d.mail_id, d.source_id FROM gridex_unattributed_intake.wrong_recipient_erasure_due_v1() d
      LEFT JOIN gridex_unattributed_intake.wrong_recipient_erasure_failures f ON f.inbound_email_message_id = d.mail_id
     ORDER BY f.failed_at NULLS FIRST, d.ack_sent_at, d.source_id, d.is_copy, d.mail_id
     LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
  LOOP
    BEGIN
      PERFORM FROM public.ediel_messages WHERE id = candidate.source_id FOR UPDATE;
      PERFORM FROM public.inbound_email_messages WHERE id = candidate.mail_id FOR UPDATE;
      PERFORM FROM public.ediel_outbox o JOIN public.ediel_messages r ON r.id = o.ediel_message_id WHERE r.related_message_id = candidate.source_id AND r.direction = 'outbound' ORDER BY o.id FOR UPDATE OF o;
      -- Allt prövas igen under lås.
      SELECT * INTO due FROM gridex_unattributed_intake.wrong_recipient_erasure_due_v1(candidate.mail_id);
      CONTINUE WHEN NOT FOUND;
      IF due.ours OR NOT gridex_unattributed_intake.mail_is_only_message_v1(due.mail_id) THEN
        INSERT INTO public.ediel_unresolved_items (id, company_id, source_message_id, inbound_email_message_id, environment, issue_type, severity, status, reason, message_family, message_code, extracted_identifiers)
          SELECT gridex_unattributed_intake.wrong_recipient_kept_case_v1(due.mail_id), NULL, m.id, due.mail_id, m.environment, 'ediel_wrong_recipient_mail_kept', CASE WHEN due.ours THEN 'critical' ELSE 'warning' END, 'open',
            CASE WHEN due.ours THEN 'Mottagaren finns numera hos oss, men meddelandet har redan besvarats som fel mottagare. Innehållet är därför inte borttaget och brevet ligger kvar i brevlådan. Avgör vem meddelandet gäller.'
              ELSE 'Meddelandet hade fel mottagare och är besvarat, men mejlet bär även annat, till exempel text eller en bilaga. Innehållet är därför inte borttaget och brevet ligger kvar i brevlådan. Läs mejlet och avgör vad som ska göras.' END,
            m.message_family, m.message_code, jsonb_build_object('inboundEmailMessageId', due.mail_id) FROM public.ediel_messages m WHERE m.id = due.source_id
          ON CONFLICT (id) DO NOTHING;
        kept := kept + 1;
        CONTINUE;
      END IF;
      INSERT INTO gridex_unattributed_intake.wrong_recipient_erasures (inbound_email_message_id, source_message_id, is_copy, ack_message_id, ack_sent_at, payload_sha256, raw_message_sha256)
        SELECT i.id, due.source_id, due.is_copy, due.ack_id, due.ack_sent_at, due.payload_hash, i.raw_message_sha256 FROM public.inbound_email_messages i WHERE i.id = due.mail_id;
      UPDATE public.ediel_message_payloads SET raw_payload = NULL, encrypted_payload = NULL, status = 'erased', updated_at = now()
       WHERE company_id IS NULL AND (inbound_email_message_id = due.mail_id OR (NOT due.is_copy AND ediel_message_id = due.source_id));
      UPDATE public.inbound_email_attachments SET raw_text = NULL WHERE inbound_email_message_id = due.mail_id;
      UPDATE public.inbound_ediel_parse_results SET raw_payload = NULL, parsed_payload = '{}'::jsonb, validation_report = '{}'::jsonb WHERE inbound_email_message_id = due.mail_id;
      UPDATE public.inbound_email_messages SET raw_email = NULL, raw_edifact_payload = NULL, body_text = NULL, body_html = NULL, error_message = NULL, match_status = 'wrong_recipient_erased',
        match_payload = jsonb_build_object('sourceMessageId', due.source_id, 'authorizesBusinessEffect', false), updated_at = now() WHERE id = due.mail_id;
      IF due.is_copy THEN
        -- Kopian har inget eget original och därför inga rader om innehållet i ändringsloggen.
        INSERT INTO public.ediel_message_events (ediel_message_id, company_id, event_type, event_status, message, payload)
          VALUES (due.source_id, NULL, 'manual_note', 'success', 'Innehållet är borttaget ur en omsänd kopia av meddelandet.',
            jsonb_build_object('rule', 'SV.11', 'payloadSha256', due.payload_hash, 'ackMessageId', due.ack_id, 'inboundEmailMessageId', due.mail_id));
      ELSE
        UPDATE public.ediel_messages SET raw_payload = NULL, parsed_payload = '{}'::jsonb, validation_report = '{}'::jsonb, updated_at = now() WHERE id = due.source_id;
        -- Tömningen ovan skrev en sista kopia i ändringsloggen. Den och de äldre kopiorna tas bort här, i samma transaktion.
        log_rows := gridex_unattributed_intake.redact_wrong_recipient_log_v1(due.source_id);
        INSERT INTO public.ediel_message_events (ediel_message_id, company_id, event_type, event_status, message, payload)
          VALUES (due.source_id, NULL, 'manual_note', 'success', 'Innehållet är borttaget ur meddelandet, mejlet och ändringsloggen, för mottagaren var fel och svaret är sänt.',
            jsonb_build_object('rule', 'SV.11', 'payloadSha256', due.payload_hash, 'ackMessageId', due.ack_id, 'redactedLogRows', log_rows));
      END IF;
      DELETE FROM gridex_unattributed_intake.wrong_recipient_erasure_failures WHERE inbound_email_message_id = due.mail_id;
      erased := erased + 1;
    EXCEPTION WHEN OTHERS THEN
      failures := failures || jsonb_build_object('sourceMessageId', candidate.source_id, 'reason', left(SQLERRM, 200));
      INSERT INTO gridex_unattributed_intake.wrong_recipient_erasure_failures AS f (inbound_email_message_id, failed_at) VALUES (candidate.mail_id, clock_timestamp())
        ON CONFLICT (inbound_email_message_id) DO UPDATE SET failed_at = excluded.failed_at, attempts = f.attempts + 1;
    END;
  END LOOP;
  RETURN jsonb_build_object('enabled', true, 'erased', erased, 'kept', kept, 'failures', failures);
END
$$;

REVOKE ALL ON FUNCTION gridex_unattributed_intake.message_parts_v1(public.inbound_email_messages, text, text, integer), gridex_unattributed_intake.mail_is_only_message_v1(uuid),
  gridex_unattributed_intake.wrong_recipient_erasure_due_v1(uuid), gridex_unattributed_intake.wrong_recipient_kept_case_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_erase_wrong_recipient_content_v1(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_erase_wrong_recipient_content_v1(integer) TO service_role;
