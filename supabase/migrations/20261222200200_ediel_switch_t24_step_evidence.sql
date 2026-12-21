-- J01 (R44.3 rad 119), ägarbeslut 2026-12-21. Källa: EU24 art. 3, 12 och tabell III.1
-- (r443/overgangar.jsonl:1): pröva de tekniska stegen från 2026-12-31 och behåll
-- klockslaget för varje händelse. Begränsning Sak.S04: ingen generell svensk dispens och
-- ingen automatisk tillämpning på Z04LK. T24 är skild från Z04L-bevakningen och KQ7.
--
-- En process är ett normalt leverantörsbyte per bolag och bytesbegäran med den styrkta
-- arbetsdagen som egen källa. Stegen 1.13–1.19 sparas med ursprunglig tidsstämpel
-- (oförändrad text, mikrosekunder och offset), referens och källa. Stegen kan bara
-- höra till en process i samma bolag (sammansatt främmande nyckel) och ändras aldrig
-- (service_role har bara SELECT och INSERT).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.ediel_switch_t24_processes (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  switch_request_id text NOT NULL CHECK (length(switch_request_id) BETWEEN 1 AND 64 AND switch_request_id = btrim(switch_request_id)),
  point_id text NOT NULL CHECK (length(point_id) BETWEEN 1 AND 64 AND point_id = btrim(point_id)),
  legal_sender_id text NOT NULL CHECK (length(legal_sender_id) BETWEEN 1 AND 35 AND legal_sender_id = btrim(legal_sender_id)),
  legal_receiver_id text NOT NULL CHECK (length(legal_receiver_id) BETWEEN 1 AND 35 AND legal_receiver_id = btrim(legal_receiver_id)),
  original_message_id text NOT NULL CHECK (length(original_message_id) BETWEEN 1 AND 64 AND original_message_id = btrim(original_message_id)),
  li text NOT NULL CHECK (length(li) BETWEEN 1 AND 35 AND li = btrim(li)),
  request text NOT NULL CHECK (request IN ('Z03L', 'Z03LK')),
  normal_process boolean NOT NULL,
  -- Källa för att bytet gjordes på en styrkt normal arbetsdag. NULL = inte styrkt.
  working_day_source text CHECK (working_day_source IS NULL OR (length(working_day_source) BETWEEN 3 AND 300 AND working_day_source = btrim(working_day_source))),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ediel_switch_t24_processes_company_id_uk UNIQUE (company_id, id),
  CONSTRAINT ediel_switch_t24_processes_request_uk UNIQUE (company_id, environment, switch_request_id)
);

CREATE TABLE public.ediel_switch_t24_steps (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  process_id uuid NOT NULL,
  step smallint NOT NULL CHECK (step BETWEEN 13 AND 19),
  -- Ursprunglig tidsstämpel med offset, högst mikrosekunder. Ingen omräkning.
  occurred_at text NOT NULL CHECK (occurred_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$'),
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 128 AND reference = btrim(reference)),
  source text NOT NULL CHECK (length(source) BETWEEN 3 AND 300 AND source = btrim(source)),
  recorded_by uuid,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ediel_switch_t24_steps_process_fk FOREIGN KEY (company_id, process_id)
    REFERENCES public.ediel_switch_t24_processes (company_id, id) ON DELETE CASCADE,
  CONSTRAINT ediel_switch_t24_steps_once UNIQUE (company_id, process_id, step)
);

ALTER TABLE public.ediel_switch_t24_processes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_switch_t24_processes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_switch_t24_processes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_switch_t24_processes TO authenticated;
GRANT SELECT, INSERT ON TABLE public.ediel_switch_t24_processes TO service_role;
CREATE POLICY ediel_switch_t24_processes_company_read ON public.ediel_switch_t24_processes
  AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY ediel_switch_t24_processes_company_guard ON public.ediel_switch_t24_processes
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.gridex_can_read_company(company_id))) WITH CHECK ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY ediel_switch_t24_processes_service ON public.ediel_switch_t24_processes
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

ALTER TABLE public.ediel_switch_t24_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_switch_t24_steps FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_switch_t24_steps FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_switch_t24_steps TO authenticated;
GRANT SELECT, INSERT ON TABLE public.ediel_switch_t24_steps TO service_role;
CREATE POLICY ediel_switch_t24_steps_company_read ON public.ediel_switch_t24_steps
  AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY ediel_switch_t24_steps_company_guard ON public.ediel_switch_t24_steps
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.gridex_can_read_company(company_id))) WITH CHECK ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY ediel_switch_t24_steps_service ON public.ediel_switch_t24_steps
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('ediel_switch_t24_processes', 'tenant',
   'J01/T24: normalt leverantörsbyte per bolag och bytesbegäran med källa för styrkt arbetsdag; company_id NOT NULL, RLS per bolag, oföränderlig.',
   NULL, 'migration:20261222200200'),
  ('ediel_switch_t24_steps', 'tenant',
   'J01/T24: faktiska tider för tekniska steg 1.13–1.19 med referens och källa, bundna till samma bolags process; company_id NOT NULL, RLS per bolag, oföränderlig.',
   NULL, 'migration:20261222200200')
ON CONFLICT (table_name) DO NOTHING;
