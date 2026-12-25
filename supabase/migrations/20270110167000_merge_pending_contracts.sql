-- R19, F12. Både huvudkort och källkort är låsta före kontrollen.
BEGIN;
DO $change$
DECLARE
  target regprocedure := 'public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)';
  body text := pg_get_functiondef(target);
  anchor text := 'ORDER BY c.id FOR UPDATE;';
BEGIN
  IF strpos(body,'INTO v_keep FROM kept')=0 OR array_length(string_to_array(body,anchor),1)<>2 THEN
    RAISE EXCEPTION 'customer_merge_signed_predecessor_required';
  END IF;
  EXECUTE replace(body,anchor,anchor||$check$
    -- En ny SQL-sats efter låset ser även den skrivning vi fick vänta på.
    IF EXISTS (
      SELECT FROM public.customer_contracts k
      WHERE k.company_id=p_company_id AND k.customer_id=v_source_id
        AND (k.status IN ('signed','active','terminated','cancelled','expired') OR k.signed_at IS NOT NULL OR k.locked_at IS NOT NULL)
        AND (
          k.status NOT IN ('terminated','cancelled','expired')
          OR k.ends_at >= (now() AT TIME ZONE 'Europe/Stockholm')::date
          OR public.gridex_withdrawal_business_day_end_v1(k.withdrawal_deadline_at) >= now()
          OR EXISTS (SELECT FROM public.customer_cases c WHERE c.company_id=p_company_id AND c.customer_id=v_source_id
            AND c.status NOT IN ('resolved','closed','cancelled'))
          OR EXISTS (SELECT FROM public.customer_legal_records l WHERE l.company_id=p_company_id AND l.customer_id=v_source_id
            AND l.kind IN ('final_invoice_watch','withdrawal_request') AND l.closed_at IS NULL)
          OR EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id=p_company_id AND t.customer_id=v_source_id
            AND t.task_type='final_invoice_pending' AND t.status NOT IN ('done','completed','cancelled'))
          OR EXISTS (SELECT FROM public.supplier_switch_requests r WHERE r.company_id=p_company_id AND r.customer_id=v_source_id
            AND r.status NOT IN ('rejected','completed','cancelled_before_start')
            AND (k.id IN (r.contract_id,r.customer_contract_id) OR k.metering_point_id=r.metering_point_id))
          OR EXISTS (SELECT FROM public.customer_supply_periods p WHERE p.company_id=p_company_id AND p.customer_id=v_source_id
            AND (k.id IN (p.contract_id,p.customer_contract_id) OR k.metering_point_id=p.metering_point_id)
            AND (p.status IN ('active','confirmed_by_grid_owner','ending') OR p.market_end_at>now()))
          OR EXISTS (SELECT FROM public.metering_series_watch w WHERE w.company_id=p_company_id AND w.status<>'mottagen'
            AND (w.metering_point_id=k.metering_point_id OR EXISTS (SELECT FROM public.customer_supply_periods p
              WHERE p.company_id=p_company_id AND p.customer_id=v_source_id AND p.id=w.supply_period_id
              AND k.id IN (p.contract_id,p.customer_contract_id))))
        )
    ) THEN
      RAISE EXCEPTION 'customer_merge_contract_pending' USING ERRCODE='23514';
    END IF;
$check$);
END
$change$;

-- Ett avtal som skrivs efter att sammanslagningen tagit kundlåset får
-- inte landa på ett redan avslutat kort. Använd samma spärr som ärendena.
CREATE TRIGGER a_contract_customer_merge_guard
BEFORE INSERT OR UPDATE OF company_id,customer_id,status,signed_at,locked_at ON public.customer_contracts
FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_merged_portal_customer_write();
COMMIT;
