-- r4456 25.29: innehållet i ett andra mejl med samma utväxling till fel mottagare töms också (SV.11, IN.09).
-- Sedan 25.12 får det andra mejlet ett eget original och en negativ CONTRL, för referensen är redan använd.
-- Tömningen kände bara igen kopior utan eget original, så innehållet låg kvar och ärendet stod öppet.
-- Nu töms även det mejlet och dess original när APERAK på det första och CONTRL på det andra är sända.
-- Samma mejl som har sparats en gång till får inget svar och töms med det första.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- Nya mejl med exakt samma innehåll som ett meddelande till fel mottagare, vars negativa CONTRL är sänd.
CREATE FUNCTION gridex_unattributed_intake.wrong_recipient_resent_v1(p_source uuid) RETURNS TABLE(mail_id uuid, source_id uuid, contrl_id uuid, contrl_sent_at timestamptz)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT DISTINCT ON (m.id) i.id, m.id, c.id, c.message_sent_at
    FROM gridex_ediel_common_header.sources s
    JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id = s.source_message_id
    JOIN gridex_unattributed_intake.technical_births x ON x.payload_hash = b.payload_hash AND x.environment = b.environment AND x.source_message_id <> b.source_message_id
    JOIN public.ediel_messages m ON m.id = x.source_message_id AND m.company_id IS NULL AND m.direction = 'inbound'
    JOIN public.inbound_email_messages i ON i.id = x.inbound_email_message_id AND i.company_id IS NULL AND i.match_status = 'interchange_file_rejected'
    JOIN public.ediel_messages c ON c.related_message_id = m.id AND c.company_id = s.company_id AND c.direction = 'outbound' AND c.message_family = 'CONTRL'
      AND c.ack_outcome = 'negative' AND c.message_sent_at IS NOT NULL
   WHERE s.source_message_id = p_source AND s.status = 'ready' AND s.evidence ->> 'basis' = 'legal_receiver_unknown'
   ORDER BY m.id, c.message_sent_at, c.id
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.wrong_recipient_resent_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE item record; original text; body text; attributes jsonb;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_unattributed_intake.wrong_recipient_copies_v1(uuid)', '45ae4db4956ebf0ad586f66d70dc84d68179de4371904163fa99ab71255d6553',
     $t$i.match_payload #> '{tenant,shared,legalReceiverUnknown}' = 'true'::jsonb AND encode$t$,
     $t$(i.match_payload #> '{tenant,shared,legalReceiverUnknown}' = 'true'::jsonb OR i.match_status = 'same_mail_again') AND encode$t$),
    ('gridex_unattributed_intake.wrong_recipient_erasure_due_v1(uuid)', 'b9635faca746d2083288e085d739283926e6f0fc7c63b7f56ae5282b5afe24fe',
     $t$    SELECT copy, x.id, true, x.payload_hash, x.ack_id, x.ack_sent_at, x.receiver FROM answered x CROSS JOIN LATERAL gridex_unattributed_intake.wrong_recipient_copies_v1(x.id) copy
$t$,
     $t$    SELECT copy, x.id, true, x.payload_hash, x.ack_id, x.ack_sent_at, x.receiver FROM answered x CROSS JOIN LATERAL gridex_unattributed_intake.wrong_recipient_copies_v1(x.id) copy
    UNION ALL
    -- Samma utväxling i ett nytt mejl har ett eget original. Det töms när dess negativa CONTRL också är sänd.
    SELECT r.mail_id, r.source_id, false, x.payload_hash, r.contrl_id, r.contrl_sent_at, x.receiver
      FROM answered x CROSS JOIN LATERAL gridex_unattributed_intake.wrong_recipient_resent_v1(x.id) r
      JOIN public.ediel_messages m ON m.id = r.source_id AND m.raw_payload IS NOT NULL
     WHERE NOT EXISTS (SELECT FROM public.ediel_messages o WHERE o.related_message_id = m.id AND o.direction = 'outbound' AND o.status <> 'cancelled' AND o.message_sent_at IS NULL)
       AND NOT EXISTS (SELECT FROM public.ediel_messages o JOIN public.ediel_outbox q ON q.ediel_message_id = o.id WHERE o.related_message_id = m.id AND o.direction = 'outbound' AND q.status NOT IN ('sent', 'superseded'))
       AND NOT EXISTS (SELECT FROM public.ediel_messages o WHERE o.inbound_email_message_id = r.mail_id AND o.id <> m.id AND o.direction = 'inbound')
$t$),
    ('gridex_unattributed_intake.close_wrong_recipient_cases_v1(uuid)', 'cebd8aeb7e413f432842237fd377491abc44e69dace49d38fd7932f7de176ce3',
     $t$IN (SELECT x::text FROM gridex_unattributed_intake.wrong_recipient_copies_v1(p_source) x))$t$,
     $t$IN (SELECT x::text FROM gridex_unattributed_intake.wrong_recipient_copies_v1(p_source) x)
       OR u.extracted_identifiers #>> '{responseRisk,eventKey}' IN (SELECT r.mail_id::text FROM gridex_unattributed_intake.wrong_recipient_resent_v1(p_source) r))$t$),
    ('public.ediel_wrong_recipient_mail_due_v1(uuid,text,timestamptz,text,text,bigint,bigint[])', 'ba0876e03991139688bbc42ac1d9bb7d93be349c69a7a27fec64b73f93064537',
     $t$JOIN gridex_ediel_common_header.sources s ON s.source_message_id = e.source_message_id
$t$,
     $t$-- Ett omsänt original har ingen egen prövning av mottagaren. Prövningen av det första mejlet med samma innehåll gäller.
        JOIN LATERAL (SELECT s.evidence FROM gridex_ediel_common_header.sources s JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id = s.source_message_id
          WHERE s.source_message_id = e.source_message_id OR b.payload_hash = e.payload_sha256 AND s.status = 'ready' AND s.evidence ->> 'basis' = 'legal_receiver_unknown'
          ORDER BY s.source_message_id = e.source_message_id DESC, s.source_message_id LIMIT 1) s ON true
$t$),
    ('public.ediel_erase_wrong_recipient_content_v1(integer)', '1d06bf55ab5b634f5c9591bb8a83f64647a2425e48bfe1255e3c1df56b8b06f5',
     $t$match_payload = jsonb_build_object('sourceMessageId', due.source_id, 'authorizesBusinessEffect', false)$t$,
     $t$match_payload = jsonb_build_object('sourceMessageId', due.source_id, 'payloadSha256', due.payload_hash, 'authorizesBusinessEffect', false)$t$)
  ) AS patches(target, predecessor, before, after) LOOP
    SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT original, attributes FROM pg_proc p WHERE p.oid = item.target::regprocedure;
    IF encode(sha256(convert_to(original, 'UTF8')), 'hex') <> item.predecessor OR cardinality(string_to_array(original, item.before)) <> 2 THEN
      RAISE EXCEPTION 'wrong_recipient_resent_predecessor_changed: %', item.target;
    END IF;
    body := replace(original, item.before, item.after);
    EXECUTE replace(pg_get_functiondef(item.target::regprocedure), original, body);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = item.target::regprocedure AND p.prosrc = body AND to_jsonb(p) - 'prosrc' = attributes) THEN
      RAISE EXCEPTION 'wrong_recipient_resent_attributes_changed: %', item.target;
    END IF;
  END LOOP;
END
$patch$;

-- Ärendet stängs när båda svaren är sända, oavsett vilket som sänds sist.
CREATE FUNCTION gridex_unattributed_intake.close_wrong_recipient_resent_case_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  -- Ett fel här får aldrig rulla tillbaka uppgiften om att svaret är sänt. Då står ärendet kvar öppet.
  BEGIN
    PERFORM gridex_unattributed_intake.close_wrong_recipient_cases_v1(b.source_message_id)
      FROM gridex_unattributed_intake.technical_births x JOIN gridex_unattributed_intake.technical_births b
        ON b.payload_hash = x.payload_hash AND b.environment = x.environment AND b.source_message_id <> x.source_message_id
     WHERE x.source_message_id = NEW.related_message_id;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ediel_wrong_recipient_case_not_closed: %', SQLSTATE; END;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.close_wrong_recipient_resent_case_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER gridex_close_wrong_recipient_resent_case AFTER UPDATE OF message_sent_at ON public.ediel_messages FOR EACH ROW
  WHEN (OLD.message_sent_at IS NULL AND NEW.message_sent_at IS NOT NULL AND NEW.direction = 'outbound' AND NEW.message_family = 'CONTRL'
    AND NEW.ack_outcome = 'negative' AND NEW.related_message_id IS NOT NULL)
  EXECUTE FUNCTION gridex_unattributed_intake.close_wrong_recipient_resent_case_v1();
COMMIT;
