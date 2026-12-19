-- QB8-3: en kreditnota på en faktura med avdragna kreditnotor får aldrig
-- överstiga det kunden debiterades (ägarbeslut 2026-12-19, kreditering i
-- stället för makulering; ovanpå BILLNEG01.04 20261207900000 och QB6-4
-- 20261219332000).
--
-- En faktura där tidigare kreditnotor drogs av har amount_to_pay_inc_vat
-- (fakturans belopp minus avdraget). Krediteras hela fakturans belopp skulle
-- kunden få tillbaka avdraget en gång till: först som avdrag på den här
-- fakturan, sedan som en del av den nya kreditnotan som dras på nästa faktura.
-- Därför gäller:
--   * taket för den samlade krediten på en faktura är amount_to_pay_inc_vat när
--     den finns, annars fakturans belopp inkl. moms (som tidigare);
--   * en helkredit tar exakt det som återstår under taket. Rader tas i
--     ordning (radens sorteringsordning, rad-id) tills taket nås; den sista
--     raden krediteras delvis, delad på belopp exkl. moms och moms i radens
--     egen proportion på öret. Rader med negativt belopp tas först, så att
--     helkrediten alltid blir exakt taket;
--   * en rad- eller beloppskredit som skulle överstiga taket nekas med
--     single_invoice_credit_exceeds_amount_to_pay (23514); felets DETAIL är
--     det som högst kan krediteras ("300.00") så att meddelandet kan ange det;
--   * fakturan blir 'credited' när det som återstår under taket är 0,00;
--   * kvittots kvarvarande belopp räknas mot taket.
-- Totalvakten vid commit prövar samma tak, så även en skrivare som går förbi
-- utfärdaren kan inte överkreditera. En avräkning som sätter ett lägre belopp
-- att betala än det som redan krediterats på fakturan nekas också vid commit.
-- Fakturor utan avdrag påverkas inte.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Samlad kredit på fakturan ligger inom taket (belopp att betala när avdrag finns).
CREATE FUNCTION gridex_invoice_groups.single_credit_within_amount_to_pay_v1(p_company_id uuid, p_invoice_id uuid)
  RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE
  to_pay numeric;
  cumulative numeric;
BEGIN
  SELECT i.amount_to_pay_inc_vat INTO to_pay FROM public.customer_invoices i
  WHERE (i.company_id, i.id) = (p_company_id, p_invoice_id);
  IF to_pay IS NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(-sum(n.amount_inc_vat), 0) INTO cumulative
  FROM gridex_invoice_groups.single_credit_notes n
  WHERE (n.company_id, n.original_invoice_id) = (p_company_id, p_invoice_id);
  IF cumulative > to_pay THEN
    RAISE EXCEPTION 'single_invoice_credit_exceeds_amount_to_pay' USING ERRCODE = '23514';
  END IF;
END $$;

-- Totalvakten (20261207900000) med taket.
CREATE OR REPLACE FUNCTION gridex_invoice_groups.single_credit_total_guard_v1() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE
  note gridex_invoice_groups.single_credit_notes%ROWTYPE;
  original public.customer_invoices%ROWTYPE;
  sums record;
  cumulative numeric;
BEGIN
  SELECT * INTO note FROM gridex_invoice_groups.single_credit_notes n
  WHERE (n.company_id, n.id) = (NEW.company_id, NEW.id);
  SELECT * INTO original FROM public.customer_invoices i
  WHERE (i.company_id, i.id) = (note.company_id, note.original_invoice_id) FOR UPDATE;
  SELECT coalesce(sum(l.amount_ex_vat), 0) AS ex, coalesce(sum(l.vat_amount), 0) AS vat, count(*) AS n INTO sums
  FROM gridex_invoice_groups.single_credit_note_lines l WHERE (l.company_id, l.credit_note_id) = (note.company_id, note.id);
  SELECT coalesce(-sum(n.amount_inc_vat), 0) INTO cumulative
  FROM gridex_invoice_groups.single_credit_notes n
  WHERE (n.company_id, n.original_invoice_id) = (note.company_id, note.original_invoice_id);
  IF sums.n = 0 OR sums.ex <> note.amount_ex_vat OR sums.vat <> note.vat_amount
    OR original.amount_inc_vat IS NULL OR cumulative <= 0 OR cumulative > original.amount_inc_vat THEN
    RAISE EXCEPTION 'single_invoice_credit_exceeds_remaining' USING ERRCODE = '23514';
  END IF;
  PERFORM gridex_invoice_groups.single_credit_within_amount_to_pay_v1(note.company_id, note.original_invoice_id);
  RETURN NULL;
END $$;

-- En avräkning (QB6-5) får inte sänka beloppet att betala under det som redan krediterats på fakturan.
CREATE FUNCTION gridex_invoice_groups.single_credit_allocation_within_target_credit_v1() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
  PERFORM gridex_invoice_groups.single_credit_within_amount_to_pay_v1(NEW.company_id, NEW.target_invoice_id);
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER single_credit_allocations_within_target_credit
  AFTER INSERT ON gridex_invoice_groups.single_credit_allocations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.single_credit_allocation_within_target_credit_v1();

-- Kvittot (20261207900000): kvarvarande belopp räknas mot taket.
CREATE OR REPLACE FUNCTION gridex_invoice_groups.single_credit_receipt_v1(
  p_note gridex_invoice_groups.single_credit_notes, p_existing boolean
) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT jsonb_build_object(
    'creditNoteId', p_note.id, 'creditNumber', p_note.credit_number,
    'originalInvoiceId', p_note.original_invoice_id, 'originalInvoiceNumber', p_note.original_invoice_number,
    'mode', p_note.mode, 'currency', p_note.currency,
    'amountExVat', p_note.amount_ex_vat::text, 'vatAmount', p_note.vat_amount::text, 'amountIncVat', p_note.amount_inc_vat::text,
    'issuedBy', p_note.issued_by, 'issuedAt', p_note.issued_at, 'existing', p_existing,
    'originalStatus', (SELECT i.status FROM public.customer_invoices i
      WHERE (i.company_id, i.id) = (p_note.company_id, p_note.original_invoice_id)),
    'creditedAmountIncVat', (SELECT (-coalesce(sum(n.amount_inc_vat), 0))::text FROM gridex_invoice_groups.single_credit_notes n
      WHERE (n.company_id, n.original_invoice_id) = (p_note.company_id, p_note.original_invoice_id)),
    'remainingAmountIncVat', (SELECT round(coalesce(i.amount_to_pay_inc_vat, i.amount_inc_vat) + coalesce((SELECT sum(n.amount_inc_vat)
        FROM gridex_invoice_groups.single_credit_notes n
        WHERE (n.company_id, n.original_invoice_id) = (p_note.company_id, p_note.original_invoice_id)), 0), 2)::text
      FROM public.customer_invoices i
      WHERE (i.company_id, i.id) = (p_note.company_id, p_note.original_invoice_id)),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('originalLineId', l.original_line_id, 'vatRate', l.vat_rate::text,
        'amountExVat', l.amount_ex_vat::text, 'vatAmount', l.vat_amount::text, 'amountIncVat', l.amount_inc_vat::text)
        ORDER BY l.original_line_id)
      FROM gridex_invoice_groups.single_credit_note_lines l
      WHERE (l.company_id, l.credit_note_id) = (p_note.company_id, p_note.id)), '[]'::jsonb))
$$;

-- Utfärdaren (20261207900000) med taket. Allt annat är oförändrat.
CREATE OR REPLACE FUNCTION public.gridex_issue_single_invoice_credit_v1(
  p_company_id uuid, p_original_invoice_id uuid, p_actor_user_id uuid,
  p_idempotency_key text, p_reason text, p_lines jsonb
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  invoice public.customer_invoices%ROWTYPE;
  note gridex_invoice_groups.single_credit_notes%ROWTYPE;
  reason_value text := nullif(btrim(p_reason), '');
  requested jsonb;
  request_digest text;
  credit_mode text;
  item jsonb;
  line record;
  wanted numeric;
  portion_ex numeric;
  portion_vat numeric;
  lines_out jsonb := '[]'::jsonb;
  total_ex numeric := 0;
  total_vat numeric := 0;
  credited_total numeric;
  next_number bigint;
  fully_credited boolean;
  status_after text;
  remaining_after numeric;
  conflict_constraint text;
  capped boolean;
  credit_cap numeric;
  cap_left numeric;
  line_inc numeric;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR p_company_id IS NULL OR p_actor_user_id IS NULL
    OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_adjustment.full_credit_decide') IS NOT TRUE THEN
    RAISE EXCEPTION 'single_invoice_credit_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_original_invoice_id IS NULL OR reason_value IS NULL OR char_length(reason_value) > 1000
    OR coalesce(p_idempotency_key, '') !~ '^[A-Za-z0-9._:-]{8,200}$'
    OR (p_lines IS NOT NULL AND jsonb_typeof(p_lines) <> 'array') THEN
    RAISE EXCEPTION 'single_invoice_credit_input_invalid' USING ERRCODE = '22023';
  END IF;

  IF p_lines IS NULL OR jsonb_array_length(p_lines) = 0 THEN
    credit_mode := 'full';
    requested := '[]'::jsonb;
  ELSE
    IF jsonb_array_length(p_lines) > 500 THEN
      RAISE EXCEPTION 'single_invoice_credit_input_invalid' USING ERRCODE = '22023';
    END IF;
    credit_mode := 'lines';
    FOR item IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
      IF jsonb_typeof(item) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(item) k WHERE k NOT IN ('line_id','amount_ex_vat')) > 0
        OR coalesce(item->>'line_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        RAISE EXCEPTION 'single_invoice_credit_input_invalid' USING ERRCODE = '22023';
      END IF;
      wanted := NULL;
      IF item ? 'amount_ex_vat' AND jsonb_typeof(item->'amount_ex_vat') <> 'null' THEN
        IF jsonb_typeof(item->'amount_ex_vat') NOT IN ('string','number')
          OR (item->>'amount_ex_vat') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' THEN
          RAISE EXCEPTION 'single_invoice_credit_input_invalid' USING ERRCODE = '22023';
        END IF;
        wanted := (item->>'amount_ex_vat')::numeric;
        IF wanted <= 0 THEN
          RAISE EXCEPTION 'single_invoice_credit_input_invalid' USING ERRCODE = '22023';
        END IF;
        credit_mode := 'amount';
      END IF;
      requested := coalesce(requested, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'line_id', lower(item->>'line_id'), 'amount_ex_vat', CASE WHEN wanted IS NULL THEN NULL ELSE round(wanted, 2)::text END));
    END LOOP;
    IF (SELECT count(DISTINCT e->>'line_id') FROM jsonb_array_elements(requested) e) <> jsonb_array_length(requested) THEN
      RAISE EXCEPTION 'single_invoice_credit_input_invalid' USING ERRCODE = '22023';
    END IF;
    SELECT jsonb_agg(e ORDER BY e->>'line_id') INTO requested FROM jsonb_array_elements(requested) e;
  END IF;
  request_digest := encode(sha256(convert_to(jsonb_build_object(
    'company_id', p_company_id, 'original_invoice_id', p_original_invoice_id,
    'reason', reason_value, 'lines', requested)::text, 'UTF8')), 'hex');

  SELECT * INTO invoice FROM public.customer_invoices i
  WHERE (i.company_id, i.id) = (p_company_id, p_original_invoice_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'single_invoice_credit_original_missing' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO note FROM gridex_invoice_groups.single_credit_notes n
  WHERE (n.company_id, n.idempotency_key) = (p_company_id, p_idempotency_key);
  IF FOUND THEN
    IF note.request_sha256 IS DISTINCT FROM request_digest OR note.original_invoice_id IS DISTINCT FROM p_original_invoice_id THEN
      RAISE EXCEPTION 'single_invoice_credit_idempotency_conflict' USING ERRCODE = '23505';
    END IF;
    RETURN gridex_invoice_groups.single_credit_receipt_v1(note, true);
  END IF;

  PERFORM 1 FROM public.companies c WHERE c.id = p_company_id
    AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'single_invoice_credit_forbidden' USING ERRCODE = '42501';
  END IF;
  IF invoice.source_system IN ('invoice_group_v1','invoice_price_series_test_v1')
    OR invoice.status NOT IN ('issued','sent','paid','overdue')
    OR invoice.issued_at IS NULL OR invoice.currency IS DISTINCT FROM 'SEK'
    OR nullif(btrim(invoice.invoice_number), '') IS NULL OR coalesce(invoice.amount_inc_vat, 0) <= 0 THEN
    RAISE EXCEPTION 'single_invoice_credit_original_not_creditable' USING ERRCODE = '55000';
  END IF;
  PERFORM 1 FROM gridex_invoice_groups.single_credit_basis_v1(p_company_id, p_original_invoice_id);
  IF credit_mode <> 'full' AND EXISTS (
    SELECT FROM jsonb_array_elements(requested) e WHERE NOT EXISTS (
      SELECT FROM public.customer_invoice_lines l WHERE l.id = (e->>'line_id')::uuid
        AND (l.company_id, l.invoice_id) = (p_company_id, p_original_invoice_id))) THEN
    RAISE EXCEPTION 'single_invoice_credit_input_invalid' USING ERRCODE = '22023';
  END IF;

  -- QB8-3: taket är beloppet att betala när kreditnotor drogs av på fakturan.
  SELECT coalesce(-sum(n.amount_inc_vat), 0) INTO credited_total FROM gridex_invoice_groups.single_credit_notes n
  WHERE (n.company_id, n.original_invoice_id) = (p_company_id, p_original_invoice_id);
  capped := invoice.amount_to_pay_inc_vat IS NOT NULL;
  credit_cap := coalesce(invoice.amount_to_pay_inc_vat, invoice.amount_inc_vat);
  cap_left := credit_cap - credited_total;
  IF capped AND cap_left <= 0 THEN
    RAISE EXCEPTION 'single_invoice_credit_exceeds_amount_to_pay' USING ERRCODE = '23514', DETAIL = '0.00';
  END IF;

  FOR line IN
    SELECT b.basis_line_id AS id, b.basis_ex AS orig_ex, b.basis_vat AS orig_vat, b.basis_vat_rate AS vat_rate,
      b.basis_ex + coalesce(c.ex, 0) AS rem_ex, b.basis_vat + coalesce(c.vat, 0) AS rem_vat,
      CASE WHEN credit_mode = 'full' THEN NULL ELSE (SELECT e->>'amount_ex_vat' FROM jsonb_array_elements(requested) e WHERE e->>'line_id' = b.basis_line_id::text) END AS amount_text
    FROM gridex_invoice_groups.single_credit_basis_v1(p_company_id, p_original_invoice_id) b
    LEFT JOIN LATERAL (SELECT sum(x.amount_ex_vat) AS ex, sum(x.vat_amount) AS vat
      FROM gridex_invoice_groups.single_credit_note_lines x WHERE x.original_line_id = b.basis_line_id) c ON true
    WHERE credit_mode = 'full' OR EXISTS (SELECT FROM jsonb_array_elements(requested) e WHERE e->>'line_id' = b.basis_line_id::text)
    -- Utan tak är ordningen densamma som tidigare.
    ORDER BY CASE WHEN capped AND credit_mode = 'full' AND b.basis_ex + coalesce(c.ex, 0) + b.basis_vat + coalesce(c.vat, 0) < 0
      THEN 0 ELSE 1 END, b.basis_sort_order, b.basis_line_id
  LOOP
    IF line.amount_text IS NULL THEN
      portion_ex := line.rem_ex;
      portion_vat := line.rem_vat;
      IF capped AND credit_mode = 'full' THEN
        line_inc := line.rem_ex + line.rem_vat;
        IF line_inc > 0 AND cap_left <= 0 THEN
          CONTINUE;
        ELSIF line_inc > cap_left THEN
          -- Sista raden under taket: delas i radens egen proportion, på öret.
          portion_ex := round(cap_left * line.rem_ex / line_inc, 2);
          portion_vat := cap_left - portion_ex;
          IF abs(portion_vat) > abs(line.rem_vat) THEN
            portion_vat := line.rem_vat;
            portion_ex := cap_left - portion_vat;
          END IF;
        END IF;
        cap_left := cap_left - (portion_ex + portion_vat);
      END IF;
    ELSE
      portion_ex := sign(line.orig_ex) * line.amount_text::numeric;
      IF abs(portion_ex) > abs(line.rem_ex) THEN
        RAISE EXCEPTION 'single_invoice_credit_exceeds_remaining' USING ERRCODE = '23514';
      END IF;
      IF portion_ex = line.rem_ex THEN
        portion_vat := line.rem_vat;
      ELSE
        portion_vat := round(portion_ex * line.vat_rate, 2);
        IF abs(portion_vat) > abs(line.rem_vat) THEN portion_vat := line.rem_vat; END IF;
      END IF;
    END IF;
    IF portion_ex = 0 THEN
      IF credit_mode = 'full' THEN CONTINUE; END IF;
      RAISE EXCEPTION 'single_invoice_credit_exceeds_remaining' USING ERRCODE = '23514';
    END IF;
    total_ex := total_ex - portion_ex;
    total_vat := total_vat - portion_vat;
    lines_out := lines_out || jsonb_build_array(jsonb_build_object(
      'original_line_id', line.id, 'vat_rate', line.vat_rate,
      'amount_ex_vat', -portion_ex, 'vat_amount', -portion_vat));
  END LOOP;

  IF jsonb_array_length(lines_out) = 0 OR total_ex + total_vat >= 0
    OR credited_total - (total_ex + total_vat) > invoice.amount_inc_vat THEN
    RAISE EXCEPTION 'single_invoice_credit_exceeds_remaining' USING ERRCODE = '23514';
  END IF;
  IF capped AND credited_total - (total_ex + total_vat) > credit_cap THEN
    RAISE EXCEPTION 'single_invoice_credit_exceeds_amount_to_pay' USING ERRCODE = '23514',
      DETAIL = round(credit_cap - credited_total, 2)::numeric(14,2)::text;
  END IF;

  INSERT INTO gridex_invoice_groups.single_credit_series AS s (company_id, last_value) VALUES (p_company_id, 1)
  ON CONFLICT (company_id) DO UPDATE SET last_value = s.last_value + 1
  RETURNING s.last_value INTO next_number;

  BEGIN
    INSERT INTO gridex_invoice_groups.single_credit_notes (company_id, original_invoice_id, original_invoice_number,
      credit_number, mode, idempotency_key, request_sha256, reason, currency, amount_ex_vat, vat_amount, amount_inc_vat, issued_by)
    VALUES (p_company_id, p_original_invoice_id, invoice.invoice_number, 'KR-' || lpad(next_number::text, greatest(6, length(next_number::text)), '0'),
      credit_mode, p_idempotency_key, request_digest, reason_value, 'SEK', total_ex, total_vat, total_ex + total_vat, p_actor_user_id)
    RETURNING * INTO note;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS conflict_constraint = CONSTRAINT_NAME;
    IF conflict_constraint = 'single_credit_notes_idempotency_key' THEN
      RAISE EXCEPTION 'single_invoice_credit_idempotency_conflict' USING ERRCODE = '23505';
    END IF;
    RAISE;
  END;

  INSERT INTO gridex_invoice_groups.single_credit_note_lines (company_id, credit_note_id, original_invoice_id,
    original_line_id, vat_rate, amount_ex_vat, vat_amount, amount_inc_vat)
  SELECT p_company_id, note.id, p_original_invoice_id, (e->>'original_line_id')::uuid, (e->>'vat_rate')::numeric,
    (e->>'amount_ex_vat')::numeric, (e->>'vat_amount')::numeric, (e->>'amount_ex_vat')::numeric + (e->>'vat_amount')::numeric
  FROM jsonb_array_elements(lines_out) e;

  -- Kvarvarande under taket. Blir det 0,00 är fakturan helt krediterad.
  remaining_after := round(credit_cap - credited_total + note.amount_inc_vat, 2);
  fully_credited := remaining_after = 0;
  status_after := invoice.status;
  IF fully_credited THEN
    UPDATE public.customer_invoices i
    SET status = 'credited', updated_at = note.issued_at, updated_by = p_actor_user_id
    WHERE (i.company_id, i.id) = (p_company_id, p_original_invoice_id) AND i.status = invoice.status
    RETURNING i.status INTO status_after;
    IF status_after IS DISTINCT FROM 'credited' THEN
      RAISE EXCEPTION 'single_invoice_credit_original_not_creditable' USING ERRCODE = '55000';
    END IF;
  END IF;

  INSERT INTO gridex_invoice_groups.single_credit_events (company_id, credit_note_id, original_invoice_id, action,
    actor_user_id, idempotency_key, request_sha256, details)
  VALUES (p_company_id, note.id, p_original_invoice_id, 'single_invoice_credit_issued', p_actor_user_id,
    p_idempotency_key, request_digest, jsonb_build_object('creditNumber', note.credit_number, 'mode', credit_mode,
      'originalInvoiceNumber', invoice.invoice_number, 'amountExVat', note.amount_ex_vat, 'vatAmount', note.vat_amount,
      'amountIncVat', note.amount_inc_vat, 'reason', reason_value, 'lines', lines_out,
      'originalStatusBefore', invoice.status, 'originalStatusAfter', status_after,
      'remainingAmountIncVat', remaining_after::text,
      'amountToPayIncVat', invoice.amount_to_pay_inc_vat::text));

  RETURN gridex_invoice_groups.single_credit_receipt_v1(note, false);
END $$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.single_credit_within_amount_to_pay_v1(uuid, uuid),
  gridex_invoice_groups.single_credit_allocation_within_target_credit_v1(),
  gridex_invoice_groups.single_credit_total_guard_v1(),
  gridex_invoice_groups.single_credit_receipt_v1(gridex_invoice_groups.single_credit_notes, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_issue_single_invoice_credit_v1(uuid, uuid, uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_issue_single_invoice_credit_v1(uuid, uuid, uuid, text, text, jsonb) TO service_role;

COMMIT;
