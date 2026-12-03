-- Owner decision 2026-12-03 (option A): an unsent grouped draft whose frozen payment term is shorter than the period
-- that applies is updated in place to the required period, and the handler approves it again.
-- - public.gridex_apply_required_payment_period_v1 (service_role; actor needs billing_underlay.export in the company)
--   refuses sent or cancelled drafts (any issue outcome), issued/numbered rows, a changed review hash, another
--   company's invoice and a term that is not short. It locks the draft row FOR UPDATE, the group and every selected
--   source (gridex_invoice_groups.lock_source, 55P03 when busy), sets paymentTermsDueDays to the required minimum
--   (derived from public.gridex_invoice_required_due_date_v1, no second constant), records the correction inside the
--   calculation snapshot, recomputes calculation_snapshot_sha256 exactly as preparation does, removes the approval
--   bound to the old review hash and writes a before/after correction receipt and audit row. An exact repeat
--   returns the stored result. The frozen billing underlay and its billing_configuration snapshot are never written.
-- - The correction receipt is the only authority that lets gridex_invoice_groups.protect_draft accept this update
--   (snapshot, snapshot hash, updated_at/updated_by only).
-- - Revalidation of that existing draft in gridex_prepare_consolidated_invoice_v1 accepts the underlay's short
--   frozen term only for the recorded corrected snapshot of the same invoice; a new preparation still requires the
--   shared 20-day rule (20261203100300).
-- Single invoices are unchanged: frozen company terms reach them only through preparation that already requires
-- 20 days, and the legacy file_default approval term is 20 days (lib/billing/invoiceApprovedDispatch.ts).
BEGIN;

CREATE TABLE gridex_invoice_groups.payment_period_corrections (
  company_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  review_hash_before text NOT NULL CHECK (review_hash_before ~ '^[0-9a-f]{64}$'),
  review_hash_after text NOT NULL CHECK (review_hash_after ~ '^[0-9a-f]{64}$'),
  snapshot_sha256_before text NOT NULL CHECK (snapshot_sha256_before ~ '^[0-9a-f]{64}$'),
  snapshot_sha256_after text NOT NULL CHECK (snapshot_sha256_after ~ '^[0-9a-f]{64}$'),
  snapshot_after jsonb NOT NULL,
  payment_days_before integer NOT NULL CHECK (payment_days_before >= 0),
  payment_days_after integer NOT NULL CHECK (payment_days_after > payment_days_before),
  removed_approval jsonb,
  corrected_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY (company_id, invoice_id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES gridex_invoice_groups.drafts(company_id, invoice_id)
);
ALTER TABLE gridex_invoice_groups.payment_period_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_invoice_groups.payment_period_corrections FROM PUBLIC, anon, authenticated, service_role;

-- True only for the recorded corrected snapshot of this exact invoice in this company.
CREATE FUNCTION gridex_invoice_groups.corrected_payment_period_v1(p_company uuid, p_invoice uuid, p_snapshot jsonb, p_source_days numeric)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
  SELECT EXISTS(
    SELECT FROM gridex_invoice_groups.payment_period_corrections c
    WHERE c.company_id = p_company AND c.invoice_id = p_invoice AND c.snapshot_after = p_snapshot
      AND c.payment_days_before::numeric = p_source_days
      AND p_snapshot->'paymentTermsDueDays' = to_jsonb(c.payment_days_after))
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.corrected_payment_period_v1(uuid,uuid,jsonb,numeric) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.gridex_apply_required_payment_period_v1(
  p_company_id uuid, p_invoice_id uuid, p_actor uuid, p_review_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  grouped gridex_invoice_groups.drafts%ROWTYPE;
  invoice public.customer_invoices%ROWTYPE;
  prior gridex_invoice_groups.payment_period_corrections%ROWTYPE;
  source jsonb;
  digest text;
  next_digest text;
  days integer;
  required_days integer;
  send_date date := (transaction_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  changed_at timestamptz := transaction_timestamp();
  next_snapshot jsonb;
  next_sha text;
  removed jsonb;
  consumer boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'invoice_group_service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_invoice_id IS NULL OR p_actor IS NULL OR coalesce(p_review_hash, '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invoice_group_approval_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF public.gridex_actor_has_company_permission(p_actor, p_company_id, 'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_payment_period_update_forbidden' USING ERRCODE = '42501';
  END IF;
  IF EXISTS(SELECT FROM gridex_billing_source.price_series_invoice_drafts d
            WHERE d.company_id = p_company_id AND d.invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'invoice_group_review_missing' USING ERRCODE = 'P0002';
  END IF;

  -- Same order as approval: draft row, group, then the exact selected sources.
  SELECT * INTO grouped FROM gridex_invoice_groups.drafts g
  WHERE g.company_id = p_company_id AND g.invoice_id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_review_missing' USING ERRCODE = 'P0002'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':invoice-group:' ||
    grouped.customer_id::text || ':' || grouped.billing_month, 0));
  FOR source IN SELECT value FROM jsonb_array_elements(grouped.intent) LOOP
    PERFORM gridex_invoice_groups.lock_source(p_company_id, (source->>'underlayId')::uuid);
  END LOOP;

  SELECT * INTO invoice FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = p_invoice_id FOR UPDATE;
  -- Sent or cancelled drafts are left as they are.
  IF NOT FOUND OR invoice.status <> 'draft' OR invoice.invoice_number IS NOT NULL OR
     EXISTS(SELECT FROM gridex_invoice_groups.issue_outcomes o WHERE o.company_id = p_company_id AND o.invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'invoice_group_not_reviewable' USING ERRCODE = '23514';
  END IF;
  digest := gridex_invoice_groups.review_hash(grouped.company_id, grouped.invoice_id, grouped.billing_month,
    grouped.provider, grouped.environment, invoice.calculation_snapshot, grouped.intent);
  consumer := gridex_invoice_groups.customer_is_consumer_v1(p_company_id, grouped.customer_id);

  SELECT * INTO prior FROM gridex_invoice_groups.payment_period_corrections c
  WHERE c.company_id = p_company_id AND c.invoice_id = p_invoice_id;
  IF FOUND THEN
    IF p_review_hash IN (prior.review_hash_before, prior.review_hash_after) AND digest = prior.review_hash_after
       AND invoice.calculation_snapshot_sha256 = prior.snapshot_sha256_after THEN
      RETURN jsonb_build_object('invoiceId', p_invoice_id, 'reviewHash', prior.review_hash_after,
        'previousReviewHash', prior.review_hash_before, 'paymentTermsDueDays', prior.payment_days_after,
        'requiredDueDate', public.gridex_invoice_required_due_date_v1(send_date, prior.payment_days_after, consumer),
        'existing', true);
    END IF;
    RAISE EXCEPTION 'invoice_group_review_changed' USING ERRCODE = '40001';
  END IF;
  IF digest IS DISTINCT FROM p_review_hash THEN
    RAISE EXCEPTION 'invoice_group_review_changed' USING ERRCODE = '40001';
  END IF;

  IF jsonb_typeof(invoice.calculation_snapshot->'paymentTermsDueDays') = 'number'
     AND (invoice.calculation_snapshot->>'paymentTermsDueDays') ~ '^[0-9]{1,3}$' THEN
    days := (invoice.calculation_snapshot->>'paymentTermsDueDays')::integer;
  END IF;
  IF days IS NULL OR coalesce(invoice.calculation_snapshot_sha256, '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invoice_group_issuer_terms_missing' USING ERRCODE = '23514';
  END IF;
  -- The minimum period of the shared rule (business rule, term 0), not a second constant.
  required_days := public.gridex_invoice_required_due_date_v1(send_date, 0, false) - send_date;
  IF days >= required_days THEN
    RAISE EXCEPTION 'invoice_payment_period_not_short' USING ERRCODE = '23514';
  END IF;

  next_snapshot := invoice.calculation_snapshot || jsonb_build_object(
    'paymentTermsDueDays', required_days,
    'paymentTermsCorrection', jsonb_build_object(
      'schema', 'gridex_invoice_payment_period_correction_v1',
      'decision', 'owner_2026_12_03_required_payment_period',
      'previousPaymentTermsDueDays', days,
      'previousCalculationSnapshotSha256', invoice.calculation_snapshot_sha256,
      'correctedBy', p_actor,
      'correctedAt', changed_at));
  next_sha := encode(extensions.digest(next_snapshot::text, 'sha256'), 'hex');
  next_digest := gridex_invoice_groups.review_hash(grouped.company_id, grouped.invoice_id, grouped.billing_month,
    grouped.provider, grouped.environment, next_snapshot, grouped.intent);

  -- An approval bound to the old review hash no longer describes the draft.
  DELETE FROM gridex_invoice_groups.approvals a WHERE a.company_id = p_company_id AND a.invoice_id = p_invoice_id
  RETURNING to_jsonb(a) INTO removed;

  INSERT INTO gridex_invoice_groups.payment_period_corrections(company_id, invoice_id, actor_user_id,
    review_hash_before, review_hash_after, snapshot_sha256_before, snapshot_sha256_after, snapshot_after,
    payment_days_before, payment_days_after, removed_approval, corrected_at)
  VALUES (p_company_id, p_invoice_id, p_actor, digest, next_digest, invoice.calculation_snapshot_sha256, next_sha,
    next_snapshot, days, required_days, removed, changed_at);

  UPDATE public.customer_invoices i SET calculation_snapshot = next_snapshot, calculation_snapshot_sha256 = next_sha,
    updated_at = changed_at, updated_by = p_actor
  WHERE i.company_id = p_company_id AND i.id = p_invoice_id;

  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
                                 old_values, new_values, metadata, resource_type, resource_id)
  VALUES (p_company_id, p_actor, 'user', NULL, 'customer_invoice', p_invoice_id::text, 'invoice_payment_period_corrected',
    jsonb_build_object('paymentTermsDueDays', days, 'calculationSnapshotSha256', invoice.calculation_snapshot_sha256,
      'reviewHash', digest, 'approval', removed),
    jsonb_build_object('paymentTermsDueDays', required_days, 'calculationSnapshotSha256', next_sha,
      'reviewHash', next_digest, 'approval', NULL),
    jsonb_build_object('source', 'ops_consolidated_invoice_review', 'decision', 'owner_2026_12_03_required_payment_period'),
    'customer_invoice', p_invoice_id::text);

  RETURN jsonb_build_object('invoiceId', p_invoice_id, 'reviewHash', next_digest, 'previousReviewHash', digest,
    'paymentTermsDueDays', required_days,
    'requiredDueDate', public.gridex_invoice_required_due_date_v1(send_date, required_days, consumer),
    'existing', false);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_apply_required_payment_period_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_apply_required_payment_period_v1(uuid,uuid,uuid,text) TO service_role;

DO $change$
DECLARE
  protect constant regprocedure := 'gridex_invoice_groups.protect_draft()'::regprocedure;
  prepare constant regprocedure := 'public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)'::regprocedure;
  fn record;
  protect_old constant text := $p_old$  IF EXISTS(SELECT FROM gridex_invoice_groups.drafts g WHERE g.company_id=OLD.company_id AND g.invoice_id=OLD.id) THEN
$p_old$;
  protect_new constant text := $p_new$  IF EXISTS(SELECT FROM gridex_invoice_groups.drafts g WHERE g.company_id=OLD.company_id AND g.invoice_id=OLD.id) THEN
    -- Owner decision 2026-12-03: the recorded required-payment-period correction of an unsent draft.
    IF TG_OP='UPDATE' AND OLD.status='draft' AND NEW.status='draft' AND OLD.invoice_number IS NULL
      AND NEW.invoice_number IS NULL
      AND NOT EXISTS(SELECT FROM gridex_invoice_groups.issue_outcomes o WHERE o.company_id=OLD.company_id AND o.invoice_id=OLD.id)
      AND EXISTS(SELECT FROM gridex_invoice_groups.payment_period_corrections c
        WHERE c.company_id=OLD.company_id AND c.invoice_id=OLD.id
          AND c.snapshot_sha256_before=OLD.calculation_snapshot_sha256
          AND c.snapshot_sha256_after=NEW.calculation_snapshot_sha256
          AND c.snapshot_after=NEW.calculation_snapshot
          AND NEW.updated_by=c.actor_user_id AND NEW.updated_at=c.corrected_at)
      AND (to_jsonb(NEW)-ARRAY['calculation_snapshot','calculation_snapshot_sha256','updated_at','updated_by']) =
          (to_jsonb(OLD)-ARRAY['calculation_snapshot','calculation_snapshot_sha256','updated_at','updated_by'])
    THEN RETURN NEW; END IF;
$p_new$;
  prepare_old constant text := $r_old$      underlay.billing_configuration_snapshot_sha256 IS NULL OR
      public.gridex_invoice_approval_payment_terms_valid_v1(p_company_id,p_provider,
        jsonb_build_object('basis','company_settings','payment_days',billing_configuration #> '{payment_terms,dueDays}'),
        jsonb_build_object('billing_configuration_snapshot_sha256',underlay.billing_configuration_snapshot_sha256,
          'payment_terms',jsonb_build_object('source','company_billing_settings',
            'due_days',billing_configuration #> '{payment_terms,dueDays}')),
        billing_configuration,underlay.billing_configuration_snapshot_sha256) IS NOT TRUE THEN$r_old$;
  prepare_new constant text := $r_new$      underlay.billing_configuration_snapshot_sha256 IS NULL OR
      (public.gridex_invoice_approval_payment_terms_valid_v1(p_company_id,p_provider,
        jsonb_build_object('basis','company_settings','payment_days',billing_configuration #> '{payment_terms,dueDays}'),
        jsonb_build_object('billing_configuration_snapshot_sha256',underlay.billing_configuration_snapshot_sha256,
          'payment_terms',jsonb_build_object('source','company_billing_settings',
            'due_days',billing_configuration #> '{payment_terms,dueDays}')),
        billing_configuration,underlay.billing_configuration_snapshot_sha256) IS NOT TRUE AND
       -- Owner decision 2026-12-03: an existing draft updated to the required period keeps its frozen source term.
       gridex_invoice_groups.corrected_payment_period_v1(p_company_id,previous.invoice_id,saved_snapshot,source_terms) IS NOT TRUE) THEN$r_new$;
  targets constant jsonb := jsonb_build_array(
    jsonb_build_object('oid', protect::oid, 'pre', '9a8be08b323354965e9ba92dcb232436d952b2cc9ba65d55a45cd7bfdf7d2101', 'post', '232db4add907dd49a689bceea0897361ab0ea82c4f2fc8f0133df365964de618', 'old', protect_old, 'new', protect_new),
    jsonb_build_object('oid', prepare::oid, 'pre', 'e3dbd182e1a122b8017a7029e57fbe7b117282d2b9c223489980d5f5adc79fe9',
      'post', '00625012b6169283bb1e90c0d54f16fd067e67dbb0632aa79fcac3e39bda4777', 'old', prepare_old, 'new', prepare_new));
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
      RAISE EXCEPTION 'invoice_payment_period_correction_preimage_required:%', fn.oid::regprocedure USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(fn.definition, fn.prosrc, replace(fn.prosrc, target->>'old', target->>'new'));
    IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = fn.oid) IS DISTINCT FROM fn.metadata
      OR (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = fn.oid) IS DISTINCT FROM target->>'post' THEN
      RAISE EXCEPTION 'invoice_payment_period_correction_install_failed:%', fn.oid::regprocedure USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$change$;
COMMIT;
