-- Åtkomstregler (RLS) som inte längre kan träffa någon.
--
-- 20261223570000 tog bort inloggades läsrätt på tabeller som bara servern läser. Där inloggade
-- inte har några andra rättigheter blev reglerna för dem verkningslösa. customer_case_events och
-- ediel_grant_revocation_bases (20261223520000, 20261223400000) fick regler utan rättigheter.
-- Kontrollen scripts/sql/tenant-isolation-invariants.sql (F-14) godtar inte sådana regler.
--
-- Ingen får mer åtkomst: rättigheterna är oförändrade, RLS är fortsatt på och utan tillåtande
-- regel nekas allt. Bara reglerna i listan berörs, och bara när
--   * varken anon eller authenticated har någon rättighet på tabellen eller en kolumn i den,
--   * ingen tillåtande regel för dem blir kvar när en spärr (RESTRICTIVE) tas bort.
-- En miljö med fler rättigheter eller egna regler behåller alltså sina spärrar.
SET lock_timeout = '5s';

DO $$
DECLARE
  v_policy record;
  v_clients constant oid[] := ARRAY['anon'::regrole::oid, 'authenticated'::regrole::oid];
BEGIN
  FOR v_policy IN
    SELECT c.oid AS relid, c.relname, p.polname, p.polpermissive
    FROM (VALUES
      ('actor_test_attempt_evidence', '{actor_test_attempt_evidence_tenant_read_v2,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('base_price_components', '{gridex_mp_72f42d1238ab44039329,gridex_mp_a9370d8f118b1ca1b5e5,gridex_mp_d0f0b6281328957ce158,gridex_perf_authenticated_select_v1,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('canonical_audit_events', '{canonical_audit_events_tenant_read,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('canonical_domain_events', '{canonical_domain_events_tenant_read,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('canonical_provisioning_requests', '{canonical_provisioning_requests_platform_read,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('canonical_readiness_shadow_comparisons', '{canonical_readiness_shadow_platform_read,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('contract_charge_ledger', '{contract_charge_ledger_tenant_select,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('customer_case_events', '{protected_customer_select_guard,protected_customer_update_guard}'),
      ('dashboard_alerts', '{gridex_analytics_dashboard_alerts_insert,gridex_analytics_dashboard_alerts_select,gridex_analytics_dashboard_alerts_update,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('data_attribution_anomalies', '{data_attribution_anomalies_company_guard,data_attribution_anomalies_company_read}'),
      ('ediel_energy_sharing_s_events', '{ediel_energy_sharing_s_events_company_guard,ediel_energy_sharing_s_events_company_read,ediel_energy_sharing_s_events_permission_fence}'),
      ('ediel_grant_revocation_bases', '{ediel_grant_revocation_bases_company_guard}'),
      ('ediel_outbound_requeues', '{ediel_outbound_requeues_company_guard,ediel_outbound_requeues_company_read}'),
      ('ediel_packaging_contrl_releases', '{ediel_packaging_contrl_releases_platform_read,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('ediel_rule_log_measurements', '{ediel_rule_log_measurements_company_guard,ediel_rule_log_measurements_company_read}'),
      ('ediel_rule_review_events', '{ediel_rule_review_events_company_guard,ediel_rule_review_events_company_read}'),
      ('ediel_switch_t24_processes', '{ediel_switch_t24_processes_company_guard,ediel_switch_t24_processes_company_read}'),
      ('ediel_switch_t24_steps', '{ediel_switch_t24_steps_company_guard,ediel_switch_t24_steps_company_read}'),
      ('ediel_test_artifacts', '{ediel_test_artifacts_tenant_read_v2,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('ediel_test_run_messages', '{ediel_test_run_messages_tenant_read_v2,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('ediel_test_run_steps', '{ediel_test_run_steps_tenant_read_v2,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}'),
      ('metering_value_report_times', '{metering_value_report_times_company_guard,metering_value_report_times_company_read}'),
      ('pricing_interval_evidence', '{pricing_interval_evidence_tenant_select,tenant_lifecycle_delete_guard,tenant_lifecycle_insert_guard,tenant_lifecycle_select_guard,tenant_lifecycle_update_guard}')
    ) AS listed(table_name, policies)
    JOIN pg_class c ON c.relname = listed.table_name AND c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
    JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = ANY (listed.policies::name[])
    WHERE NOT EXISTS (SELECT 1 FROM unnest(v_clients) AS client(oid)
      WHERE has_table_privilege(client.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE')
        OR has_any_column_privilege(client.oid, c.oid, 'SELECT, INSERT, UPDATE'))
    ORDER BY p.polpermissive DESC, c.relname, p.polname
  LOOP
    CONTINUE WHEN NOT v_policy.polpermissive AND EXISTS (SELECT 1 FROM pg_policy other
      WHERE other.polrelid = v_policy.relid AND other.polpermissive
        AND (other.polroles = '{0}'::oid[] OR other.polroles && v_clients));
    EXECUTE format('DROP POLICY %I ON public.%I', v_policy.polname, v_policy.relname);
  END LOOP;
END;
$$;

RESET lock_timeout;
