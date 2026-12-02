-- GDPR erasure case flow in OPS (owner decision 2026-12-02,
-- docs/gdpr/erasure-flow.md). No background jobs, no external messages.
--
-- 1. Permission customers.erasure.execute for case handlers and admins
--    (operations_manager, operations_agent, super_admin, company_admin, admin).
--    gridex_staff_role_profile_v1 is redefined identical to
--    lib/admin/accessModel.ts plus the new permission.
-- 2. customer_erasure_cases: one documented case per request, tenant bound,
--    with Gridex' role (controller/processor), the controller's instruction
--    when Gridex is processor, the inventory, the decided plan and its outcome.
-- 3. gridex_customer_erasure_plan_v1 derives the per-category plan from the
--    existing gates (legal hold, ongoing relationship, accounting retention via
--    gridex_customer_retention_until_v1). Accounting, contract, market, case
--    and audit records are always retained.
-- 4. Execution applies only the decided categories, re-checks the plan
--    (stale plan refuses), anonymises identity through
--    gridex_anonymize_customer_v1, queues storage objects for removal by the
--    calling server action and appends the erasure ledger.
-- 5. customer_erasure_ledger (append-only, no personal data) guards against
--    restored backups: write guards refuse to bring erased data back, a scan
--    lists customers whose stored data violates the ledger, re-apply restores
--    the erasure, and export/import carries the ledger across a full restore.
-- Every command is SECURITY DEFINER, EXECUTE only for service_role, checks the
-- actor's customers.erasure.execute permission in the company and writes an
-- audit_logs row without the erased values.

-- 1. Permission -------------------------------------------------------------

INSERT INTO public.permissions (key, name, description, category, is_active)
VALUES ('customers.erasure.execute', 'Radera/anonymisera kunduppgifter (GDPR)',
  'Handläggare och administratörer registrerar raderingsbegäran, dokumenterar beslut och verkställer radering/anonymisering enligt lagringsreglerna.',
  'Kund', true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key, effect)
SELECT r.id, r.key, p.id, p.key, 'allow'
FROM public.roles r
JOIN public.permissions p ON p.key = 'customers.erasure.execute'
WHERE r.key IN ('operations_manager', 'operations_agent', 'super_admin', 'company_admin', 'admin')
  AND NOT EXISTS (
    SELECT 1 FROM public.role_permissions existing
    WHERE existing.role_id = r.id AND (existing.permission_id = p.id OR existing.permission_key = p.key)
  );

CREATE OR REPLACE FUNCTION public.gridex_staff_role_profile_v1(p_role_key text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog AS $profile$
SELECT coalesce(array_agg(value ORDER BY value), ARRAY[]::text[])
FROM jsonb_array_elements_text(coalesce(('{"super_admin":["audit.read","billing_underlay.export","billing_underlay.read","cases.read","cases.write","communication.read","communication.send","contracts.read","contracts.write","customers.erasure.execute","customers.move_out.register","customers.read","customers.write","documents.read","documents.write","integrations.read","integrations.write","masterdata.read","masterdata.write","metering.read","metering.write","metering_points.read","metering_points.write","partner_exports.read","partner_exports.write","permissions.manage","poa.read","poa.write","pricing.publish","pricing.read","pricing.write","reports.read","roles.manage","sites.read","sites.write","switching.read","switching.write","tenants.invite","tenants.read","tenants.write","users.read","users.write","whitelabel.read","whitelabel.write"],"white_label_platform_admin":["audit.read","communication.read","communication.send","reports.read","tenants.invite","tenants.read","users.read","users.write","whitelabel.read","whitelabel.write"],"company_admin":["audit.read","billing_underlay.export","billing_underlay.read","cases.read","cases.write","communication.read","communication.send","contracts.read","contracts.write","customers.erasure.execute","customers.move_out.register","customers.read","customers.write","documents.read","documents.write","integrations.read","integrations.write","masterdata.read","masterdata.write","metering.read","metering.write","metering_points.read","metering_points.write","partner_exports.read","partner_exports.write","poa.read","poa.write","pricing.read","pricing.write","reports.read","sites.read","sites.write","switching.read","switching.write","tenants.invite","users.read","users.write"],"admin":["audit.read","billing_underlay.export","billing_underlay.read","cases.read","cases.write","communication.read","communication.send","contracts.read","contracts.write","customers.erasure.execute","customers.move_out.register","customers.read","customers.write","documents.read","documents.write","integrations.read","integrations.write","masterdata.read","masterdata.write","metering.read","metering.write","metering_points.read","metering_points.write","partner_exports.read","partner_exports.write","poa.read","poa.write","pricing.read","pricing.write","reports.read","sites.read","sites.write","switching.read","switching.write","users.read"],"operations_manager":["audit.read","billing_underlay.export","billing_underlay.read","communication.read","communication.send","customers.erasure.execute","customers.move_out.register","customers.read","customers.write","documents.read","documents.write","masterdata.read","masterdata.write","metering.read","metering.write","metering_points.read","metering_points.write","partner_exports.read","partner_exports.write","poa.read","poa.write","reports.read","sites.read","sites.write","switching.read","switching.write"],"operations_agent":["billing_underlay.export","billing_underlay.read","communication.read","customers.erasure.execute","customers.move_out.register","customers.read","customers.write","documents.read","documents.write","masterdata.read","masterdata.write","metering.read","metering.write","metering_points.read","metering_points.write","partner_exports.read","partner_exports.write","poa.read","poa.write","reports.read","sites.read","sites.write","switching.read","switching.write"],"customer_service_manager":["audit.read","billing_underlay.read","cases.read","cases.write","communication.read","communication.send","contracts.read","customers.read","customers.write","documents.read","documents.write","masterdata.read","metering.read","metering_points.read","partner_exports.read","poa.read","reports.read","sites.read","switching.read","users.read"],"customer_service_agent":["billing_underlay.read","cases.read","cases.write","communication.read","contracts.read","customers.read","documents.read","documents.write","masterdata.read","metering.read","metering_points.read","poa.read","reports.read","sites.read","switching.read"],"pricing_manager":["audit.read","contracts.read","contracts.write","customers.read","pricing.read","pricing.write","reports.read"],"pricing_approver":["audit.read","contracts.read","pricing.publish","pricing.read","reports.read"],"compliance_manager":["audit.read","billing_underlay.read","cases.read","communication.read","contracts.read","customers.read","documents.read","masterdata.read","metering.read","metering_points.read","partner_exports.read","poa.read","pricing.read","reports.read","sites.read","switching.read","users.read"],"sales_manager":["cases.read","cases.write","communication.read","communication.send","contracts.read","customers.read","customers.write","documents.read","documents.write","poa.read","reports.read","users.read"],"partner_manager":["audit.read","billing_underlay.read","communication.read","customers.read","documents.read","integrations.read","integrations.write","masterdata.read","metering.read","partner_exports.read","partner_exports.write","reports.read","sites.read","switching.read"],"finance_readonly":["audit.read","billing_underlay.read","contracts.read","customers.read","partner_exports.read","pricing.read","reports.read"],"executive_readonly":["audit.read","billing_underlay.read","communication.read","contracts.read","customers.read","metering.read","partner_exports.read","pricing.read","reports.read","switching.read","users.read"],"partner_api_user":["partner_exports.read"]}'::jsonb)->p_role_key, '[]'::jsonb)) AS value;
$profile$;
REVOKE ALL ON FUNCTION public.gridex_staff_role_profile_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_staff_role_profile_v1(text) TO service_role;

-- 2. Tables -----------------------------------------------------------------

CREATE TABLE public.customer_erasure_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  case_reference text NOT NULL CHECK (case_reference ~ '^GDPR-[0-9]{8}-[0-9A-F]{8}$'),
  status text NOT NULL DEFAULT 'assessed'
    CHECK (status IN ('assessed', 'decided', 'executing', 'completed', 'rejected', 'cancelled')),
  request_channel text NOT NULL CHECK (request_channel IN ('customer', 'controller', 'other')),
  gridex_role text NOT NULL CHECK (gridex_role IN ('controller', 'processor')),
  request_reference text CHECK (request_reference IS NULL OR length(request_reference) BETWEEN 1 AND 120),
  received_at date NOT NULL,
  inventory jsonb NOT NULL CHECK (jsonb_typeof(inventory) = 'object'),
  assessed_at timestamptz NOT NULL DEFAULT now(),
  instruction jsonb CHECK (instruction IS NULL OR jsonb_typeof(instruction) = 'object'),
  instruction_recorded_at timestamptz,
  instruction_recorded_by uuid,
  decision_outcome text CHECK (decision_outcome IN ('execute', 'reject')),
  decision_rationale text CHECK (decision_rationale IS NULL OR length(decision_rationale) BETWEEN 10 AND 2000),
  decision_plan jsonb,
  decided_at timestamptz,
  decided_by uuid,
  executed_at timestamptz,
  executed_by uuid,
  closed_at timestamptz,
  closed_by uuid,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 5 AND 500),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_erasure_cases_customer_fk FOREIGN KEY (customer_id, company_id)
    REFERENCES public.customers (id, company_id),
  CONSTRAINT customer_erasure_cases_reference_uk UNIQUE (company_id, case_reference),
  CONSTRAINT customer_erasure_cases_id_company_uk UNIQUE (id, company_id),
  -- Gridex as processor acts only on the controller's recorded instruction.
  CONSTRAINT customer_erasure_cases_processor_instruction CHECK (
    decision_outcome IS NULL OR gridex_role = 'controller' OR instruction IS NOT NULL),
  CONSTRAINT customer_erasure_cases_decision_complete CHECK (
    (decision_outcome IS NULL) = (decided_at IS NULL)
    AND (decision_outcome IS NULL OR (decided_by IS NOT NULL AND decision_rationale IS NOT NULL))),
  CONSTRAINT customer_erasure_cases_state CHECK (
    (status = 'assessed' AND decision_outcome IS NULL)
    OR (status IN ('decided', 'executing', 'completed') AND decision_outcome = 'execute' AND decision_plan IS NOT NULL)
    OR (status = 'rejected' AND decision_outcome = 'reject')
    OR (status = 'cancelled' AND cancel_reason IS NOT NULL)),
  CONSTRAINT customer_erasure_cases_executed CHECK (
    (status IN ('executing', 'completed')) = (executed_at IS NOT NULL AND executed_by IS NOT NULL))
);
CREATE UNIQUE INDEX customer_erasure_cases_one_open_uidx
  ON public.customer_erasure_cases (company_id, customer_id)
  WHERE status IN ('assessed', 'decided', 'executing');
CREATE INDEX customer_erasure_cases_company_created_idx
  ON public.customer_erasure_cases (company_id, created_at DESC, id DESC);

COMMENT ON TABLE public.customer_erasure_cases IS
  'GDPR erasure cases (docs/gdpr/erasure-flow.md). Written only by the gridex_*_customer_erasure_* commands.';

CREATE TABLE public.customer_erasure_storage_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  case_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('support_attachments', 'supporting_documents')),
  source_table text NOT NULL CHECK (source_table IN ('customer_case_attachments', 'customer_documents')),
  source_id uuid NOT NULL,
  bucket text NOT NULL CHECK (length(bucket) BETWEEN 1 AND 100),
  storage_path text CHECK (storage_path IS NULL OR length(storage_path) BETWEEN 1 AND 1024),
  path_sha256 text NOT NULL CHECK (path_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'removed', 'missing', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 200),
  confirmed_at timestamptz,
  confirmed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_erasure_storage_objects_customer_fk FOREIGN KEY (customer_id, company_id)
    REFERENCES public.customers (id, company_id),
  -- The path is kept only until the object is confirmed gone; the hash remains.
  CONSTRAINT customer_erasure_storage_objects_path_state CHECK (
    (status IN ('removed', 'missing')) = (storage_path IS NULL)
    AND (status IN ('removed', 'missing')) = (confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL))
);
CREATE INDEX customer_erasure_storage_objects_case_idx
  ON public.customer_erasure_storage_objects (company_id, case_id, status);

CREATE TABLE public.customer_erasure_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  case_id uuid NOT NULL,
  case_reference text NOT NULL CHECK (case_reference ~ '^GDPR-[0-9]{8}-[0-9A-F]{8}$'),
  categories text[] NOT NULL CHECK (
    cardinality(categories) >= 1
    AND categories <@ ARRAY['identity_master', 'contact_channels', 'portal_access', 'internal_notes',
      'support_attachments', 'supporting_documents', 'projections']::text[]),
  executed_at timestamptz NOT NULL,
  executed_by uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('execution', 'import')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_erasure_ledger_customer_fk FOREIGN KEY (customer_id, company_id)
    REFERENCES public.customers (id, company_id),
  CONSTRAINT customer_erasure_ledger_entry_uk UNIQUE (company_id, customer_id, case_id)
);
CREATE INDEX customer_erasure_ledger_customer_idx ON public.customer_erasure_ledger (customer_id);

COMMENT ON TABLE public.customer_erasure_ledger IS
  'Append-only GDPR erasure ledger without personal data. Guards customer writes and survives restores via export/import.';

ALTER TABLE public.customer_erasure_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_erasure_storage_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_erasure_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_erasure_cases, public.customer_erasure_storage_objects, public.customer_erasure_ledger
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.customer_erasure_cases, public.customer_erasure_storage_objects, public.customer_erasure_ledger
  TO service_role;

CREATE FUNCTION public.gridex_customer_erasure_ledger_append_only_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_erasure_ledger_append_only';
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_ledger_append_only_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER customer_erasure_ledger_append_only BEFORE UPDATE OR DELETE ON public.customer_erasure_ledger
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_erasure_ledger_append_only_v1();
CREATE TRIGGER customer_erasure_ledger_no_truncate BEFORE TRUNCATE ON public.customer_erasure_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_customer_erasure_ledger_append_only_v1();

-- 3. Internal helpers (no EXECUTE for any API role) -------------------------

CREATE FUNCTION public.gridex_customer_erasure_assert_actor_v1(p_company_id uuid, p_actor_user_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_erasure_service_role_required';
  END IF;
  IF p_company_id IS NULL OR p_actor_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_payload_invalid';
  END IF;
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.erasure.execute') IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_erasure_permission_required';
  END IF;
END $$;

CREATE FUNCTION public.gridex_customer_erasure_audit_v1(
  p_company_id uuid, p_actor_user_id uuid, p_entity_type text, p_entity_id uuid, p_action text, p_metadata jsonb
) RETURNS void LANGUAGE sql SET search_path = pg_catalog AS $$
  INSERT INTO public.audit_logs (actor_user_id, company_id, entity_type, entity_id, action, metadata)
  VALUES (p_actor_user_id, p_company_id, p_entity_type, p_entity_id::text, p_action, coalesce(p_metadata, '{}'::jsonb));
$$;

-- Documents that are contract, power-of-attorney or accounting evidence.
CREATE FUNCTION public.gridex_customer_erasure_document_class_v1(d public.customer_documents)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN d.document_type = 'invoice_pdf' THEN 'accounting_records'
    WHEN d.contract_id IS NOT NULL OR d.customer_contract_id IS NOT NULL OR d.power_of_attorney_id IS NOT NULL
      OR d.document_type IN ('power_of_attorney', 'signed_contract_pdf', 'complete_agreement') THEN 'legal_documents'
    ELSE 'supporting_documents' END
$$;

CREATE FUNCTION public.gridex_customer_erasure_plan_v1(p_company_id uuid, p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  c public.customers%rowtype;
  v_active boolean;
  v_supply boolean;
  v_unsettled boolean;
  v_blocked text;
  v_retention_until date;
  v_retention_ended boolean;
  v_counts jsonb;
  v_key text;
  v_count bigint;
  v_action text;
  v_reason text;
  v_until date;
  v_categories jsonb := '[]'::jsonb;
  v_erasable text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO c FROM public.customers WHERE id = p_customer_id AND company_id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_not_found_for_tenant';
  END IF;

  -- Same gates as gridex_anonymize_customer_v1.
  v_active := c.status NOT IN ('archived', 'moved', 'inactive', 'terminated');
  v_supply := EXISTS (
    SELECT 1 FROM public.customer_supply_periods p
    WHERE p.customer_id = c.id AND p.status IN ('active', 'confirmed_by_grid_owner')
      AND (coalesce(p.actual_end_date, p.end_date) IS NULL OR coalesce(p.actual_end_date, p.end_date) >= current_date));
  v_unsettled := EXISTS (
    SELECT 1 FROM public.customer_invoices i
    WHERE i.customer_id = c.id AND i.status IN ('draft', 'issued', 'sent', 'overdue', 'failed'));
  v_retention_until := public.gridex_customer_retention_until_v1(c.id);
  v_retention_ended := v_retention_until IS NULL OR current_date >= v_retention_until;
  v_blocked := CASE WHEN c.legal_hold THEN 'legal_hold'
    WHEN v_active OR v_supply OR v_unsettled THEN 'ongoing_relationship' END;

  v_counts := jsonb_build_object(
    'identity_master',
      (CASE WHEN c.first_name IS NOT NULL OR c.last_name IS NOT NULL OR c.personal_number IS NOT NULL
         OR c.identity_number IS NOT NULL OR c.org_number IS NOT NULL OR c.organization_number IS NOT NULL
         OR c.apartment_number IS NOT NULL OR c.billing_street IS NOT NULL OR c.billing_postal_code IS NOT NULL
         OR c.billing_city IS NOT NULL OR c.metadata <> '{}'::jsonb OR c.anonymized_at IS NULL THEN 1 ELSE 0 END)
      + (SELECT count(*) FROM public.customer_addresses a WHERE a.customer_id = c.id AND a.company_id = c.company_id
           AND (a.street_1 IS NOT NULL OR a.street_2 IS NOT NULL OR a.postal_code IS NOT NULL OR a.city IS NOT NULL)),
    'contact_channels',
      (CASE WHEN c.email IS NOT NULL OR c.invoice_email IS NOT NULL OR c.phone IS NOT NULL THEN 1 ELSE 0 END)
      + (SELECT count(*) FROM public.customer_contacts x WHERE x.customer_id = c.id AND x.company_id = c.company_id
           AND (x.name IS NOT NULL OR x.email IS NOT NULL OR x.phone IS NOT NULL OR x.title IS NOT NULL)),
    'portal_access',
      (SELECT count(*) FROM public.customer_portal_accounts x WHERE x.customer_id = c.id AND x.company_id = c.company_id
         AND (x.email IS NOT NULL OR x.user_email IS NOT NULL OR x.is_active OR x.verified_identity_snapshot <> '{}'::jsonb))
      + (SELECT count(*) FROM public.customer_portal_identities x WHERE x.customer_id = c.id AND x.company_id = c.company_id
           AND (x.email IS NOT NULL OR x.verified_identifier_hash IS NOT NULL OR x.status NOT IN ('disabled', 'rejected'))),
    'internal_notes',
      (SELECT count(*) FROM public.customer_internal_notes x WHERE x.customer_id = c.id AND x.company_id = c.company_id
         AND (x.body NOT IN ('[Anteckning borttagen vid anonymisering]', '[Anteckning borttagen vid radering]')
              OR x.note IS NOT NULL OR x.metadata <> '{}'::jsonb)),
    'support_attachments',
      (SELECT count(*) FROM public.customer_case_attachments x WHERE x.customer_id = c.id AND x.company_id = c.company_id),
    'supporting_documents',
      (SELECT count(*) FROM public.customer_documents x WHERE x.customer_id = c.id AND x.company_id = c.company_id
         AND public.gridex_customer_erasure_document_class_v1(x) = 'supporting_documents'),
    'projections',
      (SELECT count(*) FROM public.customer_readiness_snapshots x WHERE x.customer_id = c.id AND x.company_id = c.company_id),
    'accounting_records',
      (SELECT count(*) FROM public.customer_invoices x WHERE x.customer_id = c.id AND x.company_id = c.company_id)
      + (SELECT count(*) FROM public.customer_billing_profile_revisions x WHERE x.customer_id = c.id AND x.company_id = c.company_id)
      + (SELECT count(*) FROM public.customer_documents x WHERE x.customer_id = c.id AND x.company_id = c.company_id
           AND public.gridex_customer_erasure_document_class_v1(x) = 'accounting_records'),
    'legal_documents',
      (SELECT count(*) FROM public.customer_contracts x WHERE x.customer_id = c.id AND x.company_id = c.company_id)
      + (SELECT count(*) FROM public.customer_documents x WHERE x.customer_id = c.id AND x.company_id = c.company_id
           AND public.gridex_customer_erasure_document_class_v1(x) = 'legal_documents'),
    'market_and_supply',
      (SELECT count(*) FROM public.customer_supply_periods x WHERE x.customer_id = c.id AND x.company_id = c.company_id)
      + (SELECT count(*) FROM public.customer_sites x WHERE x.customer_id = c.id AND x.company_id = c.company_id),
    'case_history',
      (SELECT count(*) FROM public.customer_cases x WHERE x.customer_id = c.id AND x.company_id = c.company_id),
    'audit_trail',
      (SELECT count(*) FROM public.audit_logs x WHERE x.company_id = c.company_id AND x.entity_type = 'customer'
         AND x.entity_id = c.id::text)
  );

  FOREACH v_key IN ARRAY ARRAY['identity_master', 'contact_channels', 'portal_access', 'internal_notes',
    'support_attachments', 'supporting_documents', 'projections', 'accounting_records', 'legal_documents',
    'market_and_supply', 'case_history', 'audit_trail'] LOOP
    v_count := (v_counts ->> v_key)::bigint;
    v_reason := NULL;
    v_until := NULL;
    IF v_key = 'identity_master' THEN
      IF v_count = 0 THEN
        v_action := CASE WHEN c.anonymized_at IS NOT NULL THEN 'done' ELSE 'none' END;
      ELSIF v_blocked IS NOT NULL THEN
        v_action := 'retain'; v_reason := v_blocked;
      ELSIF NOT v_retention_ended THEN
        v_action := 'retain'; v_reason := 'accounting_retention'; v_until := v_retention_until;
      ELSE
        v_action := 'anonymize';
      END IF;
    ELSIF v_key IN ('contact_channels', 'portal_access', 'internal_notes', 'support_attachments',
                    'supporting_documents', 'projections') THEN
      IF v_count = 0 THEN v_action := 'none';
      ELSIF v_blocked IS NOT NULL THEN v_action := 'retain'; v_reason := v_blocked;
      ELSE v_action := 'erase';
      END IF;
    ELSE
      v_action := CASE WHEN v_count = 0 THEN 'none' ELSE 'retain' END;
      v_reason := CASE v_key
        WHEN 'accounting_records' THEN 'bookkeeping_act_seven_years'
        WHEN 'legal_documents' THEN 'contract_and_poa_evidence'
        WHEN 'market_and_supply' THEN 'market_process_evidence'
        WHEN 'case_history' THEN 'case_evidence'
        ELSE 'audit_trail' END;
      IF v_key = 'accounting_records' AND v_count > 0 THEN v_until := v_retention_until; END IF;
    END IF;
    IF v_action IN ('erase', 'anonymize') THEN v_erasable := v_erasable || v_key; END IF;
    v_categories := v_categories || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'key', v_key, 'count', v_count, 'action', v_action, 'reason', v_reason, 'retainUntil', v_until)));
  END LOOP;

  RETURN jsonb_build_object(
    'customerId', c.id,
    'customerNumber', c.customer_number,
    'customerStatus', c.status,
    'legalHold', c.legal_hold,
    'anonymizedAt', c.anonymized_at,
    'blockedReason', v_blocked,
    'retentionUntil', v_retention_until,
    'retentionEnded', v_retention_ended,
    'categories', v_categories,
    'erasable', to_jsonb(v_erasable),
    'assessedAt', statement_timestamp());
END $$;

CREATE FUNCTION public.gridex_customer_erasure_plan_actions_v1(p_plan jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(jsonb_object_agg(x ->> 'key', x ->> 'action'), '{}'::jsonb)
  FROM jsonb_array_elements(coalesce(p_plan -> 'categories', '[]'::jsonb)) x
$$;

-- Applies the given categories. Identity first: gridex_anonymize_customer_v1
-- clears the customer row before the narrower steps run, so the reactivation
-- guard never sees a half-scrubbed row on re-apply. Returns queued objects.
CREATE FUNCTION public.gridex_customer_erasure_apply_v1(
  p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_case_id uuid, p_categories text[]
) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_objects jsonb := '[]'::jsonb;
  v_queued jsonb;
BEGIN
  IF 'identity_master' = ANY (p_categories) THEN
    PERFORM public.gridex_anonymize_customer_v1(p_company_id, p_customer_id, p_actor_user_id);
  END IF;

  IF 'contact_channels' = ANY (p_categories) THEN
    UPDATE public.customers SET email = NULL, invoice_email = NULL, phone = NULL, updated_at = now()
    WHERE id = p_customer_id AND company_id = p_company_id
      AND (email IS NOT NULL OR invoice_email IS NOT NULL OR phone IS NOT NULL);
    UPDATE public.customer_contacts SET name = NULL, email = NULL, phone = NULL, title = NULL, metadata = '{}'::jsonb, updated_at = now()
    WHERE customer_id = p_customer_id AND company_id = p_company_id
      AND (name IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL OR title IS NOT NULL OR metadata <> '{}'::jsonb);
  END IF;

  IF 'portal_access' = ANY (p_categories) THEN
    UPDATE public.customer_portal_accounts
    SET email = NULL, user_email = NULL, verified_identity_snapshot = '{}'::jsonb, metadata = '{}'::jsonb,
        is_active = false, updated_at = now()
    WHERE customer_id = p_customer_id AND company_id = p_company_id;
    UPDATE public.customer_portal_identities
    SET email = NULL, verified_identifier_hash = NULL, metadata = '{}'::jsonb, status = 'disabled', updated_at = now()
    WHERE customer_id = p_customer_id AND company_id = p_company_id;
  END IF;

  IF 'internal_notes' = ANY (p_categories) THEN
    UPDATE public.customer_internal_notes
    SET body = '[Anteckning borttagen vid radering]', note = NULL, metadata = '{}'::jsonb, updated_at = now()
    WHERE customer_id = p_customer_id AND company_id = p_company_id
      AND (body NOT IN ('[Anteckning borttagen vid anonymisering]', '[Anteckning borttagen vid radering]')
           OR note IS NOT NULL OR metadata <> '{}'::jsonb);
  END IF;

  IF 'support_attachments' = ANY (p_categories) THEN
    WITH removed AS (
      DELETE FROM public.customer_case_attachments a
      WHERE a.customer_id = p_customer_id AND a.company_id = p_company_id
      RETURNING a.id, a.storage_path
    ), queued AS (
      INSERT INTO public.customer_erasure_storage_objects
        (company_id, customer_id, case_id, category, source_table, source_id, bucket, storage_path, path_sha256)
      SELECT p_company_id, p_customer_id, p_case_id, 'support_attachments', 'customer_case_attachments', r.id,
        'support-case-attachments', r.storage_path, encode(sha256(convert_to(r.storage_path, 'UTF8')), 'hex')
      FROM removed r
      RETURNING id, bucket, storage_path
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('objectId', q.id, 'bucket', q.bucket, 'path', q.storage_path)), '[]'::jsonb)
    INTO v_queued FROM queued q;
    v_objects := v_objects || v_queued;
  END IF;

  IF 'supporting_documents' = ANY (p_categories) THEN
    WITH removed AS (
      DELETE FROM public.customer_documents d
      WHERE d.customer_id = p_customer_id AND d.company_id = p_company_id
        AND public.gridex_customer_erasure_document_class_v1(d) = 'supporting_documents'
      RETURNING d.id, coalesce(nullif(btrim(d.storage_bucket), ''), 'customer-documents') AS bucket,
        nullif(btrim(coalesce(d.storage_key, d.file_path)), '') AS path
    ), queued AS (
      INSERT INTO public.customer_erasure_storage_objects
        (company_id, customer_id, case_id, category, source_table, source_id, bucket, storage_path, path_sha256)
      SELECT p_company_id, p_customer_id, p_case_id, 'supporting_documents', 'customer_documents', r.id,
        r.bucket, r.path, encode(sha256(convert_to(r.path, 'UTF8')), 'hex')
      FROM removed r WHERE r.path IS NOT NULL
      RETURNING id, bucket, storage_path
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('objectId', q.id, 'bucket', q.bucket, 'path', q.storage_path)), '[]'::jsonb)
    INTO v_queued FROM queued q;
    v_objects := v_objects || v_queued;
  END IF;

  IF 'projections' = ANY (p_categories) THEN
    DELETE FROM public.customer_readiness_snapshots
    WHERE customer_id = p_customer_id AND company_id = p_company_id;
  END IF;

  RETURN v_objects;
END $$;

-- Ledger categories whose stored data currently contradicts the erasure.
CREATE FUNCTION public.gridex_customer_erasure_violations_v1(p_company_id uuid, p_customer_id uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  c public.customers%rowtype;
  v_ledger text[];
  v_executed_at timestamptz;
  v_found text[] := ARRAY[]::text[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT k), ARRAY[]::text[]), max(l.executed_at)
  INTO v_ledger, v_executed_at
  FROM public.customer_erasure_ledger l CROSS JOIN LATERAL unnest(l.categories) k
  WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id;
  IF cardinality(v_ledger) = 0 THEN RETURN v_found; END IF;
  SELECT * INTO c FROM public.customers WHERE id = p_customer_id AND company_id = p_company_id;
  IF NOT FOUND THEN RETURN v_found; END IF;

  IF 'identity_master' = ANY (v_ledger) AND (c.anonymized_at IS NULL OR c.first_name IS NOT NULL OR c.last_name IS NOT NULL
      OR c.personal_number IS NOT NULL OR c.identity_number IS NOT NULL OR c.org_number IS NOT NULL
      OR c.organization_number IS NOT NULL OR c.apartment_number IS NOT NULL OR c.billing_street IS NOT NULL
      OR c.billing_postal_code IS NOT NULL OR c.billing_city IS NOT NULL OR c.email IS NOT NULL
      OR c.invoice_email IS NOT NULL OR c.phone IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.customer_addresses a WHERE a.customer_id = c.id AND a.company_id = c.company_id
                   AND (a.street_1 IS NOT NULL OR a.street_2 IS NOT NULL OR a.postal_code IS NOT NULL OR a.city IS NOT NULL))) THEN
    v_found := v_found || 'identity_master'::text;
  END IF;
  IF 'contact_channels' = ANY (v_ledger) AND (c.email IS NOT NULL OR c.invoice_email IS NOT NULL OR c.phone IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.customer_contacts x WHERE x.customer_id = c.id AND x.company_id = c.company_id
                   AND (x.name IS NOT NULL OR x.email IS NOT NULL OR x.phone IS NOT NULL OR x.title IS NOT NULL))) THEN
    v_found := v_found || 'contact_channels'::text;
  END IF;
  IF 'portal_access' = ANY (v_ledger) AND (
      EXISTS (SELECT 1 FROM public.customer_portal_accounts x WHERE x.customer_id = c.id AND x.company_id = c.company_id
                AND (x.email IS NOT NULL OR x.user_email IS NOT NULL OR x.is_active))
      OR EXISTS (SELECT 1 FROM public.customer_portal_identities x WHERE x.customer_id = c.id AND x.company_id = c.company_id
                   AND (x.email IS NOT NULL OR x.verified_identifier_hash IS NOT NULL OR x.status NOT IN ('disabled', 'rejected')))) THEN
    v_found := v_found || 'portal_access'::text;
  END IF;
  -- Rows created after the erasure are new, legitimate records.
  IF 'internal_notes' = ANY (v_ledger) AND EXISTS (
      SELECT 1 FROM public.customer_internal_notes x WHERE x.customer_id = c.id AND x.company_id = c.company_id
        AND x.created_at <= v_executed_at
        AND (x.body NOT IN ('[Anteckning borttagen vid anonymisering]', '[Anteckning borttagen vid radering]') OR x.note IS NOT NULL)) THEN
    v_found := v_found || 'internal_notes'::text;
  END IF;
  IF 'support_attachments' = ANY (v_ledger) AND EXISTS (
      SELECT 1 FROM public.customer_case_attachments x WHERE x.customer_id = c.id AND x.company_id = c.company_id
        AND x.created_at <= v_executed_at) THEN
    v_found := v_found || 'support_attachments'::text;
  END IF;
  IF 'supporting_documents' = ANY (v_ledger) AND EXISTS (
      SELECT 1 FROM public.customer_documents x WHERE x.customer_id = c.id AND x.company_id = c.company_id
        AND x.created_at <= v_executed_at AND public.gridex_customer_erasure_document_class_v1(x) = 'supporting_documents') THEN
    v_found := v_found || 'supporting_documents'::text;
  END IF;
  IF 'projections' = ANY (v_ledger) AND EXISTS (
      SELECT 1 FROM public.customer_readiness_snapshots x WHERE x.customer_id = c.id AND x.company_id = c.company_id
        AND x.calculated_at <= v_executed_at) THEN
    v_found := v_found || 'projections'::text;
  END IF;
  RETURN v_found;
END $$;

REVOKE ALL ON FUNCTION public.gridex_customer_erasure_assert_actor_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_audit_v1(uuid, uuid, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_document_class_v1(public.customer_documents) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_plan_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_plan_actions_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_apply_v1(uuid, uuid, uuid, uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_violations_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 4. Reactivation guard on write paths --------------------------------------

CREATE FUNCTION public.gridex_customer_erasure_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_customer uuid;
  v_ledger text[];
  v_violation text;
BEGIN
  IF TG_TABLE_NAME = 'customers' THEN
    v_customer := NEW.id;
  ELSE
    v_customer := NEW.customer_id;
  END IF;
  IF v_customer IS NULL THEN RETURN NEW; END IF;
  SELECT coalesce(array_agg(DISTINCT k), ARRAY[]::text[]) INTO v_ledger
  FROM public.customer_erasure_ledger l CROSS JOIN LATERAL unnest(l.categories) k
  WHERE l.customer_id = v_customer;
  IF cardinality(v_ledger) = 0 THEN RETURN NEW; END IF;

  IF TG_TABLE_NAME = 'customers' THEN
    IF 'identity_master' = ANY (v_ledger) AND (NEW.anonymized_at IS NULL OR NEW.first_name IS NOT NULL
        OR NEW.last_name IS NOT NULL OR NEW.personal_number IS NOT NULL OR NEW.identity_number IS NOT NULL
        OR NEW.org_number IS NOT NULL OR NEW.organization_number IS NOT NULL OR NEW.apartment_number IS NOT NULL
        OR NEW.billing_street IS NOT NULL OR NEW.billing_postal_code IS NOT NULL OR NEW.billing_city IS NOT NULL
        OR NEW.email IS NOT NULL OR NEW.invoice_email IS NOT NULL OR NEW.phone IS NOT NULL) THEN
      v_violation := 'identity_master';
    ELSIF 'contact_channels' = ANY (v_ledger)
        AND (NEW.email IS NOT NULL OR NEW.invoice_email IS NOT NULL OR NEW.phone IS NOT NULL) THEN
      v_violation := 'contact_channels';
    END IF;
  ELSIF TG_TABLE_NAME = 'customer_contacts' THEN
    IF ('contact_channels' = ANY (v_ledger) OR 'identity_master' = ANY (v_ledger))
        AND (NEW.name IS NOT NULL OR NEW.email IS NOT NULL OR NEW.phone IS NOT NULL OR NEW.title IS NOT NULL) THEN
      v_violation := 'contact_channels';
    END IF;
  ELSIF TG_TABLE_NAME = 'customer_portal_accounts' THEN
    IF ('portal_access' = ANY (v_ledger) OR 'identity_master' = ANY (v_ledger))
        AND (NEW.email IS NOT NULL OR NEW.user_email IS NOT NULL OR NEW.is_active) THEN
      v_violation := 'portal_access';
    END IF;
  ELSIF TG_TABLE_NAME = 'customer_portal_identities' THEN
    IF ('portal_access' = ANY (v_ledger) OR 'identity_master' = ANY (v_ledger))
        AND (NEW.email IS NOT NULL OR NEW.verified_identifier_hash IS NOT NULL OR NEW.status NOT IN ('disabled', 'rejected')) THEN
      v_violation := 'portal_access';
    END IF;
  END IF;

  IF v_violation IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_erasure_reactivation_blocked',
      DETAIL = v_violation, HINT = 'Kunden finns i raderingsloggen. Återapplicera raderingen i OPS (GDPR) i stället för att skriva tillbaka uppgifterna.';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_guard_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zzz_customer_erasure_guard BEFORE INSERT OR UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_erasure_guard_v1();
CREATE TRIGGER zzz_customer_erasure_guard BEFORE INSERT OR UPDATE ON public.customer_contacts
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_erasure_guard_v1();
CREATE TRIGGER zzz_customer_erasure_guard BEFORE INSERT OR UPDATE ON public.customer_portal_accounts
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_erasure_guard_v1();
CREATE TRIGGER zzz_customer_erasure_guard BEFORE INSERT OR UPDATE ON public.customer_portal_identities
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_erasure_guard_v1();

-- 5. Commands (EXECUTE only for service_role) -------------------------------

CREATE FUNCTION public.gridex_customer_erasure_inventory_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_payload_invalid';
  END IF;
  RETURN public.gridex_customer_erasure_plan_v1(p_company_id, p_customer_id);
END $$;

CREATE FUNCTION public.gridex_register_customer_erasure_case_v1(
  p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_request jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_channel text := p_request ->> 'requestChannel';
  v_role text := p_request ->> 'gridexRole';
  v_reference text := nullif(btrim(coalesce(p_request ->> 'requestReference', '')), '');
  v_received date;
  v_existing uuid;
  v_plan jsonb;
  v_case public.customer_erasure_cases%rowtype;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF p_customer_id IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object'
     OR v_channel IS NULL OR v_channel NOT IN ('customer', 'controller', 'other')
     OR v_role IS NULL OR v_role NOT IN ('controller', 'processor')
     OR length(coalesce(v_reference, '')) > 120
     OR coalesce(p_request ->> 'receivedAt', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_request_invalid';
  END IF;
  v_received := (p_request ->> 'receivedAt')::date;
  IF v_received > current_date THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_request_invalid';
  END IF;

  PERFORM 1 FROM public.customers WHERE id = p_customer_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_not_found_for_tenant';
  END IF;
  SELECT id INTO v_existing FROM public.customer_erasure_cases
  WHERE company_id = p_company_id AND customer_id = p_customer_id AND status IN ('assessed', 'decided', 'executing');
  IF FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'customer_erasure_case_already_open', DETAIL = v_existing::text;
  END IF;

  v_plan := public.gridex_customer_erasure_plan_v1(p_company_id, p_customer_id);
  INSERT INTO public.customer_erasure_cases
    (company_id, customer_id, case_reference, request_channel, gridex_role, request_reference, received_at, inventory, created_by)
  VALUES (p_company_id, p_customer_id,
    'GDPR-' || to_char(current_date, 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    v_channel, v_role, v_reference, v_received, v_plan, p_actor_user_id)
  RETURNING * INTO v_case;

  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.registered', jsonb_build_object('case_reference', v_case.case_reference, 'customer_id', p_customer_id,
      'gridex_role', v_role, 'request_channel', v_channel, 'erasable', v_plan -> 'erasable'));
  RETURN jsonb_build_object('caseId', v_case.id, 'caseReference', v_case.case_reference, 'status', v_case.status,
    'inventory', v_plan);
END $$;

CREATE FUNCTION public.gridex_customer_erasure_lock_case_v1(p_company_id uuid, p_case_id uuid)
RETURNS public.customer_erasure_cases LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE v_case public.customer_erasure_cases%rowtype;
BEGIN
  IF p_case_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_payload_invalid';
  END IF;
  SELECT * INTO v_case FROM public.customer_erasure_cases WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_erasure_case_not_found';
  END IF;
  RETURN v_case;
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_lock_case_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_reassess_customer_erasure_case_v1(p_company_id uuid, p_case_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_plan jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status NOT IN ('assessed', 'decided') THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  v_plan := public.gridex_customer_erasure_plan_v1(p_company_id, v_case.customer_id);
  -- A new assessment withdraws an unexecuted decision; it must be decided again.
  UPDATE public.customer_erasure_cases
  SET status = 'assessed', inventory = v_plan, assessed_at = now(), decision_outcome = NULL, decision_rationale = NULL,
      decision_plan = NULL, decided_at = NULL, decided_by = NULL, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.reassessed', jsonb_build_object('case_reference', v_case.case_reference,
      'previous_status', v_case.status, 'erasable', v_plan -> 'erasable'));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'assessed', 'inventory', v_plan);
END $$;

CREATE FUNCTION public.gridex_record_customer_erasure_instruction_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_instruction jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_reference text := nullif(btrim(coalesce(p_instruction ->> 'reference', '')), '');
  v_action text := p_instruction ->> 'instructedAction';
  v_instruction jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_instruction) IS DISTINCT FROM 'object' OR v_reference IS NULL OR length(v_reference) > 120
     OR v_action IS NULL OR v_action NOT IN ('erase', 'reject')
     OR coalesce(p_instruction ->> 'receivedAt', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_instruction_invalid';
  END IF;
  IF (p_instruction ->> 'receivedAt')::date > current_date THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_instruction_invalid';
  END IF;
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.gridex_role <> 'processor' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_instruction_not_applicable';
  END IF;
  IF v_case.status <> 'assessed' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  v_instruction := jsonb_build_object('reference', v_reference, 'receivedAt', (p_instruction ->> 'receivedAt')::date,
    'instructedAction', v_action);
  UPDATE public.customer_erasure_cases
  SET instruction = v_instruction, instruction_recorded_at = now(), instruction_recorded_by = p_actor_user_id, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.instruction_recorded', jsonb_build_object('case_reference', v_case.case_reference,
      'instruction', v_instruction, 'replaced', v_case.instruction IS NOT NULL));
  RETURN jsonb_build_object('caseId', v_case.id, 'instruction', v_instruction);
END $$;

CREATE FUNCTION public.gridex_decide_customer_erasure_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_decision jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_outcome text := p_decision ->> 'outcome';
  v_rationale text := btrim(coalesce(p_decision ->> 'rationale', ''));
  v_plan jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_decision) IS DISTINCT FROM 'object' OR v_outcome IS NULL OR v_outcome NOT IN ('execute', 'reject')
     OR length(v_rationale) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_decision_invalid';
  END IF;
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status <> 'assessed' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  IF v_case.gridex_role = 'processor' THEN
    IF v_case.instruction IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_controller_instruction_required';
    END IF;
    IF (v_case.instruction ->> 'instructedAction' = 'erase') IS DISTINCT FROM (v_outcome = 'execute') THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_decision_conflicts_with_instruction';
    END IF;
  END IF;

  IF v_outcome = 'execute' THEN
    PERFORM 1 FROM public.customers WHERE id = v_case.customer_id AND company_id = p_company_id FOR UPDATE;
    v_plan := public.gridex_customer_erasure_plan_v1(p_company_id, v_case.customer_id);
    IF jsonb_array_length(v_plan -> 'erasable') = 0 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_nothing_erasable';
    END IF;
    UPDATE public.customer_erasure_cases
    SET status = 'decided', decision_outcome = 'execute', decision_rationale = v_rationale, decision_plan = v_plan,
        inventory = v_plan, decided_at = now(), decided_by = p_actor_user_id, updated_at = now()
    WHERE id = v_case.id;
    PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
      'customer_erasure.decided', jsonb_build_object('case_reference', v_case.case_reference, 'outcome', 'execute',
        'categories', v_plan -> 'erasable', 'gridex_role', v_case.gridex_role,
        'instruction_reference', v_case.instruction ->> 'reference'));
    RETURN jsonb_build_object('caseId', v_case.id, 'status', 'decided', 'plan', v_plan);
  END IF;

  UPDATE public.customer_erasure_cases
  SET status = 'rejected', decision_outcome = 'reject', decision_rationale = v_rationale, decided_at = now(),
      decided_by = p_actor_user_id, closed_at = now(), closed_by = p_actor_user_id, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.rejected', jsonb_build_object('case_reference', v_case.case_reference, 'outcome', 'reject',
      'gridex_role', v_case.gridex_role, 'instruction_reference', v_case.instruction ->> 'reference'));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'rejected');
END $$;

CREATE FUNCTION public.gridex_cancel_customer_erasure_case_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF length(v_reason) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_cancel_reason_invalid';
  END IF;
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status NOT IN ('assessed', 'decided') THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  UPDATE public.customer_erasure_cases
  SET status = 'cancelled', cancel_reason = v_reason, decision_outcome = NULL, decision_rationale = NULL, decision_plan = NULL,
      decided_at = NULL, decided_by = NULL, closed_at = now(), closed_by = p_actor_user_id, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.cancelled', jsonb_build_object('case_reference', v_case.case_reference, 'previous_status', v_case.status));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'cancelled');
END $$;

CREATE FUNCTION public.gridex_execute_customer_erasure_v1(p_company_id uuid, p_case_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_plan jsonb;
  v_categories text[];
  v_objects jsonb;
  v_status text;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status <> 'decided' OR v_case.decision_outcome IS DISTINCT FROM 'execute' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  PERFORM 1 FROM public.customers WHERE id = v_case.customer_id AND company_id = p_company_id FOR UPDATE;

  v_plan := public.gridex_customer_erasure_plan_v1(p_company_id, v_case.customer_id);
  IF public.gridex_customer_erasure_plan_actions_v1(v_plan)
     IS DISTINCT FROM public.gridex_customer_erasure_plan_actions_v1(v_case.decision_plan) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_plan_stale',
      HINT = 'Gör en ny bedömning och ett nytt beslut.';
  END IF;
  SELECT coalesce(array_agg(value), ARRAY[]::text[]) INTO v_categories
  FROM jsonb_array_elements_text(v_case.decision_plan -> 'erasable');
  IF cardinality(v_categories) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_nothing_erasable';
  END IF;

  v_objects := public.gridex_customer_erasure_apply_v1(p_company_id, v_case.customer_id, p_actor_user_id, v_case.id, v_categories);

  INSERT INTO public.customer_erasure_ledger (company_id, customer_id, case_id, case_reference, categories, executed_at, executed_by, source)
  VALUES (p_company_id, v_case.customer_id, v_case.id, v_case.case_reference, v_categories, now(), p_actor_user_id, 'execution');

  v_status := CASE WHEN jsonb_array_length(v_objects) > 0 THEN 'executing' ELSE 'completed' END;
  UPDATE public.customer_erasure_cases
  SET status = v_status, executed_at = now(), executed_by = p_actor_user_id,
      closed_at = CASE WHEN v_status = 'completed' THEN now() END,
      closed_by = CASE WHEN v_status = 'completed' THEN p_actor_user_id END,
      updated_at = now()
  WHERE id = v_case.id;

  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.executed', jsonb_build_object('case_reference', v_case.case_reference, 'customer_id', v_case.customer_id,
      'categories', to_jsonb(v_categories), 'storage_objects', jsonb_array_length(v_objects)));
  IF v_status = 'completed' THEN
    PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
      'customer_erasure.completed', jsonb_build_object('case_reference', v_case.case_reference));
  END IF;
  RETURN jsonb_build_object('caseId', v_case.id, 'status', v_status, 'categories', to_jsonb(v_categories),
    'storageObjects', v_objects);
END $$;

CREATE FUNCTION public.gridex_confirm_customer_erasure_storage_v1(p_company_id uuid, p_actor_user_id uuid, p_results jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r jsonb;
  v_object public.customer_erasure_storage_objects%rowtype;
  v_outcome text;
  v_case_ids uuid[] := ARRAY[]::uuid[];
  v_case_id uuid;
  v_case public.customer_erasure_cases%rowtype;
  v_completed uuid[] := ARRAY[]::uuid[];
  v_case_found boolean;
  v_counts jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_results) IS DISTINCT FROM 'array' OR jsonb_array_length(p_results) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_storage_results_invalid';
  END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_results) LOOP
    v_outcome := r ->> 'outcome';
    IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR v_outcome IS NULL OR v_outcome NOT IN ('removed', 'missing', 'failed')
       OR coalesce(r ->> 'objectId', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_storage_results_invalid';
    END IF;
    SELECT * INTO v_object FROM public.customer_erasure_storage_objects
    WHERE id = (r ->> 'objectId')::uuid AND company_id = p_company_id AND status IN ('pending', 'failed')
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_erasure_storage_object_not_found';
    END IF;
    IF v_outcome = 'failed' THEN
      UPDATE public.customer_erasure_storage_objects
      SET status = 'failed', attempts = attempts + 1, last_error = left(coalesce(r ->> 'errorCode', 'storage_remove_failed'), 200)
      WHERE id = v_object.id;
    ELSE
      UPDATE public.customer_erasure_storage_objects
      SET status = v_outcome, attempts = attempts + 1, storage_path = NULL, last_error = NULL,
          confirmed_at = now(), confirmed_by = p_actor_user_id
      WHERE id = v_object.id;
    END IF;
    IF NOT v_object.case_id = ANY (v_case_ids) THEN v_case_ids := v_case_ids || v_object.case_id; END IF;
  END LOOP;

  FOREACH v_case_id IN ARRAY v_case_ids LOOP
    SELECT jsonb_build_object(
      'removed', count(*) FILTER (WHERE status = 'removed'), 'missing', count(*) FILTER (WHERE status = 'missing'),
      'failed', count(*) FILTER (WHERE status = 'failed'), 'pending', count(*) FILTER (WHERE status = 'pending'))
    INTO v_counts FROM public.customer_erasure_storage_objects WHERE company_id = p_company_id AND case_id = v_case_id;
    SELECT * INTO v_case FROM public.customer_erasure_cases WHERE id = v_case_id AND company_id = p_company_id FOR UPDATE;
    v_case_found := FOUND;
    PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case_id,
      'customer_erasure.storage_confirmed', v_counts || jsonb_build_object('case_reference', v_case.case_reference));
    IF v_case_found AND v_case.status = 'executing'
       AND (v_counts ->> 'failed')::int = 0 AND (v_counts ->> 'pending')::int = 0 THEN
      UPDATE public.customer_erasure_cases
      SET status = 'completed', closed_at = now(), closed_by = p_actor_user_id, updated_at = now()
      WHERE id = v_case_id;
      PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case_id,
        'customer_erasure.completed', jsonb_build_object('case_reference', v_case.case_reference));
      v_completed := v_completed || v_case_id;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('completedCases', to_jsonb(v_completed),
    'outstanding', (SELECT count(*) FROM public.customer_erasure_storage_objects
                    WHERE company_id = p_company_id AND case_id = ANY (v_case_ids) AND status IN ('pending', 'failed')));
END $$;

CREATE FUNCTION public.gridex_customer_erasure_reactivation_scan_v1(p_company_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('customerId', x.customer_id, 'customerNumber', c.customer_number,
           'violations', to_jsonb(x.violations)) ORDER BY c.customer_number, x.customer_id), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT l.customer_id, public.gridex_customer_erasure_violations_v1(p_company_id, l.customer_id) AS violations
    FROM (SELECT DISTINCT customer_id FROM public.customer_erasure_ledger WHERE company_id = p_company_id) l
  ) x
  JOIN public.customers c ON c.id = x.customer_id AND c.company_id = p_company_id
  WHERE cardinality(x.violations) > 0;
  RETURN v_result;
END $$;

CREATE FUNCTION public.gridex_reapply_customer_erasure_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_violations text[];
  v_case_id uuid;
  v_objects jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  PERFORM 1 FROM public.customers WHERE id = p_customer_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_not_found_for_tenant';
  END IF;
  SELECT case_id INTO v_case_id FROM public.customer_erasure_ledger
  WHERE company_id = p_company_id AND customer_id = p_customer_id ORDER BY executed_at DESC, id DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_erasure_ledger_entry_missing';
  END IF;
  v_violations := public.gridex_customer_erasure_violations_v1(p_company_id, p_customer_id);
  IF cardinality(v_violations) = 0 THEN
    RETURN jsonb_build_object('customerId', p_customer_id, 'reapplied', '[]'::jsonb, 'storageObjects', '[]'::jsonb);
  END IF;
  v_objects := public.gridex_customer_erasure_apply_v1(p_company_id, p_customer_id, p_actor_user_id, v_case_id, v_violations);
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer', p_customer_id,
    'customer_erasure.reapplied', jsonb_build_object('categories', to_jsonb(v_violations),
      'storage_objects', jsonb_array_length(v_objects), 'ledger_case_id', v_case_id));
  RETURN jsonb_build_object('customerId', p_customer_id, 'reapplied', to_jsonb(v_violations), 'storageObjects', v_objects);
END $$;

CREATE FUNCTION public.gridex_customer_erasure_ledger_export_v1(p_company_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_entries jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('customerId', customer_id, 'caseId', case_id, 'caseReference', case_reference,
           'categories', to_jsonb(categories), 'executedAt', executed_at, 'executedBy', executed_by)
           ORDER BY executed_at, id), '[]'::jsonb)
  INTO v_entries FROM public.customer_erasure_ledger WHERE company_id = p_company_id;
  RETURN jsonb_build_object('format', 'gridex-customer-erasure-ledger/v1', 'companyId', p_company_id,
    'exportedAt', statement_timestamp(), 'entries', v_entries);
END $$;

CREATE FUNCTION public.gridex_customer_erasure_ledger_import_v1(p_company_id uuid, p_actor_user_id uuid, p_document jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  e jsonb;
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_categories text[];
  v_inserted integer := 0;
  v_present integer := 0;
  v_missing integer := 0;
  v_rows integer;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_document) IS DISTINCT FROM 'object'
     OR p_document ->> 'format' IS DISTINCT FROM 'gridex-customer-erasure-ledger/v1'
     OR p_document ->> 'companyId' IS DISTINCT FROM p_company_id::text
     OR jsonb_typeof(p_document -> 'entries') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_document -> 'entries') > 10000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_ledger_document_invalid';
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_document -> 'entries') LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'object' OR coalesce(e ->> 'customerId', '') !~ v_uuid
       OR coalesce(e ->> 'caseId', '') !~ v_uuid OR coalesce(e ->> 'executedBy', '') !~ v_uuid
       OR coalesce(e ->> 'caseReference', '') !~ '^GDPR-[0-9]{8}-[0-9A-F]{8}$'
       OR jsonb_typeof(e -> 'categories') IS DISTINCT FROM 'array' OR e ->> 'executedAt' IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_ledger_document_invalid';
    END IF;
    SELECT coalesce(array_agg(value), ARRAY[]::text[]) INTO v_categories FROM jsonb_array_elements_text(e -> 'categories');
    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = (e ->> 'customerId')::uuid AND company_id = p_company_id) THEN
      v_missing := v_missing + 1;
      CONTINUE;
    END IF;
    INSERT INTO public.customer_erasure_ledger (company_id, customer_id, case_id, case_reference, categories, executed_at, executed_by, source)
    VALUES (p_company_id, (e ->> 'customerId')::uuid, (e ->> 'caseId')::uuid, e ->> 'caseReference', v_categories,
      (e ->> 'executedAt')::timestamptz, (e ->> 'executedBy')::uuid, 'import')
    ON CONFLICT (company_id, customer_id, case_id) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 1 THEN v_inserted := v_inserted + 1; ELSE v_present := v_present + 1; END IF;
  END LOOP;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'company', p_company_id,
    'customer_erasure.ledger_imported', jsonb_build_object('inserted', v_inserted, 'already_present', v_present,
      'customer_missing', v_missing));
  RETURN jsonb_build_object('inserted', v_inserted, 'alreadyPresent', v_present, 'customerMissing', v_missing);
END $$;

REVOKE ALL ON FUNCTION public.gridex_customer_erasure_inventory_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_register_customer_erasure_case_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_reassess_customer_erasure_case_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_record_customer_erasure_instruction_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_decide_customer_erasure_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_cancel_customer_erasure_case_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_execute_customer_erasure_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_confirm_customer_erasure_storage_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_reactivation_scan_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_reapply_customer_erasure_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_ledger_export_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_ledger_import_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_erasure_inventory_v1(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_register_customer_erasure_case_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_reassess_customer_erasure_case_v1(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_erasure_instruction_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_decide_customer_erasure_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_cancel_customer_erasure_case_v1(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_execute_customer_erasure_v1(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_confirm_customer_erasure_storage_v1(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customer_erasure_reactivation_scan_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_reapply_customer_erasure_v1(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customer_erasure_ledger_export_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customer_erasure_ledger_import_v1(uuid, uuid, jsonb) TO service_role;
