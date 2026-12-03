-- Classify the tables added by the GDPR erasure/restriction and due-day deviation migrations
-- (20261203020020..20261203100600) so the F-6 tenant-isolation invariant holds after replay.
-- Data-only: no table, policy or grant changes. Idempotent.
insert into public.platform_table_classification (table_name, kind, rationale, classified_by)
values
  ('customer_erasure_cases', 'tenant', 'Per-company GDPR erasure cases; company_id NOT NULL, service-role command RPCs only.', 'migration'),
  ('customer_erasure_ledger', 'tenant', 'Per-company erasure ledger (append-only audit of erasure actions); company_id NOT NULL.', 'migration'),
  ('customer_erasure_storage_objects', 'tenant', 'Per-company storage objects targeted by an erasure case; company_id NOT NULL.', 'migration'),
  ('customer_processing_restriction_exceptions', 'tenant', 'Per-company documented exceptions to a processing restriction; company_id NOT NULL.', 'migration'),
  ('customer_processing_restrictions', 'tenant', 'Per-company GDPR art. 18 processing restrictions; company_id NOT NULL.', 'migration'),
  ('customer_restriction_consents', 'tenant', 'Per-company consent records used as restriction exception basis; company_id NOT NULL.', 'migration'),
  ('customer_restriction_ediel_cases', 'tenant', 'Per-company Ediel messages held by a processing restriction; company_id NOT NULL.', 'migration'),
  ('ediel_functional_contacts', 'tenant', 'Per-company functional Ediel contact details replacing personal contacts; company_id NOT NULL.', 'migration'),
  ('invoice_due_date_rule_records', 'tenant', 'Per-company record of the due-date rule applied to each invoice; company_id NOT NULL.', 'migration'),
  ('invoice_due_day_deviations', 'tenant', 'Per-company documented deviations from the consumer due-day rule; company_id NOT NULL.', 'migration'),
  ('invoice_export_file_stops', 'tenant', 'Per-company stopped invoice export files; company_id NOT NULL.', 'migration'),
  ('invoice_export_file_transfers', 'tenant', 'Per-company invoice export file transfer records; company_id NOT NULL.', 'migration'),
  ('invoice_export_restriction_holds', 'tenant', 'Per-company invoice export holds caused by a processing restriction; company_id NOT NULL.', 'migration'),
  ('ediel_contact_segment_profile', 'system', 'Platform reference catalog of Ediel CTA/COM segment requirements; no company_id, service-role SELECT only, closed by grants.', 'migration'),
  ('webhook_event_processing_classifications', 'system', 'Platform reference catalog of webhook event processing purposes; no company_id, service-role SELECT only, closed by grants.', 'migration')
on conflict (table_name) do update
  set kind = excluded.kind, rationale = excluded.rationale;
