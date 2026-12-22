-- Manuella fakturarader (samlad åtgärdsplan avsnitt 4; sparbarhet-20261222 rad 3).
--
-- Personalen lägger till en extra rad (avgift, ersättning eller avdrag) på kundens nästa faktura för ett avtal.
-- En annan person attesterar. Raden följer sedan med i den ordinarie prisberäkningen, så summa, moms, faktura-PDF,
-- fil, Capway, samlingsfaktura och kreditnota läser den som vilken annan rad som helst.
--
-- Regler som databasen håller:
--   * lägga till och ångra kräver billing_underlay.write, attestera kräver billing_adjustment.full_credit_decide,
--     i radens bolag. Den som lade till raden kan aldrig attestera den.
--   * en avgift på en konsuments faktura kräver en referens till det signerade avtalet eller till en lagparagraf.
--     Avgift för faktura eller betalning avvisas alltid (9 kap. 27 § ellagen, från 2027 elmarknadslagen). Ersättning och avdrag kräver ingen referens.
--   * en rad används på exakt en faktura: den tas i anspråk när prisberäkningen låses, och låsningen avvisas om
--     raden har ångrats, ändrats eller redan använts.
--   * raden kan ångras tills fakturan är godkänd. Finns ett ogodkänt utkast återkallas det och bereds på nytt.
--     Godkända, skickade och samlade fakturor rörs aldrig.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $prerequisites$
BEGIN
  IF to_regclass('gridex_invoice_groups.sources') IS NULL
    OR to_regclass('gridex_capway_dispatch.entries') IS NULL
    OR to_regclass('public.contract_charge_ledger') IS NULL
    OR to_regprocedure('public.gridex_actor_has_company_permission(uuid,uuid,text)') IS NULL
    OR to_regprocedure('public.gridex_protect_locked_pricing_runs()') IS NULL
    OR to_regprocedure('public.gridex_lock_pricing_run(uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'manual_invoice_line_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$prerequisites$;

CREATE TABLE gridex_invoice_groups.manual_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  customer_contract_id uuid NOT NULL REFERENCES public.customer_contracts(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('fee', 'compensation', 'deduction')),
  description text NOT NULL CHECK (btrim(description) <> '' AND char_length(description) <= 120),
  -- Med tecken: avgift är positiv, ersättning och avdrag är negativa.
  amount_ex_vat numeric(12,2) NOT NULL,
  vat_rate numeric(4,2) NOT NULL CHECK (vat_rate IN (0, 0.06, 0.12, 0.25)),
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 1000),
  support_kind text CHECK (support_kind IN ('contract', 'law')),
  support_reference text CHECK (btrim(support_reference) <> '' AND char_length(support_reference) <= 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'applied')),
  created_by uuid NOT NULL,
  created_by_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid,
  decided_by_label text,
  decided_at timestamptz,
  decision_reason text CHECK (char_length(decision_reason) <= 1000),
  withdrawn_by uuid,
  withdrawn_at timestamptz,
  withdrawal_reason text CHECK (char_length(withdrawal_reason) <= 1000),
  applied_pricing_run_id uuid,
  applied_at timestamptz,
  CONSTRAINT manual_invoice_lines_customer_fkey FOREIGN KEY (customer_id, company_id)
    REFERENCES public.customers(id, company_id) ON DELETE CASCADE,
  CONSTRAINT manual_invoice_lines_request_key UNIQUE (company_id, request_key),
  CONSTRAINT manual_invoice_lines_sign CHECK (CASE WHEN kind = 'fee' THEN amount_ex_vat > 0 ELSE amount_ex_vat < 0 END),
  CONSTRAINT manual_invoice_lines_support_pair CHECK ((support_kind IS NULL) = (support_reference IS NULL)),
  CONSTRAINT manual_invoice_lines_four_eyes CHECK (decided_by IS NULL OR decided_by <> created_by),
  CONSTRAINT manual_invoice_lines_decided CHECK (
    (decided_by IS NULL) = (decided_at IS NULL)
    AND (status NOT IN ('approved', 'rejected', 'applied') OR decided_by IS NOT NULL)),
  CONSTRAINT manual_invoice_lines_withdrawn CHECK ((status = 'withdrawn') = (withdrawn_by IS NOT NULL)
    AND (withdrawn_by IS NULL) = (withdrawn_at IS NULL)),
  CONSTRAINT manual_invoice_lines_applied CHECK ((status = 'applied') = (applied_pricing_run_id IS NOT NULL)
    AND (applied_pricing_run_id IS NULL) = (applied_at IS NULL))
);
CREATE INDEX manual_invoice_lines_customer_idx ON gridex_invoice_groups.manual_invoice_lines (company_id, customer_id, created_at);
CREATE INDEX manual_invoice_lines_open_idx ON gridex_invoice_groups.manual_invoice_lines (company_id, customer_contract_id) WHERE status = 'approved';
CREATE INDEX manual_invoice_lines_run_idx ON gridex_invoice_groups.manual_invoice_lines (applied_pricing_run_id) WHERE applied_pricing_run_id IS NOT NULL;
ALTER TABLE gridex_invoice_groups.manual_invoice_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.manual_invoice_lines FROM PUBLIC, anon, authenticated, service_role;

-- Samma grind för alla kommandon: servicerollen, någon av behörigheterna i bolaget och ett aktivt bolag.
CREATE FUNCTION gridex_invoice_groups.manual_line_actor_v1(p_company uuid, p_actor uuid, p_permissions text[]) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  permission text;
  allowed boolean := false;
  label text;
BEGIN
  IF auth.role() IS NOT DISTINCT FROM 'service_role' AND p_company IS NOT NULL AND p_actor IS NOT NULL THEN
    FOREACH permission IN ARRAY p_permissions LOOP
      allowed := allowed OR coalesce(public.gridex_actor_has_company_permission(p_actor, p_company, permission), false);
    END LOOP;
  END IF;
  IF NOT allowed THEN
    RAISE EXCEPTION 'manual_invoice_line_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Godkännandet av en faktura tar samma bolagsrad FOR UPDATE, så ett godkännande och en ångrad rad går aldrig om varandra.
  PERFORM 1 FROM public.companies c WHERE c.id = p_company
    AND c.status IN ('active', 'onboarding') AND c.is_active AND NOT c.is_paused FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual_invoice_line_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.email), '')) INTO label
  FROM public.user_profiles u WHERE u.id = p_actor;
  RETURN left(coalesce(label, p_actor::text), 320);
END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_actor_v1(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

-- Avgift för fakturan eller för att betala den, oavsett skrivsätt. En påminnelseavgift är inte en sådan avgift.
CREATE FUNCTION gridex_invoice_groups.manual_line_is_invoice_fee_v1(p_text text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT folded ~ '(faktura|fakturerings|avi|aviserings|betal|betalnings|betalsätts|autogiro|swish|kort|kortbetalnings|bankgiro|plusgiro)(s)?(avgift|kostnad|tillägg)'
      OR folded ~ '(avgift|kostnad|tillägg)(för|avseende)?(pappers|e|digital|brev)?(faktura|fakturering|avi|avisering|autogiro|betalsätt|betalning(?!spåminnelse))'
  FROM (SELECT regexp_replace(lower(coalesce(p_text, '')), '[^a-zåäöéü]', '', 'g') AS folded) f
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_is_invoice_fee_v1(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_invoice_groups.manual_line_receipt_v1(p_line gridex_invoice_groups.manual_invoice_lines, p_existing boolean) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT jsonb_build_object('lineId', p_line.id, 'customerId', p_line.customer_id, 'contractId', p_line.customer_contract_id,
    'status', p_line.status, 'existing', p_existing)
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_receipt_v1(gridex_invoice_groups.manual_invoice_lines, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_invoice_groups.manual_line_audit_v1(p_line gridex_invoice_groups.manual_invoice_lines, p_actor uuid,
    p_action text, p_previous text, p_reason text, p_run uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  request text := gen_random_uuid()::text;
BEGIN
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action, old_values,
    new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  VALUES (p_line.company_id, p_actor, CASE WHEN p_actor IS NULL THEN 'system' ELSE 'user' END,
    CASE WHEN p_actor IS NULL THEN 'invoice_pricing' END, 'manual_invoice_line', p_line.id::text, p_action,
    CASE WHEN p_previous IS NOT NULL THEN jsonb_build_object('status', p_previous) END, jsonb_build_object('status', p_line.status),
    jsonb_strip_nulls(jsonb_build_object('customer_id', p_line.customer_id, 'customer_contract_id', p_line.customer_contract_id,
      'kind', p_line.kind, 'amount_ex_vat', p_line.amount_ex_vat, 'vat_rate', p_line.vat_rate, 'support_kind', p_line.support_kind,
      'support_reference', p_line.support_reference, 'reason', p_reason, 'pricing_run_id', p_run)),
    request, request, 'manual_invoice_line', p_line.id::text, p_previous, p_line.status);
END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_audit_v1(gridex_invoice_groups.manual_invoice_lines, uuid, text, text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- 1. Lägg till en rad. p_amount_ex_vat anges alltid positivt; radens slag avgör tecknet.
CREATE FUNCTION public.gridex_create_manual_invoice_line_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid,
    p_actor_user_id uuid, p_request_key uuid, p_kind text, p_description text, p_amount_ex_vat numeric, p_vat_rate numeric,
    p_reason text, p_support_kind text DEFAULT NULL, p_support_reference text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  line gridex_invoice_groups.manual_invoice_lines%ROWTYPE;
  description_value text := nullif(btrim(regexp_replace(coalesce(p_description, ''), '\s+', ' ', 'g')), '');
  reason_value text := nullif(btrim(p_reason), '');
  support_value text := nullif(btrim(p_support_reference), '');
  signed_amount numeric;
  actor_label text;
  kind_of_customer text;
  contract_signed_at timestamptz;
BEGIN
  actor_label := gridex_invoice_groups.manual_line_actor_v1(p_company_id, p_actor_user_id, ARRAY['billing_underlay.write']);
  IF p_customer_id IS NULL OR p_contract_id IS NULL OR p_request_key IS NULL
    OR p_kind IS NULL OR p_kind NOT IN ('fee', 'compensation', 'deduction')
    OR description_value IS NULL OR char_length(description_value) > 120
    OR p_amount_ex_vat IS NULL OR NOT (p_amount_ex_vat > 0 AND p_amount_ex_vat < 10000000) OR p_amount_ex_vat <> round(p_amount_ex_vat, 2)
    OR p_vat_rate IS NULL OR p_vat_rate NOT IN (0, 0.06, 0.12, 0.25)
    OR (p_support_kind IS NOT NULL AND p_support_kind NOT IN ('contract', 'law')) OR char_length(support_value) > 300 THEN
    RAISE EXCEPTION 'manual_invoice_line_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF reason_value IS NULL OR char_length(reason_value) > 1000 THEN
    RAISE EXCEPTION 'manual_invoice_line_reason_required' USING ERRCODE = '22023';
  END IF;
  SELECT c.customer_type, k.signed_at INTO kind_of_customer, contract_signed_at
  FROM public.customer_contracts k JOIN public.customers c ON (c.company_id, c.id) = (k.company_id, k.customer_id)
  WHERE (k.company_id, k.customer_id, k.id) = (p_company_id, p_customer_id, p_contract_id)
    AND coalesce(k.energy_direction, 'consumption') = 'consumption';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual_invoice_line_contract_missing' USING ERRCODE = 'P0002';
  END IF;

  IF p_kind = 'fee' THEN
    IF gridex_invoice_groups.manual_line_is_invoice_fee_v1(description_value) THEN
      RAISE EXCEPTION 'manual_invoice_line_invoice_fee_forbidden' USING ERRCODE = '23514';
    END IF;
    IF kind_of_customer = 'private' AND (p_support_kind IS NULL OR support_value IS NULL) THEN
      RAISE EXCEPTION 'manual_invoice_line_support_required' USING ERRCODE = '23514';
    END IF;
    IF p_support_kind = 'contract' AND contract_signed_at IS NULL THEN
      RAISE EXCEPTION 'manual_invoice_line_contract_unsigned' USING ERRCODE = '23514';
    END IF;
    IF p_support_kind = 'law' AND coalesce(support_value, '') !~ '[0-9]+\s*(a|b|c)?\s*§' THEN
      RAISE EXCEPTION 'manual_invoice_line_law_reference_invalid' USING ERRCODE = '23514';
    END IF;
  END IF;
  signed_amount := CASE WHEN p_kind = 'fee' THEN p_amount_ex_vat ELSE -p_amount_ex_vat END;

  INSERT INTO gridex_invoice_groups.manual_invoice_lines (company_id, customer_id, customer_contract_id, request_key, kind,
    description, amount_ex_vat, vat_rate, reason, support_kind, support_reference, created_by, created_by_label)
  VALUES (p_company_id, p_customer_id, p_contract_id, p_request_key, p_kind, description_value, signed_amount, p_vat_rate,
    reason_value, CASE WHEN support_value IS NOT NULL THEN p_support_kind END,
    CASE WHEN p_support_kind IS NOT NULL THEN support_value END, p_actor_user_id, actor_label)
  ON CONFLICT (company_id, request_key) DO NOTHING
  RETURNING * INTO line;
  IF NOT FOUND THEN
    -- Samma formulär skickat två gånger ger en rad. Samma nyckel med annat innehåll avvisas.
    SELECT * INTO line FROM gridex_invoice_groups.manual_invoice_lines m WHERE (m.company_id, m.request_key) = (p_company_id, p_request_key);
    IF (line.customer_id, line.customer_contract_id, line.kind, line.description, line.amount_ex_vat, line.vat_rate, line.reason, line.created_by)
      IS DISTINCT FROM (p_customer_id, p_contract_id, p_kind, description_value, signed_amount, p_vat_rate, reason_value, p_actor_user_id) THEN
      RAISE EXCEPTION 'manual_invoice_line_request_reused' USING ERRCODE = '23505';
    END IF;
    RETURN gridex_invoice_groups.manual_line_receipt_v1(line, true);
  END IF;
  PERFORM gridex_invoice_groups.manual_line_audit_v1(line, p_actor_user_id, 'invoice.manual_line_created', NULL, reason_value, NULL);
  RETURN gridex_invoice_groups.manual_line_receipt_v1(line, false);
END
$$;

-- 2. Attestera eller avslå. Aldrig den som lade till raden.
CREATE FUNCTION public.gridex_decide_manual_invoice_line_v1(p_company_id uuid, p_customer_id uuid, p_line_id uuid,
    p_actor_user_id uuid, p_decision text, p_reason text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  line gridex_invoice_groups.manual_invoice_lines%ROWTYPE;
  reason_value text := nullif(btrim(p_reason), '');
  actor_label text;
BEGIN
  actor_label := gridex_invoice_groups.manual_line_actor_v1(p_company_id, p_actor_user_id, ARRAY['billing_adjustment.full_credit_decide']);
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') OR char_length(coalesce(reason_value, '')) > 1000 THEN
    RAISE EXCEPTION 'manual_invoice_line_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_decision = 'rejected' AND reason_value IS NULL THEN
    RAISE EXCEPTION 'manual_invoice_line_reason_required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO line FROM gridex_invoice_groups.manual_invoice_lines m
  WHERE (m.company_id, m.customer_id, m.id) = (p_company_id, p_customer_id, p_line_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual_invoice_line_missing' USING ERRCODE = 'P0002';
  END IF;
  IF line.created_by = p_actor_user_id THEN
    RAISE EXCEPTION 'manual_invoice_line_four_eyes_required' USING ERRCODE = '42501';
  END IF;
  IF line.status <> 'pending' THEN
    IF line.decided_by = p_actor_user_id AND line.status = p_decision THEN
      RETURN gridex_invoice_groups.manual_line_receipt_v1(line, true);
    END IF;
    RAISE EXCEPTION 'manual_invoice_line_state_changed' USING ERRCODE = '55000';
  END IF;
  UPDATE gridex_invoice_groups.manual_invoice_lines m SET status = p_decision, decided_by = p_actor_user_id,
    decided_by_label = actor_label, decided_at = clock_timestamp(), decision_reason = reason_value
  WHERE m.id = line.id RETURNING * INTO line;
  PERFORM gridex_invoice_groups.manual_line_audit_v1(line, p_actor_user_id, 'invoice.manual_line_' || p_decision, 'pending', reason_value, NULL);
  RETURN gridex_invoice_groups.manual_line_receipt_v1(line, false);
END
$$;

-- 3. Återkalla ett ogodkänt fakturautkast och dess prisberäkning, så att fakturan bereds på nytt.
--    Allt som är godkänt, numrerat, skickat, lagt i en fil eller i en samlingsfaktura avvisas.
CREATE FUNCTION gridex_invoice_groups.reopen_unapproved_pricing_run_v1(p_company uuid, p_run uuid, p_actor uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  item public.invoice_export_items%ROWTYPE;
  invoice public.customer_invoices%ROWTYPE;
  run public.pricing_runs%ROWTYPE;
  reopened_now timestamptz := clock_timestamp();
BEGIN
  FOR item IN SELECT * FROM public.invoice_export_items i
    WHERE i.company_id = p_company AND i.pricing_run_id = p_run AND i.status <> 'cancelled' ORDER BY i.id FOR UPDATE LOOP
    SELECT * INTO invoice FROM public.customer_invoices c
    WHERE c.company_id = p_company AND c.invoice_export_item_id = item.id FOR UPDATE;
    IF NOT FOUND OR item.status <> 'pending' OR invoice.status <> 'draft' OR invoice.invoice_number IS NOT NULL OR invoice.issued_at IS NOT NULL
      OR item.export_file_id IS NOT NULL OR item.provider_invoice_guid IS NOT NULL OR item.provider_invoice_id IS NOT NULL
      OR coalesce(item.attempt_count, 0) <> 0
      OR item.metadata #>> '{approval,status}' = 'approved' OR invoice.metadata #>> '{approval,status}' = 'approved'
      OR EXISTS (SELECT FROM gridex_capway_dispatch.entries e WHERE (e.company_id, e.item_id) = (p_company, item.id)) THEN
      RAISE EXCEPTION 'manual_invoice_line_invoice_locked' USING ERRCODE = '55000';
    END IF;
    UPDATE public.customer_invoices SET status = 'cancelled', updated_at = reopened_now WHERE company_id = p_company AND id = invoice.id;
    UPDATE public.invoice_export_items SET status = 'cancelled', updated_at = reopened_now WHERE company_id = p_company AND id = item.id;
    UPDATE public.billing_export_run_items SET status = 'blocked', readiness_status = 'blocked', updated_at = reopened_now
    WHERE company_id = p_company AND id IN (item.id, item.billing_export_run_item_id) AND export_status = 'not_queued';
  END LOOP;

  SELECT * INTO run FROM public.pricing_runs r WHERE r.company_id = p_company AND r.id = p_run FOR UPDATE;
  IF NOT FOUND OR run.status <> 'locked' THEN
    RAISE EXCEPTION 'manual_invoice_line_state_changed' USING ERRCODE = '55000';
  END IF;
  PERFORM gridex_invoice_groups.lock_source(p_company, run.billing_underlay_id);
  IF EXISTS (SELECT FROM gridex_invoice_groups.sources s WHERE (s.company_id, s.billing_underlay_id) = (p_company, run.billing_underlay_id)) THEN
    RAISE EXCEPTION 'manual_invoice_line_group_invoice' USING ERRCODE = '55000';
  END IF;
  -- En export som ligger kvar för underlaget på den äldre vägen betyder att beloppen redan har lämnat beredningen.
  IF EXISTS (SELECT FROM public.billing_export_run_items b WHERE b.company_id = p_company
    AND b.billing_underlay_id = run.billing_underlay_id AND b.status <> 'blocked') THEN
    RAISE EXCEPTION 'manual_invoice_line_invoice_locked' USING ERRCODE = '55000';
  END IF;

  -- En engångsavgift som räknades på det återkallade utkastet ska räknas igen på det nya.
  DELETE FROM public.contract_charge_ledger l WHERE l.company_id = p_company AND l.pricing_run_id = p_run AND l.invoice_id IS NULL;
  PERFORM set_config('app.gridex_pricing_maintenance', 'on', true);
  UPDATE public.pricing_runs SET status = 'superseded', metadata = metadata || jsonb_build_object('superseded_reason', p_reason,
    'superseded_previous_status', 'locked', 'superseded_by', p_actor, 'superseded_at', reopened_now)
  WHERE company_id = p_company AND id = p_run;
  PERFORM set_config('app.gridex_pricing_maintenance', '', true);
END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.reopen_unapproved_pricing_run_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- 4. Raden tas i anspråk när prisberäkningen låses och släpps om låsningen återkallas utan faktura.
CREATE FUNCTION gridex_invoice_groups.settle_manual_invoice_lines_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  used record;
  line gridex_invoice_groups.manual_invoice_lines%ROWTYPE;
  contract uuid;
BEGIN
  IF NEW.status = 'locked' THEN
    SELECT coalesce(u.customer_contract_id, u.contract_id) INTO contract FROM public.billing_underlays u
    WHERE (u.company_id, u.id) = (NEW.company_id, NEW.billing_underlay_id);
    FOR used IN SELECT l.* FROM public.pricing_preview_lines l
      WHERE l.company_id = NEW.company_id AND l.pricing_run_id = NEW.id
        AND (l.line_type LIKE 'manual\_%' OR l.metadata ? 'manual_invoice_line_id')
      ORDER BY l.metadata->>'manual_invoice_line_id' LOOP
      SELECT * INTO line FROM gridex_invoice_groups.manual_invoice_lines m
      WHERE m.company_id = NEW.company_id AND m.id::text = used.metadata->>'manual_invoice_line_id' FOR UPDATE;
      IF NOT FOUND OR line.customer_id IS DISTINCT FROM NEW.customer_id OR line.customer_contract_id IS DISTINCT FROM contract
        OR NEW.energy_direction <> 'consumption' OR NEW.settlement_type <> 'invoice'
        OR used.line_type <> 'manual_' || line.kind OR used.description <> line.description
        OR used.amount_ex_vat <> line.amount_ex_vat OR used.vat_rate <> line.vat_rate
        OR NOT (line.status = 'approved' OR (line.status = 'applied' AND line.applied_pricing_run_id = NEW.id AND line.applied_at < transaction_timestamp())) THEN
        RAISE EXCEPTION 'manual_invoice_line_changed_recalculate' USING ERRCODE = '40001';
      END IF;
      IF line.status = 'approved' THEN
        UPDATE gridex_invoice_groups.manual_invoice_lines m SET status = 'applied', applied_pricing_run_id = NEW.id,
          applied_at = clock_timestamp() WHERE m.id = line.id RETURNING * INTO line;
        PERFORM gridex_invoice_groups.manual_line_audit_v1(line, NULL, 'invoice.manual_line_applied', 'approved', NULL, NEW.id);
      END IF;
    END LOOP;
  ELSIF NOT EXISTS (SELECT FROM public.invoice_export_items i WHERE i.company_id = NEW.company_id AND i.pricing_run_id = NEW.id AND i.status <> 'cancelled')
    AND NOT EXISTS (SELECT FROM gridex_invoice_groups.sources s WHERE (s.company_id, s.billing_underlay_id) = (NEW.company_id, NEW.billing_underlay_id)) THEN
    FOR line IN UPDATE gridex_invoice_groups.manual_invoice_lines m SET status = 'approved', applied_pricing_run_id = NULL, applied_at = NULL
      WHERE m.company_id = NEW.company_id AND m.applied_pricing_run_id = NEW.id RETURNING * LOOP
      PERFORM gridex_invoice_groups.manual_line_audit_v1(line, NULL, 'invoice.manual_line_released', 'applied', NULL, NEW.id);
    END LOOP;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.settle_manual_invoice_lines_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER pricing_runs_settle_manual_invoice_lines AFTER UPDATE OF status ON public.pricing_runs
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND (OLD.status = 'locked' OR NEW.status = 'locked'))
  EXECUTE FUNCTION gridex_invoice_groups.settle_manual_invoice_lines_v1();

-- 5. Ångra en rad, tills fakturan är godkänd.
CREATE FUNCTION public.gridex_withdraw_manual_invoice_line_v1(p_company_id uuid, p_customer_id uuid, p_line_id uuid,
    p_actor_user_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  line gridex_invoice_groups.manual_invoice_lines%ROWTYPE;
  reason_value text := nullif(btrim(p_reason), '');
  previous text;
  used_run uuid;
BEGIN
  PERFORM gridex_invoice_groups.manual_line_actor_v1(p_company_id, p_actor_user_id,
    ARRAY['billing_underlay.write', 'billing_adjustment.full_credit_decide']);
  IF reason_value IS NULL OR char_length(reason_value) > 1000 THEN
    RAISE EXCEPTION 'manual_invoice_line_reason_required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO line FROM gridex_invoice_groups.manual_invoice_lines m
  WHERE (m.company_id, m.customer_id, m.id) = (p_company_id, p_customer_id, p_line_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual_invoice_line_missing' USING ERRCODE = 'P0002';
  END IF;
  IF line.status = 'withdrawn' THEN
    RETURN gridex_invoice_groups.manual_line_receipt_v1(line, true) || jsonb_build_object('draftReopened', false);
  END IF;
  -- Prisberäkningen låses före raden, i samma ordning som när prisberäkningen låses.
  IF line.status = 'applied' THEN
    used_run := line.applied_pricing_run_id;
    PERFORM gridex_invoice_groups.reopen_unapproved_pricing_run_v1(p_company_id, used_run, p_actor_user_id, 'manual_invoice_line_withdrawn');
  END IF;
  SELECT * INTO line FROM gridex_invoice_groups.manual_invoice_lines m WHERE m.id = p_line_id FOR UPDATE;
  IF line.status NOT IN ('pending', 'approved') THEN
    RAISE EXCEPTION 'manual_invoice_line_state_changed' USING ERRCODE = '55000';
  END IF;
  previous := line.status;
  UPDATE gridex_invoice_groups.manual_invoice_lines m SET status = 'withdrawn', withdrawn_by = p_actor_user_id,
    withdrawn_at = clock_timestamp(), withdrawal_reason = reason_value WHERE m.id = line.id RETURNING * INTO line;
  PERFORM gridex_invoice_groups.manual_line_audit_v1(line, p_actor_user_id, 'invoice.manual_line_withdrawn', previous, reason_value, used_run);
  RETURN gridex_invoice_groups.manual_line_receipt_v1(line, false) || jsonb_build_object('draftReopened', used_run IS NOT NULL);
END
$$;

-- 6. Ta med en attesterad rad på det utkast som väntar på godkännande: utkastet återkallas och bereds på nytt.
CREATE FUNCTION gridex_invoice_groups.manual_line_open_draft_v1(p_company uuid, p_customer uuid, p_contract uuid) RETURNS uuid
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT i.pricing_run_id FROM public.invoice_export_items i
  JOIN public.customer_invoices c ON (c.company_id, c.invoice_export_item_id) = (i.company_id, i.id)
  JOIN public.pricing_runs r ON (r.company_id, r.id) = (i.company_id, i.pricing_run_id)
  JOIN public.billing_underlays u ON (u.company_id, u.id) = (r.company_id, r.billing_underlay_id)
  WHERE i.company_id = p_company AND i.customer_id = p_customer AND coalesce(u.customer_contract_id, u.contract_id) = p_contract
    AND i.status = 'pending' AND c.status = 'draft' AND i.export_file_id IS NULL AND r.status = 'locked'
    AND i.metadata #>> '{approval,status}' IS DISTINCT FROM 'approved'
    AND r.energy_direction = 'consumption' AND r.settlement_type = 'invoice'
    AND NOT coalesce(u.payload, '{}'::jsonb) ? 'estimate'
  ORDER BY r.billing_period_start DESC NULLS LAST, r.locked_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_open_draft_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_include_manual_invoice_line_v1(p_company_id uuid, p_customer_id uuid, p_line_id uuid,
    p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  line gridex_invoice_groups.manual_invoice_lines%ROWTYPE;
  draft_run uuid;
BEGIN
  PERFORM gridex_invoice_groups.manual_line_actor_v1(p_company_id, p_actor_user_id,
    ARRAY['billing_underlay.write', 'billing_adjustment.full_credit_decide']);
  SELECT * INTO line FROM gridex_invoice_groups.manual_invoice_lines m
  WHERE (m.company_id, m.customer_id, m.id) = (p_company_id, p_customer_id, p_line_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual_invoice_line_missing' USING ERRCODE = 'P0002';
  END IF;
  IF line.status <> 'approved' THEN
    RAISE EXCEPTION 'manual_invoice_line_state_changed' USING ERRCODE = '55000';
  END IF;
  draft_run := gridex_invoice_groups.manual_line_open_draft_v1(p_company_id, p_customer_id, line.customer_contract_id);
  IF draft_run IS NULL THEN
    RAISE EXCEPTION 'manual_invoice_line_draft_missing' USING ERRCODE = 'P0002';
  END IF;
  PERFORM gridex_invoice_groups.reopen_unapproved_pricing_run_v1(p_company_id, draft_run, p_actor_user_id, 'manual_invoice_line_added');
  PERFORM gridex_invoice_groups.manual_line_audit_v1(line, p_actor_user_id, 'invoice.manual_line_draft_reopened', line.status, NULL, draft_run);
  RETURN gridex_invoice_groups.manual_line_receipt_v1(line, false) || jsonb_build_object('draftReopened', true);
END
$$;

-- 7. Prisberäkningens läsning: attesterade, oanvända rader för underlagets kund och avtal.
CREATE FUNCTION public.gridex_manual_invoice_lines_for_pricing_v1(p_company_id uuid, p_billing_underlay_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'manual_invoice_line_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'description', m.description,
      'amountExVat', m.amount_ex_vat, 'vatRate', m.vat_rate) ORDER BY m.decided_at, m.id), '[]'::jsonb)
    FROM public.billing_underlays u JOIN gridex_invoice_groups.manual_invoice_lines m
      ON (m.company_id, m.customer_id, m.customer_contract_id) = (u.company_id, u.customer_id, coalesce(u.customer_contract_id, u.contract_id))
    WHERE (u.company_id, u.id) = (p_company_id, p_billing_underlay_id) AND m.status = 'approved'
      AND u.energy_direction = 'consumption' AND u.settlement_type = 'invoice');
END
$$;

-- 8. Personalens lista för en kund.
CREATE FUNCTION public.gridex_list_manual_invoice_lines_v1(p_company_id uuid, p_customer_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'manual_invoice_line_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'lineId', m.id, 'contractId', m.customer_contract_id, 'contractNumber', k.contract_number, 'kind', m.kind,
      'description', m.description, 'amountExVat', m.amount_ex_vat, 'vatRate', m.vat_rate, 'reason', m.reason,
      'supportKind', m.support_kind, 'supportReference', m.support_reference, 'status', m.status,
      'createdBy', m.created_by, 'createdByLabel', m.created_by_label, 'createdAt', m.created_at,
      'decidedByLabel', m.decided_by_label, 'decidedAt', m.decided_at, 'decisionReason', m.decision_reason,
      'withdrawnAt', m.withdrawn_at, 'withdrawalReason', m.withdrawal_reason, 'appliedAt', m.applied_at,
      'invoiceNumber', used.invoice_number,
      'draftAvailable', m.status = 'approved' AND gridex_invoice_groups.manual_line_open_draft_v1(m.company_id, m.customer_id, m.customer_contract_id) IS NOT NULL,
      'withdrawable', m.status IN ('pending', 'approved') OR (m.status = 'applied' AND used.open IS NOT FALSE
        AND NOT EXISTS (SELECT FROM gridex_invoice_groups.sources s JOIN public.pricing_runs r ON (r.company_id, r.billing_underlay_id) = (s.company_id, s.billing_underlay_id)
          WHERE r.company_id = m.company_id AND r.id = m.applied_pricing_run_id))
    ) ORDER BY m.created_at DESC, m.id), '[]'::jsonb)
    FROM gridex_invoice_groups.manual_invoice_lines m
    JOIN public.customer_contracts k ON (k.company_id, k.id) = (m.company_id, m.customer_contract_id)
    LEFT JOIN LATERAL (
      SELECT c.invoice_number, i.status = 'pending' AND c.status = 'draft' AND i.export_file_id IS NULL
        AND i.metadata #>> '{approval,status}' IS DISTINCT FROM 'approved' AS open
      FROM public.invoice_export_items i JOIN public.customer_invoices c ON (c.company_id, c.invoice_export_item_id) = (i.company_id, i.id)
      WHERE i.company_id = m.company_id AND i.pricing_run_id = m.applied_pricing_run_id AND i.status <> 'cancelled' LIMIT 1
    ) used ON true
    WHERE (m.company_id, m.customer_id) = (p_company_id, p_customer_id));
END
$$;

DO $grants$
DECLARE
  signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.gridex_create_manual_invoice_line_v1(uuid,uuid,uuid,uuid,uuid,text,text,numeric,numeric,text,text,text)',
    'public.gridex_decide_manual_invoice_line_v1(uuid,uuid,uuid,uuid,text,text)',
    'public.gridex_withdraw_manual_invoice_line_v1(uuid,uuid,uuid,uuid,text)',
    'public.gridex_include_manual_invoice_line_v1(uuid,uuid,uuid,uuid)',
    'public.gridex_manual_invoice_lines_for_pricing_v1(uuid,uuid)',
    'public.gridex_list_manual_invoice_lines_v1(uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', signature::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', signature::regprocedure);
  END LOOP;
END
$grants$;

COMMIT;
