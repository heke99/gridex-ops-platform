-- r4456 25.27b: ett ärende ligger kvar när kunden avslutas, om det inte har blivit meningslöst. Listan i 20270120666001 räknade upp det som
-- fick ligga kvar, och varje typ som saknades där försvann tyst. Nu räknas i stället upp det som får försvinna. En ny eller okänd typ ligger kvar.
-- Dessutom: ligger mejlet i två brevlådor och reservbrevlådan läses först, svarar brevlådan som svaren sänds från när den får samma mejl.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- Varje typ här gäller bara att få en ny leverans att börja. En avslutad kund kan inte börja en leverans, så det finns inget kvar att göra.
CREATE OR REPLACE FUNCTION public.gridex_case_outlives_customer_v1(p_task_type text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT coalesce(p_task_type NOT IN (
    -- Fullmakten behövs för att begära bytet.
    'power_of_attorney_missing', 'power_of_attorney_not_signed',
    -- Uppgifter om anläggningen, nätet och den nuvarande leverantören som saknas innan bytet kan sändas.
    'metering_point_missing', 'meter_point_id_missing', 'grid_owner_missing', 'grid_area_missing', 'price_area_missing',
    'current_supplier_missing', 'move_in_date_missing',
    -- Kundens uppgifter eller nytt startdatum ska kompletteras före bytet.
    'customer_data_review',
    -- Ett signerat avtal saknar koppling till en anläggning och kan inte börja.
    'contract_lifecycle_readiness',
    -- Bindningstid eller avgift hos den gamla leverantören, att väga in före bytet.
    'current_supplier_contract_risk',
    -- Kunden ska teckna nätavtal innan bytet görs om.
    'grid_agreement_missing',
    -- Avtalet väntar på att bolaget får börja ta emot nya kunder.
    'waiting_new_business'), true)
$$;
REVOKE ALL ON FUNCTION public.gridex_case_outlives_customer_v1(text) FROM PUBLIC, anon, authenticated, service_role;

-- Mejlets kopior söks på Message-ID, och på innehållets hash när mejlet saknar det.
CREATE INDEX inbound_email_messages_message_id_idx ON public.inbound_email_messages (internet_message_id) WHERE internet_message_id IS NOT NULL;
CREATE INDEX inbound_email_messages_mailbox_bytes_idx ON public.inbound_email_messages (raw_mailbox_bytes_sha256) WHERE raw_mailbox_bytes_sha256 IS NOT NULL;

-- Endast nya kopior som väntar på att få svara. Läs äldsta försöket först, även när inkorgen är tom.
CREATE INDEX inbound_email_messages_same_mail_pending_idx ON public.inbound_email_messages (environment, mailbox_id, updated_at, id)
 WHERE processing_status = 'processed' AND match_status = 'same_mail_again' AND match_payload->>'sameMailAnswerPending' = 'true';

-- Bara brevlådan som svaren sänds från kan svara. Den har tagit emot originalet när exakt samma mejl finns där, hämtat ur brevlådan och prövat
-- som samma mejl. Annars gäller brevlådan som originalet lästes ur, och svaret hålls som förut.
CREATE FUNCTION gridex_ediel_technical_ack.answering_mailbox_v1(p_mail uuid, p_company uuid, p_environment text, p_original_address text, p_current_address text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE found_address text;
BEGIN
 IF p_original_address IS NULL OR lower(btrim(p_current_address)) IS NOT DISTINCT FROM lower(btrim(p_original_address)) THEN RETURN p_original_address; END IF;
 SELECT btrim(box.email_address) INTO found_address
  FROM public.inbound_email_messages original
  JOIN public.inbound_email_messages copy ON copy.environment = original.environment AND copy.id <> original.id
   AND CASE WHEN original.internet_message_id IS NULL
    THEN copy.internet_message_id IS NULL AND copy.raw_mailbox_bytes_sha256 = original.raw_mailbox_bytes_sha256
    ELSE copy.internet_message_id = original.internet_message_id AND copy.raw_edifact_payload = original.raw_edifact_payload END
  JOIN public.ediel_mailboxes box ON box.id = copy.mailbox_id AND box.environment = copy.environment
  -- En del av en fil hör till filens mejl.
  WHERE original.id = coalesce(gridex_ediel_technical_ack.file_mail_v1(p_mail), p_mail) AND original.environment = p_environment
   AND copy.processing_status = 'processed' AND copy.match_status = 'same_mail_again'
   AND copy.imap_uid IS NOT NULL AND copy.received_at_source = 'imap_internal_date'
   AND box.is_active AND (box.company_id = p_company OR box.company_id IS NULL)
   AND lower(btrim(box.email_address)) = lower(btrim(p_current_address))
  ORDER BY copy.created_at, copy.id LIMIT 1
  FOR SHARE OF copy, box;
 RETURN coalesce(found_address, p_original_address);
END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.answering_mailbox_v1(uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated, service_role;

DO $edit$
DECLARE
  target CONSTANT regprocedure := 'gridex_ediel_technical_ack.select_configured_reply_route_v2(uuid,jsonb,text,text,text,integer)';
  unattributed CONSTANT text := 'birth_smtp:=smtp_birth.smtp_address;';
  received CONSTANT text := 'birth_smtp:=reception.transport_source_snapshot->>''originalMailboxSmtpAddress'';';
  original text;
  body text;
  attributes jsonb;
BEGIN
  SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT original, attributes FROM pg_proc p WHERE p.oid = target;
  IF encode(sha256(convert_to(original, 'UTF8')), 'hex') <> '04e1d655386e917954df56936264cbd243a8e021e45992fa19f7613ef7a4549e'
     OR cardinality(string_to_array(original, unattributed)) <> 2 OR cardinality(string_to_array(original, received)) <> 2 THEN
    RAISE EXCEPTION 'reply_route_mailbox_predecessor_changed';
  END IF;
  body := replace(original, unattributed, 'birth_smtp:=gridex_ediel_technical_ack.answering_mailbox_v1(technical_birth.inbound_email_message_id,c,env,smtp_birth.smtp_address,current_smtp_from);');
  body := replace(body, received, 'birth_smtp:=gridex_ediel_technical_ack.answering_mailbox_v1(reception.inbound_email_message_id,c,env,reception.transport_source_snapshot->>''originalMailboxSmtpAddress'',current_smtp_from);');
  EXECUTE replace(pg_get_functiondef(target), original, body);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = body AND to_jsonb(p) - 'prosrc' = attributes) THEN
    RAISE EXCEPTION 'reply_route_mailbox_attributes_changed';
  END IF;
END
$edit$;
COMMIT;
