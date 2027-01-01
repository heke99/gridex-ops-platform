-- Fem läsregler prövade bolaget med en funktion för varje rad. Nu prövas bolaget en gång per fråga.
-- Samma personer ser exakt samma rader: gridex_user_company_ids() ger samma bolag som gridex_can_read_company() godkänner.
-- Migreringen avbryts om en regel inte har den text som provats, så att en annan ändring aldrig skrivs över.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
  v_path text := current_setting('search_path');
  v_rule record;
  v_found record;
BEGIN
  -- Tom sökväg ger alltid fullständiga namn i regelns text.
  PERFORM set_config('search_path', '', true);
  FOR v_rule IN SELECT * FROM (VALUES
    ('customer_operation_tasks', 'gridex_db1_customer_operation_tasks_select', '{0}',
      '(( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((company_id IS NOT NULL) AND public.gridex_can_read_company(company_id)))'),
    ('grid_owner_data_requests', 'gridex_db1_grid_owner_data_requests_select', '{0}',
      '(( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((company_id IS NOT NULL) AND public.gridex_can_read_company(company_id)))'),
    ('outbound_requests', 'gridex_db1_outbound_requests_select', '{0}',
      '(( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((company_id IS NOT NULL) AND public.gridex_can_read_company(company_id)))'),
    ('customer_operation_events', 'customer_operation_events_tenant_read', 'authenticated',
      '(public.gridex_user_is_platform_admin() OR ((visibility = ''tenant''::text) AND public.gridex_can_read_company(company_id)))'),
    ('customer_operation_jobs', 'customer_operation_jobs_tenant_read', 'authenticated',
      '(public.gridex_user_is_platform_admin() OR public.gridex_can_read_company(company_id))')
  ) AS rule(table_name, policy_name, role_name, expected) LOOP
    SELECT p.polcmd, p.polpermissive, p.polwithcheck IS NULL AS no_check, pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS text,
      CASE WHEN v_rule.role_name = '{0}' THEN p.polroles = '{0}'::oid[]
        ELSE p.polroles = ARRAY[(SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = v_rule.role_name)] END AS same_roles
      INTO v_found
      FROM pg_catalog.pg_policy p WHERE p.polname = v_rule.policy_name AND p.polrelid = ('public.' || v_rule.table_name)::regclass;
    IF NOT FOUND OR v_found.polcmd <> 'r' OR NOT v_found.polpermissive OR NOT v_found.no_check OR v_found.same_roles IS NOT TRUE
      OR regexp_replace(v_found.text, '\s+', ' ', 'g') IS DISTINCT FROM v_rule.expected THEN
      RAISE EXCEPTION 'case_read_policy_unexpected: %.%', v_rule.table_name, v_rule.policy_name
        USING ERRCODE = '55000', DETAIL = coalesce(v_found.text, 'saknas');
    END IF;
  END LOOP;
  PERFORM set_config('search_path', v_path, true);
END
$migration$;

ALTER POLICY gridex_db1_customer_operation_tasks_select ON public.customer_operation_tasks
  USING ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT public.gridex_user_company_ids()));
ALTER POLICY gridex_db1_grid_owner_data_requests_select ON public.grid_owner_data_requests
  USING ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT public.gridex_user_company_ids()));
ALTER POLICY gridex_db1_outbound_requests_select ON public.outbound_requests
  USING ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT public.gridex_user_company_ids()));
ALTER POLICY customer_operation_events_tenant_read ON public.customer_operation_events
  USING ((SELECT public.gridex_user_is_platform_admin()) OR (visibility = 'tenant' AND company_id IN (SELECT public.gridex_user_company_ids())));
ALTER POLICY customer_operation_jobs_tenant_read ON public.customer_operation_jobs
  USING ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT public.gridex_user_company_ids()));

COMMIT;
