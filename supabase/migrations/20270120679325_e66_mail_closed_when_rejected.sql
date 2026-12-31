-- SIM-33. En fil vars enda serie avvisas, eller som avvisas för fel i formatet, är också färdig när
-- svaret är klart. Jobbet och mejlet låg kvar för granskning trots att inget mer skulle göras.
-- Samma regler som förut gäller: svaret är klart, ingen begäran väntar och ett ärende som krävs finns.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE OR REPLACE FUNCTION gridex_e66_intake.close_finished_mail_v1(p_source uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE w gridex_e66_intake.work; rejected boolean; proof boolean; ts timestamptz:=clock_timestamp();
BEGIN
  SELECT * INTO w FROM gridex_e66_intake.work x WHERE x.source_id=p_source AND x.phase IN ('complete','points_complete','registration_rejected','technical_rejected');
  IF NOT FOUND THEN RETURN false; END IF;
  rejected:=w.phase IN ('registration_rejected','technical_rejected');
  IF w.phase='points_complete' THEN
    IF NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
      WHERE (d.source_id,d.source_sha256)=(w.source_id,w.payload_sha256) AND d.completed_at IS NOT NULL) THEN RETURN false; END IF;
  ELSE
    proof:=CASE w.phase
      WHEN 'complete' THEN EXISTS(SELECT FROM gridex_e66_intake.completions d
        WHERE (d.source_id,d.company_id,d.environment,d.source_sha256)=(w.source_id,w.company_id,w.environment,w.payload_sha256))
      -- Avvisningen har sitt svar. Frågade vi själva efter värdena finns också ärendet för vår begäran.
      WHEN 'registration_rejected' THEN EXISTS(SELECT FROM gridex_e66_intake.registration_rejections d
        WHERE (d.source_id,d.reception_id,d.company_id,d.environment,d.payload_sha256)=(w.source_id,w.reception_id,w.company_id,w.environment,w.payload_sha256)
          AND d.completed_at IS NOT NULL AND (d.related_request_id IS NULL OR d.unresolved_item_id IS NOT NULL))
      ELSE EXISTS(SELECT FROM gridex_e66_intake.technical_rejections d
        WHERE (d.source_id,d.reception_id,d.company_id,d.environment,d.payload_sha256)=(w.source_id,w.reception_id,w.company_id,w.environment,w.payload_sha256)) END;
    IF NOT proof
    OR EXISTS(SELECT FROM public.ediel_ack_transaction_results r
      WHERE (r.company_id,r.environment,r.source_message_id)=(w.company_id,w.environment,w.source_id)
        AND r.planned_response_type IS NOT NULL AND r.finalized_at IS NULL)
    OR EXISTS(SELECT FROM gridex_e66_intake.matched_request_basis b WHERE b.source_id=w.source_id AND b.response_base IS NOT NULL)
    OR EXISTS(SELECT FROM gridex_e66_request_retry.commands c WHERE c.source_id=w.source_id AND c.outcome IS NULL)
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
        ELSE 'Filens mätvärden är sparade och filen är färdigbehandlad.' END,
      finished_at=coalesce(j.finished_at,ts),updated_at=ts
    FROM gridex_e66_intake.handoffs h
    WHERE (h.job_id,h.source_id,h.receipt_id,h.final_status)=(j.id,w.source_id,w.reception_id,'manual_review')
      AND j.inbound_email_message_id=w.mail_id AND j.status='manual_review' AND j.locked_by IS NULL
      AND j.review_resolved_at IS NULL AND j.review_reason='manual_review_unclassified';
  RETURN true;
END $$;
DROP TRIGGER close_finished_mail ON gridex_e66_intake.work;
CREATE TRIGGER close_finished_mail AFTER UPDATE OF phase ON gridex_e66_intake.work
  FOR EACH ROW WHEN (OLD.phase IS DISTINCT FROM NEW.phase
    AND NEW.phase IN ('complete','points_complete','registration_rejected','technical_rejected'))
  EXECUTE FUNCTION gridex_e66_intake.close_finished_mail_after_v1();
COMMIT;
