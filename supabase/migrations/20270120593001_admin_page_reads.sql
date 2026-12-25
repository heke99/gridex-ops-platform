-- r4456: 19.3. Läs först de senaste ärendena även när inget statusfilter valts.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

CREATE INDEX gridex_tasks_company_latest_idx
  ON public.customer_operation_tasks (company_id, created_at DESC);

-- Översiktens två uppgiftsantal överlappar. Samma invoker, bolagsurval och
-- radskydd som i vyn. Läs övriga fält från vyn utan att begära de två äldre
-- delräkningarna. Varje läsning prövas mot aktuella behörigheter.
CREATE OR REPLACE FUNCTION public.gridex_admin_dashboard_summary(p_company_id uuid)
RETURNS SETOF public.company_dashboard_summary_v
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO public AS $$
  SELECT d.company_id, d.company_name, d.customers_total, d.contracts_total,
    d.sites_total, d.metering_points_total, tasks.open_tasks, d.open_grid_owner_requests,
    d.open_switches, d.outbound_requests_total, d.metering_values_total,
    d.billing_underlays_total, d.ongoing_supplier_switches, d.waiting_for_grid_owner,
    d.negative_acknowledgements, d.missing_metering_values, tasks.customers_action_required,
    d.latest_metering_values, d.upcoming_terminations, d.pending_customer_applications,
    d.billing_blocked_or_failed, d.api_errors, d.webhook_failures,
    d.customers_blocked_or_data_issues, d.route_missing_or_not_ready
  FROM public.company_dashboard_summary_v d
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE t.status='open') AS open_tasks,
      count(*) AS customers_action_required
    FROM public.customer_operation_tasks t
    WHERE t.company_id=d.company_id AND t.status IN ('open','in_progress','blocked')
  ) tasks
  WHERE d.company_id=p_company_id
$$;

CREATE INDEX gridex_ediel_messages_company_latest_idx
  ON public.ediel_messages (company_id, created_at DESC, id DESC);

-- En kort grupp åt gången för listan. Samma läsare prövar varje original,
-- inklusive aktuell behörighet. Ett nekat uppslag lämnar sin plats tom.
CREATE FUNCTION public.gridex_message_list_status_v1(
  p_source_ids uuid[], p_actor_user_id uuid, p_company_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog AS $$
DECLARE
  source_id uuid;
  entry jsonb;
  items jsonb := '[]';
BEGIN
  IF cardinality(p_source_ids) NOT BETWEEN 1 AND 20 OR p_actor_user_id IS NULL
    OR p_source_ids IS NULL OR array_position(p_source_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'message_list_scope_required' USING ERRCODE='22023';
  END IF;
  FOR source_id IN SELECT id FROM unnest(p_source_ids) id ORDER BY id LOOP
    BEGIN
      entry := public.ediel_read_business_ack_status_v1(source_id, p_actor_user_id, p_company_id, NULL, NULL);
    EXCEPTION WHEN OTHERS THEN
      entry := NULL;
    END;
    items := items || jsonb_build_array(entry);
  END LOOP;
  RETURN items;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_message_list_status_v1(uuid[],uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_message_list_status_v1(uuid[],uuid,uuid) TO service_role;
COMMIT;
