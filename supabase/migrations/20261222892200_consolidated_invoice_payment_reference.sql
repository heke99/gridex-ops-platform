-- FK-10 N4 / N31: samlingsfakturans betalningsreferens.
--
-- Referensen fryses i samlingsfakturans dokument när fakturan utfärdas och följer därmed med till fakturafilen,
-- fakturakopian och Mina sidor. Den räknas som för en vanlig faktura (lib/billing/invoicePaymentReference.ts) från det val
-- som är fryst på de ingående underlagen. Saknas valet på något underlag, eller är valen olika, anges ingen referens.
-- Redan utfärdade dokument ändras inte.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_invoice_groups.ocr_from_invoice_number_v1(p_number text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN d.digits ~ '[1-9]' AND length(d.digits) < 25 THEN d.digits || (SELECT (10 - sum(CASE WHEN v.n > 9 THEN v.n - 9 ELSE v.n END) % 10) % 10
    FROM (SELECT substr(reverse(d.digits), i, 1)::int * CASE WHEN i % 2 = 1 THEN 2 ELSE 1 END AS n FROM generate_series(1, length(d.digits)) i) v)::text END
  FROM (SELECT regexp_replace(p_number, '[^0-9]', '', 'g') AS digits) d
$$;

CREATE FUNCTION gridex_invoice_groups.payment_reference_v1(p_company uuid, p_invoice uuid, p_number text) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN count(DISTINCT c.choice) <> 1 OR count(c.choice) <> count(*) THEN NULL
    WHEN min(c.choice) = 'invoice_number' THEN p_number
    WHEN min(c.choice) = 'ocr:invoice_number' THEN gridex_invoice_groups.ocr_from_invoice_number_v1(p_number) END
  FROM (SELECT CASE WHEN p.profile->>'paymentReferencePolicy' = 'ocr' THEN 'ocr:' || (p.profile->>'ocrPolicy') ELSE p.profile->>'paymentReferencePolicy' END AS choice
    FROM gridex_invoice_groups.sources s
    LEFT JOIN public.billing_underlays u ON (u.company_id, u.id) = (s.company_id, s.billing_underlay_id)
    CROSS JOIN LATERAL (SELECT u.billing_configuration_snapshot->'invoice_profile' AS profile) p
    WHERE (s.company_id, s.invoice_id) = (p_company, p_invoice)) c
$$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.ocr_from_invoice_number_v1(text), gridex_invoice_groups.payment_reference_v1(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE
  v_oid oid := to_regprocedure('gridex_invoice_groups.freeze_customer_document()');
  v_body text;
  v_new text;
  v_anchor text := $a$|| gridex_invoice_groups.deduct_credits_on_group_invoice_v1(NEW.company_id,NEW.id))::text,'UTF8');$a$;
BEGIN
  SELECT p.prosrc INTO v_body FROM pg_proc p WHERE p.oid = v_oid;
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') IS DISTINCT FROM '50607334e45e51984302793ccaaba2b02b7cc0658eaac62c95609cfab44e5642' THEN
    RAISE EXCEPTION 'consolidated_payment_reference_preimage_changed' USING ERRCODE = '55000';
  END IF;
  v_new := replace(v_body, v_anchor, $r$|| gridex_invoice_groups.deduct_credits_on_group_invoice_v1(NEW.company_id,NEW.id)
   || jsonb_strip_nulls(jsonb_build_object('paymentReference',gridex_invoice_groups.payment_reference_v1(NEW.company_id,NEW.id,NEW.invoice_number))))::text,'UTF8');$r$);
  IF encode(sha256(convert_to(v_new, 'UTF8')), 'hex') IS DISTINCT FROM '62050a817c69b06c0d8b5e4c6c66a95d51acf961aaf8c97f5e9e7e01ecbc160a' THEN
    RAISE EXCEPTION 'consolidated_payment_reference_postimage_mismatch' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(pg_get_functiondef(v_oid), v_body, v_new);
END
$patch$;

COMMIT;
