-- SIM-33. Ett avvisat svar på vår egen begäran lämnar begäran obesvarad. Med flera serier i filen får
-- någon veta det, men med en serie blev jobbet och mejlet klara utan ärende.
-- Nu skapas ärendet när filens arbete avslutas, i samma transaktion, vilken avvisning det än gäller.
-- En fil som handläggaren har avslutat låg däremot kvar för granskning. Den stängs nu också.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Våra begäranden som filen svarar på och som fortfarande väntar. Länken på filen gäller först. En fil som
-- avvisas tidigt har ingen länk än, och då gäller referensen i filen till den begäran vi har skickat.
CREATE FUNCTION gridex_e66_intake.unanswered_requests_v1(w gridex_e66_intake.work) RETURNS uuid[]
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE m public.ediel_messages; reference_list text[]; found uuid[];
BEGIN
  SELECT * INTO STRICT m FROM public.ediel_messages x WHERE (x.company_id,x.id)=(w.company_id,w.source_id);
  IF m.grid_owner_data_request_id IS NULL THEN
    BEGIN
      SELECT array_agg(DISTINCT t#>>'{elements,1,1}') INTO reference_list FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t
        WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}'='ACW';
    EXCEPTION WHEN OTHERS THEN reference_list:=NULL; -- En oläslig fil nämner ingen begäran.
    END;
    IF reference_list IS NULL THEN RETURN NULL; END IF;
  END IF;
  SELECT array_agg(q.id ORDER BY q.id) INTO found FROM public.grid_owner_data_requests q
    WHERE q.company_id=w.company_id AND q.request_scope IN ('meter_values','billing_underlay') AND q.status NOT IN ('received','cancelled')
      AND CASE WHEN m.grid_owner_data_request_id IS NOT NULL THEN q.id=m.grid_owner_data_request_id
        ELSE EXISTS(SELECT FROM public.ediel_messages o WHERE (o.company_id,o.environment,o.grid_owner_data_request_id)=(w.company_id,w.environment,q.id)
          AND o.direction='outbound' AND o.message_family='UTILTS' AND o.message_code='E73' AND o.message_sent_at IS NOT NULL
          AND ARRAY[q.external_reference,o.external_reference,o.transaction_reference] && reference_list) END;
  RETURN found;
END $$;

-- Avvisad av kontrollerna, eller av en handläggare som avgjorde att värdena inte kan sparas.
CREATE FUNCTION gridex_e66_intake.rejected_file_v1(w gridex_e66_intake.work) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT w.phase IN ('registration_rejected','technical_rejected') OR (w.phase='closed' AND EXISTS(
    SELECT FROM gridex_e66_intake.delivery_decisions d WHERE d.source_id=w.source_id AND d.transaction_id IS NULL AND d.decision='reject'))
$$;

CREATE FUNCTION gridex_e66_intake.rejected_reply_case_v1(w gridex_e66_intake.work) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE (i.company_id,i.source_message_id)=(w.company_id,w.source_id)
      AND i.extracted_identifiers->>'reason'='e66_request_series_rejected')
    OR EXISTS(SELECT FROM gridex_e66_intake.registration_rejections r WHERE r.source_id=w.source_id AND r.unresolved_item_id IS NOT NULL)
$$;

-- Samma ärende som när filen har flera serier.
CREATE FUNCTION gridex_e66_intake.report_rejected_reply_v1(w gridex_e66_intake.work) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE requests uuid[]; series jsonb;
BEGIN
  IF NOT gridex_e66_intake.rejected_file_v1(w) OR gridex_e66_intake.rejected_reply_case_v1(w) THEN RETURN; END IF;
  requests:=gridex_e66_intake.unanswered_requests_v1(w);
  IF requests IS NULL THEN RETURN; END IF;
  SELECT coalesce(jsonb_agg(DISTINCT t#>>'{elements,2,0}'),'[]') INTO series FROM public.ediel_messages m,
      jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t
    WHERE (m.company_id,m.id)=(w.company_id,w.source_id) AND t->>'tag'='IDE';
  INSERT INTO public.ediel_unresolved_items
    (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
    'Mätvärdena i svaret på vår begäran kunde inte godkännas och är inte sparade. Kontrollera om de behöver begäras igen.',
    jsonb_build_object('reason','e66_request_series_rejected','dataRequestId',request,'rejectedSeries',series,'storedSeries','[]'::jsonb),'open'
  FROM unnest(requests) request;
END $$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.close_finished_mail_v1(p_source uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE w gridex_e66_intake.work; rejected boolean; ended boolean; proof boolean; ts timestamptz:=clock_timestamp();
BEGIN
  SELECT * INTO w FROM gridex_e66_intake.work x WHERE x.source_id=p_source
    AND x.phase IN ('complete','points_complete','registration_rejected','technical_rejected','closed');
  IF NOT FOUND THEN RETURN false; END IF;
  rejected:=gridex_e66_intake.rejected_file_v1(w);
  -- Handläggaren har avslutat filen. Då skickas inget svar och begäran uppdateras inte.
  ended:=EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions d
    WHERE (d.company_id,d.source_id,d.decision)=(w.company_id,w.source_id,'close') AND d.transaction_id IS NULL);
  IF w.phase='points_complete' THEN
    IF NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
      WHERE (d.source_id,d.source_sha256)=(w.source_id,w.payload_sha256) AND d.completed_at IS NOT NULL) THEN RETURN false; END IF;
  ELSE
    proof:=CASE w.phase
      WHEN 'complete' THEN EXISTS(SELECT FROM gridex_e66_intake.completions d
        WHERE (d.source_id,d.company_id,d.environment,d.source_sha256)=(w.source_id,w.company_id,w.environment,w.payload_sha256))
      WHEN 'closed' THEN rejected OR ended
      WHEN 'registration_rejected' THEN EXISTS(SELECT FROM gridex_e66_intake.registration_rejections d
        WHERE (d.source_id,d.reception_id,d.company_id,d.environment,d.payload_sha256)=(w.source_id,w.reception_id,w.company_id,w.environment,w.payload_sha256)
          AND d.completed_at IS NOT NULL)
      ELSE EXISTS(SELECT FROM gridex_e66_intake.technical_rejections d
        WHERE (d.source_id,d.reception_id,d.company_id,d.environment,d.payload_sha256)=(w.source_id,w.reception_id,w.company_id,w.environment,w.payload_sha256)) END;
    -- Frågade vi själva efter värdena måste ärendet om vår begäran finnas.
    IF NOT proof OR (rejected AND NOT gridex_e66_intake.rejected_reply_case_v1(w) AND gridex_e66_intake.unanswered_requests_v1(w) IS NOT NULL)
    THEN RETURN false; END IF;
    IF NOT ended AND (EXISTS(SELECT FROM public.ediel_ack_transaction_results r
      WHERE (r.company_id,r.environment,r.source_message_id)=(w.company_id,w.environment,w.source_id)
        AND r.planned_response_type IS NOT NULL AND r.finalized_at IS NULL)
      OR EXISTS(SELECT FROM gridex_e66_intake.matched_request_basis b WHERE b.source_id=w.source_id AND b.response_base IS NOT NULL)
      OR EXISTS(SELECT FROM gridex_e66_request_retry.commands c WHERE c.source_id=w.source_id AND c.outcome IS NULL))
    THEN RETURN false; END IF;
  END IF;
  IF EXISTS(SELECT FROM gridex_billing_source.values_missing_review_v1(w.company_id,w.source_id))
    OR EXISTS(SELECT FROM public.ediel_messages m WHERE m.inbound_email_message_id=w.mail_id AND m.direction='inbound' AND m.id<>w.source_id)
  THEN RETURN false; END IF;

  -- Bara den allmänna väntan på filen stängs, aldrig en granskning som har en egen orsak.
  UPDATE public.inbound_email_messages i SET processing_status='processed',match_status='matched',error_message=NULL,updated_at=ts
    WHERE (i.id,i.company_id,i.mailbox_id,i.environment)=(w.mail_id,w.company_id,w.mailbox_id,w.environment)
      AND i.processing_status='manual_review' AND i.match_status='missing';
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.inbound_processing_jobs j SET status='done',step='processed',error_message=NULL,
      review_resolved_at=ts,review_resolution=CASE WHEN rejected THEN 'Mätvärdena avvisades. Nätägaren har fått svar och inget har sparats.'
        WHEN w.phase='closed' THEN 'En handläggare avslutade filen. Inga fler mätvärden läses in.'
        ELSE 'Filens mätvärden är sparade och filen är färdigbehandlad.' END,
      finished_at=coalesce(j.finished_at,ts),updated_at=ts
    FROM gridex_e66_intake.handoffs h
    WHERE (h.job_id,h.source_id,h.receipt_id,h.final_status)=(j.id,w.source_id,w.reception_id,'manual_review')
      AND j.inbound_email_message_id=w.mail_id AND j.status='manual_review' AND j.locked_by IS NULL
      AND j.review_resolved_at IS NULL AND j.review_reason='manual_review_unclassified';
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.close_finished_mail_after_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME='work' THEN PERFORM gridex_e66_intake.report_rejected_reply_v1(NEW); END IF;
  PERFORM gridex_e66_intake.close_finished_mail_v1(CASE WHEN TG_TABLE_NAME='ediel_ack_transaction_results'
    THEN (to_jsonb(NEW)->>'source_message_id')::uuid ELSE (to_jsonb(NEW)->>'source_id')::uuid END);
  RETURN NULL;
END $$;

DROP TRIGGER close_finished_mail ON gridex_e66_intake.work;
CREATE TRIGGER close_finished_mail AFTER UPDATE OF phase ON gridex_e66_intake.work
  FOR EACH ROW WHEN (OLD.phase IS DISTINCT FROM NEW.phase
    AND NEW.phase IN ('complete','points_complete','registration_rejected','technical_rejected','closed'))
  EXECUTE FUNCTION gridex_e66_intake.close_finished_mail_after_v1();
-- En sparad fil byter inte fas när handläggaren avslutar väntan på begäran.
CREATE TRIGGER close_finished_mail AFTER INSERT ON gridex_e66_intake.delivery_decisions
  FOR EACH ROW WHEN (NEW.decision='close' AND NEW.transaction_id IS NULL)
  EXECUTE FUNCTION gridex_e66_intake.close_finished_mail_after_v1();

REVOKE ALL ON FUNCTION gridex_e66_intake.unanswered_requests_v1(gridex_e66_intake.work),
  gridex_e66_intake.rejected_file_v1(gridex_e66_intake.work),gridex_e66_intake.rejected_reply_case_v1(gridex_e66_intake.work),
  gridex_e66_intake.report_rejected_reply_v1(gridex_e66_intake.work) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
