-- SIM-72: superadmins översikter räknade varje bolag för sig, cirka 20 anrop per
-- bolag. Den här läsningen räknar många bolag i ett anrop. Bara appens
-- serverroll får använda den. Den ändrar inget.
CREATE FUNCTION public.gridex_platform_company_counts_v1(
  p_company_ids uuid[],
  p_view text,
  p_excluded_user_ids uuid[] DEFAULT '{}'::uuid[]
) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path TO ''
AS $$
DECLARE
  v_usage constant boolean := p_view = 'usage';
  v_governance constant boolean := p_view = 'governance';
  v_operational constant boolean := p_view = 'operational';
  v_overview constant boolean := p_view = 'overview';
  v_actors constant boolean := p_view = 'actors';
  v_result jsonb;
BEGIN
  IF p_view IS NULL OR p_view NOT IN ('usage', 'governance', 'operational', 'overview', 'actors') THEN
    RAISE EXCEPTION 'platform_company_counts_view_invalid' USING ERRCODE = '22023';
  END IF;
  IF coalesce(cardinality(p_company_ids), 0) > 100 THEN
    RAISE EXCEPTION 'platform_company_counts_too_many_companies' USING ERRCODE = '22023';
  END IF;

  WITH parts(company_id, part) AS (
    SELECT t.company_id, jsonb_build_object('customers', count(*), 'customersAt', max(t.updated_at))
      FROM public.customers t WHERE t.company_id = ANY(p_company_ids) AND NOT v_actors GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('contracts', count(*), 'contractsAt', max(t.updated_at))
      FROM public.customer_contracts t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_governance OR v_operational) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object(
        'edielMessages', count(*), 'edielMessagesAt', max(t.updated_at), 'edielMessagesCreatedAt', max(t.created_at),
        'prodat', count(*) FILTER (WHERE t.message_family = 'PRODAT'),
        'utilts', count(*) FILTER (WHERE t.message_family = 'UTILTS'),
        'contrl', count(*) FILTER (WHERE t.message_family = 'CONTRL'),
        'aperak', count(*) FILTER (WHERE t.message_family = 'APERAK'),
        'failedEdiel', count(*) FILTER (WHERE t.status IN ('failed', 'error', 'rejected', 'blocked')),
        'unresolvedEdiel', count(*) FILTER (WHERE t.status IN ('pending', 'queued', 'received', 'manual_review')))
      FROM public.ediel_messages t WHERE t.company_id = ANY(p_company_ids) AND NOT v_actors GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('exportRuns', count(*), 'exportRunsAt', max(t.updated_at))
      FROM public.billing_export_runs t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_operational) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('usageEvents', count(*), 'usageEventsAt', max(t.occurred_at),
        'billableUsageEvents', count(*) FILTER (WHERE t.is_billable))
      FROM public.platform_usage_events t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_operational) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('openBlockers', count(*))
      FROM public.customer_blockers t WHERE t.company_id = ANY(p_company_ids) AND t.status = 'open' AND (v_usage OR v_operational OR v_overview) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('infoRequests', count(*),
        'waitingInfoRequests', count(*) FILTER (WHERE t.status = 'waiting_response'))
      FROM public.customer_info_requests t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_operational) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('blockedExportItems', count(*))
      FROM public.billing_export_run_items t WHERE t.company_id = ANY(p_company_ids) AND t.status = 'blocked' AND (v_usage OR v_operational) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('meteringPoints', count(*))
      FROM public.metering_points t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_overview) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('openIssues', count(*))
      FROM public.gridex_actionable_data_quality_issues_v t WHERE t.company_id = ANY(p_company_ids) AND v_overview GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('sites', count(*))
      FROM public.customer_sites t WHERE t.company_id = ANY(p_company_ids) AND v_usage GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('authorizationScopes', count(*))
      FROM public.authorization_scopes t WHERE t.company_id = ANY(p_company_ids) AND v_usage GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('meteringPermissions', count(*))
      FROM public.metering_permissions t WHERE t.company_id = ANY(p_company_ids) AND v_usage GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('openTasks', count(*))
      FROM public.customer_operation_tasks t WHERE t.company_id = ANY(p_company_ids) AND t.status = 'open' AND v_usage GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('meteringValues', count(*))
      FROM public.metering_values t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_governance) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('supplierSwitches', count(*),
        'waitingSupplierSwitches', count(*) FILTER (WHERE t.status = 'waiting_response'))
      FROM public.supplier_switch_requests t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_governance) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('billingUnderlays', count(*),
        'blockedBillingUnderlays', count(*) FILTER (WHERE t.readiness_status <> 'export_ready'))
      FROM public.billing_underlays t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_governance) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('partnerExports', count(*))
      FROM public.partner_exports t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_governance) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('powersOfAttorney', count(*))
      FROM public.powers_of_attorney t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_governance) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('memberships', count(*),
        'activeMemberships', count(*) FILTER (WHERE t.status = 'active'))
      FROM public.company_memberships t WHERE t.company_id = ANY(p_company_ids) AND (v_usage OR v_governance)
        AND NOT (t.user_id = ANY(coalesce(p_excluded_user_ids, '{}'::uuid[]))) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('pendingInvitations', count(*))
      FROM public.company_invitations t WHERE t.company_id = ANY(p_company_ids) AND v_governance
        AND t.status = 'pending' AND (t.expires_at IS NULL OR t.expires_at > now()) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('contractOffers', count(*))
      FROM public.contract_offers t WHERE t.company_id = ANY(p_company_ids) AND v_governance GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('publishedContractOffers', count(*))
      FROM public.public_contract_offers t WHERE t.company_id = ANY(p_company_ids) AND t.is_public AND v_governance GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('outboundRequests', count(*))
      FROM public.outbound_requests t WHERE t.company_id = ANY(p_company_ids) AND v_governance GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('authorizationDocuments', count(*))
      FROM public.customer_authorization_documents t WHERE t.company_id = ANY(p_company_ids) AND v_governance GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('gridOwnerRequests', count(*))
      FROM public.grid_owner_data_requests t WHERE t.company_id = ANY(p_company_ids) AND v_governance GROUP BY t.company_id
    UNION ALL
    SELECT c.id, jsonb_build_object('auditAt', (SELECT max(a.created_at) FROM public.audit_logs a WHERE a.company_id = c.id))
      FROM unnest(p_company_ids) AS c(id) WHERE v_governance
    UNION ALL
    SELECT t.company_id, jsonb_build_object('actorProfiles', count(*),
        'productionActorProfiles', count(*) FILTER (WHERE t.environment = 'production'))
      FROM public.ediel_actor_settings t WHERE t.company_id = ANY(p_company_ids) AND t.is_active AND (v_governance OR v_actors) GROUP BY t.company_id
    UNION ALL
    SELECT t.company_id, jsonb_build_object('testRoutes', count(*) FILTER (WHERE t.environment = 'test'),
        'productionRoutes', count(*) FILTER (WHERE t.environment = 'production'))
      FROM public.ediel_route_profiles t WHERE t.company_id = ANY(p_company_ids) AND t.is_enabled AND v_actors GROUP BY t.company_id
  ), merged AS (
    SELECT p.company_id, jsonb_object_agg(e.key, e.value) AS counts
      FROM parts p CROSS JOIN LATERAL jsonb_each(p.part) e GROUP BY p.company_id
  )
  SELECT coalesce(jsonb_object_agg(m.company_id, m.counts), '{}'::jsonb) INTO v_result FROM merged m;
  RETURN v_result;
END
$$;

REVOKE ALL ON FUNCTION public.gridex_platform_company_counts_v1(uuid[], text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_platform_company_counts_v1(uuid[], text, uuid[]) TO service_role;
COMMENT ON FUNCTION public.gridex_platform_company_counts_v1(uuid[], text, uuid[]) IS
  'Räknar kunder, avtal, meddelanden med mera för upp till 100 bolag i ett anrop. Bara för superadmins översikter.';
