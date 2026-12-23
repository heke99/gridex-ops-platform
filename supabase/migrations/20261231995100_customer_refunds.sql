-- Återbetalning till kunden: ett beslut per belopp, en uppgift för personalen, aldrig både avdrag och utbetalning.
--
-- Används när en kredit inte kan dras av på en kommande faktura, vid godkänd ånger och för en ersättningsrad som inte
-- ryms på kundens sista faktura. Beloppet betalas ut utanför Gridex; personalen registrerar här att det är gjort.
--   * public.customer_refunds: en levande rad per bolag, källtyp och källa. open = ska betalas, paid = betald,
--     cancelled = avbruten (krediten kan dras av på en faktura igen).
--   * request_customer_refund_v1 skapar raden och uppgiften (task_type customer_refund). Samma anrop igen ger samma rad.
--   * Så länge raden är öppen eller betald dras kreditnotorna den gäller aldrig av på en faktura. Det prövas i urvalet
--     (20261231995200) och av en spärr på avräkningstabellen. Båda låser kreditnotan först.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE TABLE public.customer_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  contract_id uuid REFERENCES public.customer_contracts(id) ON DELETE SET NULL,
  source_type text NOT NULL CHECK (source_type IN ('credit_note', 'manual_invoice_line', 'withdrawal')),
  -- Kreditnotan, den manuella raden, avtalet eller fakturan. Ingen främmande nyckel: källorna ligger i olika tabeller.
  source_id uuid NOT NULL,
  amount_inc_vat numeric(14,2) NOT NULL CHECK (amount_inc_vat > 0),
  currency text NOT NULL DEFAULT 'SEK' CHECK (currency = 'SEK'),
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 1000),
  due_on date,
  invoice_ids uuid[] NOT NULL DEFAULT '{}',
  credit_note_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  task_id uuid REFERENCES public.customer_operation_tasks(id) ON DELETE SET NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid,
  decided_by_label text,
  decided_at timestamptz,
  decision_note text CHECK (char_length(decision_note) <= 1000),
  CONSTRAINT customer_refunds_customer_fkey FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id) ON DELETE CASCADE,
  CONSTRAINT customer_refunds_decided CHECK ((status = 'open') = (decided_at IS NULL) AND (decided_by IS NULL) = (decided_at IS NULL)
    AND (status = 'open' OR btrim(decision_note) <> ''))
);
-- En kreditnota kan få en ny återbetalning när ett tidigare avdrag frigjorts efter utbetalningen; övriga källor bara en gång.
CREATE UNIQUE INDEX customer_refunds_open_source_uidx ON public.customer_refunds (company_id, source_type, source_id) WHERE status = 'open';
CREATE UNIQUE INDEX customer_refunds_source_uidx ON public.customer_refunds (company_id, source_type, source_id) WHERE status <> 'cancelled' AND source_type <> 'credit_note';
CREATE INDEX customer_refunds_customer_idx ON public.customer_refunds (company_id, customer_id);
CREATE INDEX customer_refunds_contract_idx ON public.customer_refunds (contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX customer_refunds_task_idx ON public.customer_refunds (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX customer_refunds_customer_fk_idx ON public.customer_refunds (customer_id, company_id);
ALTER TABLE public.customer_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_refunds FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_refunds TO service_role;
COMMENT ON TABLE public.customer_refunds IS 'Belopp som ska betalas tillbaka till kunden utanför Gridex. Skrivs bara av security definer-funktioner.';
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('customer_refunds', 'tenant', 'Återbetalning till kund; company_id NOT NULL. Skrivs bara av security definer-funktioner.', NULL, 'migration:20261231995100')
ON CONFLICT (table_name) DO NOTHING;

-- Den levande återbetalning som redan omfattar kreditnotan. En återbetalning vid ånger omfattar alla kreditnotor på avtalets fakturor.
CREATE FUNCTION gridex_invoice_groups.credit_note_refund_v1(p_company uuid, p_note uuid) RETURNS public.customer_refunds
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT r.* FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_refunds r ON r.company_id = n.company_id
  WHERE (n.company_id, n.id) = (p_company, p_note) AND r.status <> 'cancelled'
    AND ((r.source_type = 'credit_note' AND r.source_id = n.id) OR n.id = ANY (r.credit_note_ids) OR n.original_invoice_id = ANY (r.invoice_ids)
      OR (r.source_type = 'withdrawal' AND r.contract_id IN (SELECT c.contract_id FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company, n.original_invoice_id) c)))
  ORDER BY r.status = 'open' DESC, r.created_at DESC LIMIT 1
$f$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.credit_note_refund_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_invoice_groups.credit_allocation_without_refund_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (new.company_id, new.credit_note_id) FOR UPDATE;
  IF (gridex_invoice_groups.credit_note_refund_v1(new.company_id, new.credit_note_id)).id IS NOT NULL
    -- Ett nytt försök med samma avräkning på samma faktura är inget nytt avdrag (ON CONFLICT DO NOTHING).
    AND NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations a WHERE (a.company_id, a.credit_note_id, a.vat_rate, a.target_invoice_id)
      = (new.company_id, new.credit_note_id, new.vat_rate, new.target_invoice_id) AND a.released_at IS NULL) THEN
    RAISE EXCEPTION 'credit_deduction_has_refund' USING ERRCODE = '40001';
  END IF;
  RETURN new;
END
$f$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.credit_allocation_without_refund_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER single_credit_allocations_without_refund BEFORE INSERT ON gridex_invoice_groups.single_credit_allocations
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.credit_allocation_without_refund_v1();

-- p_amount_inc_vat null gäller bara en kreditnota: allt som återstår av den. En sista dag som passerat är tillåten.
CREATE FUNCTION gridex_invoice_groups.request_customer_refund_v1(p_company uuid, p_customer uuid, p_contract uuid, p_source_type text, p_source_id uuid,
  p_amount_inc_vat numeric, p_reason text, p_due_on date, p_actor uuid, p_invoice_ids uuid[] DEFAULT '{}', p_credit_note_ids uuid[] DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '5s' AS $f$
DECLARE
  refund public.customer_refunds%ROWTYPE;
  other public.customer_refunds%ROWTYPE;
  v_reason text := nullif(btrim(p_reason), '');
  v_amount numeric := p_amount_inc_vat;
  v_left numeric;
  v_note uuid;
  v_task uuid;
  v_invoices uuid[] := coalesce(p_invoice_ids, '{}');
  v_notes uuid[] := coalesce(p_credit_note_ids, '{}');
BEGIN
  IF p_company IS NULL OR p_customer IS NULL OR p_source_id IS NULL OR p_source_type IS NULL
    OR p_source_type NOT IN ('credit_note', 'manual_invoice_line', 'withdrawal') OR v_reason IS NULL OR char_length(v_reason) > 1000
    OR (v_amount IS NULL AND p_source_type <> 'credit_note') OR (v_amount IS NOT NULL AND (NOT v_amount > 0 OR v_amount <> round(v_amount, 2))) THEN
    RAISE EXCEPTION 'customer_refund_input_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.customers c WHERE (c.company_id, c.id) = (p_company, p_customer) FOR KEY SHARE;
  IF NOT FOUND
    OR (p_contract IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_contracts k WHERE (k.company_id, k.customer_id, k.id) = (p_company, p_customer, p_contract)))
    OR EXISTS (SELECT FROM unnest(v_invoices) x(id) WHERE NOT EXISTS (SELECT FROM public.customer_invoices i WHERE (i.company_id, i.customer_id, i.id) = (p_company, p_customer, x.id)))
    OR EXISTS (SELECT FROM unnest(CASE WHEN p_source_type = 'credit_note' THEN v_notes || p_source_id ELSE v_notes END) x(id) WHERE NOT EXISTS (
      SELECT FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_invoices i ON (i.company_id, i.id) = (n.company_id, n.original_invoice_id)
      WHERE (n.company_id, n.id, i.customer_id) = (p_company, x.id, p_customer))) THEN
    RAISE EXCEPTION 'customer_refund_source_missing' USING ERRCODE = 'P0002';
  END IF;
  -- Samma lås och ordning som avdragen tar, så ett avdrag och en utbetalning aldrig går om varandra.
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id = p_company AND n.original_invoice_id IN (
    SELECT i.id FROM public.customer_invoices i WHERE (i.company_id, i.customer_id) = (p_company, p_customer)) ORDER BY n.id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended('customer_refund:' || p_company || ':' || p_source_type || ':' || p_source_id, 0));

  SELECT * INTO refund FROM public.customer_refunds r WHERE (r.company_id, r.source_type, r.source_id) = (p_company, p_source_type, p_source_id)
    AND r.status <> 'cancelled' ORDER BY r.status = 'open' DESC, r.created_at DESC LIMIT 1;
  IF p_source_type = 'credit_note' THEN
    SELECT -n.amount_inc_vat - coalesce((SELECT -sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a
          WHERE (a.company_id, a.credit_note_id) = (n.company_id, n.id) AND a.released_at IS NULL), 0)
        - coalesce((SELECT sum(r.amount_inc_vat) FROM public.customer_refunds r WHERE (r.company_id, r.source_type, r.source_id) = (n.company_id, 'credit_note', n.id)
          AND r.status <> 'cancelled'), 0)
      INTO v_left FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (p_company, p_source_id);
  END IF;
  IF refund.id IS NOT NULL AND (refund.status = 'open' OR p_source_type <> 'credit_note' OR v_left <= 0) THEN
    IF refund.customer_id <> p_customer OR refund.amount_inc_vat <> coalesce(v_amount, refund.amount_inc_vat) THEN
      RAISE EXCEPTION 'customer_refund_changed' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refundId', refund.id, 'taskId', refund.task_id, 'status', refund.status, 'amountIncVat', refund.amount_inc_vat::text, 'existing', true);
  END IF;

  IF p_source_type = 'credit_note' THEN
    other := gridex_invoice_groups.credit_note_refund_v1(p_company, p_source_id);
    IF other.id IS NOT NULL AND (other.source_type, other.source_id) IS DISTINCT FROM (p_source_type, p_source_id) THEN
      RAISE EXCEPTION 'customer_refund_credit_in_other_refund' USING ERRCODE = '23505';
    END IF;
    IF v_left <= 0 THEN
      RAISE EXCEPTION 'customer_refund_credit_already_deducted' USING ERRCODE = '23514';
    END IF;
    v_amount := coalesce(v_amount, v_left);
    IF v_amount <> v_left THEN
      RAISE EXCEPTION 'customer_refund_changed' USING ERRCODE = '23505';
    END IF;
  END IF;
  FOREACH v_note IN ARRAY v_notes LOOP
    IF EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations a WHERE (a.company_id, a.credit_note_id) = (p_company, v_note) AND a.released_at IS NULL) THEN
      RAISE EXCEPTION 'customer_refund_credit_already_deducted' USING ERRCODE = '23514';
    END IF;
    other := gridex_invoice_groups.credit_note_refund_v1(p_company, v_note);
    IF other.id IS NOT NULL THEN
      RAISE EXCEPTION 'customer_refund_credit_in_other_refund' USING ERRCODE = '23505';
    END IF;
  END LOOP;

  INSERT INTO public.customer_refunds (company_id, customer_id, contract_id, source_type, source_id, amount_inc_vat, reason, due_on, invoice_ids, credit_note_ids, created_by)
  VALUES (p_company, p_customer, p_contract, p_source_type, p_source_id, v_amount, v_reason, p_due_on, v_invoices, v_notes, p_actor) RETURNING * INTO refund;
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, due_at, metadata, created_by, updated_by)
  VALUES (p_company, p_customer, 'customer_refund', 'open', 'high',
    'Betala tillbaka ' || replace(refund.amount_inc_vat::text, '.', ',') || ' kr till kunden',
    v_reason || E'\n\n' || CASE WHEN p_due_on IS NOT NULL THEN 'Pengarna ska vara återbetalda senast ' || to_char(p_due_on, 'YYYY-MM-DD') || '. ' ELSE '' END
      || 'Kontrollera först att kunden har betalat fakturan som beloppet gäller. Betala ut beloppet och registrera det på kundkortet under Återbetalningar. '
      || 'Beloppet dras inte av på någon faktura så länge återbetalningen är öppen eller betald.',
    CASE WHEN p_due_on IS NOT NULL THEN (p_due_on + 1)::timestamp AT TIME ZONE 'Europe/Stockholm' END,
    jsonb_strip_nulls(jsonb_build_object('refundId', refund.id, 'sourceType', p_source_type, 'sourceId', p_source_id, 'amountIncVat', refund.amount_inc_vat::text,
      'contractId', p_contract, 'last_day', p_due_on)), p_actor, p_actor) RETURNING id INTO v_task;
  UPDATE public.customer_refunds r SET task_id = v_task WHERE r.id = refund.id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company, p_actor, CASE WHEN p_actor IS NULL THEN 'system' ELSE 'user' END, CASE WHEN p_actor IS NULL THEN 'customer_refund' END,
    'customer_refund', refund.id::text, 'customer_refund.requested', jsonb_build_object('status', 'open', 'amount_inc_vat', refund.amount_inc_vat),
    jsonb_strip_nulls(jsonb_build_object('customer_id', p_customer, 'customer_contract_id', p_contract, 'source_type', p_source_type, 'source_id', p_source_id, 'due_on', p_due_on, 'reason', v_reason)));
  RETURN jsonb_build_object('refundId', refund.id, 'taskId', v_task, 'status', 'open', 'amountIncVat', refund.amount_inc_vat::text, 'existing', false);
END
$f$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.request_customer_refund_v1(uuid,uuid,uuid,text,uuid,numeric,text,date,uuid,uuid[],uuid[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_request_customer_refund_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_source_type text, p_source_id uuid,
  p_amount_inc_vat numeric, p_reason text, p_due_on date, p_actor_user_id uuid, p_invoice_ids uuid[] DEFAULT '{}', p_credit_note_ids uuid[] DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'customer_refund_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN gridex_invoice_groups.request_customer_refund_v1(p_company_id, p_customer_id, p_contract_id, p_source_type, p_source_id, p_amount_inc_vat,
    p_reason, p_due_on, p_actor_user_id, p_invoice_ids, p_credit_note_ids);
END
$f$;

-- Personalen registrerar utbetalningen, eller avbryter den med skäl. Stänger uppgiften.
CREATE FUNCTION public.gridex_decide_customer_refund_v1(p_company_id uuid, p_customer_id uuid, p_refund_id uuid, p_actor_user_id uuid, p_decision text, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '5s' AS $f$
DECLARE
  refund public.customer_refunds%ROWTYPE;
  v_label text;
  v_note text := nullif(btrim(p_note), '');
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
    OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_adjustment.full_credit_decide'), false) THEN
    RAISE EXCEPTION 'customer_refund_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('paid', 'cancelled') OR v_note IS NULL OR char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'customer_refund_input_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO refund FROM public.customer_refunds r WHERE (r.company_id, r.customer_id, r.id) = (p_company_id, p_customer_id, p_refund_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_refund_source_missing' USING ERRCODE = 'P0002';
  END IF;
  IF refund.status <> 'open' THEN
    IF refund.status = p_decision THEN
      RETURN jsonb_build_object('refundId', refund.id, 'status', refund.status, 'existing', true);
    END IF;
    RAISE EXCEPTION 'customer_refund_state_changed' USING ERRCODE = '40001';
  END IF;
  SELECT left(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.email), ''), p_actor_user_id::text), 320) INTO v_label
    FROM (SELECT) x LEFT JOIN public.user_profiles u ON u.id = p_actor_user_id;
  UPDATE public.customer_refunds r SET status = p_decision, decided_by = p_actor_user_id, decided_by_label = v_label, decided_at = clock_timestamp(), decision_note = v_note WHERE r.id = refund.id;
  UPDATE public.customer_operation_tasks t SET status = CASE WHEN p_decision = 'paid' THEN 'done' ELSE 'cancelled' END, resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
    WHERE t.id = refund.task_id AND t.company_id = p_company_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'user', 'customer_refund', refund.id::text, 'customer_refund.' || p_decision, jsonb_build_object('status', 'open'),
    jsonb_build_object('status', p_decision), jsonb_build_object('customer_id', p_customer_id, 'amount_inc_vat', refund.amount_inc_vat, 'note', v_note));
  RETURN jsonb_build_object('refundId', refund.id, 'status', p_decision, 'existing', false);
END
$f$;

REVOKE ALL ON FUNCTION public.gridex_request_customer_refund_v1(uuid,uuid,uuid,text,uuid,numeric,text,date,uuid,uuid[],uuid[]),
  public.gridex_decide_customer_refund_v1(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_request_customer_refund_v1(uuid,uuid,uuid,text,uuid,numeric,text,date,uuid,uuid[],uuid[]),
  public.gridex_decide_customer_refund_v1(uuid,uuid,uuid,uuid,text,text) TO service_role;

COMMIT;
