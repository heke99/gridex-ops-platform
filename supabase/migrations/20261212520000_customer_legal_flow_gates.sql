-- Rättningsplanen 2026-12-07, steg 13: kund- och lagkraven kopplas in i
-- databasflödena (ägarbeslut 2026-12-10).
-- * G2-SLUTFAKTURA: när en slutfakturauppgift (final_invoice_pending) skapas
--   öppnas bevakningen final_invoice_watch med sista dag sex veckor efter
--   leveransens slut (SFS 2026:1281 12 kap. 9 §), och uppgiften får samma
--   förfallodag om den saknar en. Bevakningen stängs när uppgiften avslutas.
-- * G2-DODSBO-KONKURS: ett öppet dödsbo/konkursbo spärrar nya kundavtal för
--   kunden tills en verifierad företrädare beslutat att avtalet tas över
--   (Elmarknadshandboken 26B s. 112-115).

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_final_invoice_watch_from_task_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_end date;
  v_contract uuid;
BEGIN
  IF NEW.task_type IS DISTINCT FROM 'final_invoice_pending' OR NEW.company_id IS NULL OR NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;
  BEGIN
    v_end := (NEW.metadata->>'supply_end_date')::date;
    v_contract := nullif(NEW.metadata->>'contract_id','')::uuid;
  EXCEPTION WHEN others THEN v_end := NULL;
  END;
  IF TG_OP = 'INSERT' THEN
    IF v_end IS NULL THEN RETURN NEW; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.customer_legal_records r
                    WHERE r.company_id = NEW.company_id AND r.customer_id = NEW.customer_id AND r.kind = 'final_invoice_watch'
                      AND r.occurred_on = v_end AND r.contract_id IS NOT DISTINCT FROM v_contract) THEN
      INSERT INTO public.customer_legal_records (company_id, customer_id, contract_id, metering_point_id, kind, occurred_on, due_by, details, legal_basis)
      VALUES (NEW.company_id, NEW.customer_id, v_contract, NEW.metering_point_id, 'final_invoice_watch', v_end, v_end + 42,
              jsonb_build_object('supplyEndedOn', v_end), 'SFS 2026:1281 12 kap. 9 §');
    END IF;
  ELSIF NEW.status IN ('completed', 'done', 'closed', 'resolved', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.customer_legal_records r SET closed_at = statement_timestamp()
     WHERE r.company_id = NEW.company_id AND r.customer_id = NEW.customer_id AND r.kind = 'final_invoice_watch'
       AND r.contract_id IS NOT DISTINCT FROM v_contract AND r.occurred_on = v_end
       AND r.closed_at IS NULL;
  END IF;
  RETURN NEW;
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_final_invoice_task_due_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  IF NEW.task_type = 'final_invoice_pending' AND NEW.due_at IS NULL AND NEW.metadata ? 'supply_end_date' THEN
    BEGIN
      -- Förfaller när den svenska dagen efter fristens sista dag (slut + 42 dagar) börjar.
      NEW.due_at := ((NEW.metadata->>'supply_end_date')::date + 43)::timestamp AT TIME ZONE 'Europe/Stockholm';
    EXCEPTION WHEN others THEN NULL;
    END;
  END IF;
  RETURN NEW;
END;
$body$;

DROP TRIGGER IF EXISTS customer_operation_tasks_final_invoice_due ON public.customer_operation_tasks;
CREATE TRIGGER customer_operation_tasks_final_invoice_due BEFORE INSERT ON public.customer_operation_tasks
  FOR EACH ROW EXECUTE FUNCTION public.gridex_final_invoice_task_due_v1();
DROP TRIGGER IF EXISTS customer_operation_tasks_final_invoice_watch ON public.customer_operation_tasks;
CREATE TRIGGER customer_operation_tasks_final_invoice_watch AFTER INSERT OR UPDATE OF status ON public.customer_operation_tasks
  FOR EACH ROW EXECUTE FUNCTION public.gridex_final_invoice_watch_from_task_v1();

CREATE OR REPLACE FUNCTION public.gridex_block_contract_for_open_estate_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  IF NEW.company_id IS NULL OR NEW.customer_id IS NULL THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.customer_legal_records r
              WHERE r.company_id = NEW.company_id AND r.customer_id = NEW.customer_id AND r.kind = 'estate_case' AND r.closed_at IS NULL
                AND NOT (coalesce(r.details->>'representativeVerified','false') = 'true' AND r.details->>'contractDecision' = 'overtas')) THEN
    RAISE EXCEPTION 'customer_estate_contract_blocked' USING ERRCODE = '23514',
      HINT = 'Kunden har ett öppet dödsbo eller konkursbo. Verifiera företrädaren och registrera beslutet om avtalet först.';
  END IF;
  RETURN NEW;
END;
$body$;

DROP TRIGGER IF EXISTS customer_contracts_open_estate_guard ON public.customer_contracts;
CREATE TRIGGER customer_contracts_open_estate_guard BEFORE INSERT ON public.customer_contracts
  FOR EACH ROW EXECUTE FUNCTION public.gridex_block_contract_for_open_estate_v1();

REVOKE ALL ON FUNCTION public.gridex_final_invoice_watch_from_task_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_final_invoice_task_due_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_block_contract_for_open_estate_v1() FROM PUBLIC, anon, authenticated;
