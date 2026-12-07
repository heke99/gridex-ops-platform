-- Owner decision 2026-12-02: the minimum payment term is 20 days for every invoice, regardless of provider
-- (Nordfin, Capway, file). Companies save 20–90 whole days; anything else is refused with the stable
-- billing_settings_invalid error. The first approval of an invoice prepared with frozen company terms must carry
-- 20–90 days as well. Enforced at save, preparation and approval only: already approved invoices and their frozen
-- days are never rewritten, and dispatch never changes a term. Invoices prepared before the freeze existed keep
-- the earlier rule (file: fixed term, API provider: its connection term). Nothing is backfilled.
BEGIN;

CREATE OR REPLACE FUNCTION public.gridex_save_company_billing_settings_v1(
  p_company_id uuid, p_actor_user_id uuid, p_expected_revision integer, p_settings jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  company record;
  current_settings jsonb;
  current_profile jsonb;
  current_terms jsonb;
  current_revision integer;
  next_revision integer;
  due_days integer;
  distribution text := p_settings ->> 'distribution_method';
  ocr text := p_settings ->> 'ocr_policy';
  reference text := p_settings ->> 'payment_reference_policy';
  before_values jsonb;
  after_values jsonb;
  profile_id text;
  saved_at timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'billing_settings_actor_required' USING ERRCODE = '22023';
  END IF;
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'billing_settings_permission_denied' USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.jsonb_typeof(p_settings) IS DISTINCT FROM 'object'
     OR EXISTS (SELECT FROM pg_catalog.jsonb_object_keys(p_settings) AS key
                WHERE key NOT IN ('payment_terms_due_days', 'distribution_method', 'ocr_policy', 'payment_reference_policy'))
     OR pg_catalog.jsonb_typeof(p_settings -> 'payment_terms_due_days') IS DISTINCT FROM 'number'
     OR (p_settings ->> 'payment_terms_due_days') !~ '^[0-9]{1,2}$'
     OR (p_settings ->> 'payment_terms_due_days')::integer NOT BETWEEN 20 AND 90
     OR distribution IS NULL OR distribution NOT IN ('customer_choice', 'email', 'postal')
     OR ocr IS NULL OR ocr NOT IN ('invoice_number', 'provider')
     OR reference IS NULL OR reference NOT IN ('ocr', 'invoice_number')
     OR p_expected_revision IS NULL OR p_expected_revision < 0 THEN
    RAISE EXCEPTION 'billing_settings_invalid' USING ERRCODE = '22023';
  END IF;
  due_days := (p_settings ->> 'payment_terms_due_days')::integer;

  SELECT c.id, c.status, c.billing_settings INTO company
  FROM public.companies c WHERE c.id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF company.status IS NULL OR company.status NOT IN ('active', 'onboarding') THEN
    RAISE EXCEPTION 'billing_settings_company_not_operational' USING ERRCODE = '55000';
  END IF;

  current_settings := CASE WHEN pg_catalog.jsonb_typeof(company.billing_settings) = 'object' THEN company.billing_settings ELSE '{}'::jsonb END;
  current_profile := CASE WHEN pg_catalog.jsonb_typeof(current_settings -> 'invoice_profile') = 'object' THEN current_settings -> 'invoice_profile' ELSE '{}'::jsonb END;
  current_terms := CASE WHEN pg_catalog.jsonb_typeof(current_settings -> 'payment_terms') = 'object' THEN current_settings -> 'payment_terms' ELSE '{}'::jsonb END;
  current_revision := CASE WHEN (current_settings #>> '{settings_revision,number}') ~ '^[0-9]{1,9}$'
    THEN (current_settings #>> '{settings_revision,number}')::integer ELSE 0 END;
  IF p_expected_revision IS DISTINCT FROM current_revision THEN
    RAISE EXCEPTION 'billing_settings_revision_conflict' USING ERRCODE = '40001';
  END IF;

  before_values := pg_catalog.jsonb_build_object(
    'revision', current_revision,
    'payment_terms_due_days', current_terms -> 'due_days',
    'invoice_profile_id', current_profile -> 'id',
    'invoice_profile_status', current_profile -> 'status',
    'distribution_method', current_profile -> 'distribution_method',
    'ocr_policy', current_profile -> 'ocr_policy',
    'payment_reference_policy', current_profile -> 'payment_reference_policy');

  IF current_revision > 0
     AND current_terms -> 'due_days' = pg_catalog.to_jsonb(due_days)
     AND current_profile ->> 'status' = 'active'
     AND current_profile ->> 'id' = pg_catalog.format('ops:%s:r%s', p_company_id, current_revision)
     AND current_profile ->> 'distribution_method' = distribution
     AND current_profile ->> 'ocr_policy' = ocr
     AND current_profile ->> 'payment_reference_policy' = reference THEN
    RETURN pg_catalog.jsonb_build_object('revision', current_revision, 'changed', false, 'profileId', current_profile ->> 'id');
  END IF;

  next_revision := current_revision + 1;
  profile_id := pg_catalog.format('ops:%s:r%s', p_company_id, next_revision);
  after_values := pg_catalog.jsonb_build_object(
    'revision', next_revision,
    'payment_terms_due_days', due_days,
    'invoice_profile_id', profile_id,
    'invoice_profile_status', 'active',
    'distribution_method', distribution,
    'ocr_policy', ocr,
    'payment_reference_policy', reference);

  UPDATE public.companies SET
    billing_settings = current_settings || pg_catalog.jsonb_build_object(
      'payment_terms', current_terms || pg_catalog.jsonb_build_object('due_days', due_days),
      'invoice_profile', current_profile || pg_catalog.jsonb_build_object(
        'id', profile_id, 'status', 'active', 'distribution_method', distribution,
        'ocr_policy', ocr, 'payment_reference_policy', reference),
      'settings_revision', pg_catalog.jsonb_build_object(
        'number', next_revision, 'saved_at', saved_at, 'saved_by', p_actor_user_id)),
    updated_at = saved_at,
    updated_by = p_actor_user_id
  WHERE id = p_company_id;

  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
                                 old_values, new_values, metadata, resource_type, resource_id)
  VALUES (p_company_id, p_actor_user_id, 'user', NULL, 'company', p_company_id::text, 'billing_settings_updated',
          before_values, after_values,
          pg_catalog.jsonb_build_object('source', 'ops_billing_settings', 'applies_to', 'invoices_prepared_after_change'),
          'company', p_company_id::text);

  RETURN pg_catalog.jsonb_build_object('revision', next_revision, 'changed', true, 'profileId', profile_id);
END $$;

REVOKE ALL ON FUNCTION public.gridex_save_company_billing_settings_v1(uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_save_company_billing_settings_v1(uuid, uuid, integer, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(
  p_company_id uuid,
  p_provider text,
  p_terms jsonb,
  p_calculation jsonb,
  p_configuration jsonb,
  p_configuration_sha256 text
) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog'
AS $$
  SELECT coalesce(CASE
    WHEN jsonb_typeof(p_calculation) = 'object' AND p_calculation ? 'payment_terms' THEN
      p_terms->>'basis' = 'company_settings'
      AND jsonb_typeof(p_terms->'payment_days') = 'number'
      AND (p_terms->>'payment_days') ~ '^[0-9]{1,2}$'
      AND (p_terms->>'payment_days')::integer BETWEEN 20 AND 90
      AND jsonb_typeof(p_calculation->'payment_terms') = 'object'
      AND p_calculation#>>'{payment_terms,source}' = 'company_billing_settings'
      AND p_calculation#>'{payment_terms,due_days}' = p_terms->'payment_days'
      AND coalesce(p_configuration_sha256, '') ~ '^[0-9a-f]{64}$'
      AND p_calculation->>'billing_configuration_snapshot_sha256' = p_configuration_sha256
      AND p_configuration->>'schema' = 'billing_configuration_v1'
      AND p_configuration->>'company_id' = p_company_id::text
      AND p_configuration#>>'{payment_terms,defaulted}' = 'false'
      AND p_configuration#>'{payment_terms,dueDays}' = p_terms->'payment_days'
    ELSE
      (p_provider IN ('file_export','nordfin')
        AND p_terms->>'basis' = 'file_default'
        AND jsonb_typeof(p_terms->'payment_days') = 'number'
        AND (p_terms->>'payment_days') ~ '^[1-9][0-9]{0,2}$'
        AND (p_terms->>'payment_days')::integer <= 365)
      OR (p_provider NOT IN ('file_export','nordfin')
        AND p_terms->>'basis' = 'provider_config'
        AND p_terms->'payment_days' = 'null'::jsonb)
  END, false)
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) TO service_role;
COMMIT;
