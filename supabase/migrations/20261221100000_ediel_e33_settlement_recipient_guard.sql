-- R44.3 row 196 (E33) and E16: database parity for the application's internal
-- settlement-recipient review (lib/ediel/utilts/settlementRecipientReview.ts).
--
-- The application holds E31, and S01 in production, for internal review when
-- the UTILTS header addresses DDK (own BRP, E33) or when an E31-T addresses DDQ
-- or DDK (E16). service_role can still write series and transaction results
-- directly, so the same rule is enforced here for:
--   * meter_reading_series bound to an inbound E31/S01 original, and
--   * positive or persisted ediel_ack_transaction_results for that original.
-- This is an internal hold only. No counterparty error code is assigned.
-- An SG5 NAD after IDE (for example a supplier's external BRP) never makes the
-- recipient DDK; only UNB 0026 and header NADs before the first IDE count.
-- Other message families perform no raw payload read and take no lock.

CREATE FUNCTION gridex_utilts_binding.settlement_recipient_review_v1(p_raw text, p_code text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog AS $review$
DECLARE
 tokens jsonb; seg jsonb; tag text;
 allowed text[]; app text; msg_code text; roles text[]; open_msg boolean:=false; utilts boolean:=false; in_header boolean:=false;
BEGIN
 allowed:=CASE p_code
  WHEN 'E31' THEN ARRAY['23-DDQ-E31-S','23-DDQ-E31-T','23-DDK-E31-S','23-DDK-E31-T','23-DEA-E31-T','23-DDX-E31-S','23-DDX-E31-T']
  WHEN 'S01' THEN ARRAY['23-DDK-S01-S','23-DEA-S01-T']
  ELSE NULL END;
 IF allowed IS NULL OR p_raw IS NULL THEN RETURN NULL; END IF;
 tokens:=gridex_utilts_binding.wire_tokens_v1(p_raw);
 IF tokens IS NULL THEN RETURN NULL; END IF;
 -- A sentinel closes the last message exactly like end of input in the application.
 FOR seg IN SELECT value FROM jsonb_array_elements(tokens || jsonb_build_array(jsonb_build_object('tag','UNZ'))) LOOP
  tag:=seg->>'tag';
  IF tag IN ('UNB','UNH','UNZ','UNT') AND open_msg THEN
   open_msg:=false;
   IF utilts AND msg_code IS NOT DISTINCT FROM p_code AND nullif(app,'') IS NOT NULL AND app=ANY(allowed) THEN
    roles:=roles || split_part(app,'-',2);
    IF p_code='E31' AND right(app,2)='-T' AND roles && ARRAY['DDQ','DDK'] THEN RETURN 'E16'; END IF;
    IF 'DDK'=ANY(roles) THEN RETURN 'E33'; END IF;
   END IF;
  END IF;
  CASE tag
   WHEN 'UNB' THEN app:=upper(btrim(coalesce(seg#>>'{elements,7,0}','')));
   WHEN 'UNZ' THEN app:=NULL;
   WHEN 'UNH' THEN
    open_msg:=true; in_header:=true; roles:=ARRAY[]::text[]; msg_code:=NULL;
    utilts:=seg#>>'{elements,2,0}' IS NOT DISTINCT FROM 'UTILTS';
   WHEN 'BGM' THEN
    IF in_header AND msg_code IS NULL THEN msg_code:=nullif(seg#>>'{elements,1,0}',''); END IF;
   WHEN 'NAD' THEN
    IF in_header THEN roles:=roles || upper(btrim(coalesce(seg#>>'{elements,1,0}',''))); END IF;
   WHEN 'IDE' THEN in_header:=false;
   ELSE NULL;
  END CASE;
 END LOOP;
 RETURN NULL;
END $review$;

CREATE FUNCTION gridex_utilts_binding.guard_settlement_recipient_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $guard$
DECLARE
 sid uuid; series boolean:=TG_TABLE_NAME='meter_reading_series';
 src_family text; src_direction text; src_code text; src_environment text; src_company uuid; raw text;
BEGIN
 IF series THEN
  IF TG_OP='UPDATE' AND NEW.company_id IS NOT DISTINCT FROM OLD.company_id
     AND NEW.source_ediel_message_id IS NOT DISTINCT FROM OLD.source_ediel_message_id
     AND NEW.message_code IS NOT DISTINCT FROM OLD.message_code
     AND (NEW.is_current IS NOT TRUE OR OLD.is_current IS TRUE) THEN RETURN NEW; END IF;
  sid:=NEW.source_ediel_message_id;
 ELSE
  IF NEW.disposition IS DISTINCT FROM 'accepted'
     AND NEW.planned_response_type IS DISTINCT FROM 'positive_aperak'
     AND NEW.final_response_type IS DISTINCT FROM 'positive_aperak'
     AND NEW.persisted_series_id IS NULL THEN RETURN NEW; END IF;
  sid:=NEW.source_message_id;
 END IF;
 IF sid IS NOT NULL THEN
  SELECT m.message_family, m.direction, m.message_code, m.environment, m.company_id
    INTO src_family, src_direction, src_code, src_environment, src_company
    FROM public.ediel_messages m WHERE m.id=sid;
 END IF;
 IF src_family IS DISTINCT FROM 'UTILTS' OR src_direction IS DISTINCT FROM 'inbound'
    OR src_code IS NULL OR src_code NOT IN ('E31','S01') THEN
  -- A settlement series must name its own E31/S01 original.
  IF series THEN
   IF NEW.message_code IN ('E31','S01') THEN
    RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01';
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 -- NEW columns differ per table, so each comparison stays in its own branch.
 IF src_company IS DISTINCT FROM NEW.company_id THEN
  RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01';
 END IF;
 IF series THEN
  IF NEW.message_code IS DISTINCT FROM src_code THEN
   RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01';
  END IF;
 ELSIF NEW.environment IS DISTINCT FROM src_environment THEN
  RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01';
 END IF;
 -- S01 L359 test-centre exercises are not reviewed (application parity).
 IF src_code='S01' AND src_environment IS DISTINCT FROM 'production' THEN RETURN NEW; END IF;
 SELECT m.raw_payload INTO raw FROM public.ediel_messages m WHERE m.id=sid FOR SHARE;
 IF gridex_utilts_binding.settlement_recipient_review_v1(raw, src_code) IS NOT NULL THEN
  RAISE EXCEPTION 'utilts_settlement_recipient_review' USING ERRCODE='P0U01';
 END IF;
 RETURN NEW;
END $guard$;

REVOKE ALL ON FUNCTION gridex_utilts_binding.settlement_recipient_review_v1(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION gridex_utilts_binding.guard_settlement_recipient_v1() FROM PUBLIC;

CREATE TRIGGER settlement_recipient_series_guard BEFORE INSERT OR UPDATE OF
 company_id, source_ediel_message_id, message_code, is_current ON public.meter_reading_series
 FOR EACH ROW EXECUTE FUNCTION gridex_utilts_binding.guard_settlement_recipient_v1();

CREATE TRIGGER settlement_recipient_ack_guard BEFORE INSERT OR UPDATE OF
 company_id, environment, source_message_id, disposition, planned_response_type, final_response_type, persisted_series_id
 ON public.ediel_ack_transaction_results
 FOR EACH ROW EXECUTE FUNCTION gridex_utilts_binding.guard_settlement_recipient_v1();
