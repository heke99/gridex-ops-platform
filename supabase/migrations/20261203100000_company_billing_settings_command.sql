-- Faktureringsinställningar per elhandelsbolag (ägarbeslut 2026-12-02, docs/billing/billing-configuration.md).
--
-- Bolagets betalvillkor och fakturaprofil sparas i companies.billing_settings under de nycklar som
-- beredskapsägaren (lib/billing/invoiceReadiness.ts) redan läser och fryser i billing_configuration_v1:
--   payment_terms.due_days, invoice_profile.{id,status,distribution_method,ocr_policy,payment_reference_policy}.
-- Inga nya kolumner. Andra nycklar i billing_settings (t.ex. invoice_profile.consolidation för
-- samlingsfakturans nummerserie, som sätts vid driftsättning) lämnas orörda.
--
-- 1. Behörigheten billing.settings.manage registreras och tilldelas uttryckligen super_admin,
--    company_admin och admin (role_permissions). Den nativa personalprofilen
--    gridex_staff_role_profile_v1 får samma tillägg för just dessa roller. Tillägget görs på den
--    definition som redan är applicerad, så profiler som tidigare migrationer lagt till behålls.
-- 2. public.gridex_save_company_billing_settings_v1 är den enda skrivaren. Den kontrollerar
--    behörigheten i exakt bolaget, validerar igen, låser bolagsraden, versionerar (revision+1,
--    nytt profil-ID per revision, förväntad revision krävs) och skriver en revisionsrad med före- och
--    eftervärden i samma transaktion. En likadan sparning skriver ingenting.
--    Endast service_role får köra den; OPS-servern anropar den med bolaget från serverkontexten.
-- Redan frysta underlag påverkas inte: billing_configuration_snapshot är oföränderlig (trigger
-- billing_underlays_immutable_configuration_snapshot), så ändringen gäller underlag som fryses efteråt.

INSERT INTO public.permissions (key, name, description, category, is_active)
VALUES ('billing.settings.manage', 'Hantera faktureringsinställningar',
  'Ändra bolagets betalvillkor och fakturaprofil. Ändringen gäller fakturor som bereds efteråt; redan frysta underlag behåller sina värden.',
  'billing', true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key, effect)
SELECT r.id, r.key, p.id, p.key, 'allow'
FROM public.roles r
JOIN public.permissions p ON p.key = 'billing.settings.manage'
WHERE r.key IN ('super_admin', 'company_admin', 'admin')
  AND NOT EXISTS (
    SELECT 1 FROM public.role_permissions existing
    WHERE existing.role_id = r.id AND (existing.permission_id = p.id OR existing.permission_key = p.key)
  );

-- Additive change of the applied staff role profile (kept identical to lib/admin/accessModel.ts).
DO $staff_profile$
DECLARE
  definition text := pg_catalog.pg_get_functiondef('public.gridex_staff_role_profile_v1(text)'::pg_catalog.regprocedure);
  profiles jsonb;
  role_key text;
BEGIN
  profiles := pg_catalog.substring(definition, $re$\('(\{.*\})'::jsonb\)$re$)::jsonb;
  IF profiles IS NULL OR pg_catalog.jsonb_typeof(profiles) <> 'object' THEN
    RAISE EXCEPTION 'staff_role_profile_definition_unrecognized';
  END IF;
  FOREACH role_key IN ARRAY ARRAY['super_admin', 'company_admin', 'admin'] LOOP
    IF pg_catalog.jsonb_typeof(profiles -> role_key) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'staff_role_profile_role_missing: %', role_key;
    END IF;
    profiles := pg_catalog.jsonb_set(profiles, ARRAY[role_key], (
      SELECT pg_catalog.jsonb_agg(DISTINCT permission ORDER BY permission)
      FROM pg_catalog.jsonb_array_elements_text((profiles -> role_key) || '["billing.settings.manage"]'::jsonb) AS permission
    ));
  END LOOP;
  EXECUTE pg_catalog.format($create$
CREATE OR REPLACE FUNCTION public.gridex_staff_role_profile_v1(p_role_key text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog AS $profile$
SELECT coalesce(array_agg(value ORDER BY value), ARRAY[]::text[])
FROM jsonb_array_elements_text(coalesce((%L::jsonb)->p_role_key, '[]'::jsonb)) AS value;
$profile$$create$, profiles::text);
END
$staff_profile$;
REVOKE ALL ON FUNCTION public.gridex_staff_role_profile_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_staff_role_profile_v1(text) TO service_role;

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
     OR (p_settings ->> 'payment_terms_due_days')::integer > 90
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
