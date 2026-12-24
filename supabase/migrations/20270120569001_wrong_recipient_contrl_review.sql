-- r4456: 12.9, SV.11
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';
-- The agent answered for a legal party outside all tenants. Its counterparty's
-- CONTRL needs platform review, never a new reply, assignment or ACK effect.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.review_wrong_recipient_contrl_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $fn$
DECLARE
  tokens jsonb;
  header jsonb;
  uci jsonb;
  answer record;
BEGIN
  tokens := gridex_utilts_binding.wire_tokens_v1(NEW.raw_edifact_payload);
  IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNB') <> 1
     OR (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNH') <> 1
     OR (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UCI') <> 1
     OR tokens#>>'{0,tag}' IS DISTINCT FROM 'UNB' OR tokens#>>'{1,tag}' IS DISTINCT FROM 'UNH'
     OR tokens#>>'{1,elements,2,0}' IS DISTINCT FROM 'CONTRL' THEN RETURN NULL; END IF;
  header := tokens#>'{0,elements}';
  SELECT t->'elements' INTO uci FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UCI';
  IF header->2 IS DISTINCT FROM uci->3 OR header->3 IS DISTINCT FROM uci->2
    OR nullif(uci#>>'{1,0}','') IS NULL OR jsonb_array_length(uci->1) <> 1 THEN RETURN NULL; END IF;

  -- Restrict the indexed UNB reference before checking the immutable answer.
  -- Original content can already be erased. The private decision and hash remain.
  FOR answer IN SELECT gridex_ediel_technical_ack.envelope(a.raw_payload) AS original
    FROM public.ediel_messages a
    JOIN gridex_ediel_common_header.sources s ON s.source_message_id=a.related_message_id
      AND s.environment=a.environment AND s.company_id=a.company_id AND s.source_company_id IS NULL
    JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id=s.source_message_id
      AND b.environment=s.environment AND b.payload_hash=s.payload_sha256 AND b.message_family='PRODAT'
   WHERE a.direction='outbound' AND a.message_family='APERAK' AND a.ack_outcome='negative'
     AND a.environment=NEW.environment AND a.interchange_reference=uci#>>'{1,0}'
     AND a.message_sent_at IS NOT NULL AND date_trunc('second',a.message_sent_at)<=NEW.received_at
     AND a.immutable_payload_hash=encode(sha256(convert_to(a.raw_payload,'UTF8')),'hex')
     AND s.status='ready' AND s.evidence->>'basis'='legal_receiver_unknown'
     AND s.evidence#>>'{rule,ruleId}'='PRODAT-MOTT-208-FEL-MOTTAGARE'
  LOOP
    IF answer.original->>'uciReference'=uci#>>'{1,0}'
      AND answer.original->'sender'=uci->2 AND answer.original->'receiver'=uci->3
      AND answer.original->>'applicationReference'=header#>>'{7,0}'
      AND answer.original->>'testIndicator'=coalesce(header#>>'{11,0}','') THEN
      INSERT INTO public.ediel_unresolved_items
        (id,company_id,inbound_email_message_id,environment,issue_type,status,message_family,message_code,reason,extracted_identifiers)
      VALUES (overlay(overlay(md5('wrong_recipient_contrl:'||NEW.id::text) PLACING '5' FROM 13) PLACING 'a' FROM 17)::uuid,
        NULL,NEW.id,NEW.environment,'ediel_unmatched_ack','open','CONTRL','CONTRL',
        'Granska motpartens CONTRL på vårt negativa APERAK vid fel mottagare. Utfallet har inte registrerats automatiskt.',
        jsonb_build_object('wrongRecipientContrl',true))
      ON CONFLICT (id) DO NOTHING;
      EXIT;
    END IF;
  END LOOP;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.review_wrong_recipient_contrl_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER gridex_review_wrong_recipient_contrl
AFTER UPDATE OF processing_status, match_status ON public.inbound_email_messages
FOR EACH ROW WHEN (NEW.company_id IS NULL AND NEW.processing_status='manual_review'
  AND NEW.match_status IN ('unassigned','ambiguous') AND NEW.message_family='CONTRL'
  AND NEW.raw_edifact_payload IS NOT NULL)
EXECUTE FUNCTION gridex_unattributed_intake.review_wrong_recipient_contrl_v1();
COMMIT;
