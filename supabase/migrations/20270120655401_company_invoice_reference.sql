-- Bolagets hänvisningar till fakturan: kundinformation, avtalets innehåll och oberoende rådgivning.
-- De sparas bland faktureringsinställningarna. Fakturor, fakturafiler och betalvillkor ändras inte.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION public.gridex_save_company_invoice_reference_v1(p_company_id uuid, p_actor_user_id uuid, p_expected_revision integer, p_reference jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
  company record;
  settings jsonb;
  before_values jsonb;
  after_values jsonb;
  current_revision integer;
  saved_at timestamptz := clock_timestamp();
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'invoice_reference_service_role_required' USING ERRCODE='42501'; END IF;
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'billing_settings_permission_denied' USING ERRCODE='42501';
  END IF;
  IF p_expected_revision IS NULL OR p_expected_revision < 0
     OR jsonb_typeof(p_reference) IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_each(p_reference) f WHERE f.key IN ('information_url','terms_url','advice_contact') AND jsonb_typeof(f.value)='string') <> 3
     OR (SELECT count(*) FROM jsonb_object_keys(p_reference)) <> 3
     OR (p_reference->>'information_url') !~ '^https://[^\s/]+\.[^\s]+$' OR length(p_reference->>'information_url') > 300
     OR (p_reference->>'terms_url') !~ '^https://[^\s/]+\.[^\s]+$' OR length(p_reference->>'terms_url') > 300
     OR length(btrim(p_reference->>'advice_contact')) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'billing_settings_invalid' USING ERRCODE='22023';
  END IF;

  SELECT c.id, c.status, c.billing_settings INTO company FROM public.companies c WHERE c.id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'company_not_found' USING ERRCODE='P0002'; END IF;
  IF company.status IS NULL OR company.status NOT IN ('active','onboarding') THEN
    RAISE EXCEPTION 'billing_settings_company_not_operational' USING ERRCODE='55000';
  END IF;
  settings := CASE WHEN jsonb_typeof(company.billing_settings)='object' THEN company.billing_settings ELSE '{}'::jsonb END;
  before_values := CASE WHEN jsonb_typeof(settings->'invoice_reference')='object' THEN settings->'invoice_reference' ELSE '{}'::jsonb END;
  current_revision := CASE WHEN (before_values->>'revision') ~ '^[0-9]{1,9}$' THEN (before_values->>'revision')::integer ELSE 0 END;
  IF p_expected_revision <> current_revision THEN RAISE EXCEPTION 'billing_settings_revision_conflict' USING ERRCODE='40001'; END IF;
  IF current_revision > 0 AND before_values @> p_reference THEN
    RETURN jsonb_build_object('revision', current_revision, 'changed', false);
  END IF;

  after_values := p_reference || jsonb_build_object('revision', current_revision + 1, 'saved_at', saved_at, 'saved_by', p_actor_user_id);
  UPDATE public.companies SET billing_settings = settings || jsonb_build_object('invoice_reference', after_values),
    updated_at = saved_at, updated_by = p_actor_user_id
  WHERE id = p_company_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action, old_values, new_values, metadata, resource_type, resource_id)
  VALUES (p_company_id, p_actor_user_id, 'user', NULL, 'company', p_company_id::text, 'invoice_reference_updated', before_values, after_values,
    jsonb_build_object('source', 'ops_billing_settings', 'applies_to', 'not_used_on_invoices_yet'), 'company', p_company_id::text);
  RETURN jsonb_build_object('revision', current_revision + 1, 'changed', true);
END $_$;

REVOKE ALL ON FUNCTION public.gridex_save_company_invoice_reference_v1(uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_save_company_invoice_reference_v1(uuid, uuid, integer, jsonb) TO service_role;
COMMIT;
