-- QB6-5: kreditnotor dras av delvis och resten följer med till nästa faktura
-- (ägarbeslut 2026-12-19, ovanpå FK-02 20261219282000).
--
-- Tidigare drogs bara hela kreditnotor, och bara så länge något återstod att
-- betala. Nu gäller:
--   * kreditnotornas rader (en per kreditnota och momssats) dras av i ordning,
--     äldsta kreditnotan först, tills det som återstår att betala är exakt 0 kr;
--   * en rad som inte ryms helt dras av delvis. Delbeloppet delas på belopp
--     exkl. moms och moms i radens egen proportion, på öret;
--   * det som blir kvar av raden dras av på kundens nästa Capway-faktura
--     (samma bolag, kund, avtal och miljö som tidigare);
--   * en faktura som blir 0 kr efter avdraget skickas ändå, som ett besked med
--     0 kr att betala.
--
-- Varje använd del sparas som en avräkning (single_credit_allocations) per
-- kreditnota, momssats och faktura. En aktiv avräkning finns högst en gång per
-- kreditnota, momssats och faktura, och summan av aktiva avräkningar får aldrig
-- överstiga radens belopp (kontrolleras när transaktionen avslutas). Ett nytt
-- försök för samma faktura räknar fram samma avdrag, eftersom fakturans egna
-- avräkningar räknas som tillgängliga för den.
--
-- Avräkningar från 20261219282000 (hela kreditnotor) flyttas över rad för rad.
-- De gamla funktionerna stängs för service_role så att ingen gammal väg kan
-- avräkna mot den gamla tabellen.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE gridex_invoice_groups.single_credit_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  credit_note_id uuid NOT NULL,
  original_invoice_id uuid NOT NULL,
  vat_rate numeric NOT NULL CHECK (vat_rate >= 0 AND vat_rate <= 1),
  row_reference text NOT NULL CHECK (row_reference ~ '^KR-[0-9]{6,}-[0-9]+$'),
  target_invoice_id uuid NOT NULL,
  target_item_id uuid NOT NULL,
  dispatch_entry_id uuid NOT NULL,
  amount_ex_vat numeric(14,2) NOT NULL CHECK (amount_ex_vat <= 0),
  vat_amount numeric(14,2) NOT NULL CHECK (vat_amount <= 0),
  amount_inc_vat numeric(14,2) NOT NULL,
  allocated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  released_at timestamptz,
  release_reason text,
  CONSTRAINT single_credit_allocations_amount CHECK (amount_inc_vat < 0 AND amount_inc_vat = amount_ex_vat + vat_amount),
  CONSTRAINT single_credit_allocations_release CHECK ((released_at IS NULL) = (release_reason IS NULL)),
  CONSTRAINT single_credit_allocations_other_invoice CHECK (target_invoice_id <> original_invoice_id),
  CONSTRAINT single_credit_allocations_note_fkey FOREIGN KEY (company_id, credit_note_id)
    REFERENCES gridex_invoice_groups.single_credit_notes(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT single_credit_allocations_target_fkey FOREIGN KEY (company_id, target_invoice_id)
    REFERENCES public.customer_invoices(company_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX single_credit_allocations_active_key
  ON gridex_invoice_groups.single_credit_allocations (company_id, credit_note_id, vat_rate, target_invoice_id)
  WHERE released_at IS NULL;
CREATE INDEX single_credit_allocations_target_idx
  ON gridex_invoice_groups.single_credit_allocations (company_id, target_invoice_id);
ALTER TABLE gridex_invoice_groups.single_credit_allocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.single_credit_allocations
  FROM PUBLIC, anon, authenticated, service_role;

-- Summan av aktiva avräkningar per kreditnota och momssats får aldrig överstiga radens belopp.
CREATE FUNCTION gridex_invoice_groups.single_credit_allocations_within_note_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF EXISTS (
    SELECT FROM (
      SELECT sum(l.amount_ex_vat) AS ex, sum(l.vat_amount) AS vat
      FROM gridex_invoice_groups.single_credit_note_lines l
      WHERE (l.company_id, l.credit_note_id) = (NEW.company_id, NEW.credit_note_id) AND l.vat_rate = NEW.vat_rate
    ) note_row, LATERAL (
      SELECT coalesce(sum(a.amount_ex_vat), 0) AS ex, coalesce(sum(a.vat_amount), 0) AS vat
      FROM gridex_invoice_groups.single_credit_allocations a
      WHERE (a.company_id, a.credit_note_id) = (NEW.company_id, NEW.credit_note_id) AND a.vat_rate = NEW.vat_rate
        AND a.released_at IS NULL
    ) used
    WHERE note_row.ex IS NULL OR used.ex < note_row.ex OR used.vat < note_row.vat
  ) THEN
    RAISE EXCEPTION 'capway_credit_allocation_exceeds_note' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER single_credit_allocations_within_note
  AFTER INSERT OR UPDATE ON gridex_invoice_groups.single_credit_allocations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.single_credit_allocations_within_note_v1();

-- Flytta över hela kreditnotor som redan avräknats (20261219282000), en rad per momssats.
INSERT INTO gridex_invoice_groups.single_credit_allocations (company_id, credit_note_id, original_invoice_id, vat_rate,
  row_reference, target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat, allocated_at)
SELECT s.company_id, s.credit_note_id, s.original_invoice_id, r.vat_rate, n.credit_number || '-' || r.ordinal,
  s.target_invoice_id, s.target_item_id, s.dispatch_entry_id, r.ex, r.vat, r.ex + r.vat, s.settled_at
FROM gridex_invoice_groups.single_credit_settlements s
JOIN gridex_invoice_groups.single_credit_notes n ON (n.company_id, n.id) = (s.company_id, s.credit_note_id)
CROSS JOIN LATERAL (
  SELECT l.vat_rate, sum(l.amount_ex_vat) AS ex, sum(l.vat_amount) AS vat, row_number() OVER (ORDER BY l.vat_rate) AS ordinal
  FROM gridex_invoice_groups.single_credit_note_lines l
  WHERE (l.company_id, l.credit_note_id) = (s.company_id, s.credit_note_id)
  GROUP BY l.vat_rate
) r;

-- Avdragen för en faktura: [{creditNoteId, creditNumber, originalInvoiceId, originalInvoiceNumber,
-- amountExVat, vatAmount, amountIncVat (det som dras nu), noteAmountIncVat, remainingAfterIncVat,
-- rows: [{rowReference, vatRate, amountExVat, vatAmount}]}].
CREATE FUNCTION gridex_invoice_groups.capway_credit_deductions_v2(p_company uuid, p_invoice uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  WITH target AS (
    SELECT t.id, t.customer_id, coalesce(t.customer_contract_id, t.contract_id) AS contract_id,
      round(t.amount_inc_vat, 2) AS payable, ti.environment
    FROM public.customer_invoices t
    JOIN public.invoice_export_items ti ON (ti.company_id, ti.id) = (t.company_id, t.invoice_export_item_id)
    WHERE (t.company_id, t.id) = (p_company, p_invoice) AND t.customer_id IS NOT NULL
      AND coalesce(t.customer_contract_id, t.contract_id) IS NOT NULL AND ti.provider = 'capway_aptic'
      AND t.amount_inc_vat IS NOT NULL AND t.amount_inc_vat > 0
  ), notes AS (
    SELECT n.id AS note_id, n.credit_number, n.original_invoice_id, n.original_invoice_number, n.issued_at,
      n.amount_inc_vat AS note_amount, tg.id AS target_id, tg.payable
    FROM target tg
    JOIN public.customer_invoices o ON o.company_id = p_company AND o.id <> tg.id
      AND o.customer_id = tg.customer_id AND coalesce(o.customer_contract_id, o.contract_id) = tg.contract_id
    JOIN public.invoice_export_items ox ON (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)
      AND ox.provider = 'capway_aptic' AND ox.status = 'sent' AND ox.environment = tg.environment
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

CREATE FUNCTION public.gridex_capway_credit_deductions_v2(p_company uuid, p_invoice uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company IS NULL OR p_invoice IS NULL THEN
    RAISE EXCEPTION 'capway_credit_deduction_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN gridex_invoice_groups.capway_credit_deductions_v2(p_company, p_invoice);
END
$$;

CREATE FUNCTION public.gridex_reserve_direct_capway_invoice_v3(p_company uuid, p_item uuid, p_invoice uuid, p_run uuid,
    p_actor uuid, p_lease uuid, p_environment text, p_updated_at timestamp with time zone, p_review_hash text,
    p_external_reference text, p_provider_key text, p_request_hash text, p_wire_body text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  deductions jsonb;
  wire jsonb;
  debt jsonb;
  expected text[];
  actual text[];
  allocated text[];
  principal_sum numeric;
  vat_sum numeric;
  entry uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_wire_body IS NULL
    OR encode(sha256(convert_to(p_wire_body, 'UTF8')), 'hex') IS DISTINCT FROM p_request_hash THEN
    RAISE EXCEPTION 'capway_direct_invoice_wire_unverified' USING ERRCODE = '23514';
  END IF;

  -- Lås alla kreditnotor kunden har på avtalet i bolaget och räkna sedan fram listan mot låst läge.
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

  -- Skuldens totalsummor ska vara summan av alla rader, avdragen inräknade.
  SELECT sum((r->>'rowPrincipalAmount')::numeric), sum((r->>'vatAmount')::numeric)
  INTO principal_sum, vat_sum FROM jsonb_array_elements(debt->'debtRows') r;
  IF round(principal_sum, 2) IS DISTINCT FROM round((debt->>'originalPrincipal')::numeric, 2)
    OR round(vat_sum, 2) IS DISTINCT FROM round((debt->>'originalVat')::numeric, 2) THEN
    RAISE EXCEPTION 'capway_credit_deduction_wire_invalid' USING ERRCODE = '22023';
  END IF;

  entry := public.gridex_reserve_direct_capway_invoice_v1(p_company, p_item, p_invoice, p_run, p_actor, p_lease,
    p_environment, p_updated_at, p_review_hash, p_external_reference, p_provider_key, p_request_hash, p_wire_body);

  INSERT INTO gridex_invoice_groups.single_credit_allocations (company_id, credit_note_id, original_invoice_id, vat_rate,
    row_reference, target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat)
  SELECT p_company, (e->>'creditNoteId')::uuid, (e->>'originalInvoiceId')::uuid, (x->>'vatRate')::numeric,
    x->>'rowReference', p_invoice, p_item, entry, (x->>'amountExVat')::numeric, (x->>'vatAmount')::numeric,
    (x->>'amountExVat')::numeric + (x->>'vatAmount')::numeric
  FROM jsonb_array_elements(deductions) e, jsonb_array_elements(e->'rows') x
  ON CONFLICT (company_id, credit_note_id, vat_rate, target_invoice_id) WHERE released_at IS NULL DO NOTHING;

  -- Fakturans aktiva avräkningar ska vara exakt avdragen i wire-kroppen (ett nytt försök inräknat).
  SELECT coalesce(array_agg(a.row_reference || '|' || a.amount_ex_vat::text || '|' || a.vat_amount::text
      ORDER BY a.row_reference), '{}')
  INTO allocated
  FROM gridex_invoice_groups.single_credit_allocations a
  WHERE a.company_id = p_company AND a.target_invoice_id = p_invoice AND a.released_at IS NULL;
  SELECT coalesce(array_agg((x->>'rowReference') || '|' || (x->>'amountExVat') || '|' || (x->>'vatAmount')
      ORDER BY x->>'rowReference'), '{}')
  INTO expected
  FROM jsonb_array_elements(deductions) e, jsonb_array_elements(e->'rows') x;
  IF allocated IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'capway_credit_deduction_already_settled' USING ERRCODE = '40001';
  END IF;
  RETURN entry;
END
$$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.capway_credit_deductions_v2(uuid, uuid),
  gridex_invoice_groups.single_credit_allocations_within_note_v1()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_capway_credit_deductions_v2(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_capway_credit_deductions_v2(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_reserve_direct_capway_invoice_v3(uuid, uuid, uuid, uuid, uuid, uuid, text,
  timestamp with time zone, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_reserve_direct_capway_invoice_v3(uuid, uuid, uuid, uuid, uuid, uuid, text,
  timestamp with time zone, text, text, text, text, text) TO service_role;

-- Den gamla vägen (hela kreditnotor mot single_credit_settlements) stängs.
REVOKE EXECUTE ON FUNCTION public.gridex_capway_credit_deductions_v1(uuid, uuid) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.gridex_reserve_direct_capway_invoice_v2(uuid, uuid, uuid, uuid, uuid, uuid, text,
  timestamp with time zone, text, text, text, text, text) FROM service_role;

COMMIT;
