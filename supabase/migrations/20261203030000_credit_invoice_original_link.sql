BEGIN;
-- Ägarbeslut: en kreditfaktura länkas internt till originalfakturan inom samma bolag.
-- Krediten låser originalets id och utfärdade fakturanummer i sitt frysta underlag
-- (Skatteverket: en ändringsfaktura ska hänvisa till den ursprungliga fakturan), och en
-- hel kredit spegelvänder originalets låsta belopp. Nordfins XML-element för referensen
-- ingår inte (OPS-1811C-12, MAIN06.01/.02 är öppna tills Nordfins XSD och testimport finns).
--
-- 1. gridex_invoice_groups.credit_original_link_v1 är den gemensamma kontrollen för varje
--    kreditväg: originalet måste finnas i samma bolag, vara utfärdat och ha exakt det
--    angivna fakturanumret. Ett original i ett annat bolag ger samma fel som ett okänt.
-- 2. Den befintliga låsta helkrediten (full_credit_test_issues) får en egen tabellvakt.
--    Utfärdaren skriver redan originalets id/nummer och spegelvända belopp i den frysta
--    kroppen; vakten gör det till en invariant för varje rad, oavsett skrivare.
--    drafts.invoice_id refererar bara customer_invoices(id), så FK-kedjan via
--    customer_documents bevisar inte originalets bolag. Vakten kontrollerar det.
-- Inga befintliga rader ändras (tabellen är oföränderlig); vakten gäller nya rader.

CREATE FUNCTION gridex_invoice_groups.credit_original_link_v1(
  p_company uuid, p_original_invoice_id uuid, p_original_invoice_number text
) RETURNS public.customer_invoices
LANGUAGE plpgsql STABLE
SET search_path TO pg_catalog
AS $link$
DECLARE
  original public.customer_invoices%ROWTYPE;
BEGIN
  IF p_company IS NULL OR p_original_invoice_id IS NULL OR nullif(btrim(p_original_invoice_number),'') IS NULL THEN
    RAISE EXCEPTION 'credit_original_reference_required' USING ERRCODE='22023';
  END IF;
  SELECT * INTO original FROM public.customer_invoices i
    WHERE (i.company_id,i.id)=(p_company,p_original_invoice_id);
  IF NOT FOUND THEN
    -- The same answer for a foreign and a missing invoice: no cross-company oracle.
    RAISE EXCEPTION 'credit_original_not_in_company' USING ERRCODE='42501';
  END IF;
  IF original.issued_at IS NULL OR nullif(btrim(original.invoice_number),'') IS NULL
    OR original.status NOT IN ('issued','sent','paid','overdue','credited') THEN
    RAISE EXCEPTION 'credit_original_not_issued' USING ERRCODE='23514';
  END IF;
  IF original.invoice_number IS DISTINCT FROM p_original_invoice_number THEN
    RAISE EXCEPTION 'credit_original_number_mismatch' USING ERRCODE='23514';
  END IF;
  RETURN original;
END;
$link$;

CREATE FUNCTION gridex_invoice_groups.guard_full_credit_original_link_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $guard$
DECLARE
  body jsonb;
  original public.customer_invoices%ROWTYPE;
BEGIN
  BEGIN
    body:=convert_from(NEW.body,'UTF8')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'full_credit_original_link_invalid' USING ERRCODE='23514';
  END;
  IF jsonb_typeof(body) IS DISTINCT FROM 'object'
    OR body->>'format' IS DISTINCT FROM 'gridex_internal_test_full_credit_v1'
    OR body->>'environment' IS DISTINCT FROM NEW.environment
    OR body->>'creditId' IS DISTINCT FROM NEW.id::text
    OR body->>'creditNumber' IS DISTINCT FROM NEW.credit_number
    OR jsonb_typeof(body->'original') IS DISTINCT FROM 'object'
    OR body#>>'{original,invoiceId}' IS DISTINCT FROM NEW.original_invoice_id::text THEN
    RAISE EXCEPTION 'full_credit_original_link_invalid' USING ERRCODE='23514';
  END IF;

  original:=gridex_invoice_groups.credit_original_link_v1(
    NEW.company_id,NEW.original_invoice_id,body#>>'{original,invoiceNumber}');
  IF NEW.credit_number IS NOT DISTINCT FROM original.invoice_number
    OR NOT EXISTS(SELECT FROM gridex_invoice_groups.issue_outcomes o
      WHERE (o.company_id,o.invoice_id,o.outcome,o.number)=(NEW.company_id,NEW.original_invoice_id,'issued',original.invoice_number)) THEN
    RAISE EXCEPTION 'full_credit_original_link_invalid' USING ERRCODE='23514';
  END IF;

  -- A full credit mirrors the original's locked amounts exactly.
  IF coalesce(body->>'amountExVat','') !~ '^-?[0-9]+(\.[0-9]+)?$'
    OR coalesce(body->>'vatAmount','') !~ '^-?[0-9]+(\.[0-9]+)?$'
    OR coalesce(body->>'amountIncVat','') !~ '^-?[0-9]+(\.[0-9]+)?$'
    OR body->>'currency' IS DISTINCT FROM original.currency
    OR ((body->>'amountExVat')::numeric,(body->>'vatAmount')::numeric,(body->>'amountIncVat')::numeric)
      IS DISTINCT FROM (-original.amount_ex_vat,-original.vat_amount,-original.amount_inc_vat) THEN
    RAISE EXCEPTION 'full_credit_original_amounts_not_mirrored' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$guard$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.credit_original_link_v1(uuid,uuid,text),
  gridex_invoice_groups.guard_full_credit_original_link_v1()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER full_credit_test_issue_original_link
  BEFORE INSERT ON gridex_invoice_groups.full_credit_test_issues
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.guard_full_credit_original_link_v1();

COMMIT;
