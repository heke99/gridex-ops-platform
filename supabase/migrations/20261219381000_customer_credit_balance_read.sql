-- QB8-2: personalen ser kundens kredit som dras på nästa faktura
-- (ägarbeslut 2026-12-19, ovanpå QB6-5 20261219330000 och QB6-6 20261219331000).
--
-- Läsfunktionen ger per kreditnota på kundens fakturor i bolaget:
--   * kreditnotans nummer, datum, originalfaktura och belopp (inkl. moms, positivt);
--   * avdraget hittills (aktiva avräkningar) och det som återstår att dra av;
--   * om kreditnotan dras av automatiskt på kundens nästa Capway-faktura
--     (originalet skickades till Capway, samma regel som avdragsberäkningen);
--   * avräkningarna: på vilken faktura, med vilket belopp och när, och om
--     avräkningen frigjorts när den fakturan makulerades.
-- Kreditnotor med något kvar att dra av kommer först, sedan de senaste.
-- Högst 200 kreditnotor, alltid begränsat till ett bolag och en kund, och
-- bara anropbar av service_role. Inga tabeller eller rättigheter ändras.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.gridex_customer_credit_balance_v1(p_company_id uuid, p_customer_id uuid)
  RETURNS TABLE (credit_note_id uuid, credit_number text, issued_at timestamptz, original_invoice_id uuid,
    original_invoice_number text, note_amount_inc_vat numeric, deducted_inc_vat numeric, remaining_inc_vat numeric,
    deductible boolean, allocations jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_customer_id IS NULL THEN
    RAISE EXCEPTION 'customer_credit_balance_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH notes AS (
    SELECT n.id, n.credit_number, n.issued_at, n.original_invoice_id, n.original_invoice_number,
      (-n.amount_inc_vat)::numeric(14,2) AS note_amount,
      coalesce((SELECT -sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a
        WHERE (a.company_id, a.credit_note_id) = (n.company_id, n.id) AND a.released_at IS NULL), 0)::numeric(14,2) AS deducted,
      EXISTS (SELECT FROM public.invoice_export_items ox
        WHERE (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)
          AND ox.provider = 'capway_aptic' AND ox.status = 'sent') AS deductible
    FROM public.customer_invoices o
    JOIN gridex_invoice_groups.single_credit_notes n ON (n.company_id, n.original_invoice_id) = (o.company_id, o.id)
    WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id
  )
  SELECT x.id, x.credit_number, x.issued_at, x.original_invoice_id, x.original_invoice_number,
    x.note_amount, x.deducted, (x.note_amount - x.deducted)::numeric(14,2), x.deductible,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('targetInvoiceId', g.target_invoice_id, 'targetInvoiceNumber', g.invoice_number,
          'amountIncVat', g.amount::numeric(14,2)::text, 'allocatedAt', g.allocated_at, 'releasedAt', g.released_at)
        ORDER BY g.allocated_at, g.target_invoice_id)
      FROM (
        SELECT a.target_invoice_id, t.invoice_number, -sum(a.amount_inc_vat) AS amount, min(a.allocated_at) AS allocated_at,
          a.released_at
        FROM gridex_invoice_groups.single_credit_allocations a
        JOIN public.customer_invoices t ON (t.company_id, t.id) = (a.company_id, a.target_invoice_id)
        WHERE (a.company_id, a.credit_note_id) = (p_company_id, x.id)
        GROUP BY a.target_invoice_id, t.invoice_number, a.released_at
      ) g), '[]'::jsonb)
  FROM notes x
  ORDER BY (x.note_amount - x.deducted) > 0 DESC, x.issued_at DESC, x.credit_number DESC
  LIMIT 200;
END $$;

REVOKE ALL ON FUNCTION public.gridex_customer_credit_balance_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_credit_balance_v1(uuid, uuid) TO service_role;

COMMIT;
