-- Krediterat och kvarvarande belopp per faktura för kundportalen och kund-API:t
-- (ägarbeslut 2026-12-06, ovanpå BILLNEG01.04).
--
-- Kreditnotorna i gridex_invoice_groups.single_credit_notes är inte läsbara för
-- service_role och schemat exponeras inte via PostgREST. Den här läsfunktionen är
-- den enda läsvägen: en batchad fråga per sida, alltid begränsad till ett bolag.
--
-- Samma storhet som single_credit_receipt_v1 och utfärdarens tak:
--   credited_amount_inc_vat  = -sum(kreditnotornas amount_inc_vat)  (>= 0)
--   remaining_amount_inc_vat = originalets amount_inc_vat - krediterat, aldrig under 0
-- Kreditnotor har ingen utkast- eller makuleringsstatus: varje rad är en utfärdad,
-- oföränderlig verifikation och räknas. Fakturor utan kredit ger 0 och originalets
-- belopp. Endast fakturor i p_company_id returneras; en kreditnota räknas bara mot
-- sin egen originalfaktura i samma bolag. Inga tabeller eller rader ändras.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

CREATE FUNCTION public.gridex_invoice_credit_totals_v1(p_company_id uuid, p_invoice_ids uuid[])
  RETURNS TABLE (invoice_id uuid, credited_amount_inc_vat numeric, remaining_amount_inc_vat numeric)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF coalesce(cardinality(p_invoice_ids), 0) > 500 THEN
    RAISE EXCEPTION 'invoice_credit_totals_input_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT i.id,
    round(coalesce(-sum(n.amount_inc_vat), 0), 2),
    CASE WHEN i.amount_inc_vat IS NULL THEN NULL
      ELSE greatest(round(i.amount_inc_vat + coalesce(sum(n.amount_inc_vat), 0), 2), 0) END
  FROM public.customer_invoices i
  LEFT JOIN gridex_invoice_groups.single_credit_notes n
    ON (n.company_id, n.original_invoice_id) = (i.company_id, i.id)
  WHERE p_company_id IS NOT NULL
    AND i.company_id = p_company_id
    AND i.id = ANY (p_invoice_ids)
  GROUP BY i.id, i.amount_inc_vat;
END $$;

REVOKE ALL ON FUNCTION public.gridex_invoice_credit_totals_v1(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_credit_totals_v1(uuid, uuid[]) TO service_role;

COMMIT;
