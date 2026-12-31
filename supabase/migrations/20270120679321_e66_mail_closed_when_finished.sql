-- SIM-33. Jobbet och mejlet för en mätvärdesfil väntar på granskning tills filens arbete är klart.
-- Ingen stängde dem, så varje sparad och besvarad fil låg kvar i listan för granskning.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Stänger bara när allt detta gäller: arbetet är avslutat med kvitto, inget svar och ingen begäran
-- väntar, varje värde som inte går att fakturera har sitt ärende, och mejlet har bara den här filen.
CREATE FUNCTION gridex_e66_intake.close_finished_mail_v1(p_source uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE w gridex_e66_intake.work; ts timestamptz:=clock_timestamp();
BEGIN
  SELECT * INTO w FROM gridex_e66_intake.work x WHERE x.source_id=p_source AND x.phase IN ('complete','points_complete');
  IF NOT FOUND THEN RETURN false; END IF;
  IF w.phase='points_complete' THEN
    IF NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
      WHERE (d.source_id,d.source_sha256)=(w.source_id,w.payload_sha256) AND d.completed_at IS NOT NULL) THEN RETURN false; END IF;
  ELSIF NOT EXISTS(SELECT FROM gridex_e66_intake.completions d
      WHERE (d.source_id,d.company_id,d.environment,d.source_sha256)=(w.source_id,w.company_id,w.environment,w.payload_sha256))
    OR EXISTS(SELECT FROM public.ediel_ack_transaction_results r
      WHERE (r.company_id,r.environment,r.source_message_id)=(w.company_id,w.environment,w.source_id)
        AND r.planned_response_type IS NOT NULL AND r.finalized_at IS NULL)
    OR EXISTS(SELECT FROM gridex_e66_intake.matched_request_basis b WHERE b.source_id=w.source_id AND b.response_base IS NOT NULL)
    OR EXISTS(SELECT FROM gridex_e66_request_retry.commands c WHERE c.source_id=w.source_id AND c.outcome IS NULL)
  THEN RETURN false; END IF;
  IF EXISTS(SELECT FROM gridex_billing_source.values_missing_review_v1(w.company_id,w.source_id))
    OR EXISTS(SELECT FROM public.ediel_messages m WHERE m.inbound_email_message_id=w.mail_id AND m.direction='inbound' AND m.id<>w.source_id)
  THEN RETURN false; END IF;

  -- Bara den allmänna väntan på filen stängs, aldrig en granskning som har en egen orsak.
  UPDATE public.inbound_email_messages i SET processing_status='processed',match_status='matched',error_message=NULL,updated_at=ts
    WHERE (i.id,i.company_id,i.mailbox_id,i.environment)=(w.mail_id,w.company_id,w.mailbox_id,w.environment)
      AND i.processing_status='manual_review' AND i.match_status='missing';
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.inbound_processing_jobs j SET status='done',step='processed',error_message=NULL,
      review_resolved_at=ts,review_resolution='Filens mätvärden är sparade och filen är färdigbehandlad.',
      finished_at=coalesce(j.finished_at,ts),updated_at=ts
    FROM gridex_e66_intake.handoffs h
    WHERE (h.job_id,h.source_id,h.receipt_id,h.final_status)=(j.id,w.source_id,w.reception_id,'manual_review')
      AND j.inbound_email_message_id=w.mail_id AND j.status='manual_review' AND j.locked_by IS NULL
      AND j.review_resolved_at IS NULL AND j.review_reason='manual_review_unclassified';
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.close_finished_mail_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Fasen, svaret och begäran blir klara i olika transaktioner och i olika ordning. Den sista stänger.
CREATE FUNCTION gridex_e66_intake.close_finished_mail_after_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM gridex_e66_intake.close_finished_mail_v1(CASE WHEN TG_TABLE_NAME='ediel_ack_transaction_results'
    THEN (to_jsonb(NEW)->>'source_message_id')::uuid ELSE (to_jsonb(NEW)->>'source_id')::uuid END);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.close_finished_mail_after_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER close_finished_mail AFTER UPDATE OF phase ON gridex_e66_intake.work
  FOR EACH ROW WHEN (OLD.phase IS DISTINCT FROM NEW.phase AND NEW.phase IN ('complete','points_complete'))
  EXECUTE FUNCTION gridex_e66_intake.close_finished_mail_after_v1();
CREATE TRIGGER close_finished_mail AFTER UPDATE OF finalized_at ON public.ediel_ack_transaction_results
  FOR EACH ROW WHEN (OLD.finalized_at IS NULL AND NEW.finalized_at IS NOT NULL)
  EXECUTE FUNCTION gridex_e66_intake.close_finished_mail_after_v1();
CREATE TRIGGER close_finished_mail AFTER UPDATE OF outcome ON gridex_e66_request_retry.commands
  FOR EACH ROW WHEN (OLD.outcome IS NULL AND NEW.outcome IS NOT NULL)
  EXECUTE FUNCTION gridex_e66_intake.close_finished_mail_after_v1();
COMMIT;
