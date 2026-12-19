-- QB6-4: avdragna kreditnotor och beloppet att betala sparas på fakturan och visas
-- (ägarbeslut 2026-12-19, ovanpå QB6-5 20261219330000 och QB6-6 20261219331000).
--
-- Fakturans egna belopp (amount_ex_vat, vat_amount, amount_inc_vat) ändras aldrig.
-- På kundfakturan sparas i stället:
--   credit_deducted_inc_vat  avdragna kreditnotor inkl. moms (> 0)
--   amount_to_pay_inc_vat    fakturans belopp minus avdraget (>= 0), det Capway driver in
-- Båda är tomma när inget har dragits av. De sätts i samma transaktion som
-- avräkningen (reservationen v3) och ändras inte när avräkningen frigörs vid
-- makulering: den makulerade fakturan visar fortfarande vad som stod på den.
-- Betalningsmatchningen jämför Capways belopp med amount_to_pay_inc_vat när den finns.
--
-- Läsfunktionen gridex_invoice_credit_totals_v2 ger samma krediterade och
-- kvarvarande belopp som v1, och dessutom avdraget, beloppet att betala och de
-- avdragna kreditnotorna (nummer, originalfaktura, avdraget belopp, frigjord).
-- En batchad fråga per sida, alltid begränsad till ett bolag.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.customer_invoices
  ADD COLUMN credit_deducted_inc_vat numeric(14,2),
  ADD COLUMN amount_to_pay_inc_vat numeric(14,2);
ALTER TABLE public.customer_invoices
  ADD CONSTRAINT customer_invoices_credit_deduction_check CHECK (
    (credit_deducted_inc_vat IS NULL AND amount_to_pay_inc_vat IS NULL)
    OR (credit_deducted_inc_vat > 0 AND amount_to_pay_inc_vat >= 0
      AND amount_to_pay_inc_vat = round(amount_inc_vat, 2) - credit_deducted_inc_vat)
  ) NOT VALID;
ALTER TABLE public.customer_invoices VALIDATE CONSTRAINT customer_invoices_credit_deduction_check;

-- Sätter avdraget och beloppet att betala när kreditdelar avräknas mot en faktura.
CREATE FUNCTION gridex_invoice_groups.store_invoice_credit_deduction_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  UPDATE public.customer_invoices i
  SET credit_deducted_inc_vat = d.deducted,
      amount_to_pay_inc_vat = round(i.amount_inc_vat, 2) - d.deducted
  FROM (
    SELECT a.company_id, a.target_invoice_id, -sum(a.amount_inc_vat) AS deducted
    FROM gridex_invoice_groups.single_credit_allocations a
    WHERE a.released_at IS NULL AND (a.company_id, a.target_invoice_id) IN (
      SELECT DISTINCT n.company_id, n.target_invoice_id FROM inserted n)
    GROUP BY a.company_id, a.target_invoice_id
  ) d
  WHERE (i.company_id, i.id) = (d.company_id, d.target_invoice_id)
    AND (i.credit_deducted_inc_vat, i.amount_to_pay_inc_vat)
      IS DISTINCT FROM (d.deducted, round(i.amount_inc_vat, 2) - d.deducted);
  RETURN NULL;
END
$$;
CREATE TRIGGER single_credit_allocations_store_on_invoice
  AFTER INSERT ON gridex_invoice_groups.single_credit_allocations
  REFERENCING NEW TABLE AS inserted
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.store_invoice_credit_deduction_v1();

-- Fakturor som redan har aktiva avräkningar (från 20261219330000).
UPDATE public.customer_invoices i
SET credit_deducted_inc_vat = d.deducted, amount_to_pay_inc_vat = round(i.amount_inc_vat, 2) - d.deducted
FROM (
  SELECT a.company_id, a.target_invoice_id, -sum(a.amount_inc_vat) AS deducted
  FROM gridex_invoice_groups.single_credit_allocations a
  WHERE a.released_at IS NULL
  GROUP BY a.company_id, a.target_invoice_id
) d
WHERE (i.company_id, i.id) = (d.company_id, d.target_invoice_id);

CREATE FUNCTION public.gridex_invoice_credit_totals_v2(p_company_id uuid, p_invoice_ids uuid[])
  RETURNS TABLE (invoice_id uuid, credited_amount_inc_vat numeric, remaining_amount_inc_vat numeric,
    credit_deducted_inc_vat numeric, amount_to_pay_inc_vat numeric, deducted_credit_notes jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF coalesce(cardinality(p_invoice_ids), 0) > 500 THEN
    RAISE EXCEPTION 'invoice_credit_totals_input_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT i.id,
    round(coalesce(-own.credited, 0), 2),
    CASE WHEN i.amount_inc_vat IS NULL THEN NULL
      ELSE greatest(round(i.amount_inc_vat + coalesce(own.credited, 0), 2), 0) END,
    i.credit_deducted_inc_vat,
    i.amount_to_pay_inc_vat,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('creditNumber', x.credit_number, 'originalInvoiceNumber', x.original_invoice_number,
          'amountIncVat', x.deducted::numeric(14,2)::text, 'released', x.released) ORDER BY x.issued_at, x.credit_number)
      FROM (
        SELECT n.credit_number, n.original_invoice_number, n.issued_at, -sum(a.amount_inc_vat) AS deducted,
          bool_and(a.released_at IS NOT NULL) AS released
        FROM gridex_invoice_groups.single_credit_allocations a
        JOIN gridex_invoice_groups.single_credit_notes n ON (n.company_id, n.id) = (a.company_id, a.credit_note_id)
        WHERE (a.company_id, a.target_invoice_id) = (i.company_id, i.id)
          -- En frigjord och sedan ny avräkning på samma faktura visas bara som den aktiva.
          AND (a.released_at IS NULL OR NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations b
            WHERE (b.company_id, b.target_invoice_id, b.credit_note_id) = (a.company_id, a.target_invoice_id, a.credit_note_id)
              AND b.released_at IS NULL))
        GROUP BY n.credit_number, n.original_invoice_number, n.issued_at
      ) x), '[]'::jsonb)
  FROM public.customer_invoices i
  LEFT JOIN LATERAL (
    SELECT sum(n.amount_inc_vat) AS credited FROM gridex_invoice_groups.single_credit_notes n
    WHERE (n.company_id, n.original_invoice_id) = (i.company_id, i.id)
  ) own ON true
  WHERE p_company_id IS NOT NULL
    AND i.company_id = p_company_id
    AND i.id = ANY (p_invoice_ids);
END $$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.store_invoice_credit_deduction_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_invoice_credit_totals_v2(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_credit_totals_v2(uuid, uuid[]) TO service_role;

COMMIT;
