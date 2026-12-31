BEGIN;
INSERT INTO gridex_correction_process.epochs(table_name) VALUES
 ('customer_contract_events'),('customer_contracts'),('customer_sites'),('metering_points'),
 ('customer_supply_periods'),('supplier_switch_requests'),('supplier_switch_events'),
 ('customer_cases'),('customer_case_events'),('customer_operation_jobs'),
 ('customer_operation_tasks'),('customer_operation_events');
INSERT INTO gridex_ediel_retention.process_class_catalog VALUES
 ('correction_process_fact_body','facts','redact_process_fact_body'),
 ('correction_process_readset_body','readsets','redact_process_readset_body'),
 ('correction_process_combined_readset_body','combined_snapshots','redact_process_combined_readset_body');
INSERT INTO gridex_contract_source_intake.kinds VALUES
 ('masterdata_declaration','gridex_customer_masterdata','signed_declarations','signed_contract_customer_masterdata'),
 ('contract_requested_method','gridex_metering_method_changes','contract_request_declarations','signed_contract_requested_metering_method'),
 ('metering_method_event','gridex_metering_method_changes','events','signed_contract_customer_agreed_method_event'),
 ('production_contract_event','gridex_received_sources','production_contract_events','signed_production_contract_event');
INSERT INTO gridex_contract_source_intake.kinds(kind,source_schema,source_table,purpose) VALUES
 ('masterdata_declaration','gridex_customer_masterdata','signed_declarations','signed_contract_customer_masterdata'),
 ('contract_requested_method','gridex_metering_method_changes','contract_request_declarations','signed_contract_requested_metering_method'),
 ('metering_method_event','gridex_metering_method_changes','events','signed_contract_customer_agreed_method_event'),
 ('production_contract_event','gridex_received_sources','production_contract_events','signed_production_contract_event')
ON CONFLICT (kind) DO NOTHING;
select (select count(*) from gridex_correction_process.epochs),(select count(*) from gridex_ediel_retention.process_class_catalog),(select count(*) from gridex_contract_source_intake.kinds);COMMIT;
