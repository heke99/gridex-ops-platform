-- R18 (R44.3 rad 251) och PROV.A29 (rad 232), ägarbeslut 2026-12-21. Källa:
-- r443/nya_prov.jsonl:18: registrering och mottagning hålls skilda från separat tillförd
-- rapporttid; spara och återläs verklig rapporttid med verifierbar bolags- och
-- transaktionskoppling. r443/fallprov.jsonl:29: mottagningstid, DTM+597 och skapelsetid
-- ersätter inte rapportögonblicket.
--
-- metering_value_report_times (20261222200300) återanvänds. En rad gäller antingen ett
-- mätvärde eller en mottagen transaktion (meter_reading_series) i samma bolag. För en
-- transaktion sparas dess källmeddelande och transaktionsreferens, och båda måste stämma
-- med serien i samma bolag. En rad per mål och bolag. Varje rad ger en revisionsrad.
-- Raderna ändras fortsatt aldrig (service_role har bara SELECT och INSERT).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.metering_value_report_times
  ALTER COLUMN metering_value_id DROP NOT NULL,
  ADD COLUMN meter_reading_series_id uuid REFERENCES public.meter_reading_series (id) ON DELETE CASCADE,
  ADD COLUMN source_ediel_message_id uuid,
  ADD COLUMN source_transaction_reference text
    CHECK (source_transaction_reference IS NULL OR (length(source_transaction_reference) BETWEEN 1 AND 128
      AND source_transaction_reference = btrim(source_transaction_reference))),
  ADD CONSTRAINT metering_value_report_times_one_target CHECK ((metering_value_id IS NULL) <> (meter_reading_series_id IS NULL)),
  ADD CONSTRAINT metering_value_report_times_transaction_link CHECK (
    (meter_reading_series_id IS NULL AND source_ediel_message_id IS NULL AND source_transaction_reference IS NULL)
    OR (meter_reading_series_id IS NOT NULL AND source_ediel_message_id IS NOT NULL AND source_transaction_reference IS NOT NULL)),
  ADD CONSTRAINT metering_value_report_times_series_once UNIQUE (company_id, meter_reading_series_id);

-- Målet måste finnas i samma bolag; transaktionen dessutom med samma källmeddelande och referens.
CREATE OR REPLACE FUNCTION public.gridex_metering_value_report_time_company_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  IF NEW.metering_value_id IS NOT NULL THEN
    PERFORM 1 FROM public.metering_values v WHERE v.id = NEW.metering_value_id AND v.company_id = NEW.company_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'metering_report_time_value_not_in_company' USING ERRCODE = '23503';
    END IF;
  ELSE
    PERFORM 1 FROM public.meter_reading_series s
     WHERE s.id = NEW.meter_reading_series_id AND s.company_id = NEW.company_id
       AND s.source_ediel_message_id = NEW.source_ediel_message_id
       AND s.source_transaction_reference = NEW.source_transaction_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'metering_report_time_transaction_not_in_company' USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_metering_value_report_time_company_v1() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gridex_audit_metering_value_report_time_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (NEW.company_id, NEW.recorded_by, 'metering_value_report_time', NEW.id::text, 'metering_value_report_time.insert',
    jsonb_build_object('meteringValueId', NEW.metering_value_id, 'meterReadingSeriesId', NEW.meter_reading_series_id,
      'sourceEdielMessageId', NEW.source_ediel_message_id, 'sourceTransactionReference', NEW.source_transaction_reference,
      'reportedAt', NEW.reported_at, 'source', NEW.source, 'sourceReference', NEW.source_reference),
    jsonb_build_object('rule', CASE WHEN NEW.meter_reading_series_id IS NULL THEN 'PROV.A29' ELSE 'R18' END));
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_audit_metering_value_report_time_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS metering_value_report_times_audit ON public.metering_value_report_times;
CREATE TRIGGER metering_value_report_times_audit AFTER INSERT ON public.metering_value_report_times
  FOR EACH ROW EXECUTE FUNCTION public.gridex_audit_metering_value_report_time_v1();

UPDATE public.platform_table_classification
   SET rationale = 'PROV.A29/R18: faktiskt rapportögonblick med källa per mätvärde eller mottagen transaktion (källmeddelande och transaktionsreferens), skilt från mottagningstid, DTM+597 och skapelsetid; company_id NOT NULL och samma bolag som målet, RLS per bolag, oföränderlig.',
       classified_by = 'migration:20261222200600'
 WHERE table_name = 'metering_value_report_times';
