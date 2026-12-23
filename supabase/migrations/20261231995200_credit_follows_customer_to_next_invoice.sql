-- En kreditnota dras av på kundens nästa faktura, vilket avtal den än gäller, eller betalas tillbaka.
--
-- Tidigare krävdes samma avtal på båda fakturorna. Efter ett avtalsbyte blev en senare kreditnota därför liggande för
-- alltid, trots att kundkortet sade "Dras på nästa faktura". Nu räcker samma bolag, kund, valuta och miljö; kunden är
-- fakturamottagare. Kan ingen faktura komma skapas en återbetalning (20261231995100) i stället, aldrig båda.
--
-- "Kan komma": ett avtal om förbrukning är signerat eller aktivt, ett fakturautkast finns, eller slutfakturan för ett
-- avslutat avtal är inte utfärdad.
-- Ändringarna görs med minsta hunk i den kropp som gäller när migreringen körs; saknas ett ankare avbryts allt.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION pg_temp.credit_follows_customer_patch(p_function regprocedure, p_anchor text, p_replacement text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE definition text := pg_get_functiondef(p_function);
BEGIN
  IF length(definition) - length(replace(definition, p_anchor, '')) <> length(p_anchor) THEN
    RAISE EXCEPTION 'credit_follows_customer_anchor_missing:%', p_function USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, p_anchor, p_replacement);
END
$f$;

SELECT pg_temp.credit_follows_customer_patch('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)',
$a$    SELECT t.id, t.customer_id, round($a$, $b$    SELECT t.id, t.customer_id, t.currency, round($b$);
SELECT pg_temp.credit_follows_customer_patch('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)',
$a$      -- The same contract must be on both invoices; a consolidated invoice has several.
      AND EXISTS (SELECT FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company, o.id) oc
        JOIN gridex_invoice_groups.credit_invoice_contracts_v1(p_company, tg.id) tc ON tc.contract_id = oc.contract_id)
$a$, $b$      -- Krediten följer kunden, även till ett nytt avtal. En kreditnota som betalas tillbaka dras aldrig av.
      -- Ett avdrag som redan är gjort på just den här fakturan står kvar.
      AND ((gridex_invoice_groups.credit_note_refund_v1(p_company, n.id)).id IS NULL
        OR EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations d
          WHERE (d.company_id, d.credit_note_id, d.target_invoice_id) = (p_company, n.id, tg.id) AND d.released_at IS NULL))
$b$);
SELECT pg_temp.credit_follows_customer_patch('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)',
$a$      AND o.customer_id = tg.customer_id
$a$, $b$      AND o.customer_id = tg.customer_id AND o.currency = tg.currency
$b$);
-- Låset före avräkningen omfattar samma kreditnotor som urvalet.
SELECT pg_temp.credit_follows_customer_patch('gridex_invoice_groups.capway_credit_wire_deductions_v1(uuid,uuid,text)',
$a$ AND o.customer_id = t.customer_id
      AND coalesce(o.customer_contract_id, o.contract_id) = coalesce(t.customer_contract_id, t.contract_id)
$a$, $b$ AND o.customer_id = t.customer_id
$b$);
SELECT pg_temp.credit_follows_customer_patch('public.gridex_reserve_direct_capway_invoice_v3(uuid,uuid,uuid,uuid,uuid,uuid,text,timestamptz,text,text,text,text,text)',
$a$ AND o.customer_id = t.customer_id
      AND coalesce(o.customer_contract_id, o.contract_id) = coalesce(t.customer_contract_id, t.contract_id)
$a$, $b$ AND o.customer_id = t.customer_id
$b$);

-- Kan avtalet få en faktura till?
CREATE FUNCTION gridex_invoice_groups.contract_has_upcoming_invoice_v1(p_company uuid, p_contract uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT EXISTS (SELECT FROM public.customer_contracts k WHERE (k.company_id, k.id) = (p_company, p_contract) AND coalesce(k.energy_direction, 'consumption') = 'consumption'
    AND (k.status IN ('signed', 'active')
      OR EXISTS (SELECT FROM public.customer_invoices i LEFT JOIN public.invoice_export_items e ON (e.company_id, e.id) = (i.company_id, i.invoice_export_item_id)
        WHERE (i.company_id, i.customer_id, i.status) = (k.company_id, k.customer_id, 'draft') AND e.environment IS DISTINCT FROM 'test' AND e.status IS DISTINCT FROM 'cancelled'
          AND EXISTS (SELECT FROM gridex_invoice_groups.credit_invoice_contracts_v1(k.company_id, i.id) c WHERE c.contract_id = k.id))
      -- Slutfakturan återstår. Efter ett halvår utan faktura räknas den inte längre som kommande.
      OR (NOT EXISTS (SELECT FROM public.customer_withdrawal_settlements w WHERE (w.company_id, w.contract_id, w.status) = (k.company_id, k.id, 'none'))
        AND EXISTS (SELECT FROM public.customer_supply_periods p WHERE p.company_id = k.company_id AND coalesce(p.customer_contract_id, p.contract_id) = k.id
          AND lower(coalesce(p.status, '')) NOT IN ('cancelled', 'rejected', 'aborted')
          AND coalesce(p.actual_end_date, p.end_date) >= (now() AT TIME ZONE 'Europe/Stockholm')::date - 183
          AND NOT public.gridex_final_invoice_is_issued_v1(k.company_id, k.customer_id, k.id, NULL, coalesce(p.actual_end_date, p.end_date))))))
$f$;
CREATE FUNCTION gridex_invoice_groups.customer_has_upcoming_invoice_v1(p_company uuid, p_customer uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT EXISTS (SELECT FROM public.customer_contracts k WHERE (k.company_id, k.customer_id) = (p_company, p_customer)
    AND gridex_invoice_groups.contract_has_upcoming_invoice_v1(k.company_id, k.id))
$f$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.contract_has_upcoming_invoice_v1(uuid, uuid), gridex_invoice_groups.customer_has_upcoming_invoice_v1(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Kundkortet: en kreditnota visas som "dras på nästa faktura" bara när en faktura kan komma.
SELECT pg_temp.credit_follows_customer_patch('public.gridex_customer_credit_balance_v2(uuid,uuid)',
$a$  ), states AS (
    SELECT x.*, CASE
$a$, $b$  ), upcoming AS MATERIALIZED (
    SELECT gridex_invoice_groups.customer_has_upcoming_invoice_v1(p_company_id, p_customer_id) AS possible
  ), states AS (
    SELECT x.*, CASE
      WHEN x.deducted < x.note_amount AND (gridex_invoice_groups.credit_note_refund_v1(p_company_id, x.id)).status = 'open' THEN 'refund_open'
      WHEN x.deducted < x.note_amount AND (gridex_invoice_groups.credit_note_refund_v1(p_company_id, x.id)).status = 'paid' THEN 'refund_paid'
      WHEN x.deducted < x.note_amount AND NOT (SELECT u.possible FROM upcoming u)
        AND (x.export_status IN ('sent', 'disputed') OR (x.export_status = 'credited' AND (x.active_approval).id IS NOT NULL)) THEN 'no_upcoming_invoice'
$b$);

-- Dagligt per bolag: en återbetalning för varje kreditnota som inte kan dras av. Öppnar också om en uppgift som stängts
-- utan att utbetalningen registrerats.
CREATE FUNCTION public.gridex_open_credit_refund_tasks_v1(p_company_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  item record;
  created integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL THEN
    RAISE EXCEPTION 'customer_refund_forbidden' USING ERRCODE = '42501';
  END IF;
  FOR item IN
    SELECT b.credit_note_id, b.credit_number, b.original_invoice_number, c.customer_id,
      (SELECT x.contract_id FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id, b.original_invoice_id) x ORDER BY x.contract_id LIMIT 1) AS contract_id
    FROM (SELECT DISTINCT i.customer_id FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_invoices i ON (i.company_id, i.id) = (n.company_id, n.original_invoice_id)
        WHERE n.company_id = p_company_id AND i.customer_id IS NOT NULL
          AND -n.amount_inc_vat > coalesce((SELECT -sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a
            WHERE (a.company_id, a.credit_note_id) = (n.company_id, n.id) AND a.released_at IS NULL), 0)
          AND (gridex_invoice_groups.credit_note_refund_v1(n.company_id, n.id)).id IS NULL) c
    CROSS JOIN LATERAL public.gridex_customer_credit_balance_v2(p_company_id, c.customer_id) b
    WHERE b.deduction_state = 'no_upcoming_invoice'
  LOOP
    PERFORM gridex_invoice_groups.request_customer_refund_v1(p_company_id, item.customer_id, item.contract_id, 'credit_note', item.credit_note_id, NULL,
      'Kreditnota ' || item.credit_number || ' på faktura ' || item.original_invoice_number || ' kan inte dras av: kunden har inget avtal som ger en ny faktura.', NULL, NULL);
    created := created + 1;
  END LOOP;
  UPDATE public.customer_operation_tasks t SET status = 'open', resolved_at = NULL, updated_at = now()
  FROM public.customer_refunds r WHERE r.company_id = p_company_id AND r.status = 'open' AND t.id = r.task_id AND t.company_id = r.company_id
    AND t.status IN ('completed', 'done', 'closed', 'resolved', 'cancelled');
  RETURN created;
END
$f$;
REVOKE ALL ON FUNCTION public.gridex_open_credit_refund_tasks_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_open_credit_refund_tasks_v1(uuid) TO service_role;

-- En manuell rad kan bara läggas till på ett avtal som får en faktura till.
CREATE FUNCTION gridex_invoice_groups.manual_line_needs_upcoming_invoice_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  IF NOT gridex_invoice_groups.contract_has_upcoming_invoice_v1(new.company_id, new.customer_contract_id)
    -- Samma formulär skickat igen svarar med den sparade raden.
    AND NOT EXISTS (SELECT FROM gridex_invoice_groups.manual_invoice_lines m WHERE (m.company_id, m.request_key) = (new.company_id, new.request_key)) THEN
    RAISE EXCEPTION 'manual_invoice_line_no_upcoming_invoice' USING ERRCODE = '23514';
  END IF;
  RETURN new;
END
$f$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_needs_upcoming_invoice_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER manual_invoice_lines_upcoming_invoice BEFORE INSERT ON gridex_invoice_groups.manual_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.manual_line_needs_upcoming_invoice_v1();

DROP FUNCTION pg_temp.credit_follows_customer_patch(regprocedure, text, text);
COMMIT;
