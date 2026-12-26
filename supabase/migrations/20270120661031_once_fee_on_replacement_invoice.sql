-- r4456, 25.23b: en engångsavgift tas ut exakt en gång, även när den första fakturan räknas om eller krediteras.
-- Kvittensen i contract_charge_ledger stod kvar på den gamla beräkningen. Ersättningsfakturan fick då ingen avgift.
-- Nu flyttas kvittensen till den nya beräkningen när den gamla inte längre står fast: priset är släppt, eller så är fakturan
-- krediterad och underlaget ersatt. Står den gamla fast ändras inget. releasedPricingRuns i priceSourceResolver.ts har samma regel.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $change$
DECLARE
  v_name constant regprocedure := 'public.gridex_lock_pricing_run(uuid,uuid,uuid)'::regprocedure;
  v_definition text := pg_get_functiondef(v_name);
  v_old constant text := 'on conflict(customer_contract_id,component_key,event_key) do nothing;';
BEGIN
  IF cardinality(string_to_array(v_definition,v_old))<>2 THEN
    RAISE EXCEPTION 'lock_pricing_run_predecessor_changed' USING ERRCODE='55000';
  END IF;
  EXECUTE replace(v_definition,v_old,$new$on conflict(customer_contract_id,component_key,event_key) do update
  set pricing_run_id=excluded.pricing_run_id,invoice_id=null,amount_ex_vat=excluded.amount_ex_vat,charged_at=now(),
    metadata=excluded.metadata||jsonb_build_object('replacedPricingRunId',contract_charge_ledger.pricing_run_id)
  where contract_charge_ledger.company_id=excluded.company_id and contract_charge_ledger.pricing_run_id is not null
    and not exists (
      select 1 from public.pricing_runs standing
      join public.billing_underlays source on source.company_id=standing.company_id and source.id=standing.billing_underlay_id
      where standing.company_id=contract_charge_ledger.company_id and standing.id=contract_charge_ledger.pricing_run_id
        and standing.status='locked' and source.billing_block_reason is distinct from 'billing_underlay_replaced'
    );$new$);
END $change$;
COMMIT;
