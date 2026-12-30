# Oanvända tabeller: klassning

50 tabeller nämns varken i appen eller i någon databasfunktion. Alla nämns i prov eller skript. **Ingen får märkningen SÄKER**, eftersom innehållet i produktion inte är läst. En tom tabell är inte bevis.

| Klass | Tabeller | Skäl |
|---|---|---|
| BEHÅLL: revisionsspår, godkännande, historik | ediel_permission_events, energy_service_permission_events, customer_communication_events, ediel_high_risk_approvals, canonical_data_repair_audit, gridex_schema_repair_runs, gridex_performance_hardening_events, ediel_tenant_relation_quarantine, ediel_rule_pack_backfill_issues, platform_table_classification, platform_schema_state | Spår av vad som hänt eller vem som godkänt |
| TROLIG: ersatta av en annan tabell | ediel_outbound_queue (ediel_outbox), tenant_mailboxes (ediel_mailboxes), tenant_communication_profiles och tenant_application_reference_profiles (ediel_route_profiles), ediel_message_correlations, ediel_match_candidates och ediel_process_links (gridex_correction_process och kopplingar på ediel_messages), ediel_ack_lifecycle (statusfält och händelser på ediel_messages), ediel_rule_sources, ediel_version_rules, ediel_business_process_rules, ediel_rule_compile_results, ediel_product_codes, ediel_code_list_values och ediel_canonical_error_mappings (regler i kod och versionspaket), pricing_run_items och campaign_price_components (pricing_preview_lines och prisplanens komponenter), metering_value_batches och metering_value_errors (metering_value_sources och meddelandehändelser) | Samma uppgift finns i tabellen inom parentes, som appen använder |
| OKLAR: påbörjad funktion utan inkoppling | ediel_ai_list_imports, ediel_ai_list_runs, ediel_ai_list_discrepancies, forecast_adjustments, ediel_message_splits, duplicate_group_members, company_dashboard_snapshots, customer_communication_templates, pricing_automation_runs, platform_go_live_route_simulations, tenant_launch_states, platform_outbound_state, platform_performance_budgets, canonical_readiness_shadow_comparisons, ediel_engine_runs, ediel_it_system_profiles, ediel_certification_golden_results, ediel_certification_test_runs, ediel_test_suites, ediel_test_run_snapshots | Ägaren avgör: koppla in eller ta bort. AI-listans avstämning (AT-71) hör hit |

**Före borttagning:** räkna rader i produktion, kontrollera externa rapporter och låt en migrering döpa om tabellen en period innan den tas bort.

**Funktioner:** 175 publika och 36 privata databasfunktioner saknar anrop, och 24 utlösarfunktioner saknar utlösare. Alla är OKLAR. Drift och support kan anropa dem för hand. Namnen finns i `tabeller.json`.

**Kolumner:** 260 kolumnnamn av 10 231 kolumner nämns ingenstans. Alla är OKLAR, eftersom rader kan läsas med `select *` och historik ska vara kvar.
