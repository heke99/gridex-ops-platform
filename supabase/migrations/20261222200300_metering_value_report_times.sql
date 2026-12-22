-- PROV.A29 (R44.3 rad 232), ägarbeslut 2026-12-21. Källa: r443/fallprov.jsonl:29
-- (hänvisning K06, K07): mätning 2027-07-01 kl. 11.00 svensk normaltid och rapport vid
-- samma ögonblick visas som kl. 12.00 svensk sommartid; båda tidsgrunderna bevaras och
-- mätvärdet konverteras inte två gånger.
--
-- Rapportögonblicket är en egen uppgift med källa. Mottagningstid, DTM+597 och
-- skapelsetid är inga ersättningar och kan inte anges som källa. Tidsstämpeln sparas som
-- ursprunglig text med offset. En rad per mätvärde och bolag; mätvärdet måste höra till
-- samma bolag. Ordinarie läsning sker med bolagets RLS; raden ändras aldrig.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.metering_value_report_times (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  metering_value_id uuid NOT NULL REFERENCES public.metering_values (id) ON DELETE CASCADE,
  reported_at text NOT NULL CHECK (reported_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$'),
  source text NOT NULL CHECK (length(source) BETWEEN 3 AND 300 AND source = btrim(source)),
  source_reference text NOT NULL CHECK (length(source_reference) BETWEEN 1 AND 200 AND source_reference = btrim(source_reference)),
  recorded_by uuid,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT metering_value_report_times_not_substitute CHECK (
    lower(source) !~ '(mottagningstid|mottagen|received|dtm\s*\+?\s*597|skapelsetid|created_at|created)'),
  CONSTRAINT metering_value_report_times_once UNIQUE (company_id, metering_value_id)
);

-- Mätvärdet måste finnas i samma bolag. metering_values saknar (id, company_id)-nyckel.
CREATE OR REPLACE FUNCTION public.gridex_metering_value_report_time_company_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  PERFORM 1 FROM public.metering_values v WHERE v.id = NEW.metering_value_id AND v.company_id = NEW.company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'metering_report_time_value_not_in_company' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_metering_value_report_time_company_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER metering_value_report_times_company
  BEFORE INSERT ON public.metering_value_report_times
  FOR EACH ROW EXECUTE FUNCTION public.gridex_metering_value_report_time_company_v1();

ALTER TABLE public.metering_value_report_times ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metering_value_report_times FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.metering_value_report_times FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.metering_value_report_times TO authenticated;
GRANT SELECT, INSERT ON TABLE public.metering_value_report_times TO service_role;
CREATE POLICY metering_value_report_times_company_read ON public.metering_value_report_times
  AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY metering_value_report_times_company_guard ON public.metering_value_report_times
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.gridex_can_read_company(company_id))) WITH CHECK ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY metering_value_report_times_service ON public.metering_value_report_times
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('metering_value_report_times', 'tenant',
  'PROV.A29: faktiskt rapportögonblick med källa per mätvärde, skilt från mottagningstid, DTM+597 och skapelsetid; company_id NOT NULL och samma bolag som mätvärdet, RLS per bolag, oföränderlig.',
  NULL, 'migration:20261222200300')
ON CONFLICT (table_name) DO NOTHING;
