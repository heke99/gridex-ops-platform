-- FK-03 (åtgärdsplan fakturakedjan 2026-12-19): fakturaraderna sparas på kundens
-- enskilda faktura i samma transaktion som fakturan blir utfärdad.
--
-- Ingen skrivväg skrev tidigare public.customer_invoice_lines för enskilda
-- fakturor. Portalen visade därför bara totalbeloppet och enskild kreditering
-- (gridex_invoice_groups.single_credit_basis_v1) nekades eftersom den kräver rader.
--
-- En enda trigger täcker alla utfärdandevägar: Capway direkt
-- (gridex_project_direct_capway_ack_v1), Capway med fakturaköp
-- (gridex_finalize_automatic_invoice_purchase_ack_v1), fakturafilen (Nordfin och
-- neutral fil) och testprisserien. Den körs när en enskild faktura med
-- exportpost går från 'draft' till 'sent' eller 'issued'. Raderna kopieras från
-- den låsta prisberäkningens pricing_preview_lines. Summan per momssats och
-- fakturans totaler ska stämma exakt på öret; annars rullas hela utfärdandet
-- tillbaka. Samlingsfakturor (invoice_group_v1) har egen dokumentfrysning och
-- berörs inte.
--
-- Raderna på en utfärdad faktura är därefter oföränderliga i belopp, moms,
-- antal, enhet, typ och ägarskap (BFL). Beskrivning och metadata får fortfarande
-- skrivas av gallringsvakten (fritext kan gallras), och sort_order får ändras.
-- Nya rader på en utfärdad faktura nekas utom från utfärdandetriggern.
BEGIN;

CREATE FUNCTION gridex_invoice_groups.issue_single_invoice_lines_v1() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  item public.invoice_export_items%ROWTYPE;
  run public.pricing_runs%ROWTYPE;
  totals record;
BEGIN
  SELECT * INTO item FROM public.invoice_export_items i
  WHERE (i.company_id, i.id) = (NEW.company_id, NEW.invoice_export_item_id) FOR SHARE;
  IF NOT FOUND OR item.pricing_run_id IS NULL
    OR item.customer_id IS DISTINCT FROM NEW.customer_id
    OR item.billing_underlay_id IS DISTINCT FROM NEW.billing_underlay_id THEN
    RAISE EXCEPTION 'single_invoice_lines_source_missing' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO run FROM public.pricing_runs r
  WHERE (r.company_id, r.id) = (NEW.company_id, item.pricing_run_id) FOR SHARE;
  IF NOT FOUND OR run.status IS DISTINCT FROM 'locked' OR run.locked_at IS NULL
    OR run.billing_underlay_id IS DISTINCT FROM item.billing_underlay_id THEN
    RAISE EXCEPTION 'single_invoice_lines_source_missing' USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (SELECT FROM public.customer_invoice_lines l
                 WHERE (l.company_id, l.invoice_id) = (NEW.company_id, NEW.id)) THEN
    INSERT INTO public.customer_invoice_lines(company_id, invoice_id, customer_id, description, quantity, unit_price,
      amount_ex_vat, vat_amount, amount_inc_vat, vat_rate, line_type, unit, sort_order, metadata)
    SELECT NEW.company_id, NEW.id, NEW.customer_id, p.description, p.quantity, p.unit_price_ex_vat,
      p.amount_ex_vat, p.vat_amount, p.amount_inc_vat, p.vat_rate, p.line_type, p.unit,
      row_number() OVER (ORDER BY p.sort_order, p.id),
      coalesce(p.metadata, '{}'::jsonb) || jsonb_build_object('source', 'pricing_preview_line',
        'pricing_run_id', run.id, 'pricing_preview_line_id', p.id)
    FROM public.pricing_preview_lines p
    WHERE (p.company_id, p.pricing_run_id) = (NEW.company_id, run.id);
  END IF;

  -- Varje rad i hela ören, brutto = netto + moms, momsen per momssats räknad en
  -- gång på momssatsens nettosumma, och summorna lika med fakturans belopp.
  SELECT count(*) AS n,
    coalesce(sum(l.amount_ex_vat), 0) AS ex, coalesce(sum(l.vat_amount), 0) AS vat,
    coalesce(sum(l.amount_inc_vat), 0) AS inc,
    bool_and(l.amount_ex_vat IS NOT NULL AND l.vat_amount IS NOT NULL AND l.amount_inc_vat IS NOT NULL
      AND l.vat_rate IS NOT NULL AND l.amount_ex_vat = round(l.amount_ex_vat, 2)
      AND l.vat_amount = round(l.vat_amount, 2) AND l.amount_inc_vat = l.amount_ex_vat + l.vat_amount) AS whole
  INTO totals
  FROM public.customer_invoice_lines l WHERE (l.company_id, l.invoice_id) = (NEW.company_id, NEW.id);
  IF totals.n = 0 OR totals.whole IS NOT TRUE OR NEW.amount_inc_vat IS NULL
    OR totals.inc <> NEW.amount_inc_vat
    OR (NEW.amount_ex_vat IS NOT NULL AND totals.ex <> NEW.amount_ex_vat)
    OR (NEW.vat_amount IS NOT NULL AND totals.vat <> NEW.vat_amount)
    OR EXISTS (
      SELECT FROM public.customer_invoice_lines l WHERE (l.company_id, l.invoice_id) = (NEW.company_id, NEW.id)
      GROUP BY l.vat_rate HAVING sum(l.vat_amount) <> round(l.vat_rate * sum(l.amount_ex_vat), 2)) THEN
    RAISE EXCEPTION 'single_invoice_lines_not_reconciled' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER single_invoice_issue_lines AFTER UPDATE OF status ON public.customer_invoices
  FOR EACH ROW
  WHEN (OLD.status = 'draft' AND NEW.status IN ('sent', 'issued') AND NEW.invoice_export_item_id IS NOT NULL
    AND NEW.source_system IS DISTINCT FROM 'invoice_group_v1')
  EXECUTE FUNCTION gridex_invoice_groups.issue_single_invoice_lines_v1();

-- Radvakt: en utfärdad fakturas rader ändras inte i det som utgör verifikationen.
CREATE FUNCTION gridex_invoice_groups.protect_issued_invoice_lines_v1() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  old_issued boolean := false;
  new_issued boolean := false;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT i.status <> 'draft' INTO old_issued FROM public.customer_invoices i
    WHERE (i.company_id, i.id) = (OLD.company_id, OLD.invoice_id);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT i.status <> 'draft' INTO new_issued FROM public.customer_invoices i
    WHERE (i.company_id, i.id) = (NEW.company_id, NEW.invoice_id);
  END IF;
  IF TG_OP = 'DELETE' AND coalesce(old_issued, false) THEN
    RAISE EXCEPTION 'customer_invoice_line_issued_immutable' USING ERRCODE = '55000';
  END IF;
  -- Bara utfärdandetriggern (nästlad trigger) får lägga rader på en utfärdad faktura.
  IF TG_OP = 'INSERT' AND coalesce(new_issued, false) AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'customer_invoice_line_issued_immutable' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND (coalesce(old_issued, false) OR coalesce(new_issued, false)) AND (
      NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
      OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.quantity IS DISTINCT FROM OLD.quantity
      OR NEW.unit_price IS DISTINCT FROM OLD.unit_price OR NEW.amount_ex_vat IS DISTINCT FROM OLD.amount_ex_vat
      OR NEW.vat_amount IS DISTINCT FROM OLD.vat_amount OR NEW.amount_inc_vat IS DISTINCT FROM OLD.amount_inc_vat
      OR NEW.vat_rate IS DISTINCT FROM OLD.vat_rate OR NEW.line_type IS DISTINCT FROM OLD.line_type
      OR NEW.unit IS DISTINCT FROM OLD.unit) THEN
    RAISE EXCEPTION 'customer_invoice_line_issued_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TRIGGER customer_invoice_lines_issued_guard BEFORE INSERT OR UPDATE OR DELETE ON public.customer_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.protect_issued_invoice_lines_v1();

REVOKE ALL ON FUNCTION gridex_invoice_groups.issue_single_invoice_lines_v1(),
  gridex_invoice_groups.protect_issued_invoice_lines_v1()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
