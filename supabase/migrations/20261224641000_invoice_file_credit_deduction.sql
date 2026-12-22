-- Rad 4v (samlad åtgärdsplan 2026-12-19): kreditavdrag i fakturafilen.
--
-- Ägarbeslut 2026-12-19: originalfakturan visar alltid hela beloppet, och en kreditnota
-- visas bara på kundens nästa faktura, där den dras av. Capway-vägen gör det sedan FK-02,
-- QB6-5 och QB6-4 (20261219282000, 20261219330000, 20261219332000). Den neutrala
-- fakturafilen (provider file_export) drog aldrig av något. Nu gäller samma regel där:
--   * en kreditnota dras av på nästa faktura i fakturafilen till samma kund och samma
--     avtal i samma bolag och miljö, när originalet själv gick ut i fakturafilen och är
--     överlämnat (exportpost file_export, status sent);
--   * raderna dras i samma ordning och med samma delning som i Capway-vägen, tills det
--     som återstår att betala är 0 kr. Resten väntar på nästa faktura;
--   * avdraget räknas alltid fram här, aldrig i klienten.
--
-- Avräkningen sparas när fakturafilen skapas, i samma transaktion som exportposten
-- binds till filen (invoice_export_items.export_file_id). Filens rad för fakturan måste
-- då bära exakt de avdrag som räknas fram här (credit_deductions) och rätt belopp att
-- betala; annars rullas filen tillbaka. En rad utan credit_deductions (till exempel den
-- blandade månadsfilen) avräknar ingenting, och kreditnotan väntar på nästa faktura.
-- Avräkningen är samma tabell som Capway-vägen (single_credit_allocations) med filens
-- ID som utskicksreferens, så summan per kreditnota och momssats aldrig kan överskridas,
-- avdraget och beloppet att betala sparas på fakturan (QB6-4) och avräkningen frigörs om
-- fakturan eller exportposten makuleras (QB6-6). En fil som skapas igen för samma faktura
-- får samma avdrag; en ändring mot redan sparade avräkningar stoppas.
--
-- Nordfin-filen berörs inte: Nordfins XML-format har inget fält för avdraget ännu.
-- Personalens kreditöversikt (gridex_customer_credit_balance_v1) räknar nu också
-- kreditnotor på fakturafilens fakturor som avdragsbara.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $prerequisites$
BEGIN
  IF to_regclass('gridex_invoice_groups.single_credit_allocations') IS NULL
    OR to_regclass('public.invoice_export_files') IS NULL
    OR to_regprocedure('public.gridex_customer_credit_balance_v1(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'invoice_file_credit_deduction_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$prerequisites$;

-- Samma beräkning som gridex_invoice_groups.capway_credit_deductions_v2, för en given leverantör.
-- Formen: [{creditNoteId, creditNumber, originalInvoiceId, originalInvoiceNumber, amountExVat, vatAmount,
-- amountIncVat, noteAmountIncVat, remainingAfterIncVat, rows: [{rowReference, vatRate, amountExVat, vatAmount}]}].
CREATE FUNCTION gridex_invoice_groups.provider_credit_deductions_v1(p_company uuid, p_invoice uuid, p_provider text)
    RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  WITH target AS (
    SELECT t.id, t.customer_id, coalesce(t.customer_contract_id, t.contract_id) AS contract_id,
      round(t.amount_inc_vat, 2) AS payable, ti.environment
    FROM public.customer_invoices t
    JOIN public.invoice_export_items ti ON (ti.company_id, ti.id) = (t.company_id, t.invoice_export_item_id)
    WHERE (t.company_id, t.id) = (p_company, p_invoice) AND t.customer_id IS NOT NULL
      AND coalesce(t.customer_contract_id, t.contract_id) IS NOT NULL AND ti.provider = p_provider
      AND t.amount_inc_vat IS NOT NULL AND t.amount_inc_vat > 0
  ), notes AS (
    SELECT n.id AS note_id, n.credit_number, n.original_invoice_id, n.original_invoice_number, n.issued_at,
      n.amount_inc_vat AS note_amount, tg.id AS target_id, tg.payable
    FROM target tg
    JOIN public.customer_invoices o ON o.company_id = p_company AND o.id <> tg.id
      AND o.customer_id = tg.customer_id AND coalesce(o.customer_contract_id, o.contract_id) = tg.contract_id
    JOIN public.invoice_export_items ox ON (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)
      AND ox.provider = p_provider AND ox.status = 'sent' AND ox.environment = tg.environment
    JOIN gridex_invoice_groups.single_credit_notes n ON (n.company_id, n.original_invoice_id) = (p_company, o.id)
  ), note_rows AS (
    SELECT nt.*, r.vat_rate, r.ordinal, r.ex - u.ex AS avail_ex, r.vat - u.vat AS avail_vat,
      bool_and(r.ex + r.vat < 0) OVER (PARTITION BY nt.note_id) AS all_negative
    FROM notes nt
    CROSS JOIN LATERAL (
      SELECT l.vat_rate, sum(l.amount_ex_vat) AS ex, sum(l.vat_amount) AS vat, row_number() OVER (ORDER BY l.vat_rate) AS ordinal
      FROM gridex_invoice_groups.single_credit_note_lines l
      WHERE (l.company_id, l.credit_note_id) = (p_company, nt.note_id)
      GROUP BY l.vat_rate
    ) r
    CROSS JOIN LATERAL (
      -- Fakturans egna avräkningar räknas som tillgängliga, så att en ny fil får samma avdrag.
      SELECT coalesce(sum(a.amount_ex_vat), 0) AS ex, coalesce(sum(a.vat_amount), 0) AS vat
      FROM gridex_invoice_groups.single_credit_allocations a
      WHERE (a.company_id, a.credit_note_id) = (p_company, nt.note_id) AND a.vat_rate = r.vat_rate
        AND a.released_at IS NULL AND a.target_invoice_id <> nt.target_id
    ) u
  ), open_rows AS (
    SELECT *, -(avail_ex + avail_vat) AS avail FROM note_rows
    WHERE all_negative AND avail_ex <= 0 AND avail_vat <= 0 AND avail_ex + avail_vat < 0
  ), ordered AS (
    SELECT *, sum(avail) OVER (ORDER BY issued_at, note_id, ordinal) - avail AS before FROM open_rows
  ), taken AS (
    SELECT *, least(avail, payable - before) AS take FROM ordered WHERE payable - before > 0
  ), split AS (
    SELECT *, CASE WHEN take = avail THEN avail_ex
      ELSE least(greatest(round(-take * avail_ex / (avail_ex + avail_vat), 2), avail_ex), 0) END AS ex0
    FROM taken
  ), rows_out AS (
    SELECT *,
      CASE WHEN -take - ex0 < avail_vat THEN -take - avail_vat ELSE ex0 END AS take_ex,
      CASE WHEN -take - ex0 < avail_vat THEN avail_vat ELSE -take - ex0 END AS take_vat
    FROM split
  ), per_note AS (
    SELECT r.note_id, r.credit_number, r.original_invoice_id, r.original_invoice_number, r.issued_at, r.note_amount,
      sum(r.take_ex) AS ex, sum(r.take_vat) AS vat,
      (SELECT coalesce(sum(o.avail), 0) FROM open_rows o WHERE o.note_id = r.note_id) AS open_before,
      jsonb_agg(jsonb_build_object('rowReference', r.credit_number || '-' || r.ordinal, 'vatRate', r.vat_rate::text,
        'amountExVat', r.take_ex::numeric(14,2)::text, 'vatAmount', r.take_vat::numeric(14,2)::text) ORDER BY r.ordinal) AS rows
    FROM rows_out r
    GROUP BY r.note_id, r.credit_number, r.original_invoice_id, r.original_invoice_number, r.issued_at, r.note_amount
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'creditNoteId', p.note_id, 'creditNumber', p.credit_number,
      'originalInvoiceId', p.original_invoice_id, 'originalInvoiceNumber', p.original_invoice_number,
      'amountExVat', p.ex::numeric(14,2)::text, 'vatAmount', p.vat::numeric(14,2)::text,
      'amountIncVat', (p.ex + p.vat)::numeric(14,2)::text,
      'noteAmountIncVat', p.note_amount::numeric(14,2)::text,
      'remainingAfterIncVat', (-(p.open_before + p.ex + p.vat))::numeric(14,2)::text,
      'rows', p.rows
    ) ORDER BY p.issued_at, p.note_id), '[]'::jsonb)
  FROM per_note p
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.provider_credit_deductions_v1(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Det som fakturafilens rad ska bära: kreditnotans nummer, originalfakturans nummer, avdraget och raderna.
CREATE FUNCTION gridex_invoice_groups.invoice_file_credit_rows_v1(p_deductions jsonb) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('creditNumber', d->'creditNumber',
      'originalInvoiceNumber', d->'originalInvoiceNumber', 'amountIncVat', d->'amountIncVat', 'rows', d->'rows')
    ORDER BY ordinality), '[]'::jsonb)
  FROM jsonb_array_elements(p_deductions) WITH ORDINALITY AS x(d, ordinality)
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.invoice_file_credit_rows_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_invoice_file_credit_deductions_v1(p_company uuid, p_invoice uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company IS NULL OR p_invoice IS NULL THEN
    RAISE EXCEPTION 'invoice_file_credit_deduction_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN gridex_invoice_groups.provider_credit_deductions_v1(p_company, p_invoice, 'file_export');
END
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_file_credit_deductions_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_file_credit_deductions_v1(uuid, uuid) TO service_role;

-- Avräknar när exportposten binds till en fil. Filens rad måste bära exakt det som räknas fram här.
CREATE FUNCTION gridex_invoice_groups.allocate_invoice_file_credit_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  invoice public.customer_invoices%ROWTYPE;
  file_row jsonb;
  computed jsonb;
  deducted numeric;
BEGIN
  SELECT r.value INTO file_row
  FROM public.invoice_export_files f
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(f.rows) = 'array' THEN f.rows ELSE '[]'::jsonb END) r
  WHERE (f.company_id, f.id) = (NEW.company_id, NEW.export_file_id)
    AND r.value->>'invoice_export_item_id' = NEW.id::text;
  -- Raden bär inga avdrag (äldre eller blandad fil): inget avräknas, kreditnotan väntar.
  IF file_row IS NULL OR NOT file_row ? 'credit_deductions' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO invoice FROM public.customer_invoices i
  WHERE (i.company_id, i.invoice_export_item_id) = (NEW.company_id, NEW.id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice_file_credit_deduction_changed' USING ERRCODE = '40001';
  END IF;
  -- Kreditnotorna för fakturan låses i samma ordning som i Capway-vägen.
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n
  WHERE n.company_id = NEW.company_id AND n.id IN (
    SELECT (d->>'creditNoteId')::uuid
    FROM jsonb_array_elements(gridex_invoice_groups.provider_credit_deductions_v1(NEW.company_id, invoice.id, 'file_export')) d)
  ORDER BY n.id FOR UPDATE;
  computed := gridex_invoice_groups.provider_credit_deductions_v1(NEW.company_id, invoice.id, 'file_export');
  deducted := coalesce((SELECT -sum((d->>'amountIncVat')::numeric) FROM jsonb_array_elements(computed) d), 0);

  IF file_row->'credit_deductions' IS DISTINCT FROM gridex_invoice_groups.invoice_file_credit_rows_v1(computed)
    OR (deducted > 0 AND (file_row->>'credit_deducted_inc_vat' IS NULL
      OR (file_row->>'credit_deducted_inc_vat')::numeric IS DISTINCT FROM deducted
      OR (file_row->>'amount_to_pay_inc_vat')::numeric IS DISTINCT FROM round(invoice.amount_inc_vat, 2) - deducted))
    OR (deducted = 0 AND (file_row ? 'credit_deducted_inc_vat' OR file_row ? 'amount_to_pay_inc_vat')) THEN
    RAISE EXCEPTION 'invoice_file_credit_deduction_changed' USING ERRCODE = '40001';
  END IF;

  -- En ny fil för samma faktura får samma avdrag; redan sparade avräkningar måste stämma exakt.
  IF EXISTS (
    SELECT FROM gridex_invoice_groups.single_credit_allocations a
    WHERE (a.company_id, a.target_invoice_id) = (NEW.company_id, invoice.id) AND a.released_at IS NULL
      AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(computed) d CROSS JOIN LATERAL jsonb_array_elements(d->'rows') r
        WHERE (d->>'creditNoteId')::uuid = a.credit_note_id AND (r->>'vatRate')::numeric = a.vat_rate
          AND (r->>'amountExVat')::numeric = a.amount_ex_vat AND (r->>'vatAmount')::numeric = a.vat_amount
          AND r->>'rowReference' = a.row_reference)) THEN
    RAISE EXCEPTION 'invoice_file_credit_deduction_changed' USING ERRCODE = '40001';
  END IF;

  INSERT INTO gridex_invoice_groups.single_credit_allocations (company_id, credit_note_id, original_invoice_id, vat_rate,
    row_reference, target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat)
  SELECT NEW.company_id, (d->>'creditNoteId')::uuid, (d->>'originalInvoiceId')::uuid, (r->>'vatRate')::numeric,
    r->>'rowReference', invoice.id, NEW.id, NEW.export_file_id, (r->>'amountExVat')::numeric, (r->>'vatAmount')::numeric,
    (r->>'amountExVat')::numeric + (r->>'vatAmount')::numeric
  FROM jsonb_array_elements(computed) d CROSS JOIN LATERAL jsonb_array_elements(d->'rows') r
  WHERE (r->>'amountExVat')::numeric + (r->>'vatAmount')::numeric < 0
    AND NOT EXISTS (
      SELECT FROM gridex_invoice_groups.single_credit_allocations a
      WHERE (a.company_id, a.credit_note_id, a.vat_rate, a.target_invoice_id)
        = (NEW.company_id, (d->>'creditNoteId')::uuid, (r->>'vatRate')::numeric, invoice.id)
        AND a.released_at IS NULL);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.allocate_invoice_file_credit_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER invoice_export_items_allocate_file_credit
  AFTER UPDATE OF export_file_id ON public.invoice_export_items
  FOR EACH ROW WHEN (NEW.export_file_id IS NOT NULL AND NEW.export_file_id IS DISTINCT FROM OLD.export_file_id
    AND NEW.provider = 'file_export')
  EXECUTE FUNCTION gridex_invoice_groups.allocate_invoice_file_credit_v1();

-- Personalens kreditöversikt: kreditnotor på fakturafilens fakturor dras också av automatiskt.
CREATE OR REPLACE FUNCTION public.gridex_customer_credit_balance_v1(p_company_id uuid, p_customer_id uuid)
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
          AND ox.provider IN ('capway_aptic', 'file_export') AND ox.status = 'sent') AS deductible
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
