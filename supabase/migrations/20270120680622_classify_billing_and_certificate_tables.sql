-- Endast kataloguppgifter. Behörigheter och radskydd ändras inte.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
SELECT name, scope, reason, NULL, 'migration:20270120680622'
FROM (VALUES
  ('gridex_billing_source.estimate_settings', 'tenant', 'Bolagets inställningar för uppskattad förbrukning.'),
  ('gridex_billing_source.annual_consumption_statements', 'tenant', 'Årsförbrukning för bolagets kunder och mätpunkter.'),
  ('gridex_billing_source.consumption_estimates', 'tenant', 'Uppskattad förbrukning för bolagets fakturaperioder.'),
  ('gridex_billing_source.estimate_corrections', 'tenant', 'Rättelser av bolagets tidigare uppskattningar.'),
  ('gridex_billing_source.estimate_correction_applications', 'tenant', 'Kopplingar mellan rättelser och bolagets fakturaunderlag.'),
  ('gridex_billing_source.mail_source_receipts', 'tenant', 'Bolagets kvitton på mottagna mätunderlag via mejl.'),
  ('gridex_billing_source.mail_value_receipts', 'tenant', 'Bolagets kvitton för enskilda mätvärden från mejl.'),
  ('gridex_billing_source.estimate_template_versions', 'platform_shared', 'Gemensamma förval för uppskattning innan ett bolag valt egna inställningar.'),
  ('gridex_billing_source.estimate_template_approvals', 'platform_shared', 'Plattformsägarens godkännanden av gemensamma mallversioner.'),
  ('gridex_certificate_trust.registered_recipient_approvals', 'platform_shared', 'Plattformens godkännande av registrerade mottagarvägar och certifikat.'),
  ('gridex_certificate_trust.certificate_route_moves', 'platform_shared', 'Historik över certifikat som flyttats mellan gemensamma mottagarvägar.'),
  ('gridex_certificate_trust.issuer_crl_snapshots', 'platform_shared', 'Utfärdarens spärrlistor för plattformens godkända rotcertifikat.'),
  ('gridex_certificate_trust.issuer_crl_failures', 'platform_shared', 'Misslyckade hämtningar av gemensamma spärrlistor.'),
  ('gridex_certificate_trust.issuer_crl_checks', 'platform_shared', 'Kontroller av utgåvor av gemensamma spärrlistor.')
) AS classification(name, scope, reason);
COMMIT;
