export const MANUAL_MAIL_VIEWS: ReadonlySet<string> = new Set([
  'gridex_manual_mail_review_v1', 'gridex_manual_mail_diagnostics_v1',
])

// Tables and views that carry customer_id. The read mask asks for that column so it knows
// whose row it is. __tests__/ediel-r443-protected-read-guard.test.ts compares the list with
// supabase/schema.sql, so a new table must be added here before it can be read unmasked.
export const CUSTOMER_OWNED_TABLES: ReadonlySet<string> = new Set([
  ...MANUAL_MAIL_VIEWS,
  // Kundens elproduktion. Tabellerna ligger i ett eget schema som bara databasens funktioner läser.
  'compensation_statements', 'credit_ledger', 'customer_vat_statuses', 'invoice_offsets', 'production_payouts', 'self_billing_agreements',
  'self_billing_deliveries', 'self_billing_documents', 'self_billing_responses', 'self_billing_series', 'settled_invoices',
  // After the schema export.
  'metering_request_cases',
  'metering_values_list_readable_v1', 'metering_values_readable_v1', 'normalized_metering_values_readable_v1', 'meter_reading_values_readable_v1',
  'customer_disconnection_reviews', 'customer_payment_demands', 'ediel_energy_sharing_s_requests', 'manual_inbound_attachment_decisions',
  'authorization_scopes', 'billing_export_run_items', 'billing_underlay_items', 'billing_underlays', 'canonical_energy_flow_events',
  'communication_logs', 'company_customer_intake_queue_v', 'company_customer_list_summary_v', 'company_switch_queue_v', 'contract_price_snapshots', 'customer_addresses',
  'customer_application_intakes', 'customer_application_workflows', 'customer_authorization_documents', 'customer_billing_profile_revisions',
  'customer_blockers', 'customer_case_attachments', 'customer_case_events', 'customer_cases', 'customer_communications',
  'customer_consumption_cache_revisions', 'customer_contacts', 'customer_contract_events', 'customer_contract_lifecycle_readiness_v',
  'customer_contract_signature_requests', 'customer_contracts', 'customer_correction_requests', 'customer_data_purge_storage_queue',
  'customer_data_quality_open_issues', 'customer_data_tasks', 'customer_documents', 'customer_duplicate_resolution_events',
  'customer_erasure_attachment_retentions', 'customer_erasure_cases', 'customer_erasure_ledger', 'customer_erasure_storage_objects',
  'customer_events', 'customer_identity_change_events', 'customer_identity_change_requests', 'customer_import_rows', 'customer_info_request_events',
  'customer_info_requests', 'customer_internal_notes', 'customer_invoice_documents', 'customer_invoice_lines', 'customer_invoices',
  'customer_legal_acceptances', 'customer_legal_records', 'customer_lifecycle_decisions', 'customer_lifecycle_events', 'customer_monthly_metrics',
  'customer_notifications', 'customer_onboarding_applications', 'customer_onboarding_legal_snapshots', 'customer_operation_events',
  'customer_operation_jobs', 'customer_operation_outcomes_v', 'customer_operation_request_snapshots', 'customer_operation_tasks',
  'customer_ops_master_readiness_v', 'customer_ops_timeline_v', 'customer_portal_access_closure_notices', 'customer_portal_access_closures',
  'customer_portal_accounts', 'customer_portal_api_access_logs', 'customer_portal_claims', 'customer_portal_completions', 'customer_portal_events',
  'customer_portal_identities', 'customer_portal_requests', 'customer_portal_write_idempotency', 'customer_processing_restrictions',
  'customer_protected_identities', 'customer_readiness_snapshots', 'customer_restriction_consents', 'customer_restriction_ediel_cases',
  'customer_site_address_conflicts', 'customer_site_address_history', 'customer_site_resolution', 'customer_sites', 'customer_supply_periods',
  'document_ai_extractions', 'ediel_business_errors', 'ediel_business_references', 'ediel_inbound_cases', 'ediel_masterdata_reconciliation_items',
  'ediel_message_intents', 'ediel_messages', 'ediel_permission_cases', 'ediel_permissions', 'ediel_service_assignments', 'ediel_test_runs',
  'energy_service_permissions', 'energy_sharing_cases', 'facility_data_quality_issues', 'forecast_run_items', 'grid_owner_data_requests',
  'grid_owner_information_requests', 'gridex_batch_2c_drift_queue_v', 'gridex_billing_launch_readiness_v',
  'gridex_customer_contracts_missing_price_snapshot_v', 'gridex_customer_legal_identity_duplicates_v', 'gridex_data_cleanup_customer_candidates_v',
  'gridex_ediel_ack_deadline_task_context_v1', 'gridex_energy_resolutions_needing_review_v', 'gridex_facility_work_queue_v',
  'gridex_launch_error_summary_v', 'gridex_metering_points_incomplete_area_context_v', 'gridex_operator_meter_request_links_v1',
  'gridex_portal_current_metering_values_v1', 'gridex_work_queue_v', 'inbound_operation_events', 'invoice_due_day_deviations',
  'invoice_export_items', 'invoice_export_restriction_holds', 'manual_inbound_messages', 'metering_period_gaps', 'metering_permission_sites',
  'metering_permissions', 'metering_points', 'metering_requirements', 'metering_values', 'normalized_metering_values', 'outbound_requests',
  'partner_exports', 'platform_usage_event_failures', 'platform_usage_events', 'power_of_attorney_scopes', 'powers_of_attorney', 'pricing_runs',
  'route_decision_logs', 'supplier_switch_requests', 'tenant_customer_intake_tracking_v', 'tenant_email_outbox', 'tenant_portal_customer_links',
  'website_application_review_items', 'website_customer_applications',
])
