-- FK-06 / 24v: en utfärdad faktura eller kreditnota har en sparad, oförändrad kopia.
--
-- Hittills byggdes Gridex egen PDF om vid varje hämtning. Fakturans egna uppgifter är frysta, men säljarens namn,
-- adress, momsnummer och F-skatt lästes som de är i dag, och en ändrad mall ändrade gamla kopior. Nu sparas exakt
-- de byte som skapades första gången (det dagliga jobbet sparar nya fakturor och kreditnotor) och samma byte
-- lämnas ut därefter. En sparad kopia kan inte ändras. Den tas bort bara när fakturan själv tas bort.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA gridex_invoice_copies;
REVOKE ALL ON SCHEMA gridex_invoice_copies FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE gridex_invoice_copies.copies (
  company_id uuid NOT NULL,
  document_kind text NOT NULL CHECK (document_kind IN ('invoice', 'credit_note')),
  document_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  body bytea NOT NULL CHECK (octet_length(body) BETWEEN 100 AND 5242880 AND substring(body FROM 1 FOR 5) = '\x255044462d'::bytea),
  body_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (company_id, document_kind, document_id),
  CHECK (body_sha256 = encode(sha256(body), 'hex')),
  CHECK (document_kind <> 'invoice' OR document_id = invoice_id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES public.customer_invoices (company_id, id) ON DELETE CASCADE
);
CREATE INDEX copies_invoice_idx ON gridex_invoice_copies.copies (company_id, invoice_id);
ALTER TABLE gridex_invoice_copies.copies ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_invoice_copies.copies FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_invoice_copies.copies FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_invoice_copies.keep_unchanged_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT FROM public.customer_invoices i WHERE (i.company_id, i.id) = (OLD.company_id, OLD.invoice_id)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'invoice_copy_is_unchangeable' USING ERRCODE = '42501';
END
$$;
CREATE TRIGGER copies_keep_unchanged BEFORE UPDATE OR DELETE ON gridex_invoice_copies.copies
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_copies.keep_unchanged_v1();
CREATE TRIGGER copies_keep_rows BEFORE TRUNCATE ON gridex_invoice_copies.copies
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_copies.keep_unchanged_v1();
REVOKE ALL ON FUNCTION gridex_invoice_copies.keep_unchanged_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_read_invoice_copy_v1(p_company_id uuid, p_document_kind text, p_document_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_document_id IS NULL THEN
    RAISE EXCEPTION 'invoice_copy_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT jsonb_build_object('bodyBase64', translate(encode(c.body, 'base64'), E'\n', ''), 'sha256', c.body_sha256, 'createdAt', c.created_at)
    FROM gridex_invoice_copies.copies c
    WHERE (c.company_id, c.document_kind, c.document_id) = (p_company_id, p_document_kind, p_document_id));
END
$$;

-- Den första kopian gäller: ett senare försök får tillbaka den som redan är sparad.
CREATE FUNCTION public.gridex_save_invoice_copy_v1(p_company_id uuid, p_document_kind text, p_document_id uuid, p_body_base64 text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_invoice uuid;
  v_body bytea;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_document_id IS NULL THEN
    RAISE EXCEPTION 'invoice_copy_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_document_kind = 'invoice' THEN
    SELECT i.id INTO v_invoice FROM public.customer_invoices i
    WHERE (i.company_id, i.id) = (p_company_id, p_document_id) AND i.status IN ('issued', 'sent', 'paid', 'overdue', 'cancelled', 'credited')
      AND nullif(btrim(i.invoice_number), '') IS NOT NULL AND i.due_date IS NOT NULL;
  ELSIF p_document_kind = 'credit_note' THEN
    SELECT n.original_invoice_id INTO v_invoice FROM gridex_invoice_groups.single_credit_notes n
    WHERE (n.company_id, n.id) = (p_company_id, p_document_id);
  END IF;
  IF v_invoice IS NULL THEN RAISE EXCEPTION 'invoice_copy_document_not_issued' USING ERRCODE = '23514'; END IF;
  v_body := decode(p_body_base64, 'base64');
  INSERT INTO gridex_invoice_copies.copies (company_id, document_kind, document_id, invoice_id, body, body_sha256)
  VALUES (p_company_id, p_document_kind, p_document_id, v_invoice, v_body, encode(sha256(v_body), 'hex'))
  ON CONFLICT (company_id, document_kind, document_id) DO NOTHING;
  RETURN public.gridex_read_invoice_copy_v1(p_company_id, p_document_kind, p_document_id);
END
$$;

-- Utfärdade fakturor och kreditnotor utan sparad kopia, för det dagliga jobbet.
CREATE FUNCTION public.gridex_list_missing_invoice_copies_v1(p_company_id uuid, p_issued_after timestamptz, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_issued_after IS NULL OR coalesce(p_limit, 0) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'invoice_copy_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'documentId', d.document_id, 'invoiceId', d.invoice_id, 'customerId', d.customer_id)
      ORDER BY d.issued_at, d.document_id), '[]'::jsonb)
    FROM (
      SELECT * FROM (
        SELECT 'invoice' AS kind, i.id AS document_id, i.id AS invoice_id, i.customer_id, i.issued_at
        FROM public.customer_invoices i
        WHERE i.company_id = p_company_id AND i.issued_at >= p_issued_after AND i.customer_id IS NOT NULL
          AND i.status IN ('issued', 'sent', 'paid', 'overdue', 'cancelled', 'credited')
          AND nullif(btrim(i.invoice_number), '') IS NOT NULL AND i.due_date IS NOT NULL
        UNION ALL
        SELECT 'credit_note', n.id, n.original_invoice_id, i.customer_id, n.issued_at
        FROM gridex_invoice_groups.single_credit_notes n
        JOIN public.customer_invoices i ON (i.company_id, i.id) = (n.company_id, n.original_invoice_id)
        WHERE n.company_id = p_company_id AND n.issued_at >= p_issued_after AND i.customer_id IS NOT NULL
      ) x
      WHERE NOT EXISTS (SELECT FROM gridex_invoice_copies.copies c
        WHERE (c.company_id, c.document_kind, c.document_id) = (p_company_id, x.kind, x.document_id))
      ORDER BY x.issued_at, x.document_id LIMIT p_limit) d);
END
$$;

REVOKE ALL ON FUNCTION public.gridex_read_invoice_copy_v1(uuid, text, uuid),
  public.gridex_save_invoice_copy_v1(uuid, text, uuid, text),
  public.gridex_list_missing_invoice_copies_v1(uuid, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_invoice_copy_v1(uuid, text, uuid),
  public.gridex_save_invoice_copy_v1(uuid, text, uuid, text),
  public.gridex_list_missing_invoice_copies_v1(uuid, timestamptz, integer) TO service_role;

COMMIT;
