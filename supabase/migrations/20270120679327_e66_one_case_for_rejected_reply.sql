-- SIM-33. En avvisad fil som nämner vår begäran men gäller en annan punkt eller period gav två öppna
-- ärenden: först att filen inte stämmer med begäran, sedan att svaret avvisades. Nu blir det ett.
-- Har handläggaren redan avslutat det första ärendet skapas ett nytt om avvisningen, som förut.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE OR REPLACE FUNCTION gridex_e66_intake.report_rejected_reply_v1(w gridex_e66_intake.work) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE requests uuid[]; series jsonb; facts jsonb;
BEGIN
  IF NOT gridex_e66_intake.rejected_file_v1(w) OR gridex_e66_intake.rejected_reply_case_v1(w) THEN RETURN; END IF;
  requests:=gridex_e66_intake.unanswered_requests_v1(w);
  IF requests IS NULL THEN RETURN; END IF;
  SELECT coalesce(jsonb_agg(DISTINCT t#>>'{elements,2,0}'),'[]') INTO series FROM public.ediel_messages m,
      jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t
    WHERE (m.company_id,m.id)=(w.company_id,w.source_id) AND t->>'tag'='IDE';
  facts:=jsonb_build_object('reason','e66_request_series_rejected','rejectedSeries',series,'storedSeries','[]'::jsonb)
    ||CASE cardinality(requests) WHEN 1 THEN jsonb_build_object('dataRequestId',requests[1]) ELSE jsonb_build_object('dataRequestIds',to_jsonb(requests)) END;
  -- Det öppna ärendet säger redan vad som inte stämmer med begäran. Den uppgiften står kvar.
  UPDATE public.ediel_unresolved_items i SET updated_at=clock_timestamp(),extracted_identifiers=i.extracted_identifiers||facts,
      reason=split_part(i.reason,' Mätvärdena behandlas som en vanlig leverans',1)
        ||' Mätvärdena kunde inte godkännas och är inte sparade. Kontrollera om de behöver begäras igen.'
    WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND i.extracted_identifiers->>'reason'='e66_request_not_matched' AND i.status IN ('open','manual_review','in_review');
  IF FOUND THEN RETURN; END IF;
  INSERT INTO public.ediel_unresolved_items
    (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  VALUES(w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
    'Mätvärdena i svaret på vår begäran kunde inte godkännas och är inte sparade. Kontrollera om de behöver begäras igen.',facts,'open');
END $$;
COMMIT;
