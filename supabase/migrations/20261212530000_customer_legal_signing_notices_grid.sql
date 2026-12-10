-- Rättningsplanen 2026-12-07, steg 13 (ägarbeslut 2026-12-10), fortsättning:
-- * G2-DYNPRIS-SAMTYCKE: ett avtal med dynamiskt elpris (timpris/kvartspris)
--   blir inte signerat eller aktivt utan sparat samtycke med riskinformation.
--   Gäller nya övergångar; redan signerade avtal påverkas inte.
-- * G2-AVTALSSLUT-INFO: listan för utskicksjobbet (90-60 dagar före ett
--   tidsbestämt avtals slut) över alla bolag, för tjänsterollen.
-- * G2-NATAVTAL-ORDNING: nätägarens prövning av Z03 räcker (ingen spärr före
--   Z03). Avvisar nätägaren bytet för att nätavtal saknas skapas en kunduppgift.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_require_dynamic_price_consent_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  IF NEW.company_id IS NULL OR coalesce(NEW.contract_type, '') !~* '(hourly|quarter)' OR NEW.status NOT IN ('signed', 'active') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('signed', 'active') THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customer_legal_records r
                  WHERE r.company_id = NEW.company_id AND r.contract_id = NEW.id AND r.kind = 'dynamic_price_consent'
                    AND r.closed_at IS NULL AND r.details ? 'riskInformationVersion') THEN
    RAISE EXCEPTION 'dynamic_price_consent_required' USING ERRCODE = '23514',
      HINT = 'Avtal med dynamiskt elpris kräver kundens särskilda samtycke efter information om riskerna.';
  END IF;
  RETURN NEW;
END;
$body$;
DROP TRIGGER IF EXISTS customer_contracts_dynamic_price_consent ON public.customer_contracts;
CREATE TRIGGER customer_contracts_dynamic_price_consent BEFORE INSERT OR UPDATE OF status ON public.customer_contracts
  FOR EACH ROW EXECUTE FUNCTION public.gridex_require_dynamic_price_consent_v1();

CREATE OR REPLACE FUNCTION public.gridex_list_due_contract_end_notices_v1(p_today date, p_limit integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.ends_on, d.contract_id), '[]'::jsonb) FROM (
    SELECT c.company_id, c.customer_id, c.id AS contract_id, (c.ends_at AT TIME ZONE 'Europe/Stockholm')::date AS ends_on, cu.email,
           coalesce(nullif(cu.full_name, ''), nullif(cu.company_name, '')) AS customer_name
      FROM public.customer_contracts c
      JOIN public.customers cu ON cu.id = c.customer_id AND cu.company_id = c.company_id
     WHERE c.company_id IS NOT NULL AND c.status IN ('signed', 'active') AND c.ends_at IS NOT NULL
       AND (c.ends_at AT TIME ZONE 'Europe/Stockholm')::date BETWEEN p_today + 60 AND p_today + 90
       AND NOT EXISTS (SELECT 1 FROM public.customer_legal_records r
                        WHERE r.company_id = c.company_id AND r.contract_id = c.id AND r.kind = 'contract_end_notice')
     ORDER BY c.ends_at, c.id
     LIMIT greatest(1, least(coalesce(p_limit, 50), 500))) d
$body$;

CREATE OR REPLACE FUNCTION public.gridex_grid_agreement_rejection_task_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_text text := lower(coalesce(NEW.payload::text, ''));
BEGIN
  IF NEW.job_type IS DISTINCT FROM 'dispatch_lifecycle_notification' OR NEW.payload->>'event_type' IS DISTINCT FROM 'supplier_switch.rejected'
     OR NEW.company_id IS NULL OR NEW.customer_id IS NULL
     OR NOT (v_text LIKE '%nätavtal%' OR v_text LIKE '%natavtal%' OR v_text LIKE '%grid_agreement%' OR v_text LIKE '%elnätsavtal%') THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customer_operation_tasks t
                  WHERE t.company_id = NEW.company_id AND t.customer_id = NEW.customer_id AND t.task_type = 'grid_agreement_missing'
                    AND t.status IN ('open', 'new', 'pending', 'action_required', 'in_progress')) THEN
    INSERT INTO public.customer_operation_tasks (company_id, customer_id, site_id, metering_point_id, task_type, status, title, description, metadata)
    VALUES (NEW.company_id, NEW.customer_id, NEW.customer_site_id, NEW.metering_point_id, 'grid_agreement_missing', 'action_required',
      'Nätavtal saknas', 'Nätägaren avvisade leverantörsbytet eftersom kunden saknar nätavtal. Kunden behöver teckna nätavtal med nätägaren innan bytet görs om (SFS 2026:1281 12 kap. 2-3 §§).',
      jsonb_build_object('source_job_id', NEW.id, 'legal_basis', 'SFS 2026:1281 12 kap. 2-3 §§'));
  END IF;
  RETURN NEW;
END;
$body$;
DROP TRIGGER IF EXISTS customer_operation_jobs_grid_agreement_rejection ON public.customer_operation_jobs;
CREATE TRIGGER customer_operation_jobs_grid_agreement_rejection AFTER INSERT ON public.customer_operation_jobs
  FOR EACH ROW EXECUTE FUNCTION public.gridex_grid_agreement_rejection_task_v1();

REVOKE ALL ON FUNCTION public.gridex_require_dynamic_price_consent_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_list_due_contract_end_notices_v1(date, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_grid_agreement_rejection_task_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_list_due_contract_end_notices_v1(date, integer) TO service_role;

-- G2-PRELFAKT-8M: kvalificerade mätvärden för en mätpunkt stänger dess öppna
-- bevakning av preliminär fakturering (en gång per sats).
CREATE OR REPLACE FUNCTION public.gridex_close_preliminary_billing_watch_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  UPDATE public.customer_legal_records r SET closed_at = statement_timestamp()
    FROM (SELECT DISTINCT i.company_id, i.metering_point_id FROM inserted_rows i
           WHERE i.company_id IS NOT NULL AND i.metering_point_id IS NOT NULL
             AND lower(coalesce(i.quality_status, '')) NOT IN ('estimated', 'preliminary', 'temp', 'temporary', 'calculated')) v
   WHERE r.company_id = v.company_id AND r.metering_point_id = v.metering_point_id
     AND r.kind = 'preliminary_billing_watch' AND r.closed_at IS NULL;
  RETURN NULL;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_close_preliminary_billing_watch_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS normalized_metering_values_close_preliminary_watch_tg ON public.normalized_metering_values;
CREATE TRIGGER normalized_metering_values_close_preliminary_watch_tg
  AFTER INSERT ON public.normalized_metering_values REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_close_preliminary_billing_watch_v1();
