-- 25.12b. The technical Ediel guide (page 13 and 25) rejects the latest file with
-- a reused reference for every message type. A single APERAK is answered from
-- the kept file only for that reason. Every other check of the bytes is unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $guard$
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid='gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)'::regprocedure)
    IS DISTINCT FROM '65abb94917523c7f8def2bdc7635ce36' THEN RAISE EXCEPTION 'reused_reference_predecessor_changed'; END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION gridex_unattributed_intake.selection_v1(p inbound_ediel_parse_results)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE m public.inbound_email_messages%rowtype;messages integer;env jsonb;tokens jsonb;family text;code text;
 wire text;raw_view text;prefix text;candidate text;n integer;choices text[]:='{}';
BEGIN
 SELECT * INTO m FROM public.inbound_email_messages WHERE id=p.inbound_email_message_id;
 IF m.id IS NULL OR p.company_id IS NOT NULL OR p.message_family NOT IN('PRODAT','UTILTS','APERAK')
  OR m.received_at IS NULL OR m.environment NOT IN('test','production')
  OR nullif(m.raw_email,'') IS NULL OR nullif(p.raw_payload,'') IS NULL
  OR NOT EXISTS(SELECT FROM public.ediel_mailboxes box WHERE box.id=m.mailbox_id
    AND box.is_active AND box.environment=m.environment)
  OR octet_length(m.raw_email)>8388608 OR octet_length(p.raw_payload)>8388608
 THEN RETURN false;END IF;
 env:=gridex_ediel_technical_ack.envelope(p.raw_payload);
 tokens:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.technical_prodat_spacing_v1(p.raw_payload));
 IF env IS NULL OR tokens IS NULL OR env->>'environment' IS DISTINCT FROM m.environment
  THEN RETURN false;END IF;
 -- PROV.A14: a complete multi-message exchange is selected only after the recorded
 -- decision of an authorized person for exactly these bytes. One message is unchanged.
 SELECT count(*) INTO messages FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';
 IF messages<1 OR messages=1 AND p.message_family NOT IN('PRODAT','UTILTS')
  AND NOT gridex_unattributed_intake.repeats_file_v1(m.match_payload,p.raw_payload) THEN RETURN false;END IF;
 SELECT x#>>'{elements,2,0}' INTO family FROM jsonb_array_elements(tokens)WITH ORDINALITY t(x,ord) WHERE x->>'tag'='UNH' AND (messages=1 OR x#>>'{elements,2,0}' IS DISTINCT FROM 'CONTRL') ORDER BY ord LIMIT 1;
 SELECT x#>>'{elements,1,0}' INTO code FROM jsonb_array_elements(tokens)WITH ORDINALITY t(x,ord) WHERE x->>'tag'='BGM' ORDER BY ord LIMIT 1;
 IF family IS DISTINCT FROM p.message_family OR (family<>'APERAK' AND code IS DISTINCT FROM p.message_code)
  OR p.sender_ediel_id IS DISTINCT FROM env#>>'{sender,0}' OR p.receiver_ediel_id IS DISTINCT FROM env#>>'{receiver,0}'
  OR coalesce(p.sender_sub_address,'') IS DISTINCT FROM coalesce(env#>>'{sender,2}','')
  OR coalesce(p.receiver_sub_address,'') IS DISTINCT FROM coalesce(env#>>'{receiver,2}','')
  OR p.interchange_reference IS DISTINCT FROM env->>'interchangeReference'
  OR coalesce(p.application_reference,'') IS DISTINCT FROM env->>'applicationReference'
  OR p.parsed_payload->>'rawPayload' IS DISTINCT FROM p.raw_payload THEN RETURN false;END IF;
 SELECT count(*) INTO n FROM public.inbound_email_attachments WHERE inbound_email_message_id=m.id;
 IF n>128 OR (m.has_attachments AND n=0) OR EXISTS(
  SELECT FROM public.inbound_email_attachments a LEFT JOIN gridex_unattributed_intake.attachment_births b ON b.attachment_id=a.id
  WHERE a.inbound_email_message_id=m.id AND (b.attachment_id IS NULL OR b.inbound_email_message_id IS DISTINCT FROM m.id
   OR b.snapshot_hash IS DISTINCT FROM gridex_unattributed_intake.attachment_hash_v1(a))) THEN RETURN false;END IF;
 wire:=gridex_unattributed_intake.wire_view_v1(p.raw_payload);
 raw_view:=CASE WHEN m.raw_email ~* '(content-transfer-encoding:[ \t]*(base64|quoted-printable)|application/(x-)?pkcs7|multipart/(encrypted|signed))'
  THEN coalesce(gridex_unattributed_intake.encoded_wire_view_v1(m,wire),'') ELSE gridex_unattributed_intake.wire_view_v1(m.raw_email) END;
 prefix:=CASE WHEN left(wire,3)='UNA' THEN substr(wire,10,4) ELSE left(wire,4) END;
 IF strpos(raw_view,wire)=0 OR length(prefix)<>4 OR left(prefix,3)<>'UNB'
  OR (length(raw_view)-length(replace(raw_view,prefix,'')))/4<>1 THEN RETURN false;END IF;
 FOR candidate IN SELECT unnest(ARRAY[m.raw_edifact_payload,m.body_text]) UNION ALL
  SELECT a.raw_text FROM public.inbound_email_attachments a WHERE a.inbound_email_message_id=m.id LOOP
  candidate:=gridex_unattributed_intake.wire_view_v1(candidate);
  IF left(candidate,3) IN('UNA','UNB') THEN
   IF gridex_ediel_technical_ack.envelope(candidate) IS NULL THEN RETURN false;END IF;
   IF NOT candidate=ANY(choices) THEN choices:=array_append(choices,candidate);END IF;
  END IF;
 END LOOP;
 -- Raw-only plaintext selection is still bound to the exact retained MIME.
 RETURN (cardinality(choices)=0 OR choices=ARRAY[wire]) AND nullif(m.body_html,'') IS NULL;
END $function$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
