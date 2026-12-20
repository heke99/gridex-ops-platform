-- QB22 (ägarbeslut 2026-12-20): en kreditnota vars originalfaktura fakturaleverantören (till exempel Capway)
-- själv har markerat som krediterad räknas ändå för avdrag, efter att bolaget granskat fallet och personalen
-- godkänt avdraget manuellt. Ovanpå QB21 (20261219660000).
--
-- Regler som redan gäller och inte ändras här:
--   * en kreditnota på en skickad (sent) eller bestridd (disputed) originalfaktura dras av automatiskt;
--   * avdraget tas högst upp till det som återstår att betala, resten väntar på nästa faktura;
--   * avräkningar frigörs när målfakturan eller dess exportpost makuleras.
--
-- Nytt:
--   1. gridex_invoice_groups.single_credit_deduction_approvals: personalens godkännande av en granskad
--      kreditnota, med vem, när, skäl och bolag. Högst ett aktivt godkännande per kreditnota. Tabellen
--      läses och skrivs bara genom funktionerna nedan.
--   2. public.gridex_approve_credit_note_deduction_v1: godkänner avdraget för en kreditnota vars
--      originalfakturas exportpost leverantören krediterat (credited). Bara servicerollen, behörigheten
--      billing_adjustment.full_credit_decide i samma bolag, kunden måste äga originalfakturan, skäl krävs.
--      Idempotent: ett befintligt aktivt godkännande returneras oförändrat. En revisionsrad per godkännande.
--   3. public.gridex_withdraw_credit_note_deduction_v1: ångrar godkännandet, bara så länge inget av
--      kreditnotan är avräknat. Idempotent. En revisionsrad per ångrat godkännande.
--   4. provider_credit_deductions_v1 (alla leveransvägar) räknar en godkänd kreditnota på samma sätt som en
--      kreditnota på en skickad faktura: samma tak, samma överföring till nästa faktura och samma frigörelse.
--      Funktionen ersätts bara om dess kropp är exakt den från 20261219660000.
--   5. public.gridex_customer_credit_balance_v2: personalens kreditöversikt med avdragsläge
--      (automatic, approved, awaiting_review, not_sent) och godkännandet.
--
-- Godkännande och avräkning låser samma kreditnotarad (FOR UPDATE), så ett ångrat godkännande och en
-- avräkning kan inte gå om varandra: avräkningen räknar om efter låset och avvisar en fil eller ett
-- utskick vars avdrag inte längre stämmer.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $prerequisites$
DECLARE
  v_oid regprocedure := to_regprocedure('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)');
BEGIN
  IF to_regclass('gridex_invoice_groups.single_credit_notes') IS NULL
    OR to_regclass('gridex_invoice_groups.single_credit_allocations') IS NULL
    OR to_regclass('public.audit_logs') IS NULL
    OR to_regclass('public.user_profiles') IS NULL
    OR to_regprocedure('public.gridex_actor_has_company_permission(uuid,uuid,text)') IS NULL
    OR to_regprocedure('public.gridex_customer_credit_balance_v1(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'manual_credit_deduction_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF v_oid IS NULL OR (
    SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_catalog.pg_proc p WHERE p.oid = v_oid
  ) IS DISTINCT FROM 'a63bdbe0fdfd8662330889e2d8b188f0d5ec1b9c9acaec2cb14a556f3186e5a4' THEN
    RAISE EXCEPTION 'manual_credit_deduction_exact_predecessor_required' USING ERRCODE = '55000';
  END IF;
END
$prerequisites$;

-- 1. Godkännandena.
CREATE TABLE gridex_invoice_groups.single_credit_deduction_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  credit_note_id uuid NOT NULL,
  approved_by uuid NOT NULL,
  approved_by_label text NOT NULL CHECK (btrim(approved_by_label) <> '' AND char_length(approved_by_label) <= 320),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 1000),
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  withdrawal_reason text CHECK (withdrawal_reason IS NULL OR (btrim(withdrawal_reason) <> '' AND char_length(withdrawal_reason) <= 1000)),
  CONSTRAINT single_credit_deduction_approvals_withdrawn CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL)),
  CONSTRAINT single_credit_deduction_approvals_withdrawn_after CHECK (withdrawn_at IS NULL OR withdrawn_at >= approved_at),
  CONSTRAINT single_credit_deduction_approvals_note_fkey FOREIGN KEY (company_id, credit_note_id)
    REFERENCES gridex_invoice_groups.single_credit_notes(company_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX single_credit_deduction_approvals_active_key
  ON gridex_invoice_groups.single_credit_deduction_approvals (company_id, credit_note_id) WHERE withdrawn_at IS NULL;
ALTER TABLE gridex_invoice_groups.single_credit_deduction_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.single_credit_deduction_approvals FROM PUBLIC, anon, authenticated, service_role;

-- Svar för personalen: godkännandets läge för en kreditnota.
CREATE FUNCTION gridex_invoice_groups.credit_deduction_approval_receipt_v1(
    p_approval gridex_invoice_groups.single_credit_deduction_approvals, p_existing boolean) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT jsonb_build_object(
    'approvalId', p_approval.id, 'creditNoteId', p_approval.credit_note_id,
    'status', CASE WHEN p_approval.withdrawn_at IS NULL THEN 'approved' ELSE 'withdrawn' END,
    'approvedBy', p_approval.approved_by, 'approvedByLabel', p_approval.approved_by_label,
    'approvedAt', p_approval.approved_at, 'reason', p_approval.reason,
    'withdrawnBy', p_approval.withdrawn_by, 'withdrawnAt', p_approval.withdrawn_at,
    'existing', p_existing)
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.credit_deduction_approval_receipt_v1(
  gridex_invoice_groups.single_credit_deduction_approvals, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- 2. Godkänn avdraget.
CREATE FUNCTION public.gridex_approve_credit_note_deduction_v1(p_company_id uuid, p_customer_id uuid, p_credit_note_id uuid,
    p_actor_user_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  reason_value text := nullif(btrim(p_reason), '');
  note gridex_invoice_groups.single_credit_notes%ROWTYPE;
  approval gridex_invoice_groups.single_credit_deduction_approvals%ROWTYPE;
  original_status text;
  actor_label text;
  request text := gen_random_uuid()::text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
    OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_adjustment.full_credit_decide') IS NOT TRUE THEN
    RAISE EXCEPTION 'credit_deduction_approval_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_customer_id IS NULL OR p_credit_note_id IS NULL THEN
    RAISE EXCEPTION 'credit_deduction_approval_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF reason_value IS NULL OR char_length(reason_value) > 1000 THEN
    RAISE EXCEPTION 'credit_deduction_approval_reason_required' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.companies c WHERE c.id = p_company_id
    AND c.status IN ('active', 'onboarding') AND c.is_active AND NOT c.is_paused FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'credit_deduction_approval_forbidden' USING ERRCODE = '42501';
  END IF;

  -- Samma lås som avräkningen tar.
  SELECT n.* INTO note FROM gridex_invoice_groups.single_credit_notes n
  JOIN public.customer_invoices o ON (o.company_id, o.id) = (n.company_id, n.original_invoice_id)
  WHERE (n.company_id, n.id) = (p_company_id, p_credit_note_id) AND o.customer_id = p_customer_id
  FOR UPDATE OF n;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'credit_deduction_approval_note_missing' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO approval FROM gridex_invoice_groups.single_credit_deduction_approvals a
  WHERE (a.company_id, a.credit_note_id) = (p_company_id, p_credit_note_id) AND a.withdrawn_at IS NULL;
  IF FOUND THEN
    RETURN gridex_invoice_groups.credit_deduction_approval_receipt_v1(approval, true);
  END IF;

  -- Bara en kreditnota vars originalfaktura leverantören själv krediterat granskas här. En skickad
  -- faktura dras redan automatiskt; en faktura utan bekräftat utskick debiterades aldrig kunden.
  SELECT ox.status INTO original_status FROM public.customer_invoices o
  JOIN public.invoice_export_items ox ON (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)
  WHERE (o.company_id, o.id) = (p_company_id, note.original_invoice_id);
  IF original_status IS DISTINCT FROM 'credited' THEN
    RAISE EXCEPTION 'credit_deduction_approval_not_applicable' USING ERRCODE = '55000';
  END IF;

  SELECT coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.email), '')) INTO actor_label
  FROM public.user_profiles u WHERE u.id = p_actor_user_id;
  actor_label := left(coalesce(actor_label, p_actor_user_id::text), 320);

  INSERT INTO gridex_invoice_groups.single_credit_deduction_approvals (company_id, credit_note_id, approved_by,
    approved_by_label, reason)
  VALUES (p_company_id, p_credit_note_id, p_actor_user_id, actor_label, reason_value)
  RETURNING * INTO approval;

  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values,
    new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  VALUES (p_company_id, p_actor_user_id, 'user', 'single_credit_note', p_credit_note_id::text,
    'credit_note.deduction_approved', jsonb_build_object('deduction', 'awaiting_review'),
    jsonb_build_object('deduction', 'approved', 'approved_at', approval.approved_at),
    jsonb_build_object('approval_id', approval.id, 'customer_id', p_customer_id, 'credit_number', note.credit_number,
      'original_invoice_id', note.original_invoice_id, 'original_export_status', original_status, 'reason', reason_value),
    request, request, 'single_credit_note', p_credit_note_id::text, 'awaiting_review', 'approved');

  RETURN gridex_invoice_groups.credit_deduction_approval_receipt_v1(approval, false);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_approve_credit_note_deduction_v1(uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_approve_credit_note_deduction_v1(uuid, uuid, uuid, uuid, text) TO service_role;

-- 3. Ångra godkännandet, så länge inget av kreditnotan är avräknat.
CREATE FUNCTION public.gridex_withdraw_credit_note_deduction_v1(p_company_id uuid, p_customer_id uuid, p_credit_note_id uuid,
    p_actor_user_id uuid, p_reason text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  reason_value text := nullif(btrim(p_reason), '');
  note gridex_invoice_groups.single_credit_notes%ROWTYPE;
  approval gridex_invoice_groups.single_credit_deduction_approvals%ROWTYPE;
  withdrawn_now timestamptz := clock_timestamp();
  request text := gen_random_uuid()::text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
    OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_adjustment.full_credit_decide') IS NOT TRUE THEN
    RAISE EXCEPTION 'credit_deduction_approval_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_customer_id IS NULL OR p_credit_note_id IS NULL OR char_length(coalesce(reason_value, '')) > 1000 THEN
    RAISE EXCEPTION 'credit_deduction_approval_input_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.companies c WHERE c.id = p_company_id
    AND c.status IN ('active', 'onboarding') AND c.is_active AND NOT c.is_paused FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'credit_deduction_approval_forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT n.* INTO note FROM gridex_invoice_groups.single_credit_notes n
  JOIN public.customer_invoices o ON (o.company_id, o.id) = (n.company_id, n.original_invoice_id)
  WHERE (n.company_id, n.id) = (p_company_id, p_credit_note_id) AND o.customer_id = p_customer_id
  FOR UPDATE OF n;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'credit_deduction_approval_note_missing' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO approval FROM gridex_invoice_groups.single_credit_deduction_approvals a
  WHERE (a.company_id, a.credit_note_id) = (p_company_id, p_credit_note_id) AND a.withdrawn_at IS NULL;
  IF NOT FOUND THEN
    -- Redan ångrat (eller aldrig godkänt): ingenting ändras.
    SELECT * INTO approval FROM gridex_invoice_groups.single_credit_deduction_approvals a
    WHERE (a.company_id, a.credit_note_id) = (p_company_id, p_credit_note_id)
    ORDER BY a.withdrawn_at DESC LIMIT 1;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('creditNoteId', p_credit_note_id, 'status', 'not_approved', 'existing', true);
    END IF;
    RETURN gridex_invoice_groups.credit_deduction_approval_receipt_v1(approval, true);
  END IF;

  IF EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations a
    WHERE (a.company_id, a.credit_note_id) = (p_company_id, p_credit_note_id) AND a.released_at IS NULL) THEN
    RAISE EXCEPTION 'credit_deduction_approval_already_allocated' USING ERRCODE = '55000';
  END IF;

  UPDATE gridex_invoice_groups.single_credit_deduction_approvals a
  SET withdrawn_at = withdrawn_now, withdrawn_by = p_actor_user_id, withdrawal_reason = reason_value
  WHERE a.id = approval.id
  RETURNING * INTO approval;

  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values,
    new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  VALUES (p_company_id, p_actor_user_id, 'user', 'single_credit_note', p_credit_note_id::text,
    'credit_note.deduction_approval_withdrawn',
    jsonb_build_object('deduction', 'approved', 'approved_by', approval.approved_by, 'approved_at', approval.approved_at),
    jsonb_build_object('deduction', 'awaiting_review', 'withdrawn_at', approval.withdrawn_at),
    jsonb_build_object('approval_id', approval.id, 'customer_id', p_customer_id, 'credit_number', note.credit_number,
      'reason', reason_value),
    request, request, 'single_credit_note', p_credit_note_id::text, 'approved', 'awaiting_review');

  RETURN gridex_invoice_groups.credit_deduction_approval_receipt_v1(approval, false);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_withdraw_credit_note_deduction_v1(uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_withdraw_credit_note_deduction_v1(uuid, uuid, uuid, uuid, text) TO service_role;

-- 4. Samma beräkning för alla vägar; en godkänd kreditnota på en av leverantören krediterad faktura räknas
--    som en kreditnota på en skickad faktura. Allt annat är oförändrat från 20261219660000.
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
      AND ox.environment = tg.environment AND ox.status IN ('sent', 'disputed', 'credited')
    JOIN gridex_invoice_groups.single_credit_notes n ON (n.company_id, n.original_invoice_id) = (p_company, o.id)
    -- QB22: på en faktura som leverantören krediterat räknas kreditnotan bara efter personalens godkännande.
    WHERE ox.status IN ('sent', 'disputed') OR EXISTS (
      SELECT FROM gridex_invoice_groups.single_credit_deduction_approvals ap
      WHERE (ap.company_id, ap.credit_note_id) = (p_company, n.id) AND ap.withdrawn_at IS NULL)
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

-- 5. Personalens kreditöversikt med avdragsläge och godkännande.
CREATE FUNCTION public.gridex_customer_credit_balance_v2(p_company_id uuid, p_customer_id uuid)
  RETURNS TABLE (credit_note_id uuid, credit_number text, issued_at timestamptz, original_invoice_id uuid,
    original_invoice_number text, note_amount_inc_vat numeric, deducted_inc_vat numeric, remaining_inc_vat numeric,
    deductible boolean, deduction_state text, approval jsonb, allocations jsonb)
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
      (SELECT ox.status FROM public.invoice_export_items ox
        WHERE (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)) AS export_status,
      (SELECT ap FROM gridex_invoice_groups.single_credit_deduction_approvals ap
        WHERE (ap.company_id, ap.credit_note_id) = (n.company_id, n.id) AND ap.withdrawn_at IS NULL) AS active_approval
    FROM public.customer_invoices o
    JOIN gridex_invoice_groups.single_credit_notes n ON (n.company_id, n.original_invoice_id) = (o.company_id, o.id)
    WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id
  ), states AS (
    SELECT x.*, CASE
      WHEN x.export_status IN ('sent', 'disputed') THEN 'automatic'
      WHEN x.export_status = 'credited' AND (x.active_approval).id IS NOT NULL THEN 'approved'
      WHEN x.export_status = 'credited' THEN 'awaiting_review'
      ELSE 'not_sent' END AS state
    FROM notes x
  )
  SELECT x.id, x.credit_number, x.issued_at, x.original_invoice_id, x.original_invoice_number,
    x.note_amount, x.deducted, (x.note_amount - x.deducted)::numeric(14,2), x.state IN ('automatic', 'approved'),
    x.state,
    -- A row value IS NULL only when every field is: test the key.
    CASE WHEN (x.active_approval).id IS NULL THEN NULL ELSE jsonb_build_object(
      'approvalId', (x.active_approval).id, 'approvedBy', (x.active_approval).approved_by,
      'approvedByLabel', (x.active_approval).approved_by_label, 'approvedAt', (x.active_approval).approved_at,
      'reason', (x.active_approval).reason) END,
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
  FROM states x
  ORDER BY (x.note_amount - x.deducted) > 0 DESC, x.issued_at DESC, x.credit_number DESC
  LIMIT 200;
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_credit_balance_v2(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_credit_balance_v2(uuid, uuid) TO service_role;

COMMIT;
