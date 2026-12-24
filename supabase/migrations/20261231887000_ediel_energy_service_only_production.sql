-- 1.16e. Ett bolag med godkänt aktörstest bara som energitjänsteföretag kan godkännas för den rollen.
--
-- * Elhandlarprofil, balansansvarig och eSett krävs bara när elhandlarrollen ingår i de godkända testerna. Utan godkända test, eller
--   med minst ett elhandlartest, är kraven oförändrade.
-- * Får bolaget senare ett godkänt elhandlartest är elhandlarkraven inte prövade. Elhandlarens meddelanden förblir då stoppade tills
--   bolaget har godkänts på nytt med balansansvarig och eSett.
SET lock_timeout = '5s';

DO $migration$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.gridex_company_go_live_readiness(uuid)', '6536679083583a03c82756d199529b50'),
    ('gridex_ediel_readiness.actor_test_send_proof_v1(uuid,uuid,text,text,text,text)', 'c7345632582a58f7f9affd7015481bf0'),
    ('public.ediel_production_activation_options_v1(uuid,uuid,text)', 'b1733be539b5adceedeee173bb189906')) x(routine, known) LOOP
    IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(r.routine)) IS DISTINCT FROM r.known THEN
      RAISE EXCEPTION 'energy_service_only_predecessor_required:%', r.routine USING ERRCODE = '55000';
    END IF;
  END LOOP;
END $migration$;

-- Falskt bara när alla gällande, godkända aktörstester är för energitjänst. Samma regel som i canonical_company_readiness.
CREATE FUNCTION gridex_ediel_readiness.supplier_required_v1(p_company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(bool_or(t.actor_role IS DISTINCT FROM 'esco'), true) FROM gridex_ediel_readiness.approved_actor_tests_v1(p_company_id) t
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.supplier_required_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Sant när kontrollen bakom bolagets nuvarande godkännande prövade elhandlarkraven.
CREATE FUNCTION gridex_ediel_readiness.supplier_requirements_approved_v1(p_company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS (SELECT FROM public.ediel_production_state s JOIN public.ediel_production_readiness_checks c ON c.id = s.readiness_check_id AND c.company_id = s.company_id
  WHERE s.company_id = p_company_id AND c.passed_checks @> '[{"code":"brp_active"},{"code":"esett_ready"}]')
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.supplier_requirements_approved_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION pg_temp.replace_count(p_routine text, p_old text, p_new text, p_count integer DEFAULT 1) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text := pg_catalog.pg_get_functiondef(p_routine::regprocedure);
BEGIN
  IF (length(definition) - length(replace(definition, p_old, ''))) / length(p_old) <> p_count THEN
    RAISE EXCEPTION 'energy_service_only_predecessor_required:%', p_routine USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, p_old, p_new);
END $$;

DO $migration$
DECLARE readiness CONSTANT text := 'public.gridex_company_go_live_readiness(uuid)';
BEGIN
  PERFORM pg_temp.replace_count(readiness, $old$  v_evidence_ready boolean := false;
begin
$old$, $new$  v_evidence_ready boolean := false;
  v_supplier_required boolean := gridex_ediel_readiness.supplier_required_v1(p_company_id);
  v_profile_roles text[] := array['supplier', 'electricity_supplier'];
  v_profile_label text := 'Supplier';
begin
  if not v_supplier_required then
    v_profile_roles := array['esco', 'energy_service_company'];
    v_profile_label := 'Energitjänst';
  end if;

$new$);
  PERFORM pg_temp.replace_count(readiness, $old$lower(coalesce(eas.actor_role, eas.role, '')) in ('supplier', 'electricity_supplier')$old$, $new$lower(coalesce(eas.actor_role, eas.role, '')) = any(v_profile_roles)$new$, 4);
  PERFORM pg_temp.replace_count(readiness, $old$'Aktiv supplier-produktionsaktörsprofil saknas'$old$, $new$format('Aktiv %s-produktionsaktörsprofil saknas', lower(v_profile_label))$new$);
  PERFORM pg_temp.replace_count(readiness, $old$'Flera aktiva supplier-produktionsaktörsprofiler finns'$old$, $new$format('Flera aktiva %s-produktionsaktörsprofiler finns', lower(v_profile_label))$new$);
  PERFORM pg_temp.replace_count(readiness, $old$'Aktiv supplier-testaktörsprofil saknas'$old$, $new$format('Aktiv %s-testaktörsprofil saknas', lower(v_profile_label))$new$);
  PERFORM pg_temp.replace_count(readiness, $old$'Flera aktiva supplier-testaktörsprofiler finns'$old$, $new$format('Flera aktiva %s-testaktörsprofiler finns', lower(v_profile_label))$new$);
  PERFORM pg_temp.replace_count(readiness, $old$'Supplier-bunden PRODAT-produktionsroute saknas'$old$, $new$v_profile_label || '-bunden PRODAT-produktionsroute saknas'$new$);
  PERFORM pg_temp.replace_count(readiness, $old$'Supplier-bunden test-route saknas'$old$, $new$v_profile_label || '-bunden test-route saknas'$new$);
  PERFORM pg_temp.replace_count(readiness, $old$if not v_has_brp then$old$, $new$if v_supplier_required and not v_has_brp then$new$);
  PERFORM pg_temp.replace_count(readiness, $old$if lower(coalesce(to_jsonb(c)->>'esett_status', 'missing')) <> 'ready' then$old$, $new$if v_supplier_required and lower(coalesce(to_jsonb(c)->>'esett_status', 'missing')) <> 'ready' then$new$);
  PERFORM pg_temp.replace_count(readiness, $old$    'has_production_actor', v_prod_actor_count = 1,
$old$, $new$    'supplier_required', v_supplier_required,
    'has_production_actor', v_prod_actor_count = 1,
$new$);
  PERFORM pg_temp.replace_count('gridex_ediel_readiness.actor_test_send_proof_v1(uuid,uuid,text,text,text,text)', $old$ SELECT x.* INTO m FROM public.ediel_messages x$old$,
    $new$ IF v_role='supplier' AND NOT gridex_ediel_readiness.supplier_requirements_approved_v1(p_company_id) THEN RETURN NULL; END IF;
 SELECT x.* INTO m FROM public.ediel_messages x$new$);
  PERFORM pg_temp.replace_count('public.ediel_production_activation_options_v1(uuid,uuid,text)', $old$  -- Koder som bolaget får sända,$old$,
    $new$  -- Bolaget är i drift men godkändes bara för energitjänst. Elhandlaren väntar på ett nytt godkännande.
  IF item.role='supplier' AND EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND s.state='live')
    AND NOT gridex_ediel_readiness.supplier_requirements_approved_v1(p_company_id) THEN missing:=missing||'supplier_requirements_not_approved'::text; END IF;

  -- Koder som bolaget får sända,$new$);
END $migration$;
DROP FUNCTION pg_temp.replace_count(text,text,text,integer);
