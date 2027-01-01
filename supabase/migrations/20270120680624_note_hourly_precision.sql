-- SIM-31. Enskilda timmar i E66 (DTM 354, 60:806) är inte aggregerade
-- timmar. Spara precisionen som information på källmeddelandet. Inget ärende.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION gridex_utilts_binding.note_hourly_precision_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE
  amount integer;
BEGIN
  -- En rad per ny serie. Omläsning återanvänder kontraktet och utlöser inget nytt INSERT.
  SELECT count(*) INTO amount FROM jsonb_array_elements(NEW.contract->'observations') o
    WHERE o->>'unit'='kWh' AND length(split_part(o->>'quantity','.',2))>3;
  IF amount>0 THEN
    INSERT INTO public.ediel_message_events(company_id,ediel_message_id,message_id,event_type,event_status,message,payload)
    VALUES(NEW.company_id,NEW.source_message_id,NEW.source_message_id,'validated','info',
      'Timvärden med fler än tre decimaler har tagits emot utan avrundning.',
      jsonb_build_object('reason','e66_hourly_precision_retained','seriesId',NEW.series_id,'count',amount));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.note_hourly_precision_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE TRIGGER e66_hourly_precision_v1 AFTER INSERT ON gridex_utilts_binding.contracts
FOR EACH ROW WHEN (
  NEW.contract->>'messageCode'='E66' AND NEW.contract->>'seriesKind'='actual'
  AND NEW.contract#>>'{metering,capability}'='write'
  AND NEW.contract#>>'{interpretation,resolutionValue}'='60'
  AND NEW.contract#>>'{interpretation,resolutionFormat}'='806'
) EXECUTE FUNCTION gridex_utilts_binding.note_hourly_precision_v1();
COMMIT;
