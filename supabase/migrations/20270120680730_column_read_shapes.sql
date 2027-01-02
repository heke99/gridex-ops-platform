-- Table, alias and complete expression reviewed against the canonical schema.
-- Keep native plans intact unless pg_attribute confirms the alternate storage.
-- Change reads only, retaining the original signature, role, owner and ACL.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

DO $lists$
DECLARE
  target record;
  substitution jsonb;
  expression text;
  source text;
  converted text;
  definition text;
BEGIN
  FOR target IN
    WITH reads(routine, relation_name, reference, fragment) AS (VALUES
      ('gridex_ediel_inbound_context.m08_candidates_v1', 'public.tenant_counterparty_relations', 'a.mandate_roles', 'unnest(a.mandate_roles)'),
      ('gridex_ediel_readiness.agt_current_for_agent_change', 'public.tenant_counterparty_relations', 'r.mandate_roles', 'unnest(r.mandate_roles)'),
      ('gridex_ediel_readiness.current_portal_identity_v1', 'public.tenant_counterparty_relations', 'r.mandate_roles', 'unnest(r.mandate_roles)'),
      ('gridex_ediel_readiness.pending_own_changes_v1', 'public.ediel_configuration_snapshots', 'x.own_changes', 'unnest(x.own_changes)'),
      ('gridex_ediel_readiness.portal_lapses_v1', 'public.tenant_counterparty_relations', 't.mandate_roles', 'unnest(t.mandate_roles)'),
      ('gridex_ediel_readiness.require_own_sender_v1', 'public.tenant_counterparty_relations', 'r.mandate_roles', 'unnest(r.mandate_roles)'),
      ('gridex_registry_import.owner_state_v1', 'public.grid_owners', 'g.verification_reasons', 'unnest(g.verification_reasons)'),
      ('gridex_service_permission.z13_covering_v1', 'public.ediel_service_assignments', 'b.object_ids', 'unnest(b.object_ids)'),
      ('gridex_unattributed_intake.require_shared_smime_ack_v1', 'public.tenant_counterparty_relations', 'r.mandate_roles', 'unnest(r.mandate_roles)'),
      ('public.authenticate_integration_request_v1', 'public.integration_api_clients', 'client.launch_blockers', 'jsonb_typeof(coalesce(client.launch_blockers,''[]''::jsonb))'),
      ('public.authenticate_integration_request_v1', 'public.integration_api_clients', 'client.launch_blockers', 'jsonb_array_length(coalesce(client.launch_blockers,''[]''::jsonb))'),
      ('public.gridex_contract_signing_chain_valid_v1', 'public.legal_bundle_versions', 'lbv.unresolved_variables', 'cardinality(lbv.unresolved_variables)'),
      ('public.gridex_edit_unsigned_customer_contract_v1', 'public.contract_price_snapshots', 's.selected_component_references', 'cardinality(s.selected_component_references)'),
      ('public.gridex_edit_unsigned_customer_contract_v1', 'public.legal_bundle_versions', 'legal.unresolved_variables', 'cardinality(legal.unresolved_variables)'),
      ('public.gridex_energy_sharing_request_gate_v1', 'public.ediel_service_assignments', 'a.object_ids', 'unnest(a.object_ids)'),
      ('public.gridex_finalize_admin_imported_signed_agreement_v1', 'public.legal_bundle_versions', 'lbv.unresolved_variables', 'cardinality(lbv.unresolved_variables)'),
      ('public.gridex_finalize_customer_contract_signature_v1', 'public.legal_bundle_versions', 'lbv.unresolved_variables', 'cardinality(lbv.unresolved_variables)'),
      ('public.gridex_finalize_signature_before_record_retention_v1', 'public.legal_bundle_versions', 'lbv.unresolved_variables', 'cardinality(lbv.unresolved_variables)'),
      ('public.gridex_finalize_website_before_new_business_v1', 'public.legal_bundle_versions', 'lbv.unresolved_variables', 'cardinality(lbv.unresolved_variables)'),
      ('public.gridex_last_resort_agent_v1', 'public.tenant_counterparty_relations', 'r.mandate_roles', 'unnest(r.mandate_roles)'),
      ('public.gridex_materialize_signed_website_poa_snapshot', 'public.legal_bundle_version_documents', 'd.unresolved_variables', 'cardinality(d.unresolved_variables)'),
      ('public.gridex_prepare_onboarding_routes_v1', 'public.tenant_counterparty_relations', 't.mandate_roles', 'unnest(t.mandate_roles)'),
      ('public.gridex_prepare_signature_before_record_retention_v1', 'public.legal_bundle_versions', 'lbv.unresolved_variables', 'cardinality(lbv.unresolved_variables)'),
      ('public.gridex_publish_contract_channel', 'public.contract_product_versions', 'cpv.price_areas', 'unnest(cpv.price_areas)'),
      ('public.gridex_require_customer_contract_canonical_binding', 'public.legal_bundle_versions', 'lbv.unresolved_variables', 'cardinality(lbv.unresolved_variables)'),
      ('public.gridex_required_legal_modules', 'public.legal_requirement_rules', 'r.required_module_keys', 'unnest(r.required_module_keys)'),
      ('public.gridex_supported_price_areas_v1', 'public.contract_product_versions', 'v.price_areas', 'cardinality(coalesce(v.price_areas,''{}''::text[]))'),
      ('public.gridex_supported_price_areas_v1', 'public.contract_product_versions', 'v.price_areas', 'unnest(v.price_areas)'),
      ('public.gridex_validate_contract_readiness_v2', 'public.contract_product_versions', 'cpv.price_areas', 'unnest(cpv.price_areas)'),
      ('public.gridex_validate_contract_readiness_v2', 'public.legal_bundle_versions', 'lbv.unresolved_variables', 'cardinality(lbv.unresolved_variables)'),
      ('public.gridex_validate_contract_readiness_v2', 'public.legal_bundle_version_documents', 'document.unresolved_variables', 'cardinality(document.unresolved_variables)'),
      ('public.gridex_validate_publication_graph_v1', 'public.contract_product_versions', 'product_version.price_areas', 'cardinality(coalesce(product_version.price_areas,''{}''::text[]))'),
      ('public.gridex_validate_publication_graph_v1', 'public.contract_product_versions', 'product_version.price_areas', 'unnest(coalesce(product_version.price_areas,''{}''::text[]))'),
      ('public.gridex_validate_publication_graph_v1', 'public.legal_bundle_versions', 'b.unresolved_variables', 'cardinality(coalesce(b.unresolved_variables,''{}''::text[]))'),
      ('public.gridex_edit_unsigned_customer_contract_v1', 'public.contract_price_snapshots', 'original.selected_component_references', 'cardinality(original.selected_component_references)'),
      ('gridex_ediel_ack_replay.beneficiary_series_page_filtered_v2', 'public.ediel_data_access_grants', 'g.object_ids', 'any(g.object_ids)'),
      ('gridex_ediel_ack_replay.current_service_grant_set_v2', 'public.ediel_data_access_grants', 'x.object_ids', 'ANY(x.object_ids)'),
      ('gridex_ediel_ack_replay.refresh_permission_site_v1', 'public.ediel_service_assignments', 'a.object_ids', 'ANY(a.object_ids)'),
      ('gridex_ediel_ack_replay.refresh_permission_site_v1', 'public.ediel_data_access_grants', 'g.object_ids', 'ANY(g.object_ids)'),
      ('gridex_ediel_readiness.pending_own_changes_v1', 'public.ediel_configuration_snapshots', 'history.own_changes', 'ANY(history.own_changes)'),
      ('gridex_ediel_services.late_value_scope_v1', 'public.ediel_data_access_grants', 'g.object_ids', 'ANY(g.object_ids)'),
      ('gridex_ediel_services.periodic_reason_series_v1', 'public.ediel_service_assignments', 'x.object_ids', 'ANY(x.object_ids)'),
      ('gridex_ediel_services.periodic_window_v1', 'public.ediel_data_access_grants', 'x.object_ids', 'ANY(x.object_ids)'),
      ('gridex_ediel_services.vh_history_usable_v1', 'public.ediel_service_assignments', 'a.object_ids', 'ANY(a.object_ids)'),
      ('gridex_production_settings.compensation_inputs_v1', 'public.company_market_price_sources', 'ms.price_areas', 'ANY(ms.price_areas)'),
      ('gridex_received_sources.z15c_keep_closed_reason_v1', 'public.ediel_service_assignments', 'a.object_ids', 'ANY (a.object_ids)'),
      ('gridex_received_sources.z15c_keep_closed_reason_v1', 'public.ediel_data_access_grants', 'g.object_ids', 'ANY (g.object_ids)'),
      ('gridex_service_administration.coordinate_before_manual_resolution_v1', 'public.ediel_service_assignments', 'a.object_ids', 'cardinality(a.object_ids)'),
      ('gridex_service_administration.coordinate_before_manual_resolution_v1', 'public.ediel_service_assignments', 'a.object_ids', 'ANY(a.object_ids)'),
      ('gridex_service_administration.manual_hold_v1', 'public.ediel_service_assignments', 'a.object_ids', 'ANY(a.object_ids)'),
      ('gridex_utilts_binding.dgi_e73_authorized_v1', 'public.ediel_data_access_grants', 'x.object_ids', 'ANY(x.object_ids)'),
      ('public.gridex_energy_sharing_link_fits_v1', 'public.ediel_service_assignments', 'p_assignment.object_ids', 'ANY (p_assignment.object_ids)'),
      ('public.gridex_energy_sharing_link_overview_v1', 'public.ediel_service_assignments', 'a.object_ids', 'ANY (a.object_ids)'),
      ('gridex_billing_source.read_interval_pricing_snapshot_v1', 'public.company_market_price_sources', 'p.supported_resolutions', 'any(p.supported_resolutions)'),
      ('gridex_customer_life_events.source_before_dated_brp_v1', 'gridex_customer_life_events.events', 'ev.allowed_customer_fields', 'ANY(ev.allowed_customer_fields)'),
      ('gridex_ediel_ack_replay.beneficiary_series_page_filtered_v2', 'public.ediel_data_access_grants', 'g.product_ids', 'any(g.product_ids)'),
      ('gridex_ediel_ack_replay.current_service_grant_set_v2', 'public.ediel_data_access_grants', 'x.product_ids', 'ANY(x.product_ids)'),
      ('gridex_ediel_ack_replay.refresh_permission_site_v1', 'public.ediel_service_assignments', 'a.product_ids', 'ANY(a.product_ids)'),
      ('gridex_ediel_ack_replay.refresh_permission_site_v1', 'public.ediel_data_access_grants', 'g.product_ids', 'ANY(g.product_ids)'),
      ('gridex_ediel_services.late_value_scope_v1', 'public.ediel_data_access_grants', 'g.product_ids', 'ANY(g.product_ids)'),
      ('gridex_ediel_services.periodic_reason_series_v1', 'public.ediel_service_assignments', 'x.product_ids', 'ANY(x.product_ids)'),
      ('gridex_ediel_services.periodic_window_v1', 'public.ediel_data_access_grants', 'x.product_ids', 'ANY(x.product_ids)'),
      ('gridex_ediel_services.vh_history_usable_v1', 'public.ediel_service_assignments', 'a.product_ids', 'ANY(a.product_ids)'),
      ('gridex_production_settings.compensation_inputs_v1', 'public.company_market_price_sources', 'ms.supported_resolutions', 'ANY(ms.supported_resolutions)'),
      ('gridex_service_administration.coordinate_before_manual_resolution_v1', 'public.ediel_service_assignments', 'a.product_ids', 'cardinality(a.product_ids)'),
      ('gridex_service_administration.coordinate_before_manual_resolution_v1', 'public.ediel_service_assignments', 'a.product_ids', 'ANY(a.product_ids)'),
      ('gridex_utilts_binding.dgi_e73_authorized_v1', 'public.ediel_data_access_grants', 'x.product_ids', 'ANY(x.product_ids)'),
      ('gridex_utilts_binding.dgi_e73_authorized_v1', 'public.ediel_data_access_grants', 'x.fields', 'ANY(x.fields)'),
      ('public.gridex_assert_staff_command_v1', 'public.integration_api_clients', 'client.scopes', 'ANY(client.scopes)'),
      ('public.gridex_customer_processing_restricted_v1', 'public.customer_processing_restrictions', 'r.operations', 'ANY (r.operations)'),
      ('public.gridex_ediel_restriction_consent_gap_v1', 'public.customer_restriction_consents', 'k.covered_message_types', 'ANY (k.covered_message_types)'),
      ('public.gridex_ediel_restriction_consent_gap_v1', 'public.customer_restriction_consents', 'k.covered_recipients', 'ANY (k.covered_recipients)'),
      ('public.gridex_last_resort_lookup_v1', 'public.last_resort_roles', 'x.grid_areas', 'ANY(x.grid_areas)'),
      ('public.gridex_record_customer_restriction_exception_v1', 'public.customer_processing_restrictions', 'r.operations', 'ANY (r.operations)'),
      ('public.gridex_release_restricted_invoice_exports_v1', 'public.customer_processing_restrictions', 'r.operations', 'ANY (r.operations)'),
      ('public.gridex_staff_assert_write_actor_v1', 'public.integration_api_clients', 'client.scopes', 'ANY(client.scopes)'),
      ('public.gridex_staff_identity_registration_v1', 'public.integration_api_clients', 'c.allowed_origins', 'ANY(c.allowed_origins)'),
      ('public.gridex_staff_identity_registration_v1', 'public.integration_api_clients', 'c.scopes', 'unnest(c.scopes)'),
      ('public.gridex_staff_identity_registration_v1', 'public.integration_api_clients', 'c.scopes', 'ANY(c.scopes)')
    )
    SELECT p.oid, jsonb_agg(jsonb_build_array(reference, fragment, a.atttypid = 'jsonb'::regtype)) AS patches
    FROM reads r
    JOIN pg_attribute a ON a.attrelid = to_regclass(r.relation_name)
      AND a.attname = split_part(r.reference, '.', 2)
      AND a.attnum > 0 AND NOT a.attisdropped
    JOIN pg_namespace n ON n.nspname = split_part(r.routine, '.', 1)
    JOIN pg_proc p ON p.pronamespace = n.oid AND p.proname = split_part(r.routine, '.', 2)
    WHERE p.prokind = 'f' AND p.proowner = current_user::regrole
      AND strpos(p.prosrc, r.relation_name) > 0 AND strpos(p.prosrc, r.fragment) > 0
      AND a.atttypid = CASE WHEN r.fragment LIKE 'jsonb%' THEN 'text[]'::regtype ELSE 'jsonb'::regtype END
    GROUP BY p.oid
  LOOP
    definition := pg_get_functiondef(target.oid);
    FOR substitution IN SELECT value FROM jsonb_array_elements(target.patches) LOOP
      source := substitution->>0;
      expression := substitution->>1;
      IF (substitution->>2)::boolean THEN
        -- SQL NULL stays NULL. Invalid lists must raise (extracting elements
        -- from an object), never look empty or turn a number into a permission.
        converted := format($list$(CASE WHEN %1$s IS NULL THEN NULL::text[] ELSE ARRAY(
          SELECT pg_catalog.jsonb_array_elements_text(
            CASE WHEN pg_catalog.jsonb_typeof(%1$s) = 'array'
               AND NOT pg_catalog.jsonb_path_exists(%1$s, 'strict $[*] ? (@.type() != "string")')
            THEN %1$s ELSE '{}'::jsonb END)
        ) END)$list$, source);
      ELSE
        converted := format('pg_catalog.to_jsonb(%s)', source);
      END IF;
      definition := replace(definition, expression, replace(expression, source, converted));
    END LOOP;
    EXECUTE definition;
  END LOOP;
END
$lists$;

DO $days$
DECLARE
  target record;
  start_type oid;
  end_type oid;
  source constant text := 'public.customer_supply_periods sp';
  projection text;
BEGIN
  SELECT atttypid INTO start_type FROM pg_attribute
    WHERE attrelid = to_regclass('public.customer_supply_periods') AND attname = 'start_date' AND NOT attisdropped;
  SELECT atttypid INTO end_type FROM pg_attribute
    WHERE attrelid = to_regclass('public.customer_supply_periods') AND attname = 'end_date' AND NOT attisdropped;
  IF start_type IS NULL OR end_type IS NULL OR
     (start_type = 'date'::regtype AND end_type = 'date'::regtype) THEN RETURN; END IF;
  IF start_type NOT IN ('date'::regtype, 'timestamptz'::regtype)
    OR end_type NOT IN ('date'::regtype, 'timestamptz'::regtype) THEN
    RAISE EXCEPTION 'unsupported_supply_calendar_storage';
  END IF;
  -- The subquery keeps the original aliases. Existing tenant predicates,
  -- access checks, cancellation filters and inclusive endpoints stay in place.
  projection := format('(SELECT base.company_id, base.status, base.customer_id, base.metering_point_id,
    %s AS start_date, %s AS end_date FROM public.customer_supply_periods base) sp',
    CASE WHEN start_type = 'date'::regtype THEN 'base.start_date'
         ELSE '(base.start_date AT TIME ZONE ''Europe/Stockholm'')::date' END,
    CASE WHEN end_type = 'date'::regtype THEN 'base.end_date'
         ELSE '(base.end_date AT TIME ZONE ''Europe/Stockholm'')::date' END);
  FOR target IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proowner = current_user::regrole
      AND p.proname IN (
        'gridex_customer_portfolio_active_counts', 'gridex_customer_portfolio_bidding_zones',
        'gridex_customer_portfolio_churn_reasons', 'gridex_customer_portfolio_cohorts_at',
        'gridex_customer_portfolio_monthly_internal', 'gridex_customer_portfolio_point_forecast_internal'
      ) AND strpos(p.prosrc, source) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(target.oid), source, projection);
  END LOOP;
END
$days$;
COMMIT;
