-- FK-02: en kreditnota på en Capway-faktura dras av på kundens nästa faktura
-- (ägarbeslut B1d 2026-12-19).
--
-- Capway driver in originalfakturan oförändrad. En utfärdad kreditnota
-- (gridex_invoice_groups.single_credit_notes) skickas därför inte som en egen
-- handling utan som negativa fakturarader på nästa Capway-faktura till samma
-- kund och samma avtal i samma bolag och miljö. En rad per kreditnota och
-- momssats, med kreditnotans nummer som radreferens.
--
-- Vilka kreditnotor som får dras räknas alltid fram här, aldrig i klienten:
--   * kreditnotan och originalet tillhör samma bolag som den nya fakturan;
--   * originalet har samma kund och samma avtal, är en annan faktura och
--     skickades till Capway (exportpost capway_aptic, status sent) i samma miljö;
--   * kreditnotan är inte redan avräknad mot en annan faktura;
--   * de äldsta kreditnotorna tas först, och bara så många hela kreditnotor att
--     det som återstår att betala är större än noll. Resten väntar på nästa faktura.
--
-- Reservationen (gridex_reserve_direct_capway_invoice_v2) räknar fram samma
-- lista igen i transaktionen, låser kreditnotorna, kräver att wire-kroppens
-- kreditrader och skuldens totalsummor stämmer exakt och avräknar sedan
-- kreditnotorna mot fakturan i samma transaktion som den kanoniska
-- reservationen (v1). Två samtidiga fakturor kan aldrig dra samma kreditnota:
-- avräkningen är unik per kreditnota och den andra reservationen rullas tillbaka.
-- Ett nytt försök för samma faktura får samma kreditnotor igen.
--
-- Bara direktvägen (fakturaservice utan köp) drar av kreditnotor. Köpvägen och
-- fakturafilen lämnar kreditnotorna orörda tills vidare.
BEGIN;

CREATE TABLE gridex_invoice_groups.single_credit_settlements (
  credit_note_id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  original_invoice_id uuid NOT NULL,
  target_invoice_id uuid NOT NULL,
  target_item_id uuid NOT NULL,
  dispatch_entry_id uuid NOT NULL,
  amount_ex_vat numeric(14,2) NOT NULL,
  vat_amount numeric(14,2) NOT NULL,
  amount_inc_vat numeric(14,2) NOT NULL CHECK (amount_inc_vat < 0 AND amount_inc_vat = amount_ex_vat + vat_amount),
  settled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT single_credit_settlements_note_fkey FOREIGN KEY (company_id, credit_note_id)
    REFERENCES gridex_invoice_groups.single_credit_notes(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT single_credit_settlements_target_fkey FOREIGN KEY (company_id, target_invoice_id)
    REFERENCES public.customer_invoices(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT single_credit_settlements_other_invoice CHECK (target_invoice_id <> original_invoice_id)
);
CREATE INDEX single_credit_settlements_target_idx
  ON gridex_invoice_groups.single_credit_settlements (company_id, target_invoice_id);
ALTER TABLE gridex_invoice_groups.single_credit_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.single_credit_settlements
  FROM PUBLIC, anon, authenticated, service_role;

-- Avdragen för en faktura: [{creditNoteId, creditNumber, originalInvoiceId, originalInvoiceNumber,
-- amountExVat, vatAmount, amountIncVat, rows: [{rowReference, vatRate, amountExVat, vatAmount}]}].
CREATE FUNCTION gridex_invoice_groups.capway_credit_deductions_v1(p_company uuid, p_invoice uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  WITH target AS (
    SELECT t.id, t.customer_id, coalesce(t.customer_contract_id, t.contract_id) AS contract_id,
      t.amount_inc_vat, ti.environment
    FROM public.customer_invoices t
    JOIN public.invoice_export_items ti ON (ti.company_id, ti.id) = (t.company_id, t.invoice_export_item_id)
    WHERE (t.company_id, t.id) = (p_company, p_invoice) AND t.customer_id IS NOT NULL
      AND coalesce(t.customer_contract_id, t.contract_id) IS NOT NULL AND ti.provider = 'capway_aptic'
  ), candidates AS (
    SELECT n.*, sum(-n.amount_inc_vat) OVER (ORDER BY n.issued_at, n.id) AS running, tg.amount_inc_vat AS payable
    FROM target tg
    JOIN public.customer_invoices o ON o.company_id = p_company AND o.id <> tg.id
      AND o.customer_id = tg.customer_id AND coalesce(o.customer_contract_id, o.contract_id) = tg.contract_id
    JOIN public.invoice_export_items ox ON (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)
      AND ox.provider = 'capway_aptic' AND ox.status = 'sent' AND ox.environment = tg.environment
    JOIN gridex_invoice_groups.single_credit_notes n ON (n.company_id, n.original_invoice_id) = (p_company, o.id)
    WHERE NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_settlements s
      WHERE s.credit_note_id = n.id AND s.target_invoice_id <> tg.id)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'creditNoteId', c.id, 'creditNumber', c.credit_number,
      'originalInvoiceId', c.original_invoice_id, 'originalInvoiceNumber', c.original_invoice_number,
      'amountExVat', c.amount_ex_vat::text, 'vatAmount', c.vat_amount::text, 'amountIncVat', c.amount_inc_vat::text,
      'rows', (SELECT jsonb_agg(jsonb_build_object('rowReference', c.credit_number || '-' || r.ordinal,
          'vatRate', r.vat_rate::text, 'amountExVat', r.ex::text, 'vatAmount', r.vat::text) ORDER BY r.ordinal)
        FROM (SELECT l.vat_rate, sum(l.amount_ex_vat) AS ex, sum(l.vat_amount) AS vat,
            row_number() OVER (ORDER BY l.vat_rate) AS ordinal
          FROM gridex_invoice_groups.single_credit_note_lines l
          WHERE (l.company_id, l.credit_note_id) = (p_company, c.id)
          GROUP BY l.vat_rate) r)
    ) ORDER BY c.issued_at, c.id), '[]'::jsonb)
  FROM candidates c
  WHERE c.payable IS NOT NULL AND c.running < c.payable
$$;

CREATE FUNCTION public.gridex_capway_credit_deductions_v1(p_company uuid, p_invoice uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company IS NULL OR p_invoice IS NULL THEN
    RAISE EXCEPTION 'capway_credit_deduction_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN gridex_invoice_groups.capway_credit_deductions_v1(p_company, p_invoice);
END
$$;

-- Normaliserad jämförelseform för en kreditrad: referens, belopp i hela ören och exkl. moms.
CREATE FUNCTION gridex_invoice_groups.capway_credit_row_key_v1(p_reference text, p_net jsonb, p_principal jsonb,
    p_vat jsonb, p_including_vat jsonb) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF jsonb_typeof(p_net) IS DISTINCT FROM 'number' OR jsonb_typeof(p_principal) IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_vat) IS DISTINCT FROM 'number' OR p_including_vat IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'capway_credit_deduction_wire_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN p_reference || '|' || round(p_net::text::numeric, 2)::text || '|'
    || round(p_principal::text::numeric, 2)::text || '|' || round(p_vat::text::numeric, 2)::text;
END
$$;

CREATE FUNCTION public.gridex_reserve_direct_capway_invoice_v2(p_company uuid, p_item uuid, p_invoice uuid, p_run uuid,
    p_actor uuid, p_lease uuid, p_environment text, p_updated_at timestamp with time zone, p_review_hash text,
    p_external_reference text, p_provider_key text, p_request_hash text, p_wire_body text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  deductions jsonb;
  note_ids uuid[];
  wire jsonb;
  debt jsonb;
  expected text[];
  actual text[];
  principal_sum numeric;
  vat_sum numeric;
  entry uuid;
  settled integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_wire_body IS NULL
    OR encode(sha256(convert_to(p_wire_body, 'UTF8')), 'hex') IS DISTINCT FROM p_request_hash THEN
    RAISE EXCEPTION 'capway_direct_invoice_wire_unverified' USING ERRCODE = '23514';
  END IF;

  -- Lås kandidaterna och räkna sedan fram listan på nytt mot låst läge.
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n
  WHERE n.company_id = p_company AND n.id IN (SELECT (e->>'creditNoteId')::uuid
    FROM jsonb_array_elements(gridex_invoice_groups.capway_credit_deductions_v1(p_company, p_invoice)) e)
  ORDER BY n.id FOR UPDATE;
  deductions := gridex_invoice_groups.capway_credit_deductions_v1(p_company, p_invoice);
  IF jsonb_array_length(deductions) = 0 THEN
    RAISE EXCEPTION 'capway_credit_deduction_changed' USING ERRCODE = '40001';
  END IF;
  SELECT array_agg((e->>'creditNoteId')::uuid) INTO note_ids FROM jsonb_array_elements(deductions) e;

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

  INSERT INTO gridex_invoice_groups.single_credit_settlements (credit_note_id, company_id, original_invoice_id,
    target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat)
  SELECT n.id, n.company_id, n.original_invoice_id, p_invoice, p_item, entry, n.amount_ex_vat, n.vat_amount, n.amount_inc_vat
  FROM gridex_invoice_groups.single_credit_notes n
  WHERE n.company_id = p_company AND n.id = ANY (note_ids)
  ON CONFLICT (credit_note_id) DO NOTHING;
  SELECT count(*) INTO settled FROM gridex_invoice_groups.single_credit_settlements s
  WHERE s.company_id = p_company AND s.credit_note_id = ANY (note_ids) AND s.target_invoice_id = p_invoice;
  IF settled <> cardinality(note_ids) THEN
    RAISE EXCEPTION 'capway_credit_deduction_already_settled' USING ERRCODE = '40001';
  END IF;
  RETURN entry;
END
$$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.capway_credit_deductions_v1(uuid, uuid),
  gridex_invoice_groups.capway_credit_row_key_v1(text, jsonb, jsonb, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_capway_credit_deductions_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_capway_credit_deductions_v1(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_reserve_direct_capway_invoice_v2(uuid, uuid, uuid, uuid, uuid, uuid, text,
  timestamp with time zone, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_reserve_direct_capway_invoice_v2(uuid, uuid, uuid, uuid, uuid, uuid, text,
  timestamp with time zone, text, text, text, text, text) TO service_role;

COMMIT;
