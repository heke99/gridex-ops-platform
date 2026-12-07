-- BILLNEG01.04: kredit av enskild faktura (ägarbeslut 2026-12-05).
--
-- En utfärdad enskild faktura (inte samlingsfaktura) kan krediteras helt eller
-- delvis, per rad eller med belopp per rad. Varje kreditnota är en egen,
-- oföränderlig verifikation med eget löpnummer i bolagets kreditserie och en
-- länk till originalfakturan i samma bolag. Originalfakturans belopp och rader
-- ändras inte (BFL: bokföringsunderlaget bevaras). Kvarvarande krediterbart
-- belopp räknas fram ur tidigare kreditrader.
--
-- Ett enda belopp styr både tak och status: fakturans kvarvarande krediterbara
-- belopp = originalets amount_inc_vat minus samlad kredit inkl. moms. Krediten
-- får aldrig överstiga originalets belopp, och när kvarvarande belopp blir 0,00
-- (även över flera delkrediter) sätts originalets status till 'credited' i samma
-- transaktion. Radtaken räknas mot ett krediteringsunderlag i hela ören per rad
-- (single_credit_basis_v1) vars summa är exakt originalets belopp inkl. moms, så
-- en helkredit tar alltid exakt det som återstår: rader med fler än två
-- decimaler avrundas och kvarstående öresskillnad läggs öre för öre på raderna.
-- En faktura som inte kan återges i hela ören nekas redan i krediterbarhetskontrollen.
-- Endast status, updated_at och updated_by ändras, genom fakturatabellens
-- vanliga skrivväg: alla befintliga skydds- och följdtriggers (partnerhändelse,
-- underlagsprojektion, finans-/arkivvakter) körs oförändrade. En delkredit
-- lämnar statusen orörd; kvittot redovisar krediterat och kvarvarande belopp.
-- Testprisseriens fakturor får bara ändras via seriens eget flöde och
-- krediteras därför inte här, liksom samlingsfakturor.
--
-- Samtidighet: utfärdaren låser originalfakturan (FOR UPDATE) innan den räknar
-- kvarvarande belopp. Tabellvakterna låser dessutom originalraden och prövar
-- rad- och totaltaket igen vid commit, så även en skrivare som går förbi
-- funktionen kan inte överkreditera. Idempotensnyckeln är unik per bolag.
--
-- Revisionsloggen är en egen append-only-tabell (single_credit_events) så att
-- AUDIT19-skrivarkontraktet för public.audit_logs inte ändras.
--
-- Nordfins exportformat ändras inte och påstås inte vara kompatibelt.
BEGIN;

CREATE TABLE gridex_invoice_groups.single_credit_series (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id),
  last_value bigint NOT NULL CHECK (last_value > 0)
);

CREATE TABLE gridex_invoice_groups.single_credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  original_invoice_id uuid NOT NULL,
  original_invoice_number text NOT NULL CHECK (btrim(original_invoice_number) <> ''),
  credit_number text NOT NULL CHECK (credit_number ~ '^KR-[0-9]{6,}$'),
  mode text NOT NULL CHECK (mode IN ('full','lines','amount')),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,200}$'),
  request_sha256 text NOT NULL CHECK (request_sha256 ~ '^[a-f0-9]{64}$'),
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 1000),
  currency text NOT NULL CHECK (currency = 'SEK'),
  amount_ex_vat numeric(14,2) NOT NULL,
  vat_amount numeric(14,2) NOT NULL,
  amount_inc_vat numeric(14,2) NOT NULL CHECK (amount_inc_vat < 0 AND amount_inc_vat = amount_ex_vat + vat_amount),
  issued_by uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT single_credit_notes_original_fkey FOREIGN KEY (company_id, original_invoice_id)
    REFERENCES public.customer_invoices(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT single_credit_notes_company_id_key UNIQUE (company_id, id),
  CONSTRAINT single_credit_notes_idempotency_key UNIQUE (company_id, idempotency_key),
  CONSTRAINT single_credit_notes_number_key UNIQUE (company_id, credit_number)
);
CREATE INDEX single_credit_notes_original_idx
  ON gridex_invoice_groups.single_credit_notes (company_id, original_invoice_id);

CREATE TABLE gridex_invoice_groups.single_credit_note_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  credit_note_id uuid NOT NULL,
  original_invoice_id uuid NOT NULL,
  original_line_id uuid NOT NULL REFERENCES public.customer_invoice_lines(id) ON DELETE RESTRICT,
  vat_rate numeric NOT NULL CHECK (vat_rate >= 0 AND vat_rate <= 1),
  amount_ex_vat numeric(14,2) NOT NULL CHECK (amount_ex_vat <> 0),
  vat_amount numeric(14,2) NOT NULL,
  amount_inc_vat numeric(14,2) NOT NULL CHECK (amount_inc_vat = amount_ex_vat + vat_amount),
  CONSTRAINT single_credit_note_lines_note_fkey FOREIGN KEY (company_id, credit_note_id)
    REFERENCES gridex_invoice_groups.single_credit_notes(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT single_credit_note_lines_original_fkey FOREIGN KEY (company_id, original_invoice_id)
    REFERENCES public.customer_invoices(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT single_credit_note_lines_once_per_note UNIQUE (credit_note_id, original_line_id)
);
CREATE INDEX single_credit_note_lines_original_line_idx
  ON gridex_invoice_groups.single_credit_note_lines (original_line_id);
CREATE INDEX single_credit_note_lines_note_idx
  ON gridex_invoice_groups.single_credit_note_lines (company_id, credit_note_id);
CREATE INDEX single_credit_note_lines_invoice_idx
  ON gridex_invoice_groups.single_credit_note_lines (company_id, original_invoice_id);

CREATE TABLE gridex_invoice_groups.single_credit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  credit_note_id uuid NOT NULL,
  original_invoice_id uuid NOT NULL,
  action text NOT NULL CHECK (action = 'single_invoice_credit_issued'),
  actor_user_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  request_sha256 text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT single_credit_events_note_fkey FOREIGN KEY (company_id, credit_note_id)
    REFERENCES gridex_invoice_groups.single_credit_notes(company_id, id) ON DELETE RESTRICT
);
CREATE INDEX single_credit_events_note_idx
  ON gridex_invoice_groups.single_credit_events (company_id, credit_note_id);

ALTER TABLE gridex_invoice_groups.single_credit_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_invoice_groups.single_credit_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_invoice_groups.single_credit_note_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_invoice_groups.single_credit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.single_credit_series, gridex_invoice_groups.single_credit_notes,
  gridex_invoice_groups.single_credit_note_lines, gridex_invoice_groups.single_credit_events
  FROM PUBLIC, anon, authenticated, service_role;

-- Verifikationer och revisionsrader är oföränderliga (BFL). Serien får bara räknas upp.
CREATE FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
  RAISE EXCEPTION 'single_invoice_credit_immutable' USING ERRCODE = '55000';
END $$;

CREATE FUNCTION gridex_invoice_groups.single_credit_series_forward_v1() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.last_value <> OLD.last_value + 1 THEN
    RAISE EXCEPTION 'single_invoice_credit_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER single_credit_notes_immutable BEFORE UPDATE OR DELETE ON gridex_invoice_groups.single_credit_notes
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1();
CREATE TRIGGER single_credit_notes_no_truncate BEFORE TRUNCATE ON gridex_invoice_groups.single_credit_notes
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1();
CREATE TRIGGER single_credit_note_lines_immutable BEFORE UPDATE OR DELETE ON gridex_invoice_groups.single_credit_note_lines
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1();
CREATE TRIGGER single_credit_note_lines_no_truncate BEFORE TRUNCATE ON gridex_invoice_groups.single_credit_note_lines
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1();
CREATE TRIGGER single_credit_events_immutable BEFORE UPDATE OR DELETE ON gridex_invoice_groups.single_credit_events
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1();
CREATE TRIGGER single_credit_events_no_truncate BEFORE TRUNCATE ON gridex_invoice_groups.single_credit_events
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1();
CREATE TRIGGER single_credit_series_forward BEFORE UPDATE OR DELETE ON gridex_invoice_groups.single_credit_series
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.single_credit_series_forward_v1();
CREATE TRIGGER single_credit_series_no_truncate BEFORE TRUNCATE ON gridex_invoice_groups.single_credit_series
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1();

-- Krediteringsunderlag per rad i hela ören. Radens belopp exkl. moms och moms
-- avrundas till öre; skillnaden mot fakturans belopp inkl. moms (avrundning på
-- fakturanivå, öresavvikelse mellan rad och ex+moms) fördelas med ett öre per rad
-- på momsen (rader utan moms: beloppet exkl. moms), största moms först och
-- därefter rad-id, aldrig sort_order. Summan av
-- underlaget är därmed exakt fakturans belopp inkl. moms. Fakturor som inte kan
-- återges så nekas som ej krediterbara.
CREATE FUNCTION gridex_invoice_groups.single_credit_basis_v1(p_company_id uuid, p_invoice_id uuid)
  RETURNS TABLE (basis_line_id uuid, basis_sort_order integer, basis_vat_rate numeric, basis_ex numeric, basis_vat numeric)
  LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE
  total numeric;
  raw_sum numeric;
  rounded_sum numeric;
  line_count integer;
  eligible integer;
  diff numeric;
  steps integer;
  item record;
BEGIN
  SELECT i.amount_inc_vat INTO total FROM public.customer_invoices i
  WHERE (i.company_id, i.id) = (p_company_id, p_invoice_id);
  SELECT sum(l.amount_inc_vat), sum(round(l.amount_ex_vat, 2) + round(l.vat_amount, 2)), count(*),
    count(*) FILTER (WHERE round(l.amount_ex_vat, 2) <> 0 OR round(l.vat_amount, 2) <> 0)
  INTO raw_sum, rounded_sum, line_count, eligible
  FROM public.customer_invoice_lines l WHERE (l.company_id, l.invoice_id) = (p_company_id, p_invoice_id);
  IF total IS NULL OR total <= 0 OR total <> round(total, 2) OR line_count = 0 OR raw_sum IS NULL
    OR abs(raw_sum - total) > 0.01 OR EXISTS (
      SELECT FROM public.customer_invoice_lines l WHERE (l.company_id, l.invoice_id) = (p_company_id, p_invoice_id)
        AND (l.amount_ex_vat IS NULL OR l.vat_amount IS NULL OR l.vat_rate IS NULL OR l.amount_inc_vat IS NULL)) THEN
    RAISE EXCEPTION 'single_invoice_credit_original_not_creditable' USING ERRCODE = '55000';
  END IF;
  diff := total - rounded_sum;
  steps := (abs(diff) * 100)::integer;
  IF steps > eligible THEN
    RAISE EXCEPTION 'single_invoice_credit_original_not_creditable' USING ERRCODE = '55000';
  END IF;
  FOR item IN
    WITH base AS (
      SELECT l.id, l.sort_order, l.vat_rate, round(l.amount_ex_vat, 2) AS ex, round(l.vat_amount, 2) AS vat
      FROM public.customer_invoice_lines l WHERE (l.company_id, l.invoice_id) = (p_company_id, p_invoice_id)
    ), ranked AS (
      -- Bara stabila nycklar: sort_order kan ändras på en utfärdad faktura och får inte flytta öret.
      SELECT b.*, row_number() OVER (ORDER BY (b.vat <> 0) DESC, abs(b.vat) DESC, abs(b.ex) DESC, b.id) AS rn
      FROM base b WHERE b.ex <> 0 OR b.vat <> 0
    )
    SELECT b.id, b.sort_order, b.vat_rate,
      b.ex + CASE WHEN r.rn <= steps AND b.vat = 0 THEN sign(diff) * 0.01 ELSE 0 END AS ex,
      b.vat + CASE WHEN r.rn <= steps AND b.vat <> 0 THEN sign(diff) * 0.01 ELSE 0 END AS vat
    FROM base b LEFT JOIN ranked r ON r.id = b.id
    ORDER BY b.sort_order, b.id
  LOOP
    -- Momsen kan bara krediteras tillsammans med radens belopp och har samma tecken.
    IF (item.ex = 0 AND item.vat <> 0) OR (item.vat <> 0 AND sign(item.vat) <> sign(item.ex)) THEN
      RAISE EXCEPTION 'single_invoice_credit_original_not_creditable' USING ERRCODE = '55000';
    END IF;
    basis_line_id := item.id;
    basis_sort_order := item.sort_order;
    basis_vat_rate := item.vat_rate;
    basis_ex := item.ex;
    basis_vat := item.vat;
    RETURN NEXT;
  END LOOP;
END $$;

-- Radvakt: kreditraden hör till originalfakturans rad i samma bolag, har motsatt
-- tecken mot radens krediteringsunderlag och den samlade krediten för raden
-- överstiger aldrig underlaget.
CREATE FUNCTION gridex_invoice_groups.single_credit_line_guard_v1() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE
  original public.customer_invoice_lines%ROWTYPE;
  basis record;
  credited_ex numeric;
  credited_vat numeric;
BEGIN
  SELECT * INTO original FROM public.customer_invoice_lines l WHERE l.id = NEW.original_line_id FOR UPDATE;
  IF NOT FOUND OR original.company_id IS DISTINCT FROM NEW.company_id
    OR original.invoice_id IS DISTINCT FROM NEW.original_invoice_id THEN
    RAISE EXCEPTION 'single_invoice_credit_line_invalid' USING ERRCODE = '23514';
  END IF;
  SELECT b.basis_ex AS ex, b.basis_vat AS vat INTO basis
  FROM gridex_invoice_groups.single_credit_basis_v1(NEW.company_id, NEW.original_invoice_id) b
  WHERE b.basis_line_id = NEW.original_line_id;
  IF basis.ex IS NULL OR basis.ex = 0
    OR sign(NEW.amount_ex_vat) <> -sign(basis.ex)
    OR (NEW.vat_amount <> 0 AND sign(NEW.vat_amount) <> -sign(basis.vat)) THEN
    RAISE EXCEPTION 'single_invoice_credit_line_invalid' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n
  WHERE (n.company_id, n.id, n.original_invoice_id) = (NEW.company_id, NEW.credit_note_id, NEW.original_invoice_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'single_invoice_credit_line_invalid' USING ERRCODE = '23514';
  END IF;
  SELECT coalesce(sum(c.amount_ex_vat), 0), coalesce(sum(c.vat_amount), 0) INTO credited_ex, credited_vat
  FROM gridex_invoice_groups.single_credit_note_lines c WHERE c.original_line_id = NEW.original_line_id;
  IF abs(credited_ex + NEW.amount_ex_vat) > abs(basis.ex)
    OR abs(credited_vat + NEW.vat_amount) > abs(basis.vat) THEN
    RAISE EXCEPTION 'single_invoice_credit_exceeds_remaining' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER single_credit_note_lines_guard BEFORE INSERT ON gridex_invoice_groups.single_credit_note_lines
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.single_credit_line_guard_v1();

-- Totalvakt vid commit: notans belopp är summan av dess rader och den samlade
-- krediten för originalfakturan ligger i (0, originalets belopp inkl. moms].
CREATE FUNCTION gridex_invoice_groups.single_credit_total_guard_v1() RETURNS trigger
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
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER single_credit_notes_total_guard AFTER INSERT ON gridex_invoice_groups.single_credit_notes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.single_credit_total_guard_v1();

REVOKE ALL ON FUNCTION gridex_invoice_groups.deny_single_credit_mutation_v1(),
  gridex_invoice_groups.single_credit_series_forward_v1(),
  gridex_invoice_groups.single_credit_line_guard_v1(),
  gridex_invoice_groups.single_credit_total_guard_v1(),
  gridex_invoice_groups.single_credit_basis_v1(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Utfärdaren. p_lines NULL eller [] ger helkredit av allt som återstår.
-- Annars [{"line_id": uuid, "amount_ex_vat": "12.50"?}]: utan belopp krediteras
-- radens återstod, med belopp (positivt, högst två decimaler) krediteras det
-- beloppet exklusive moms. Momsen räknas med radens momssats och avrundas till
-- öre; när radens återstod krediteras används exakt återstående moms.
CREATE FUNCTION public.gridex_issue_single_invoice_credit_v1(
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

  -- Normalisera begäran: radordning och belopp i kanonisk form.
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

  -- Lås originalet: alla krediter av samma faktura serialiseras här.
  SELECT * INTO invoice FROM public.customer_invoices i
  WHERE (i.company_id, i.id) = (p_company_id, p_original_invoice_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'single_invoice_credit_original_missing' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotens: samma nyckel och samma begäran ger samma verifikation.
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
  -- Krediterbarhet: underlaget i hela ören måste kunna byggas (kastar annars 55000).
  PERFORM 1 FROM gridex_invoice_groups.single_credit_basis_v1(p_company_id, p_original_invoice_id);
  IF credit_mode <> 'full' AND EXISTS (
    SELECT FROM jsonb_array_elements(requested) e WHERE NOT EXISTS (
      SELECT FROM public.customer_invoice_lines l WHERE l.id = (e->>'line_id')::uuid
        AND (l.company_id, l.invoice_id) = (p_company_id, p_original_invoice_id))) THEN
    RAISE EXCEPTION 'single_invoice_credit_input_invalid' USING ERRCODE = '22023';
  END IF;

  FOR line IN
    SELECT b.basis_line_id AS id, b.basis_ex AS orig_ex, b.basis_vat AS orig_vat, b.basis_vat_rate AS vat_rate,
      b.basis_ex + coalesce(c.ex, 0) AS rem_ex, b.basis_vat + coalesce(c.vat, 0) AS rem_vat,
      CASE WHEN credit_mode = 'full' THEN NULL ELSE (SELECT e->>'amount_ex_vat' FROM jsonb_array_elements(requested) e WHERE e->>'line_id' = b.basis_line_id::text) END AS amount_text
    FROM gridex_invoice_groups.single_credit_basis_v1(p_company_id, p_original_invoice_id) b
    LEFT JOIN LATERAL (SELECT sum(x.amount_ex_vat) AS ex, sum(x.vat_amount) AS vat
      FROM gridex_invoice_groups.single_credit_note_lines x WHERE x.original_line_id = b.basis_line_id) c ON true
    WHERE credit_mode = 'full' OR EXISTS (SELECT FROM jsonb_array_elements(requested) e WHERE e->>'line_id' = b.basis_line_id::text)
    ORDER BY b.basis_sort_order, b.basis_line_id
  LOOP
    IF line.amount_text IS NULL THEN
      portion_ex := line.rem_ex;
      portion_vat := line.rem_vat;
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

  SELECT coalesce(-sum(n.amount_inc_vat), 0) INTO credited_total FROM gridex_invoice_groups.single_credit_notes n
  WHERE (n.company_id, n.original_invoice_id) = (p_company_id, p_original_invoice_id);
  IF jsonb_array_length(lines_out) = 0 OR total_ex + total_vat >= 0
    OR credited_total - (total_ex + total_vat) > invoice.amount_inc_vat THEN
    RAISE EXCEPTION 'single_invoice_credit_exceeds_remaining' USING ERRCODE = '23514';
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
    -- Samma nyckel samtidigt mot en annan faktura (annat radlås) blir en idempotenskonflikt.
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

  -- Samma storhet som taket ovan: kvarvarande = originalets belopp inkl. moms minus
  -- samlad kredit. Blir det 0,00 är fakturan helt krediterad och originalet blir
  -- 'credited' i samma transaktion. Bara status och ändringsspår skrivs; belopp
  -- och rader är orörda. Uppdateringen går genom tabellens triggers.
  remaining_after := round(invoice.amount_inc_vat - credited_total + note.amount_inc_vat, 2);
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
      'remainingAmountIncVat', remaining_after::text));

  RETURN gridex_invoice_groups.single_credit_receipt_v1(note, false);
END $$;

CREATE FUNCTION gridex_invoice_groups.single_credit_receipt_v1(
  p_note gridex_invoice_groups.single_credit_notes, p_existing boolean
) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT jsonb_build_object(
    'creditNoteId', p_note.id, 'creditNumber', p_note.credit_number,
    'originalInvoiceId', p_note.original_invoice_id, 'originalInvoiceNumber', p_note.original_invoice_number,
    'mode', p_note.mode, 'currency', p_note.currency,
    'amountExVat', p_note.amount_ex_vat::text, 'vatAmount', p_note.vat_amount::text, 'amountIncVat', p_note.amount_inc_vat::text,
    'issuedBy', p_note.issued_by, 'issuedAt', p_note.issued_at, 'existing', p_existing,
    -- Aktuellt läge för originalet: status, samlat krediterat och kvarvarande krediterbart belopp.
    'originalStatus', (SELECT i.status FROM public.customer_invoices i
      WHERE (i.company_id, i.id) = (p_note.company_id, p_note.original_invoice_id)),
    'creditedAmountIncVat', (SELECT (-coalesce(sum(n.amount_inc_vat), 0))::text FROM gridex_invoice_groups.single_credit_notes n
      WHERE (n.company_id, n.original_invoice_id) = (p_note.company_id, p_note.original_invoice_id)),
    'remainingAmountIncVat', (SELECT round(i.amount_inc_vat + coalesce((SELECT sum(n.amount_inc_vat)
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

REVOKE ALL ON FUNCTION gridex_invoice_groups.single_credit_receipt_v1(gridex_invoice_groups.single_credit_notes, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_issue_single_invoice_credit_v1(uuid, uuid, uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_issue_single_invoice_credit_v1(uuid, uuid, uuid, text, text, jsonb) TO service_role;

COMMIT;
