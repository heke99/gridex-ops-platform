-- C01/C05: när leverantören avslutar ett avtal ska uppsägningen ha gått samma väg som
-- leverantörens uppsägning (gridex_record_supplier_termination_withdrawal_v2), där omständigheten
-- prövas mot obesvarade klagomål och pågående tvistlösning. En avslutshändelse ('terminated') som
-- anger leverantören som initiativtagare kräver därför en registrerad leverantörsuppsägning för
-- samma avtal i samma bolag. Kundens uppsägning och leverantörsbyte spärras inte; initiativtagaren
-- registreras i händelsens metadata (ended_by). Händelser utan ended_by (andra flöden) påverkas inte.
-- Framåtmigrering, omkörbar.

CREATE OR REPLACE FUNCTION public.gridex_contract_terminated_initiator_guard_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ended_by text;
BEGIN
  IF NEW.event_type IS DISTINCT FROM 'terminated' OR NEW.metadata IS NULL OR NOT (NEW.metadata ? 'ended_by') THEN
    RETURN NEW;
  END IF;
  v_ended_by := NEW.metadata ->> 'ended_by';
  IF v_ended_by IS NULL OR v_ended_by NOT IN ('supplier', 'customer', 'switch') THEN
    RAISE EXCEPTION 'contract_terminated_initiator_invalid' USING ERRCODE = '23514';
  END IF;
  IF v_ended_by = 'supplier' AND NOT EXISTS (
    SELECT 1 FROM public.customer_contract_events e
    WHERE e.company_id = NEW.company_id
      AND e.customer_contract_id = NEW.customer_contract_id
      AND e.event_type = 'supplier_termination_withdrawal'
  ) THEN
    RAISE EXCEPTION 'contract_terminated_by_supplier_requires_termination' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_contract_terminated_initiator_guard_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS customer_contract_events_terminated_initiator_v1 ON public.customer_contract_events;
CREATE TRIGGER customer_contract_events_terminated_initiator_v1
  BEFORE INSERT OR UPDATE OF event_type, metadata ON public.customer_contract_events
  FOR EACH ROW EXECUTE FUNCTION public.gridex_contract_terminated_initiator_guard_v1();
