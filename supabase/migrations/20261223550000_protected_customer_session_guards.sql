-- R19 / G2-SKYDDAD-ID, continued from 20261223530000. Security review of 928f18d3c1.
--
-- Every table that belongs to a customer, holds payload, free text or contact details and can be
-- read with a staff member's own database session gets the same restrictive policy. A person
-- without customers.protected_identity.manage does not see rows about a protected customer. A
-- row without a customer is decided by its site, metering point or request where it has one.
-- service_role is not affected. The hidden ids are read once per statement and then hashed.
-- __tests__/ediel-r443-protected-read-guard.test.ts requires the policy on future tables.
-- Can be run again.
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_message_intents;
CREATE POLICY protected_customer_select_guard ON public.ediel_message_intents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (grid_owner_information_request_id IS NULL OR NOT (grid_owner_information_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (outbound_request_id IS NULL OR NOT (outbound_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.contract_price_snapshots;
CREATE POLICY protected_customer_select_guard ON public.contract_price_snapshots AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.billing_underlays;
CREATE POLICY protected_customer_select_guard ON public.billing_underlays AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_supply_periods;
CREATE POLICY protected_customer_select_guard ON public.customer_supply_periods AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.normalized_metering_values;
CREATE POLICY protected_customer_select_guard ON public.normalized_metering_values AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.metering_values;
CREATE POLICY protected_customer_select_guard ON public.metering_values AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_cases;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (switch_request_id IS NULL OR NOT (switch_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.metering_permissions;
CREATE POLICY protected_customer_select_guard ON public.metering_permissions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.grid_owner_data_requests;
CREATE POLICY protected_customer_select_guard ON public.grid_owner_data_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_operation_tasks;
CREATE POLICY protected_customer_select_guard ON public.customer_operation_tasks AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_business_errors;
CREATE POLICY protected_customer_select_guard ON public.ediel_business_errors AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.external_contract_intakes;
CREATE POLICY protected_customer_select_guard ON public.external_contract_intakes AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((created_customer_id IS NULL OR NOT (created_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.metering_points;
CREATE POLICY protected_customer_select_guard ON public.metering_points AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.supplier_switch_requests;
CREATE POLICY protected_customer_select_guard ON public.supplier_switch_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_operation_jobs;
CREATE POLICY protected_customer_select_guard ON public.customer_operation_jobs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_info_requests;
CREATE POLICY protected_customer_select_guard ON public.customer_info_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_blockers;
CREATE POLICY protected_customer_select_guard ON public.customer_blockers AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.invoice_export_items;
CREATE POLICY protected_customer_select_guard ON public.invoice_export_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.billing_underlay_items;
CREATE POLICY protected_customer_select_guard ON public.billing_underlay_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.pricing_runs;
CREATE POLICY protected_customer_select_guard ON public.pricing_runs AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.canonical_energy_flow_events;
CREATE POLICY protected_customer_select_guard ON public.canonical_energy_flow_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_application_workflows;
CREATE POLICY protected_customer_select_guard ON public.customer_application_workflows AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_contract_events;
CREATE POLICY protected_customer_select_guard ON public.customer_contract_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_correction_requests;
CREATE POLICY protected_customer_select_guard ON public.customer_correction_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_data_tasks;
CREATE POLICY protected_customer_select_guard ON public.customer_data_tasks AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_duplicate_resolution_events;
CREATE POLICY protected_customer_select_guard ON public.customer_duplicate_resolution_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (existing_customer_id IS NULL OR NOT (existing_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_events;
CREATE POLICY protected_customer_select_guard ON public.customer_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_info_request_events;
CREATE POLICY protected_customer_select_guard ON public.customer_info_request_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_invoice_lines;
CREATE POLICY protected_customer_select_guard ON public.customer_invoice_lines AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_legal_records;
CREATE POLICY protected_customer_select_guard ON public.customer_legal_records AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_lifecycle_decisions;
CREATE POLICY protected_customer_select_guard ON public.customer_lifecycle_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_match_review_cases;
CREATE POLICY protected_customer_select_guard ON public.customer_match_review_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((resolved_customer_id IS NULL OR NOT (resolved_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_merge_events;
CREATE POLICY protected_customer_select_guard ON public.customer_merge_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (primary_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    AND NOT (merged_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_operation_events;
CREATE POLICY protected_customer_select_guard ON public.customer_operation_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_operation_request_snapshots;
CREATE POLICY protected_customer_select_guard ON public.customer_operation_request_snapshots AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.domain_events;
CREATE POLICY protected_customer_select_guard ON public.domain_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((subject_customer_id IS NULL OR NOT (subject_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_portal_api_access_logs;
CREATE POLICY protected_customer_select_guard ON public.customer_portal_api_access_logs AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_portal_events;
CREATE POLICY protected_customer_select_guard ON public.customer_portal_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_readiness_snapshots;
CREATE POLICY protected_customer_select_guard ON public.customer_readiness_snapshots AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_site_resolution;
CREATE POLICY protected_customer_select_guard ON public.customer_site_resolution AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_business_references;
CREATE POLICY protected_customer_select_guard ON public.ediel_business_references AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_business_decisions;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_business_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((matched_customer_id IS NULL OR NOT (matched_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_request_decisions;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_request_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((matched_customer_id IS NULL OR NOT (matched_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_masterdata_reconciliation_items;
CREATE POLICY protected_customer_select_guard ON public.ediel_masterdata_reconciliation_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_permission_cases;
CREATE POLICY protected_customer_select_guard ON public.ediel_permission_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.energy_service_permissions;
CREATE POLICY protected_customer_select_guard ON public.energy_service_permissions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_test_runs;
CREATE POLICY protected_customer_select_guard ON public.ediel_test_runs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.energy_sharing_cases;
CREATE POLICY protected_customer_select_guard ON public.energy_sharing_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.facility_data_quality_issues;
CREATE POLICY protected_customer_select_guard ON public.facility_data_quality_issues AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.forecast_run_items;
CREATE POLICY protected_customer_select_guard ON public.forecast_run_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.grid_owner_information_requests;
CREATE POLICY protected_customer_select_guard ON public.grid_owner_information_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (outbound_request_id IS NULL OR NOT (outbound_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.metering_period_gaps;
CREATE POLICY protected_customer_select_guard ON public.metering_period_gaps AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.metering_permission_sites;
CREATE POLICY protected_customer_select_guard ON public.metering_permission_sites AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.platform_customer_relationship_observations;
CREATE POLICY protected_customer_select_guard ON public.platform_customer_relationship_observations AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((source_customer_id IS NULL OR NOT (source_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (target_customer_id IS NULL OR NOT (target_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.power_of_attorney_scopes;
CREATE POLICY protected_customer_select_guard ON public.power_of_attorney_scopes AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.route_decision_logs;
CREATE POLICY protected_customer_select_guard ON public.route_decision_logs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.tenant_customer_sync_requests;
CREATE POLICY protected_customer_select_guard ON public.tenant_customer_sync_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((matched_customer_id IS NULL OR NOT (matched_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.tenant_portal_customer_links;
CREATE POLICY protected_customer_select_guard ON public.tenant_portal_customer_links AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.website_application_review_items;
CREATE POLICY protected_customer_select_guard ON public.website_application_review_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_energy_sharing_s_requests;
CREATE POLICY protected_customer_select_guard ON public.ediel_energy_sharing_s_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_producer_mandates;
CREATE POLICY protected_customer_select_guard ON public.ediel_producer_mandates AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (producer_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
