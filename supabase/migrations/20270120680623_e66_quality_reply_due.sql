-- SIM-77. Vid okänd kvalitet skapas redan ett ärende med svarsfrist.
-- Visa samma frist i listan även när serien inte kunnat kvalificeras.
-- Ingen ny svarskod, frist, behörighet eller ändring av den mottagna filen.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $migration$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE oid='gridex_e66_intake.open_delivery_case_v1(gridex_e66_intake.work,text)'::regprocedure
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex') IN ('ece2125d532a4f8993aa1c2070ccafe207d251f5b4976aef6e8fabba4eca0b49','36a3c3e4554f4582d28aa942f494b641fe6309c36426a059ad48aa2d24e1d6eb'))
  OR NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE oid='gridex_e66_intake.stuck_reply_v1(uuid,uuid,text,text)'::regprocedure
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex') IN ('23e0d0344408b164b01fb29c2c6aefb5e5c8b9536c7e060b956df540e4e6e3c6','517ddd5f2c6d26d4d5a3390b4cfabd664e193466a0a6238aa4bf33efb2ea867e'))
  THEN RAISE EXCEPTION 'e66_quality_predecessor_changed'; END IF;
END
$migration$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.open_delivery_case_v1(w gridex_e66_intake.work, p_code text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  description text;
BEGIN
  IF p_code='utilts_quantity_quality_unsupported' THEN
    -- En omprövning av samma fil får inte sänka allvaret eller ta bort fristen.
    IF EXISTS (SELECT FROM public.ediel_unresolved_items i
      WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
        AND i.extracted_identifiers->>'reason'='e66_delivery_failed' AND i.extracted_identifiers->>'cause'=p_code
        AND i.status IN ('open','manual_review','in_review') AND i.severity='critical' AND i.extracted_identifiers ? 'replyDueAt')
    THEN RETURN; END IF;
    description:='En kvalitetskod i mätvärdesfilen kan inte tolkas. Kontrollera STS efter mätvärdet och avgör hur filen ska besvaras.';
  ELSE
    description:=gridex_e66_intake.delivery_case_text_v2(w,p_code,false);
  END IF;
  UPDATE public.ediel_unresolved_items i SET updated_at=clock_timestamp(),
      severity=CASE WHEN p_code='utilts_consumption_correction_not_newer' THEN 'critical' ELSE 'warning' END,
      reason=description,
      extracted_identifiers=i.extracted_identifiers||jsonb_build_object('cause',p_code)
    WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND i.extracted_identifiers->>'reason'='e66_delivery_failed' AND i.status IN ('open','manual_review','in_review');
  IF FOUND THEN RETURN; END IF;
  INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  VALUES(w.company_id,w.source_id,'business_match_or_authorization',CASE WHEN p_code='utilts_consumption_correction_not_newer' THEN 'critical' ELSE 'warning' END,w.environment,
    description,
    jsonb_strip_nulls(jsonb_build_object('reason','e66_delivery_failed','cause',p_code,'dataRequestId',
      (SELECT m.grid_owner_data_request_id FROM public.ediel_messages m WHERE (m.company_id,m.id)=(w.company_id,w.source_id)))),'open');
END $$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.stuck_reply_v1(p_company uuid, p_source uuid, p_transaction text, p_cause text) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce((SELECT jsonb_build_object(
      'answered',a.finalized_at IS NOT NULL OR EXISTS(SELECT FROM gridex_e66_intake.received_deliveries r
        WHERE (r.source_id,r.transaction_id)=(p_source,k.transaction_id)),
      -- A positive reply is only sent when the file asks for one.
      'replyRequested',a.response_message_id IS NOT NULL OR EXISTS(SELECT FROM public.ediel_messages m
        CROSS JOIN LATERAL jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t
        WHERE (m.company_id,m.id)=(p_company,p_source) AND t->>'tag'='BGM' AND t#>>'{elements,4,0}'='AB'),
      'replyDueAt',CASE WHEN a.finalized_at IS NULL THEN gridex_e66_intake.reply_due_v1(p_source) END,
      'rejectCode',CASE WHEN a.disposition='accepted' AND a.finalized_at IS NULL AND a.response_message_id IS NULL
          AND NOT EXISTS(SELECT FROM gridex_e66_intake.received_deliveries r WHERE (r.source_id,r.transaction_id)=(p_source,k.transaction_id))
          -- An hour that only repeats a stored value belongs to the file that stated it first.
          AND NOT EXISTS(SELECT FROM public.metering_values v WHERE (v.company_id,v.source_ediel_message_id,v.source_transaction_reference)=(p_company,p_source,k.transaction_id))
        THEN gridex_e66_intake.unstorable_code_v1(p_company,k.contract,p_cause) END)
    FROM gridex_utilts_binding.contracts k
    JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
      =(k.company_id,k.environment,k.source_message_id,k.transaction_id)
    WHERE (k.company_id,k.source_message_id)=(p_company,p_source)
      AND k.transaction_id=coalesce(p_transaction,(SELECT q.transaction_id FROM gridex_e66_intake.qualified q WHERE q.source_id=p_source))),
    CASE WHEN p_transaction IS NULL AND p_cause='utilts_quantity_quality_unsupported' THEN
      jsonb_build_object('answered',false,'replyRequested',true,'replyDueAt',(
        SELECT i.extracted_identifiers->'replyDueAt'
          FROM public.ediel_unresolved_items i
          JOIN gridex_e66_intake.work w ON (w.company_id,w.environment,w.source_id)=(i.company_id,i.environment,i.source_message_id)
         WHERE (w.company_id,w.source_id,w.phase)=(p_company,p_source,'qualification')
           AND i.status IN ('open','manual_review','in_review') AND i.extracted_identifiers->>'reason'='e66_delivery_failed'
           AND i.extracted_identifiers->>'cause'=p_cause AND i.extracted_identifiers->>'transactionId' IS NULL
         ORDER BY i.created_at,i.id LIMIT 1
      ),'rejectCode',NULL)
    ELSE '{"answered":false,"replyRequested":true,"replyDueAt":null,"rejectCode":null}'::jsonb END)
$$;
COMMIT;
