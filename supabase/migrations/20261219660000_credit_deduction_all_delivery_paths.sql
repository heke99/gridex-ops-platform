-- QB21 (ägarbeslut 2026-12-20): varje kreditnota dras av på nästa faktura i alla leveransvägar,
-- på samma sätt som fakturan själv går ut. Ovanpå QB6-5/QB6-6/QB6-4 (20261219330000–332000),
-- QB8-3 (20261219380000), QB8-2 (20261219381000) och rad 4v (20261219641000).
--
-- Regler som redan gäller och inte ändras här:
--   * originalfakturan visar alltid hela sitt belopp;
--   * kreditnotan syns bara på nästa faktura, där den dras av;
--   * avdraget tas högst upp till det som återstår att betala, resten väntar på nästa faktura;
--   * avräkningar frigörs när målfakturan eller dess exportpost makuleras.
--
-- Nytt:
--   1. Avdraget räknas fram oberoende av vilken väg originalet gick ut: en kreditnota på en faktura
--      vars exportpost är skickad (status sent, eller disputed när kunden bestridit den hos
--      leverantören) i samma bolag, kund, avtal och miljö dras av på nästa faktura, oavsett om
--      originalet gick via Capway, den neutrala fakturafilen eller Nordfin. En exportpost som
--      leverantören själv krediterat (credited) räknas inte: kunden har då redan fått krediten där.
--      Målfakturan går via Capway (direkt eller försäljning), fakturafilen eller Nordfin.
--      capway_credit_deductions_v2 och provider_credit_deductions_v1 får samma beräkning, så att
--      reservationen v3 och fakturafilens avräkning räknar exakt som klienten.
--   2. Nordfin-filen avräknar som fakturafilen: raden för fakturan bär credit_deductions,
--      credit_deducted_inc_vat och amount_to_pay_inc_vat; avräkningen sparas när exportposten binds
--      till filen och frigörs vid makulering.
--   3. Capways försäljningsväg (köp efter skapande): gridex_reserve_purchase_capway_invoice_v1
--      kontrollerar kreditraderna i wire-kroppen, reserverar skapandet och avräknar i samma
--      transaktion. Avvisar Capway skapandet slutgiltigt (4xx utom 408/409/425/429) frigör
--      gridex_release_capway_purchase_credit_v1 avräkningen (skäl capway_create_rejected), tar bort
--      avdraget från den osålda utkastfakturan och parkerar exportposten för personalen med ett tydligt
--      fel. Ett osäkert utfall (nätverk, tidsgräns, 5xx) frigör ingenting.
--   4. Personalens kreditöversikt räknar varje kreditnota på en skickad faktura som avdragsbar.
--
-- Den blandade månadsfilen (gridex_prepare_mixed_invoice_month_file_v1) bygger sina rader i
-- databasen utan avdrag och är audit19-låst; dess rader avräknar fortfarande ingenting och
-- kreditnotan väntar då på nästa faktura.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $prerequisites$
BEGIN
  IF to_regclass('gridex_invoice_groups.single_credit_allocations') IS NULL
    OR to_regclass('gridex_capway_dispatch.entries') IS NULL
    OR to_regclass('public.automation_locks') IS NULL
    OR to_regprocedure('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)') IS NULL
    OR to_regprocedure('gridex_invoice_groups.capway_credit_deductions_v2(uuid,uuid)') IS NULL
    OR to_regprocedure('gridex_invoice_groups.capway_credit_row_key_v1(text,jsonb,jsonb,jsonb,jsonb)') IS NULL
    OR to_regprocedure('gridex_invoice_groups.allocate_invoice_file_credit_v1()') IS NULL
    OR to_regprocedure('public.gridex_customer_credit_balance_v1(uuid,uuid)') IS NULL
    OR to_regprocedure('public.gridex_reserve_capway_dispatch_entry_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,text,timestamptz,text,text,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'credit_deduction_all_paths_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$prerequisites$;

-- 1. Samma beräkning för alla vägar. Originalet räknas när dess exportpost är skickad i samma miljö,
--    oavsett leverantör. Målfakturan måste gå via en väg som drar av.
CREATE OR REPLACE FUNCTION gridex_invoice_groups.provider_credit_deductions_v1(p_company uuid, p_invoice uuid, p_provider text)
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
      AND p_provider IN ('capway_aptic', 'file_export', 'nordfin')
      AND t.amount_inc_vat IS NOT NULL AND t.amount_inc_vat > 0
  ), notes AS (
    SELECT n.id AS note_id, n.credit_number, n.original_invoice_id, n.original_invoice_number, n.issued_at,
      n.amount_inc_vat AS note_amount, tg.id AS target_id, tg.payable
    FROM target tg
    JOIN public.customer_invoices o ON o.company_id = p_company AND o.id <> tg.id
      AND o.customer_id = tg.customer_id AND coalesce(o.customer_contract_id, o.contract_id) = tg.contract_id
    JOIN public.invoice_export_items ox ON (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)
      AND ox.status IN ('sent', 'disputed') AND ox.environment = tg.environment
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
      -- Fakturans egna avräkningar räknas som tillgängliga, så att ett nytt försök får samma avdrag.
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

-- Capway-vägen (läsning och reservation v3) räknar med samma beräkning.
CREATE OR REPLACE FUNCTION gridex_invoice_groups.capway_credit_deductions_v2(p_company uuid, p_invoice uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT gridex_invoice_groups.provider_credit_deductions_v1(p_company, p_invoice, 'capway_aptic')
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.capway_credit_deductions_v2(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Läsning för fakturafilen och Nordfin-filen.
CREATE FUNCTION public.gridex_invoice_file_credit_deductions_v2(p_company uuid, p_invoice uuid, p_provider text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company IS NULL OR p_invoice IS NULL
    OR p_provider IS NULL OR p_provider NOT IN ('file_export', 'nordfin') THEN
    RAISE EXCEPTION 'invoice_file_credit_deduction_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN gridex_invoice_groups.provider_credit_deductions_v1(p_company, p_invoice, p_provider);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_file_credit_deductions_v2(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_file_credit_deductions_v2(uuid, uuid, text) TO service_role;

-- 2. Avräkning när exportposten binds till en fil, för fakturafilen och Nordfin-filen.
CREATE FUNCTION gridex_invoice_groups.allocate_invoice_file_credit_v2() RETURNS trigger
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
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n
  WHERE n.company_id = NEW.company_id AND n.id IN (
    SELECT (d->>'creditNoteId')::uuid
    FROM jsonb_array_elements(gridex_invoice_groups.provider_credit_deductions_v1(NEW.company_id, invoice.id, NEW.provider)) d)
  ORDER BY n.id FOR UPDATE;
  computed := gridex_invoice_groups.provider_credit_deductions_v1(NEW.company_id, invoice.id, NEW.provider);
  deducted := coalesce((SELECT -sum((d->>'amountIncVat')::numeric) FROM jsonb_array_elements(computed) d), 0);

  IF file_row->'credit_deductions' IS DISTINCT FROM gridex_invoice_groups.invoice_file_credit_rows_v1(computed)
    OR (deducted > 0 AND (file_row->>'credit_deducted_inc_vat' IS NULL
      OR (file_row->>'credit_deducted_inc_vat')::numeric IS DISTINCT FROM deducted
      OR (file_row->>'amount_to_pay_inc_vat')::numeric IS DISTINCT FROM round(invoice.amount_inc_vat, 2) - deducted))
    OR (deducted = 0 AND (file_row ? 'credit_deducted_inc_vat' OR file_row ? 'amount_to_pay_inc_vat')) THEN
    RAISE EXCEPTION 'invoice_file_credit_deduction_changed' USING ERRCODE = '40001';
  END IF;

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
REVOKE ALL ON FUNCTION gridex_invoice_groups.allocate_invoice_file_credit_v2() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER invoice_export_items_allocate_file_credit ON public.invoice_export_items;
CREATE TRIGGER invoice_export_items_allocate_file_credit
  AFTER UPDATE OF export_file_id ON public.invoice_export_items
  FOR EACH ROW WHEN (NEW.export_file_id IS NOT NULL AND NEW.export_file_id IS DISTINCT FROM OLD.export_file_id
    AND NEW.provider IN ('file_export', 'nordfin'))
  EXECUTE FUNCTION gridex_invoice_groups.allocate_invoice_file_credit_v2();

-- 3. Capways försäljningsväg.
ALTER TABLE gridex_invoice_groups.single_credit_allocations
  DROP CONSTRAINT single_credit_allocations_release_reason;
ALTER TABLE gridex_invoice_groups.single_credit_allocations
  ADD CONSTRAINT single_credit_allocations_release_reason
  CHECK (release_reason IS NULL OR release_reason IN ('target_invoice_cancelled', 'target_item_cancelled', 'capway_create_rejected'));

-- Låser kundens kreditnotor, räknar fram avdragen och kontrollerar att wire-kroppens kreditrader och
-- skuldens totalsummor är exakt dessa. Samma kontroll som reservationen v3.
CREATE FUNCTION gridex_invoice_groups.capway_credit_wire_deductions_v1(p_company uuid, p_invoice uuid, p_wire_body text)
    RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  deductions jsonb;
  wire jsonb;
  debt jsonb;
  expected text[];
  actual text[];
  principal_sum numeric;
  vat_sum numeric;
BEGIN
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n
  WHERE n.company_id = p_company AND n.original_invoice_id IN (
    SELECT o.id FROM public.customer_invoices t
    JOIN public.customer_invoices o ON o.company_id = t.company_id AND o.customer_id = t.customer_id
      AND coalesce(o.customer_contract_id, o.contract_id) = coalesce(t.customer_contract_id, t.contract_id)
    WHERE (t.company_id, t.id) = (p_company, p_invoice))
  ORDER BY n.id FOR UPDATE;
  deductions := gridex_invoice_groups.capway_credit_deductions_v2(p_company, p_invoice);
  IF jsonb_array_length(deductions) = 0 THEN
    RAISE EXCEPTION 'capway_credit_deduction_changed' USING ERRCODE = '40001';
  END IF;

  wire := p_wire_body::jsonb;
  debt := CASE WHEN jsonb_typeof(wire) = 'array' AND jsonb_array_length(wire) = 1 THEN wire#>'{0,debts,0}' END;
  IF jsonb_typeof(debt) IS DISTINCT FROM 'object' OR jsonb_typeof(debt->'debtRows') IS DISTINCT FROM 'array'
    OR jsonb_typeof(debt->'originalPrincipal') IS DISTINCT FROM 'number'
    OR jsonb_typeof(debt->'originalVat') IS DISTINCT FROM 'number'
    OR EXISTS (SELECT FROM jsonb_array_elements(debt->'debtRows') r
      WHERE jsonb_typeof(r->'rowPrincipalAmount') IS DISTINCT FROM 'number'
        OR jsonb_typeof(r->'vatAmount') IS DISTINCT FROM 'number') THEN
    RAISE EXCEPTION 'capway_credit_deduction_wire_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(gridex_invoice_groups.capway_credit_row_key_v1(x->>'rowReference',
      to_jsonb((x->>'amountExVat')::numeric), to_jsonb((x->>'amountExVat')::numeric),
      to_jsonb((x->>'vatAmount')::numeric), 'false'::jsonb) ORDER BY x->>'rowReference'), '{}')
  INTO expected
  FROM jsonb_array_elements(deductions) e, jsonb_array_elements(e->'rows') x;
  SELECT coalesce(array_agg(gridex_invoice_groups.capway_credit_row_key_v1(r->>'rowReference',
      r->'itemNetAmount', r->'rowPrincipalAmount', r->'vatAmount', r->'includingVAT') ORDER BY r->>'rowReference'), '{}')
  INTO actual
  FROM jsonb_array_elements(debt->'debtRows') r
  WHERE coalesce(r->>'rowReference', '') LIKE 'KR-%';
  IF expected IS DISTINCT FROM actual THEN
    RAISE EXCEPTION 'capway_credit_deduction_changed' USING ERRCODE = '40001';
  END IF;

  SELECT sum((r->>'rowPrincipalAmount')::numeric), sum((r->>'vatAmount')::numeric)
  INTO principal_sum, vat_sum FROM jsonb_array_elements(debt->'debtRows') r;
  IF round(principal_sum, 2) IS DISTINCT FROM round((debt->>'originalPrincipal')::numeric, 2)
    OR round(vat_sum, 2) IS DISTINCT FROM round((debt->>'originalVat')::numeric, 2) THEN
    RAISE EXCEPTION 'capway_credit_deduction_wire_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN deductions;
END
$$;

-- Avräknar avdragen mot fakturan med utskicksposten som referens; fakturans aktiva avräkningar ska
-- därefter vara exakt avdragen (ett nytt försök inräknat).
CREATE FUNCTION gridex_invoice_groups.capway_credit_allocate_v1(p_company uuid, p_invoice uuid, p_item uuid, p_entry uuid,
    p_deductions jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  allocated text[];
  expected text[];
BEGIN
  INSERT INTO gridex_invoice_groups.single_credit_allocations (company_id, credit_note_id, original_invoice_id, vat_rate,
    row_reference, target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat)
  SELECT p_company, (e->>'creditNoteId')::uuid, (e->>'originalInvoiceId')::uuid, (x->>'vatRate')::numeric,
    x->>'rowReference', p_invoice, p_item, p_entry, (x->>'amountExVat')::numeric, (x->>'vatAmount')::numeric,
    (x->>'amountExVat')::numeric + (x->>'vatAmount')::numeric
  FROM jsonb_array_elements(p_deductions) e, jsonb_array_elements(e->'rows') x
  ON CONFLICT (company_id, credit_note_id, vat_rate, target_invoice_id) WHERE released_at IS NULL DO NOTHING;

  SELECT coalesce(array_agg(a.row_reference || '|' || a.amount_ex_vat::text || '|' || a.vat_amount::text
      ORDER BY a.row_reference), '{}')
  INTO allocated
  FROM gridex_invoice_groups.single_credit_allocations a
  WHERE a.company_id = p_company AND a.target_invoice_id = p_invoice AND a.released_at IS NULL;
  SELECT coalesce(array_agg((x->>'rowReference') || '|' || (x->>'amountExVat') || '|' || (x->>'vatAmount')
      ORDER BY x->>'rowReference'), '{}')
  INTO expected
  FROM jsonb_array_elements(p_deductions) e, jsonb_array_elements(e->'rows') x;
  IF allocated IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'capway_credit_deduction_already_settled' USING ERRCODE = '40001';
  END IF;
END
$$;

CREATE FUNCTION public.gridex_reserve_purchase_capway_invoice_v1(p_company uuid, p_item uuid, p_invoice uuid, p_run uuid,
    p_actor uuid, p_lease uuid, p_environment text, p_updated_at timestamp with time zone, p_review_hash text,
    p_external_reference text, p_provider_key text, p_request_hash text, p_wire_body text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  financing text;
  deductions jsonb;
  entry uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_wire_body IS NULL
    OR encode(sha256(convert_to(p_wire_body, 'UTF8')), 'hex') IS DISTINCT FROM p_request_hash THEN
    RAISE EXCEPTION 'capway_purchase_invoice_wire_unverified' USING ERRCODE = '23514';
  END IF;
  SELECT i.financing_mode INTO financing FROM public.invoice_export_items i
  WHERE (i.company_id, i.id) = (p_company, p_item) AND i.provider = 'capway_aptic';
  IF financing IS NULL OR financing NOT IN ('factoring_with_recourse', 'factoring_without_recourse') THEN
    RAISE EXCEPTION 'capway_purchase_invoice_mode_invalid' USING ERRCODE = '22023';
  END IF;

  deductions := gridex_invoice_groups.capway_credit_wire_deductions_v1(p_company, p_invoice, p_wire_body);
  entry := public.gridex_reserve_capway_dispatch_entry_v1(p_company, p_item, p_invoice, p_run, p_actor, p_lease,
    p_environment, 'create', p_updated_at, p_review_hash, p_external_reference, p_provider_key, p_request_hash, NULL);
  PERFORM gridex_invoice_groups.capway_credit_allocate_v1(p_company, p_invoice, p_item, entry, deductions);
  RETURN entry;
END
$$;

-- Frigör avräkningen när Capway slutgiltigt avvisade skapandet på försäljningsvägen. Bara för den
-- reserverade skapandeposten under samma lås, innan något partnerkvitto eller köp finns.
CREATE FUNCTION public.gridex_release_capway_purchase_credit_v1(p_company uuid, p_item uuid, p_entry uuid, p_lease uuid,
    p_http_status integer, p_message text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  item public.invoice_export_items%ROWTYPE;
  released integer;
  released_now timestamptz := clock_timestamp();
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'capway_purchase_credit_release_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_company IS NULL OR p_item IS NULL OR p_entry IS NULL OR p_lease IS NULL
    OR p_http_status IS NULL OR p_http_status < 400 OR p_http_status > 499 OR p_http_status IN (408, 409, 425, 429)
    OR nullif(btrim(p_message), '') IS NULL OR char_length(p_message) > 1000 THEN
    RAISE EXCEPTION 'capway_purchase_credit_release_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO item FROM public.invoice_export_items i WHERE (i.company_id, i.id) = (p_company, p_item) FOR UPDATE;
  IF NOT FOUND OR item.provider IS DISTINCT FROM 'capway_aptic'
    OR item.financing_mode NOT IN ('factoring_with_recourse', 'factoring_without_recourse')
    OR item.provider_invoice_guid IS NOT NULL OR item.provider_invoice_id IS NOT NULL
    OR item.status IN ('sent', 'cancelled', 'credited')
    OR NOT EXISTS (
      SELECT FROM gridex_capway_dispatch.entries e
      WHERE (e.company_id, e.item_id, e.phase) = (p_company, p_item, 'create') AND e.entry_id = p_entry
        AND e.lease_token = p_lease AND e.partner_ack_at IS NULL AND e.provider_invoice_guid IS NULL)
    OR EXISTS (
      SELECT FROM gridex_capway_dispatch.entries e
      WHERE (e.company_id, e.item_id, e.phase) = (p_company, p_item, 'purchase'))
    OR NOT EXISTS (
      SELECT FROM public.automation_locks l
      WHERE l.company_id = p_company AND l.lock_key = 'approved-invoice:' || p_company::text || ':' || p_item::text
        AND l.lock_token = p_lease AND l.expires_at > clock_timestamp()) THEN
    RAISE EXCEPTION 'capway_purchase_credit_release_not_allowed' USING ERRCODE = '55000';
  END IF;

  -- En tidpunkt för hela frigörelsen, så att kreditnotans rader visas som en frigörelse.
  UPDATE gridex_invoice_groups.single_credit_allocations a
  SET released_at = released_now, release_reason = 'capway_create_rejected'
  WHERE a.company_id = p_company AND a.target_item_id = p_item AND a.dispatch_entry_id = p_entry
    AND a.released_at IS NULL;
  GET DIAGNOSTICS released = ROW_COUNT;

  -- Fakturan gick aldrig ut: avdraget och beloppet att betala tas bort från utkastet.
  UPDATE public.customer_invoices i
  SET credit_deducted_inc_vat = NULL, amount_to_pay_inc_vat = NULL
  WHERE (i.company_id, i.invoice_export_item_id) = (p_company, p_item) AND i.status = 'draft'
    AND i.credit_deducted_inc_vat IS NOT NULL
    AND NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations a
      WHERE (a.company_id, a.target_invoice_id) = (i.company_id, i.id) AND a.released_at IS NULL);

  UPDATE public.invoice_export_items i
  SET status = 'needs_review', next_retry_at = NULL, error_code = 'capway_purchase_credit_rejected',
    error_payload = jsonb_build_object('message', p_message, 'error_code', 'capway_purchase_credit_rejected',
      'http_status', p_http_status, 'released_credit_rows', released),
    updated_at = released_now
  WHERE (i.company_id, i.id) = (p_company, p_item);
  RETURN released;
END
$$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.capway_credit_wire_deductions_v1(uuid, uuid, text),
  gridex_invoice_groups.capway_credit_allocate_v1(uuid, uuid, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_reserve_purchase_capway_invoice_v1(uuid, uuid, uuid, uuid, uuid, uuid, text,
  timestamp with time zone, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_reserve_purchase_capway_invoice_v1(uuid, uuid, uuid, uuid, uuid, uuid, text,
  timestamp with time zone, text, text, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_release_capway_purchase_credit_v1(uuid, uuid, uuid, uuid, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_release_capway_purchase_credit_v1(uuid, uuid, uuid, uuid, integer, text) TO service_role;

-- Makulering (QB6-6) frigör alla rader med en och samma tidpunkt. Tidigare fick varje rad sin egen
-- clock_timestamp(), och en kreditnota med två momssatser visades som två frigörelser.
CREATE OR REPLACE FUNCTION gridex_invoice_groups.release_credit_allocations_on_cancel_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  released_now timestamptz := clock_timestamp();
BEGIN
  IF TG_TABLE_NAME = 'customer_invoices' THEN
    UPDATE gridex_invoice_groups.single_credit_allocations a
    SET released_at = released_now, release_reason = 'target_invoice_cancelled'
    WHERE a.company_id = NEW.company_id AND a.target_invoice_id = NEW.id AND a.released_at IS NULL;
  ELSE
    UPDATE gridex_invoice_groups.single_credit_allocations a
    SET released_at = released_now, release_reason = 'target_item_cancelled'
    WHERE a.company_id = NEW.company_id AND a.target_item_id = NEW.id AND a.released_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.release_credit_allocations_on_cancel_v1()
  FROM PUBLIC, anon, authenticated, service_role;

-- 4. Personalens kreditöversikt: varje kreditnota på en skickad faktura dras av automatiskt, och en
--    frigjord avräkning anger varför (makulerad eller avvisad av Capway).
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
        WHERE (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id) AND ox.status IN ('sent', 'disputed')) AS deductible
    FROM public.customer_invoices o
    JOIN gridex_invoice_groups.single_credit_notes n ON (n.company_id, n.original_invoice_id) = (o.company_id, o.id)
    WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id
  )
  SELECT x.id, x.credit_number, x.issued_at, x.original_invoice_id, x.original_invoice_number,
    x.note_amount, x.deducted, (x.note_amount - x.deducted)::numeric(14,2), x.deductible,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('targetInvoiceId', g.target_invoice_id, 'targetInvoiceNumber', g.invoice_number,
          'amountIncVat', g.amount::numeric(14,2)::text, 'allocatedAt', g.allocated_at, 'releasedAt', g.released_at,
          'releaseReason', g.release_reason)
        ORDER BY g.allocated_at, g.target_invoice_id)
      FROM (
        SELECT a.target_invoice_id, t.invoice_number, -sum(a.amount_inc_vat) AS amount, min(a.allocated_at) AS allocated_at,
          a.released_at, a.release_reason
        FROM gridex_invoice_groups.single_credit_allocations a
        JOIN public.customer_invoices t ON (t.company_id, t.id) = (a.company_id, a.target_invoice_id)
        WHERE (a.company_id, a.credit_note_id) = (p_company_id, x.id)
        GROUP BY a.target_invoice_id, t.invoice_number, a.released_at, a.release_reason
      ) g), '[]'::jsonb)
  FROM notes x
  ORDER BY (x.note_amount - x.deducted) > 0 DESC, x.issued_at DESC, x.credit_number DESC
  LIMIT 200;
END $$;

REVOKE ALL ON FUNCTION public.gridex_customer_credit_balance_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_credit_balance_v1(uuid, uuid) TO service_role;

COMMIT;
