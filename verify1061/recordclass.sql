BEGIN;
INSERT INTO gridex_ediel_retention.record_class_catalog VALUES
('contract_signed_pdf_bytes','customer_contract_documents','ediel.retention.contract_pdf','remove_contract_pdf_bytes','{"storage_path": null, "generation_snapshot": {}}'::jsonb),
 ('contract_signature_personal_snapshot','customer_contracts','ediel.retention.signature','redact_contract_signature_personal_snapshot','{"signature_snapshot": {}, "signed_ip_hash": null, "signed_user_agent": null}'::jsonb),
 ('contract_signature_request_personal','customer_contract_signature_requests','ediel.retention.signature','redact_signature_request_personal','{"recipient_email": "RETENTION_EMAIL", "metadata": {}}'::jsonb),
 ('contract_acceptance_personal_snapshot','customer_contract_acceptances','ediel.retention.signature','redact_contract_acceptance_personal','{"ip_hash": null, "user_agent": null, "customer_identity_snapshot": {}, "power_of_attorney_snapshot": {}, "acceptance_snapshot": {}}'::jsonb),
 ('contract_evidence_personal_snapshot','customer_contract_evidence','ediel.retention.signature','redact_contract_evidence_personal','{"evidence_snapshot": {}}'::jsonb),
 ('customer_address_history','customer_addresses','ediel.retention.address_history','redact_inactive_customer_address','{"street_1": null, "street_2": null, "postal_code": null, "city": null, "municipality": null, "metadata": {}}'::jsonb),
 ('portal_event_history','customer_portal_events','ediel.retention.portal_history','redact_portal_event_personal','{"user_id": null, "payload": {}, "metadata": {}}'::jsonb),
 ('portal_access_log_history','customer_portal_api_access_logs','ediel.retention.portal_history','redact_portal_access_log_personal','{"external_customer_id": null, "metadata": {}}'::jsonb),
 ('portal_customer_event_history','customer_events','ediel.retention.portal_history','redact_portal_customer_event_personal','{"external_customer_id": null, "customer_number": null, "payload": {}, "metadata": {}}'::jsonb),
 ('portal_domain_event_history','domain_events','ediel.retention.portal_history','redact_portal_domain_event_personal','{"actor_user_id": null, "payload": {}}'::jsonb),
 ('legal_acceptance_personal_snapshot','customer_legal_acceptances','ediel.retention.legal_history','redact_legal_acceptance_personal','{"accepted_ip": null, "accepted_ip_hash": null, "accepted_user_agent": null, "snapshot": {}, "metadata": {}, "customer_number": null, "external_customer_id": null}'::jsonb),
 ('onboarding_legal_personal_snapshot','customer_onboarding_legal_snapshots','ediel.retention.legal_history','redact_onboarding_legal_personal','{"signed_scope_snapshot": [], "acceptance_snapshot": {}}'::jsonb);
SELECT count(*) FROM gridex_ediel_retention.record_class_catalog; COMMIT;
