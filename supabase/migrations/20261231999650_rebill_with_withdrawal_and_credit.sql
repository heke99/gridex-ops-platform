-- Skarven mellan omfakturering (20261231999100), ånger och kundens kredit.
--
-- 1. Ett ångrat avtal faktureras inte om när kunden inte ska betala, eller när ersättningen inte är beslutad. Den krediterade
--    fakturan räknades som "redan fakturerad period", så spärren mot fakturering efter ånger gällde inte just den perioden.
-- 2. En omfakturering som stoppas av en ånger är ingen kommande faktura: krediten ska betalas ut, inte vänta för alltid.
-- 3. En manuell rad som släppts för omfakturering väntar på den nya fakturan, i stället för att betalas ut när avtalet är avslutat.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION pg_temp.rebill_seam_patch(p_function regprocedure, p_anchor text, p_replacement text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE definition text := pg_get_functiondef(p_function);
BEGIN
  IF length(definition) - length(replace(definition, p_anchor, '')) <> length(p_anchor) THEN
    RAISE EXCEPTION 'rebill_seam_anchor_missing:%', p_function USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, p_anchor, p_replacement);
END
$f$;

-- Avtalet är ångrat och kunden ska inte betala för perioden. Bara den godkända delen före ångern faktureras.
CREATE FUNCTION gridex_billing_source.withdrawn_period_not_billed_v1(p_company_id uuid, p_contract_id uuid, p_period_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  SELECT coalesce((SELECT CASE s.status WHEN 'none' THEN true WHEN 'charge' THEN s.charge_period_id IS DISTINCT FROM p_period_id ELSE false END
      FROM public.customer_withdrawal_settlements s WHERE (s.company_id, s.contract_id) = (p_company_id, p_contract_id)),
    EXISTS (SELECT FROM public.customer_cases w WHERE w.id = gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id, p_contract_id)
      AND w.metadata->'withdrawalDecision'->>'decision' = 'valid') AND NOT gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id, p_contract_id))
$f$;

-- Ett nytt underlag efter omfakturering som ännu inte har någon faktura.
CREATE FUNCTION gridex_billing_source.rebill_awaits_invoice_v1(p_company_id uuid, p_contract_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  SELECT EXISTS (SELECT FROM gridex_billing_source.underlay_rebill_parts r JOIN public.billing_underlays u ON u.id = r.new_underlay_id
    WHERE u.company_id = p_company_id AND coalesce(u.customer_contract_id, u.contract_id) = p_contract_id
      AND NOT gridex_billing_source.is_rebilled_underlay_v1(u.company_id, u.id)
      AND NOT gridex_billing_source.withdrawn_period_not_billed_v1(p_company_id, p_contract_id, u.supply_period_id)
      AND NOT EXISTS (SELECT FROM public.customer_invoices i WHERE (i.company_id, i.billing_underlay_id) = (u.company_id, u.id) AND i.status IS DISTINCT FROM 'cancelled'))
$f$;

SELECT pg_temp.rebill_seam_patch('gridex_invoice_groups.contract_has_upcoming_invoice_v1(uuid,uuid)',
$a$      OR EXISTS (SELECT FROM gridex_billing_source.underlay_rebill_parts r JOIN public.billing_underlays u ON u.id = r.new_underlay_id
        WHERE u.company_id = k.company_id AND coalesce(u.customer_contract_id, u.contract_id) = k.id
          AND NOT gridex_billing_source.is_rebilled_underlay_v1(u.company_id, u.id)
          AND NOT EXISTS (SELECT FROM public.customer_invoices i WHERE (i.company_id, i.billing_underlay_id) = (u.company_id, u.id) AND i.status IS DISTINCT FROM 'cancelled'))
$a$, $b$      OR gridex_billing_source.rebill_awaits_invoice_v1(k.company_id, k.id)
$b$);
SELECT pg_temp.rebill_seam_patch('gridex_invoice_groups.manual_line_contract_finished_v1(uuid,uuid,uuid,date)',
$a$    AND NOT EXISTS (SELECT FROM public.customer_legal_records r $a$,
$b$    AND NOT gridex_billing_source.rebill_awaits_invoice_v1(p_company, p_contract)
    AND NOT EXISTS (SELECT FROM public.customer_legal_records r $b$);

-- Ett ersatt underlag är krediterat och räknas inte som fakturerat. Då gäller spärren efter ånger också det nya underlaget.
SELECT pg_temp.rebill_seam_patch('gridex_billing_source.already_invoiced_window_v1(uuid,uuid[],timestamptz,timestamptz)',
  $a$u.status<>'cancelled'$a$, $b$u.status<>'cancelled' AND NOT gridex_billing_source.is_rebilled_underlay_v1(u.company_id,u.id)$b$);

SELECT pg_temp.rebill_seam_patch('public.gridex_rebill_underlays_v1(uuid,uuid,text,uuid,uuid,text,jsonb)',
$a$
    if p_invoice_id is not null then
      if not gridex_billing_source.underlay_is_fully_credited_v1($a$,
$b$
    if gridex_billing_source.withdrawn_period_not_billed_v1(p_company_id, coalesce(v_original.customer_contract_id, v_original.contract_id), v_original.supply_period_id)
      or exists (select from public.customer_withdrawal_settlements w where (w.company_id, w.contract_id, w.status) = (p_company_id, coalesce(v_original.customer_contract_id, v_original.contract_id), 'open')) then
      raise exception 'invoice_rebill_contract_withdrawn' using errcode = '55000';
    end if;

    if p_invoice_id is not null then
      if not gridex_billing_source.underlay_is_fully_credited_v1($b$);

REVOKE ALL ON FUNCTION gridex_billing_source.withdrawn_period_not_billed_v1(uuid,uuid,uuid), gridex_billing_source.rebill_awaits_invoice_v1(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
DROP FUNCTION pg_temp.rebill_seam_patch(regprocedure, text, text);
COMMIT;
