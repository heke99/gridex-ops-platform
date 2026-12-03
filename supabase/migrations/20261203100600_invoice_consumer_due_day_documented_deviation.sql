-- Owner decision 2026-12-03 (Elhandel 2025 K point 4.1): a consumer invoice falls due at least 20 days after the
-- actual send date. The 28th is a separate main rule: when the date from the agreed term and the 20-day minimum falls
-- before the 28th, it moves to the 28th of the same month. A deviation from the 28th main rule is allowed only when it
-- is documented for the customer and the 20-day minimum still holds.
-- - public.invoice_due_day_deviations: one documented deviation per customer and validity period (company scoped,
--   basis, supporting document reference, documented_by/documented_at, valid_from/valid_to, revocation). Written only
--   through the service_role commands below; the actor needs billing.settings.manage in the company; both write an
--   audit row. Rows are never deleted and only the revocation can be set, once.
-- - public.gridex_invoice_required_due_date_v2(date,int,bool,bool): the 28th move is skipped only when the deviation
--   flag is true; the 20-day minimum is applied in every case (it is computed by the v1 rule).
-- - public.invoice_due_date_rule_records: the rule applied at send (send date, term, consumer, due date, deviation id
--   and a frozen copy of the deviation) per invoice and send date. The consolidated issue command records it, and the
--   Nordfin file and Capway sends record it through gridex_freeze_invoice_due_date_v1 and use the returned due date.
BEGIN;

CREATE TABLE public.invoice_due_day_deviations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  basis text NOT NULL CHECK (length(btrim(basis)) BETWEEN 10 AND 2000),
  document_reference text NOT NULL CHECK (length(btrim(document_reference)) BETWEEN 3 AND 500),
  documented_by uuid NOT NULL,
  documented_at timestamptz NOT NULL,
  valid_from date NOT NULL,
  valid_to date NOT NULL CHECK (valid_to >= valid_from),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text,
  CHECK ((revoked_at IS NULL AND revoked_by IS NULL AND revoke_reason IS NULL) OR
         (revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND length(btrim(coalesce(revoke_reason, ''))) >= 3)),
  UNIQUE (company_id, id)
);
CREATE INDEX invoice_due_day_deviations_customer_idx ON public.invoice_due_day_deviations (company_id, customer_id, valid_from);
ALTER TABLE public.invoice_due_day_deviations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.invoice_due_day_deviations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.invoice_due_day_deviations TO service_role;

CREATE FUNCTION public.invoice_due_day_deviations_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR
     (to_jsonb(NEW) - ARRAY['revoked_at','revoked_by','revoke_reason']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['revoked_at','revoked_by','revoke_reason']) THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.invoice_due_day_deviations_guard_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER invoice_due_day_deviations_guard BEFORE UPDATE OR DELETE ON public.invoice_due_day_deviations
  FOR EACH ROW EXECUTE FUNCTION public.invoice_due_day_deviations_guard_v1();

CREATE TABLE public.invoice_due_date_rule_records (
  company_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  send_date date NOT NULL,
  payment_days integer NOT NULL CHECK (payment_days >= 0),
  consumer boolean NOT NULL,
  due_date date NOT NULL CHECK (due_date >= send_date + 20),
  rule text NOT NULL CHECK (rule IN ('business_term','consumer_earliest_28th','consumer_documented_deviation')),
  deviation_id uuid,
  deviation jsonb,
  recorded_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY (company_id, invoice_id, send_date),
  CHECK ((rule = 'consumer_documented_deviation') = (deviation_id IS NOT NULL AND deviation IS NOT NULL)),
  FOREIGN KEY (company_id, deviation_id) REFERENCES public.invoice_due_day_deviations (company_id, id)
);
ALTER TABLE public.invoice_due_date_rule_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.invoice_due_date_rule_records FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.invoice_due_date_rule_records TO service_role;

-- The 20-day minimum comes from the v1 rule in both branches; only the 28th move depends on the deviation.
CREATE FUNCTION public.gridex_invoice_required_due_date_v2(p_send_date date, p_payment_days integer, p_consumer boolean,
  p_documented_deviation boolean)
RETURNS date LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $$
  SELECT public.gridex_invoice_required_due_date_v1(p_send_date, p_payment_days,
    CASE WHEN p_documented_deviation IS TRUE THEN false ELSE coalesce(p_consumer, true) END)
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_required_due_date_v2(date,integer,boolean,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_required_due_date_v2(date,integer,boolean,boolean) TO service_role;

-- The documented deviation that applies to this customer of this company on the send date, or NULL.
CREATE FUNCTION public.gridex_invoice_due_day_deviation_v1(p_company uuid, p_customer uuid, p_send_date date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
  SELECT jsonb_build_object('id', d.id, 'companyId', d.company_id, 'customerId', d.customer_id, 'basis', d.basis,
    'documentReference', d.document_reference, 'documentedBy', d.documented_by, 'documentedAt', d.documented_at,
    'validFrom', d.valid_from, 'validTo', d.valid_to)
  FROM public.invoice_due_day_deviations d
  WHERE p_company IS NOT NULL AND p_customer IS NOT NULL AND p_send_date IS NOT NULL
    AND d.company_id = p_company AND d.customer_id = p_customer AND d.revoked_at IS NULL
    AND p_send_date BETWEEN d.valid_from AND d.valid_to
  ORDER BY d.documented_at DESC, d.id
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_due_day_deviation_v1(uuid,uuid,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_due_day_deviation_v1(uuid,uuid,date) TO service_role;

-- Computes and records the rule applied at send. A repeat for the same invoice and send date returns the stored
-- record; different inputs for the same send date are refused.
CREATE FUNCTION public.gridex_record_invoice_due_date_v1(p_company uuid, p_invoice uuid, p_customer uuid,
  p_send_date date, p_payment_days integer, p_consumer boolean)
RETURNS public.invoice_due_date_rule_records
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  consumer boolean := coalesce(p_consumer, true);
  deviation jsonb;
  stored public.invoice_due_date_rule_records%ROWTYPE;
BEGIN
  IF p_company IS NULL OR p_invoice IS NULL OR p_send_date IS NULL OR p_payment_days IS NULL OR p_payment_days < 0 THEN
    RAISE EXCEPTION 'invoice_due_date_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF consumer THEN deviation := public.gridex_invoice_due_day_deviation_v1(p_company, p_customer, p_send_date); END IF;
  INSERT INTO public.invoice_due_date_rule_records (company_id, invoice_id, send_date, payment_days, consumer, due_date,
    rule, deviation_id, deviation)
  VALUES (p_company, p_invoice, p_send_date, p_payment_days, consumer,
    public.gridex_invoice_required_due_date_v2(p_send_date, p_payment_days, consumer, deviation IS NOT NULL),
    CASE WHEN NOT consumer THEN 'business_term' WHEN deviation IS NULL THEN 'consumer_earliest_28th'
         ELSE 'consumer_documented_deviation' END,
    (deviation->>'id')::uuid, deviation)
  ON CONFLICT (company_id, invoice_id, send_date) DO NOTHING;
  SELECT * INTO STRICT stored FROM public.invoice_due_date_rule_records r
  WHERE r.company_id = p_company AND r.invoice_id = p_invoice AND r.send_date = p_send_date;
  IF stored.payment_days <> p_payment_days OR stored.consumer <> consumer THEN
    RAISE EXCEPTION 'invoice_due_date_record_conflict' USING ERRCODE = '23505';
  END IF;
  RETURN stored;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_record_invoice_due_date_v1(uuid,uuid,uuid,date,integer,boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Service command for sends computed by the application (Nordfin file, Capway): the customer is read from the
-- company's own invoice row, never from the caller.
CREATE FUNCTION public.gridex_freeze_invoice_due_date_v1(p_company uuid, p_invoice uuid, p_send_date date,
  p_payment_days integer, p_consumer boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  customer uuid;
  stored public.invoice_due_date_rule_records%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'invoice_due_date_service_role_required' USING ERRCODE = '42501';
  END IF;
  SELECT i.customer_id INTO customer FROM public.customer_invoices i WHERE i.company_id = p_company AND i.id = p_invoice;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_due_date_invoice_missing' USING ERRCODE = 'P0002'; END IF;
  stored := public.gridex_record_invoice_due_date_v1(p_company, p_invoice, customer, p_send_date, p_payment_days, p_consumer);
  RETURN jsonb_build_object('dueDate', stored.due_date, 'rule', stored.rule, 'deviationId', stored.deviation_id,
    'sendDate', stored.send_date);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_freeze_invoice_due_date_v1(uuid,uuid,date,integer,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_freeze_invoice_due_date_v1(uuid,uuid,date,integer,boolean) TO service_role;

CREATE FUNCTION public.gridex_document_invoice_due_day_deviation_v1(p_company_id uuid, p_actor_user_id uuid,
  p_customer_id uuid, p_basis text, p_document_reference text, p_documented_at timestamptz, p_valid_from date,
  p_valid_to date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  created public.invoice_due_day_deviations%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR
     public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_permission_denied' USING ERRCODE = '42501';
  END IF;
  IF p_customer_id IS NULL OR length(btrim(coalesce(p_basis, ''))) NOT BETWEEN 10 AND 2000 OR
     length(btrim(coalesce(p_document_reference, ''))) NOT BETWEEN 3 AND 500 OR p_documented_at IS NULL OR
     p_documented_at > transaction_timestamp() OR p_valid_from IS NULL OR p_valid_to IS NULL OR p_valid_to < p_valid_from THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS(SELECT FROM public.customers c WHERE c.company_id = p_company_id AND c.id = p_customer_id) THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_customer_missing' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':due-day-deviation:' || p_customer_id::text, 0));
  IF EXISTS(SELECT FROM public.invoice_due_day_deviations d WHERE d.company_id = p_company_id
            AND d.customer_id = p_customer_id AND d.revoked_at IS NULL
            AND d.valid_from <= p_valid_to AND p_valid_from <= d.valid_to) THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_overlap' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.invoice_due_day_deviations (company_id, customer_id, basis, document_reference, documented_by,
    documented_at, valid_from, valid_to)
  VALUES (p_company_id, p_customer_id, btrim(p_basis), btrim(p_document_reference), p_actor_user_id, p_documented_at,
    p_valid_from, p_valid_to)
  RETURNING * INTO created;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
                                 old_values, new_values, metadata, resource_type, resource_id)
  VALUES (p_company_id, p_actor_user_id, 'user', NULL, 'invoice_due_day_deviation', created.id::text,
    'invoice_due_day_deviation_documented', NULL, to_jsonb(created),
    jsonb_build_object('source', 'admin_billing_settings', 'decision', 'owner_2026_12_03_consumer_due_day_deviation'),
    'invoice_due_day_deviation', created.id::text);
  RETURN to_jsonb(created);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamptz,date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamptz,date,date) TO service_role;

CREATE FUNCTION public.gridex_revoke_invoice_due_day_deviation_v1(p_company_id uuid, p_actor_user_id uuid,
  p_deviation_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  before_row public.invoice_due_day_deviations%ROWTYPE;
  after_row public.invoice_due_day_deviations%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR
     public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_permission_denied' USING ERRCODE = '42501';
  END IF;
  IF p_deviation_id IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'invoice_due_day_deviation_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO before_row FROM public.invoice_due_day_deviations d
  WHERE d.company_id = p_company_id AND d.id = p_deviation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_due_day_deviation_missing' USING ERRCODE = 'P0002'; END IF;
  IF before_row.revoked_at IS NOT NULL THEN RETURN to_jsonb(before_row) || jsonb_build_object('existing', true); END IF;
  UPDATE public.invoice_due_day_deviations d SET revoked_at = transaction_timestamp(), revoked_by = p_actor_user_id,
    revoke_reason = btrim(p_reason)
  WHERE d.company_id = p_company_id AND d.id = p_deviation_id RETURNING * INTO after_row;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
                                 old_values, new_values, metadata, resource_type, resource_id)
  VALUES (p_company_id, p_actor_user_id, 'user', NULL, 'invoice_due_day_deviation', p_deviation_id::text,
    'invoice_due_day_deviation_revoked', to_jsonb(before_row), to_jsonb(after_row),
    jsonb_build_object('source', 'admin_billing_settings', 'decision', 'owner_2026_12_03_consumer_due_day_deviation'),
    'invoice_due_day_deviation', p_deviation_id::text);
  RETURN to_jsonb(after_row) || jsonb_build_object('existing', false);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_revoke_invoice_due_day_deviation_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_revoke_invoice_due_day_deviation_v1(uuid,uuid,uuid,text) TO service_role;

-- Consolidated issue: the due date and the rule applied are recorded at send.
DO $change$
DECLARE
  finish constant regprocedure := 'public.gridex_finish_consolidated_invoice_v1(uuid,uuid,uuid,text,text,text)'::regprocedure;
  fn record;
  finish_old constant text := $f_old$    due_value := public.gridex_invoice_required_due_date_v1((clock AT TIME ZONE 'Europe/Stockholm')::date,
      (invoice.calculation_snapshot->>'paymentTermsDueDays')::int,
      gridex_invoice_groups.customer_is_consumer_v1(p_company_id,draft.customer_id));$f_old$;
  finish_new constant text := $f_new$    -- Owner decision 2026-12-03: the 28th move is skipped only for a documented deviation; 20 days always hold.
    due_value := (public.gridex_record_invoice_due_date_v1(p_company_id,p_invoice_id,draft.customer_id,
      (clock AT TIME ZONE 'Europe/Stockholm')::date,
      (invoice.calculation_snapshot->>'paymentTermsDueDays')::int,
      gridex_invoice_groups.customer_is_consumer_v1(p_company_id,draft.customer_id))).due_date;$f_new$;
  targets constant jsonb := jsonb_build_array(
    jsonb_build_object('oid', finish::oid, 'pre', '83faa79541d9b4f7e18c85b6ba526b2043418ba1aea24333d8dceda3b862adf3',
      'post', '2c91beeb9ff15045e30071d01bb976b8e23bd74c3c2cff3d3bc5f2db4fa57980', 'old', finish_old, 'new', finish_new));
  target jsonb;
  body_hash text;
BEGIN
  FOR target IN SELECT value FROM jsonb_array_elements(targets) LOOP
    SELECT p.oid, p.prosrc, pg_get_functiondef(p.oid) AS definition, to_jsonb(p) - 'prosrc' AS metadata, p.prosecdef
      INTO STRICT fn FROM pg_proc p WHERE p.oid = (target->>'oid')::oid;
    body_hash := encode(sha256(convert_to(fn.prosrc, 'UTF8')), 'hex');
    CONTINUE WHEN body_hash = target->>'post';
    IF body_hash IS DISTINCT FROM target->>'pre' OR fn.prosecdef IS NOT TRUE
      OR strpos(fn.prosrc, target->>'old') = 0 OR strpos(fn.prosrc, target->>'new') > 0 THEN
      RAISE EXCEPTION 'invoice_due_day_deviation_preimage_required:%', fn.oid::regprocedure USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(fn.definition, fn.prosrc, replace(fn.prosrc, target->>'old', target->>'new'));
    IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = fn.oid) IS DISTINCT FROM fn.metadata
      OR (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = fn.oid) IS DISTINCT FROM target->>'post' THEN
      RAISE EXCEPTION 'invoice_due_day_deviation_install_failed:%', fn.oid::regprocedure USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$change$;
COMMIT;
