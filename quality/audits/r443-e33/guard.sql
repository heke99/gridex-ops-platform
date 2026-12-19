-- Internal settlement hold only. Do not assign a counterparty error code.
CREATE FUNCTION gridex_utilts_binding.guard_settlement_recipient_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $guard$
DECLARE
 sid uuid; src public.ediel_messages%rowtype; tokens jsonb; seg jsonb;
 in_header boolean:=false; app text; recipient text; tim boolean:=false;
BEGIN
 IF TG_TABLE_NAME='ediel_ack_transaction_results' THEN
  IF NEW.disposition IS DISTINCT FROM 'accepted'
    AND NEW.planned_response_type IS DISTINCT FROM 'positive_aperak'
    AND NEW.final_response_type IS DISTINCT FROM 'positive_aperak'
    AND NEW.persisted_series_id IS NULL THEN RETURN NEW; END IF;
  sid:=NEW.source_message_id;
 ELSE
  IF TG_OP='UPDATE' AND NEW.is_current IS FALSE AND NEW.company_id IS NOT DISTINCT FROM OLD.company_id
    AND NEW.source_ediel_message_id IS NOT DISTINCT FROM OLD.source_ediel_message_id
    AND NEW.message_code IS NOT DISTINCT FROM OLD.message_code THEN RETURN NEW; END IF;
  sid:=NEW.source_ediel_message_id;
  IF sid IS NULL AND (NEW.message_code IS NULL OR NEW.message_code NOT IN ('E31','S01')) THEN RETURN NEW; END IF;
 END IF;
 SELECT * INTO src FROM public.ediel_messages
  WHERE id=sid AND company_id=NEW.company_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01'; END IF;
 IF TG_TABLE_NAME='meter_reading_series' THEN
  IF NEW.message_code IN ('E31','S01') AND (src.message_family IS DISTINCT FROM 'UTILTS'
     OR src.direction IS DISTINCT FROM 'inbound' OR src.message_code IS DISTINCT FROM NEW.message_code) THEN
   RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01'; END IF;
 END IF;
 IF src.message_family IS DISTINCT FROM 'UTILTS' OR src.direction IS DISTINCT FROM 'inbound'
    OR src.message_code NOT IN ('E31','S01') THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='ediel_ack_transaction_results' THEN
  IF src.environment IS DISTINCT FROM NEW.environment THEN
   RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01'; END IF;
 ELSIF src.message_code IS DISTINCT FROM NEW.message_code THEN
  RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01';
 END IF;
 IF src.message_code='S01' AND src.environment='test' THEN RETURN NEW; END IF;
 tokens:=gridex_utilts_binding.wire_tokens_v1(src.raw_payload);
 IF tokens IS NULL THEN RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01'; END IF;
 FOR seg IN SELECT value FROM jsonb_array_elements(tokens) LOOP
  CASE seg->>'tag'
  WHEN 'UNB' THEN
   app:=upper(btrim(seg#>>'{elements,7,0}'));
   tim:=src.message_code='E31' AND right(app,2)='-T';
   recipient:=split_part(app,'-',2);
  WHEN 'UNH' THEN in_header:=true; CONTINUE;
  WHEN 'IDE','UNT' THEN in_header:=false; CONTINUE;
  WHEN 'NAD' THEN
   IF NOT in_header THEN CONTINUE; END IF;
   recipient:=upper(btrim(seg#>>'{elements,1,0}'));
  ELSE CONTINUE;
  END CASE;
  IF recipient='DDK' OR (tim AND recipient='DDQ') THEN
   RAISE EXCEPTION 'utilts_settlement_recipient_review' USING ERRCODE='P0U01';
  END IF;
 END LOOP;
 IF nullif(app,'') IS NULL OR split_part(app,'-',3) IS DISTINCT FROM src.message_code THEN
  RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.guard_settlement_recipient_v1() FROM PUBLIC;
CREATE TRIGGER settlement_recipient_series_guard BEFORE INSERT OR UPDATE OF
 company_id,source_ediel_message_id,message_code,is_current ON public.meter_reading_series
 FOR EACH ROW EXECUTE FUNCTION gridex_utilts_binding.guard_settlement_recipient_v1();
CREATE TRIGGER settlement_recipient_ack_guard BEFORE INSERT OR UPDATE OF
 company_id,environment,source_message_id,disposition,planned_response_type,final_response_type,persisted_series_id
 ON public.ediel_ack_transaction_results FOR EACH ROW
 EXECUTE FUNCTION gridex_utilts_binding.guard_settlement_recipient_v1();
