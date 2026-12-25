-- r4456: 24.7, NY.29, NY.54
-- The E66 gate and the underlay writer share this evidence check. Keep the
-- existing completed-supply branch and require the same Z04/Z05 receipts
-- for delivered hours while the ordinary contract is still in force.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $scheduled$
DECLARE
  target regprocedure := 'gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)'::regprocedure;
  definition text := pg_get_functiondef(target);
  old_part text;
  new_part text;
BEGIN
  FOR old_part,new_part IN VALUES
    ($old$period.status='ended' AND contract.status='terminated' AND contract.termination_reason='supply_end'$old$,
     $new$(
      (period.status='ended' AND contract.status='terminated' AND contract.termination_reason='supply_end'
        AND period.market_end_at<=statement_timestamp())
      OR (period.status='ending' AND contract.status='active'
        AND contract.ended_at IS NULL AND contract.termination_reason IS NULL
        AND period.actual_end_date IS NULL AND period.end_date IS NOT NULL
        AND end_at<=statement_timestamp() AND statement_timestamp()<period.market_end_at)
    )$new$),
    ($old$AND isfinite(period.market_end_at) AND end_at<=period.market_end_at AND period.market_end_at<=statement_timestamp()$old$,
     $new$AND isfinite(period.market_end_at) AND end_at<=period.market_end_at$new$),
    ($old$AND jsonb_array_length(terminal.source_objects)=1 AND ($old$,
     $new$AND (period.status='ended' OR (
          gridex_received_sources.permission_time_v1(terminal.source_objects#>>'{0,end}')=period.market_end_at
          AND gridex_received_sources.permission_date_v1(terminal.source_objects#>>'{0,end}')=period.end_date
          AND gridex_bilateral_prodat.recorded_supply_current_v1(period.company_id,closing.id) IS TRUE
        ))
        AND jsonb_array_length(terminal.source_objects)=1 AND ($new$),
    ($old$AND ((contract.ended_at AT TIME ZONE 'UTC')::date=period.end_date$old$,
     $new$AND (period.status='ending'
              OR (contract.ended_at AT TIME ZONE 'UTC')::date=period.end_date$new$)
  LOOP
    IF array_length(string_to_array(definition,old_part),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'scheduled_supply_billing_prerequisite_changed' USING ERRCODE='55000';
    END IF;
    definition := replace(definition,old_part,new_part);
  END LOOP;
  EXECUTE definition;
  -- Revalidate the exact binding, price and end message before projecting
  -- the existing readiness pair. Never qualify an active snapshot as a
  -- terminated contract, or the converse.
  target := 'gridex_billing_source.ordinary_ended_pricing_v1(public.billing_underlays)'::regprocedure;
  definition := pg_get_functiondef(target);
  old_part := $old$(binding.source_basis->>'contractStatus'='terminated'
          AND binding.source_basis#>>'{supply,currentSourceMessageId}'=period.source_end_message_id::text$old$;
  new_part := $new$(binding.source_basis->>'contractStatus'=contract.status
          AND ((contract.status='terminated' AND period.status='ended')
            OR (contract.status='active' AND period.status='ending'))
          AND binding.source_basis#>>'{supply,currentSourceMessageId}'=period.source_end_message_id::text$new$;
  IF array_length(string_to_array(definition,old_part),1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'scheduled_supply_pricing_prerequisite_changed' USING ERRCODE='55000';
  END IF;
  EXECUTE replace(definition,old_part,new_part);

  target := 'public.gridex_read_billing_underlay_source_basis_v1(uuid,uuid[])'::regprocedure;
  definition := pg_get_functiondef(target);
  old_part := $old$|| CASE WHEN ended_contract IS NULL THEN$old$;
  new_part := $new$|| CASE WHEN qualified AND NOT correction_required AND NOT planned_move_out
      AND b.source_basis->>'contractStatus'='active' AND gridex_billing_source.ordinary_ended_pricing_v1(u)
      THEN jsonb_build_object('endingContractId',u.contract_id,'endingSupplyPeriodId',u.supply_period_id)
      ELSE '{}'::jsonb END
    || CASE WHEN ended_contract IS NULL THEN$new$;
  IF array_length(string_to_array(definition,old_part),1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'scheduled_supply_readiness_prerequisite_changed' USING ERRCODE='55000';
  END IF;
  EXECUTE replace(definition,old_part,new_part);
END
$scheduled$;

COMMIT;
