-- Automatiken körs av ett driftkonto. Kontot blev medlem i ett bolag bara när någon lade
-- till det för hand, så i varje nytt bolag stannade byten, mätvärden och fakturering.
--
-- 1. gridex_ensure_automation_access_v1 gör driftkontot till medlem med rollen driftchef i
--    varje bolag som är aktivt eller under uppstart. Den körs av det schemalagda jobbet, så
--    nya bolag kommer med av sig själva. Varje bolag får en egen medlemsrad och en egen rad i
--    händelseloggen. Har kontot redan en rad i bolaget, även en avstängd eller borttagen,
--    ändras ingenting. Uttryckliga nekanden rörs aldrig.
-- 2. När kunden har signerat startas bytet av systemet, inte av den som lade upp avtalet.
--    Har den personen inte de rättigheter som jobbet kräver körs det av driftkontot, och
--    jobbet sparar vem som lade upp avtalet. Är personen uttryckligen nekad stannar jobbet.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.gridex_ensure_automation_access_v1(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_role uuid;
  v_company uuid;
  v_membership uuid;
  v_added uuid[] := '{}';
BEGIN
  IF NOT EXISTS (
    SELECT FROM auth.users u JOIN public.user_profiles p ON p.id = u.id
    WHERE u.id = p_user_id AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
      AND u.is_anonymous IS NOT TRUE
      AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp()) AND p.user_status = 'active'
  ) THEN
    RAISE EXCEPTION 'automation_account_not_active' USING ERRCODE = '42501';
  END IF;
  SELECT r.id INTO v_role FROM public.roles r WHERE r.key = 'operations_manager' AND r.is_active;
  IF v_role IS NULL THEN RAISE EXCEPTION 'automation_role_missing' USING ERRCODE = '42501'; END IF;

  FOR v_company IN
    SELECT c.id FROM public.companies c
    WHERE c.is_active AND c.status IN ('active', 'onboarding')
      AND NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = c.id AND m.user_id = p_user_id)
      AND NOT EXISTS (SELECT FROM public.user_roles ur WHERE ur.company_id = c.id AND ur.user_id = p_user_id)
    ORDER BY c.id
  LOOP
    v_membership := NULL;
    INSERT INTO public.company_memberships (company_id, user_id, role_key, membership_role, status, is_active,
      joined_at, accepted_at, created_by, updated_by, status_reason, metadata)
    VALUES (v_company, p_user_id, 'operations_manager', 'operations', 'active', true, now(), now(), p_user_id, p_user_id,
      'automation_account', '{"automation_account":true}'::jsonb)
    ON CONFLICT (company_id, user_id) WHERE company_id IS NOT NULL AND user_id IS NOT NULL DO NOTHING
    RETURNING id INTO v_membership;
    CONTINUE WHEN v_membership IS NULL;
    INSERT INTO public.user_roles (user_id, company_id, role, role_id, status, is_active)
    VALUES (p_user_id, v_company, 'operations_manager', v_role, 'active', true);
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
    VALUES (v_company, p_user_id, 'company_membership', v_membership::text, 'company_membership.automation_account_added',
      jsonb_build_object('user_id', p_user_id, 'role', 'operations_manager', 'source', 'gridex_ensure_automation_access_v1'));
    v_added := v_added || v_company;
  END LOOP;
  RETURN jsonb_build_object('added', to_jsonb(v_added));
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_ensure_automation_access_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ensure_automation_access_v1(uuid) TO service_role;

CREATE FUNCTION public.gridex_signed_switch_job_actor_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_needed constant text[] := ARRAY['communication.write', 'contracts.write', 'customers.write', 'ediel.source.review',
    'metering.write', 'switching.write'];
BEGIN
  -- Egna nekanden följer med jobbet och stoppar det, precis som förut.
  IF EXISTS (
    SELECT FROM public.user_permissions d LEFT JOIN public.permissions p ON p.id = d.permission_id
    WHERE d.user_id = NEW.created_by AND (d.company_id IS NULL OR d.company_id = NEW.company_id)
      AND d.is_active AND d.status = 'active' AND d.effect = 'deny'
      AND coalesce(nullif(d.permission_key, ''), p.key) = ANY (v_needed)
  ) OR EXISTS (
    SELECT FROM public.user_permission_overrides d
    WHERE d.user_id = NEW.created_by AND (d.company_id IS NULL OR d.company_id = NEW.company_id)
      AND d.is_active AND d.effect = 'deny' AND d.permission_key = ANY (v_needed)
      AND (d.valid_from IS NULL OR d.valid_from <= clock_timestamp()) AND (d.valid_to IS NULL OR clock_timestamp() < d.valid_to)
  ) OR EXISTS (
    SELECT FROM public.user_roles ur JOIN public.role_permissions rp ON rp.role_id = ur.role_id
    LEFT JOIN public.permissions p ON p.id = rp.permission_id
    WHERE ur.user_id = NEW.created_by AND ur.company_id = NEW.company_id AND ur.is_active AND ur.status = 'active'
      AND rp.effect = 'deny' AND coalesce(p.key, rp.permission_key) = ANY (v_needed)
  ) THEN RETURN NEW; END IF;

  IF EXISTS (
    SELECT FROM public.company_memberships m JOIN public.user_profiles u ON u.id = m.user_id AND u.user_status = 'active'
    WHERE m.company_id = NEW.company_id AND m.user_id = NEW.created_by AND m.is_active AND m.status = 'active'
      AND m.accepted_at IS NOT NULL
  ) AND NOT EXISTS (
    SELECT FROM unnest(v_needed) wanted
    WHERE NOT EXISTS (
      SELECT FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id AND r.is_active
      JOIN public.role_permissions rp ON rp.role_id = r.id AND rp.effect = 'allow'
      LEFT JOIN public.permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = NEW.created_by AND ur.company_id = NEW.company_id AND ur.is_active AND ur.status = 'active'
        AND coalesce(p.key, rp.permission_key) = wanted
    ) AND NOT EXISTS (
      SELECT FROM public.user_permissions a LEFT JOIN public.permissions p ON p.id = a.permission_id
      WHERE a.user_id = NEW.created_by AND a.company_id = NEW.company_id AND a.is_active AND a.status = 'active'
        AND a.effect = 'allow' AND coalesce(p.key, a.permission_key) = wanted
    )
  ) THEN RETURN NEW; END IF;

  NEW.payload := coalesce(NEW.payload, '{}'::jsonb) || jsonb_build_object('contract_registered_by', NEW.created_by);
  NEW.created_by := NULL;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_signed_switch_job_actor_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER gridex_signed_switch_job_actor BEFORE INSERT ON public.customer_operation_jobs FOR EACH ROW
  WHEN (NEW.job_type = 'start_supplier_switch' AND NEW.idempotency_key LIKE 'contract-signed:%' AND NEW.created_by IS NOT NULL)
  EXECUTE FUNCTION public.gridex_signed_switch_job_actor_v1();

COMMIT;
