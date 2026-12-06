-- Dedikerat systemkonto som utförare för den schemalagda gallringen av kunddata
-- (lib/gdpr/customerDataPurgeCron.ts, CUSTOMER_DATA_PURGE_ACTOR_USER_ID).
-- Ägarbeslut 2026-12-05: "Skapa ett separat systemkonto".
--
-- Fast UUID: 7e5e0000-0000-4000-8000-00000000d0a1
--
-- Gallringsfunktionerna i 20261205100000 kräver att p_actor_user_id har ett
-- medlemskap med status = 'active' och is_active i bolaget. Kontot:
--   * kan inte logga in: ingen lösenordshash, ingen bekräftad e-post/telefon,
--     banned_until = '2126-12-31' (ändligt, ~100 år som
--     GoTrue ban_duration; GoTrue kan inte läsa 'infinity'), inga tokens (tomma strängar, inte NULL, så att
--     GoTrue-adminlistning kan läsa raden), inte anonymt, inte superadmin;
--   * markeras som systemkonto i raw_app_meta_data (system_account = true);
--   * får minsta roll 'viewer' (funktionerna prövar inte roll) i varje bolag
--     utom status 'deleted_test_only', och nya bolag får medlemskapet via trigger;
--   * varje skapat medlemskap får en revisionsrad med systemaktören som utförare;
--   * medlemskapet kan inte ändras eller raderas av någon roll (även service_role,
--     postgres och SECURITY DEFINER-kommandon som canonical_change_tenant_user_access),
--     så att ett bolag inte kan stänga av gallringen; enda undantaget är en
--     transaktionslokal underhållsflagga gridex.system_actor_maintenance =
--     pg_current_xact_id() som bara migrationer och plattformsfunktioner sätter;
--   * även INSERT av systemkontot nekas utanför den vägen (grant-funktionen sätter
--     flaggan kring sin insättning och återställer den), och kräver roll viewer.
-- Idempotent: befintliga rader lämnas orörda.

BEGIN;

DO $sysactor$
DECLARE v_id constant uuid := '7e5e0000-0000-4000-8000-00000000d0a1';
BEGIN
  IF EXISTS (SELECT FROM auth.users WHERE id = v_id AND NOT (raw_app_meta_data @> '{"system_account":true}'::jsonb)) THEN
    RAISE EXCEPTION 'customer_data_purge_system_actor_id_taken' USING ERRCODE = '23505';
  END IF;
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, is_super_admin, created_at, updated_at, banned_until, is_sso_user, is_anonymous,
    confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current,
    phone_change, phone_change_token, reauthentication_token)
  VALUES ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', 'system+purge@gridex.invalid', NULL, NULL,
    '{"system_account":true,"system_account_purpose":"customer_data_purge","login_disabled":true,"providers":[]}'::jsonb,
    '{}'::jsonb, false, now(), now(), '2126-12-31 00:00:00+00'::timestamptz, false, false,
    '', '', '', '', '', '', '', '')
  ON CONFLICT (id) DO NOTHING;
END
$sysactor$;

CREATE FUNCTION public.gridex_grant_customer_data_purge_system_actor_v1(p_company_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_actor constant uuid := '7e5e0000-0000-4000-8000-00000000d0a1';
  v_membership uuid;
  v_previous text := current_setting('gridex.system_actor_maintenance', true);
BEGIN
  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id AND c.status IS DISTINCT FROM 'deleted_test_only')
     OR NOT EXISTS (SELECT FROM auth.users u WHERE u.id = v_actor AND u.raw_app_meta_data @> '{"system_account":true}'::jsonb) THEN
    RETURN false;
  END IF;
  PERFORM pg_catalog.set_config('gridex.system_actor_maintenance', pg_catalog.pg_current_xact_id()::text, true);
  INSERT INTO public.company_memberships (company_id, user_id, role, role_key, membership_role, status, is_active,
    joined_at, accepted_at, created_by, updated_by, status_reason, metadata)
  VALUES (p_company_id, v_actor, 'viewer', 'viewer', 'viewer', 'active', true, now(), now(), v_actor, v_actor,
    'system_account:customer_data_purge', '{"system_account":true,"purpose":"customer_data_purge"}'::jsonb)
  ON CONFLICT (company_id, user_id) WHERE company_id IS NOT NULL AND user_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_membership;
  PERFORM pg_catalog.set_config('gridex.system_actor_maintenance', coalesce(v_previous, ''), true);
  IF v_membership IS NULL THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, v_actor, 'company_membership', v_membership::text, 'company_membership.system_actor_granted',
    jsonb_build_object('user_id', v_actor, 'membership_role', 'viewer', 'purpose', 'customer_data_purge',
      'source', 'gridex_grant_customer_data_purge_system_actor_v1'));
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_grant_customer_data_purge_system_actor_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_grant_customer_data_purge_system_actor_trigger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.gridex_grant_customer_data_purge_system_actor_v1(NEW.id);
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_grant_customer_data_purge_system_actor_trigger_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER gridex_companies_customer_data_purge_system_actor
  AFTER INSERT ON public.companies FOR EACH ROW
  EXECUTE FUNCTION public.gridex_grant_customer_data_purge_system_actor_trigger_v1();

CREATE FUNCTION public.gridex_protect_customer_data_purge_system_actor_membership_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $fn$
DECLARE
  v_actor constant uuid := '7e5e0000-0000-4000-8000-00000000d0a1';
BEGIN
  -- Enda undantaget: en migration eller plattformsfunktion som i samma transaktion satt
  -- set_config('gridex.system_actor_maintenance', pg_current_xact_id()::text, true).
  -- Gäller alla roller, även service_role, postgres och SECURITY DEFINER-kommandon
  -- som canonical_change_tenant_user_access.
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS DISTINCT FROM v_actor THEN RETURN NEW; END IF;
    IF coalesce(current_setting('gridex.system_actor_maintenance', true), '') IS DISTINCT FROM pg_catalog.pg_current_xact_id()::text
       OR NEW.membership_role IS DISTINCT FROM 'viewer' OR NEW.role IS DISTINCT FROM 'viewer' OR NEW.role_key IS DISTINCT FROM 'viewer' THEN
      RAISE EXCEPTION 'customer_data_purge_system_actor_membership_protected' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (OLD.user_id = v_actor OR (TG_OP = 'UPDATE' AND NEW.user_id = v_actor))
     AND coalesce(current_setting('gridex.system_actor_maintenance', true), '') IS DISTINCT FROM pg_catalog.pg_current_xact_id()::text THEN
    RAISE EXCEPTION 'customer_data_purge_system_actor_membership_protected' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_protect_customer_data_purge_system_actor_membership_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER gridex_company_memberships_protect_purge_system_actor
  BEFORE INSERT OR UPDATE OR DELETE ON public.company_memberships FOR EACH ROW
  EXECUTE FUNCTION public.gridex_protect_customer_data_purge_system_actor_membership_v1();

SELECT public.gridex_grant_customer_data_purge_system_actor_v1(c.id)
FROM public.companies c WHERE c.status IS DISTINCT FROM 'deleted_test_only' ORDER BY c.id;

COMMIT;
