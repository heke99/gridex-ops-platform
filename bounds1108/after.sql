-- #1652, 12cde8061cf15458751979e0ebda303064cc2211, after.
-- One read-only SELECT per environment. Run in UTC with complete read visibility.
-- Pair only with the other file on the same project and without fixture work in between.
-- Baseline requires 79240/41. Compare EVERY key under invariant for equality.
-- No route-row change is expected at installation. Legacy counts are candidates only.
-- STOP on any error, filtered_tables <> 0, missing/duplicate history, different state,
-- or unverified deployment target. Resolve concurrent changes before proceeding.
-- No statement bodies, raw rows, per-record hashes or external addresses are returned.
-- New tables, forced RLS and active recipient guards: 0/0/0 before, 7/7/3 after.
-- Required: 5 matching procedure bodies in BOTH files, 0 new decision/plan rows.
-- Ledger names may include the full canonical version or only the slug. Audit other
-- naming schemes separately against the trusted migration ledger before proceeding.
WITH expected(procedure_name,expected_hash) as (values 
('gridex_ediel_transport.mutate_v1(jsonb)','a9e1ac4f4c8b2ba37c9f615e48f41e7b111989322acd84c124e27005044fefda'),
('gridex_outbound_dispatch.mutate_v1(jsonb)','2f22928266dab27a7da0666b19b1077156ff00727685bc84cec7600fc97a72c6'),
('public.gridex_apply_actor_auto_send_readiness(uuid)','2137e0c3e181a029bec5c85223b54e3debf148b6e1db040c0b4176a447970ac9'),
('public.ediel_verify_registry_grid_owner_v1(uuid,uuid)','adee532264fb5f8c82f178682c840a7328f82e423a75422f0f0e0d1f3097a35a'),
('public.ediel_verify_imported_grid_owners_v1(uuid,uuid,boolean,text)','40298dabbf129bf495907a49d3c8184e76a0363df32e3c033b62194d5252b3ae')),
recorded(ver,canonical) AS (VALUES
 ('20270120679240','20270120679240_registry_review_archive'),
 ('20270120679241','20270120679241_registry_file_decision'),
 ('20270120679242','20270120679242_registry_publication'),
 ('20270120679243','20270120679243_ca_root_decisions'),
 ('20270120679244','20270120679244_ca_root_decision_rpc'),
 ('20270120679245','20270120679245_ca_recipient_review'),
 ('20270120679246','20270120679246_registry_approved_source'),
 ('20270120679247','20270120679247_registry_published_route'),
 ('20270120679248','20270120679248_registry_write_binding'),
 ('20270120679249','20270120679249_registry_write_preview'),
 ('20270120679250','20270120679250_registry_effects'),
 ('20270120679251','20270120679251_registry_simulation'),
 ('20270120679252','20270120679252_registry_write_review'),
 ('20270120679253','20270120679253_registry_owner_outcomes'),
 ('20270120679254','20270120679254_registry_owner_state'),
 ('20270120679256','20270120679256_registry_import_effects'),
 ('20270120679257','20270120679257_registry_combined_review'),
 ('20270120679258','20270120679258_registry_commit'),
 ('20270120679259','20270120679259_registry_dispatch'),
 ('20270120679260','20270120679260_registry_ca_guard'),
 ('20270120679261','20270120679261_registry_auto_hold'),
 ('20270120679262','20270120679262_registry_ca_evidence'),
 ('20270120679263','20270120679263_registry_combined_holds'),
 ('20270120679264','20270120679264_registry_previous_recipients'),
 ('20270120679265','20270120679265_registry_previous_electricity'),
 ('20270120679266','20270120679266_registry_combined_effects'),
 ('20270120679267','20270120679267_registry_review_actions'),
 ('20270120679268','20270120679268_registry_recipient_comparison'),
 ('20270120679269','20270120679269_registry_recipient_candidates')
),
ledger AS (
 SELECT r.ver,count(m.version) AS n,
 count(m.version) FILTER (WHERE m.name=r.canonical OR m.name=r.canonical||'.sql'
   OR (m.version::text=r.ver AND m.name=substr(r.canonical,16))) AS named
 FROM recorded r LEFT JOIN supabase_migrations.schema_migrations m
 ON m.version::text=r.ver OR m.name=r.canonical OR m.name=r.canonical||'.sql'
 GROUP BY r.ver
),
ledger_scope AS (
 SELECT m.version::text AS seen,
   (SELECT r.ver FROM recorded r WHERE
     ((m.name=r.canonical OR m.name=r.canonical||'.sql')
       AND (m.version::text=r.ver OR m.version::text !~ '^REDACTED_NUMBER[456][0-9]$'))
     OR (m.version::text=r.ver AND m.name=substr(r.canonical,16))) AS intended
 FROM supabase_migrations.schema_migrations m
 WHERE m.version::text ~ '^REDACTED_NUMBER[456][0-9]$'
    OR m.name ~ '(^|[^0-9])(202701206)?792[456][0-9]([^0-9]|$)'
),
ledger_order AS (
 SELECT seen,lag(seen) OVER (ORDER BY intended) AS prior_seen
 FROM ledger_scope WHERE intended>'20270120679241'
),
plan_tables(rel) AS (VALUES
 ('gridex_registry_import.publication_plans'),
 ('gridex_registry_import.electricity_sources'),
 ('gridex_registry_import.write_previews'),
 ('gridex_registry_import.write_decisions'),
 ('gridex_registry_import.previous_electricity_stops'),
 ('gridex_certificate_trust.ca_root_decisions'),
 ('gridex_certificate_trust.ca_root_revocations')
),
installed AS (
 SELECT count(c.oid) AS present,
 count(c.oid) FILTER (WHERE c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity) AS forced
 FROM plan_tables n LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass(n.rel)
),
new_content AS (
  SELECT count(*) AS n, row_security_active('gridex_registry_import.publication_plans'::regclass)::integer AS filtered FROM gridex_registry_import.publication_plans
  UNION ALL
  SELECT count(*) AS n, row_security_active('gridex_registry_import.electricity_sources'::regclass)::integer AS filtered FROM gridex_registry_import.electricity_sources
  UNION ALL
  SELECT count(*) AS n, row_security_active('gridex_registry_import.write_previews'::regclass)::integer AS filtered FROM gridex_registry_import.write_previews
  UNION ALL
  SELECT count(*) AS n, row_security_active('gridex_registry_import.write_decisions'::regclass)::integer AS filtered FROM gridex_registry_import.write_decisions
  UNION ALL
  SELECT count(*) AS n, row_security_active('gridex_registry_import.previous_electricity_stops'::regclass)::integer AS filtered FROM gridex_registry_import.previous_electricity_stops
  UNION ALL
  SELECT count(*) AS n, row_security_active('gridex_certificate_trust.ca_root_decisions'::regclass)::integer AS filtered FROM gridex_certificate_trust.ca_root_decisions
  UNION ALL
  SELECT count(*) AS n, row_security_active('gridex_certificate_trust.ca_root_revocations'::regclass)::integer AS filtered FROM gridex_certificate_trust.ca_root_revocations
),
bodies AS (
 SELECT count(p.oid) AS present, count(*) FILTER (
  WHERE encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=e.expected_hash) AS matching
 FROM expected e LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(e.procedure_name)
),
legacy AS (
 SELECT count(*) AS candidates, count(*) FILTER (WHERE r.auto_send_allowed) AS automatic,
   count(*) FILTER (WHERE r.status='active') AS active
 FROM public.platform_actor_routes r
 WHERE r.environment='production' AND r.registry_market IS NULL
   AND (r.auto_send_allowed OR r.status='active') AND upper(r.message_family) IN ('PRODAT','UTILTS')
   AND EXISTS (SELECT FROM public.platform_actor_roles z WHERE z.actor_id=r.actor_id
     AND lower(z.actor_role) IN ('grid_owner','network_owner','netowner','dso',
       'distribution_system_operator','nätägare','elnatsforetag','elnätsföretag'))
),
paired AS (
  SELECT 'companies' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.companies'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.companies AS t) AS x
 UNION ALL
  SELECT 'ediel_actor_settings' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_actor_settings'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.ediel_actor_settings AS t) AS x
 UNION ALL
  SELECT 'ediel_production_state' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_production_state'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.ediel_production_state AS t) AS x
 UNION ALL
  SELECT 'ediel_production_send_approvals' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_production_send_approvals'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.ediel_production_send_approvals AS t) AS x
 UNION ALL
  SELECT 'ediel_high_risk_approvals' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_high_risk_approvals'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.ediel_high_risk_approvals AS t) AS x
 UNION ALL
  SELECT 'platform_outbound_state' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.platform_outbound_state'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.platform_outbound_state AS t) AS x
 UNION ALL
  SELECT 'actor_test_manual_attestations' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.actor_test_manual_attestations'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.actor_test_manual_attestations AS t) AS x
 UNION ALL
  SELECT 'gridex_ediel_readiness.production_attestations' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_ediel_readiness.production_attestations'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_ediel_readiness.production_attestations AS t) AS x
 UNION ALL
  SELECT 'gridex_ediel_readiness.company_test_marks' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_ediel_readiness.company_test_marks'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_ediel_readiness.company_test_marks AS t) AS x
 UNION ALL
  SELECT 'grid_owner_access_agreements' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.grid_owner_access_agreements'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.grid_owner_access_agreements AS t) AS x
 UNION ALL
  SELECT 'tenant_bilateral_agreements' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.tenant_bilateral_agreements'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.tenant_bilateral_agreements AS t) AS x
 UNION ALL
  SELECT 'ediel_route_profiles' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_route_profiles'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.ediel_route_profiles AS t) AS x
 UNION ALL
  SELECT 'company_market_party_routes' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.company_market_party_routes'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.company_market_party_routes AS t) AS x
 UNION ALL
  SELECT 'platform_actor_routes' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.platform_actor_routes'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.platform_actor_routes AS t) AS x
 UNION ALL
  SELECT 'platform_actor_roles' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.platform_actor_roles'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.platform_actor_roles AS t) AS x
 UNION ALL
  SELECT 'platform_market_actors' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.platform_market_actors'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.platform_market_actors AS t) AS x
 UNION ALL
  SELECT 'platform_actor_identifiers' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.platform_actor_identifiers'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.platform_actor_identifiers AS t) AS x
 UNION ALL
  SELECT 'grid_owners' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.grid_owners'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.grid_owners AS t) AS x
 UNION ALL
  SELECT 'grid_owner_verification_reviews' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.grid_owner_verification_reviews'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.grid_owner_verification_reviews AS t) AS x
 UNION ALL
  SELECT 'gridex_registry_import.xml_file_decisions' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_registry_import.xml_file_decisions'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_registry_import.xml_file_decisions AS t) AS x
 UNION ALL
  SELECT 'gridex_registry_import.market_current' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_registry_import.market_current'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_registry_import.market_current AS t) AS x
 UNION ALL
  SELECT 'gridex_registry_import.route_market_current' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_registry_import.route_market_current'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_registry_import.route_market_current AS t) AS x
 UNION ALL
  SELECT 'gridex_registry_import.route_market_sources' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_registry_import.route_market_sources'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_registry_import.route_market_sources AS t) AS x
 UNION ALL
  SELECT 'gridex_registry_import.route_versions' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_registry_import.route_versions'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_registry_import.route_versions AS t) AS x
 UNION ALL
  SELECT 'gridex_certificate_trust.platform_recipient_proposals' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_certificate_trust.platform_recipient_proposals'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_certificate_trust.platform_recipient_proposals AS t) AS x
 UNION ALL
  SELECT 'gridex_certificate_trust.platform_recipient_decisions' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_certificate_trust.platform_recipient_decisions'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_certificate_trust.platform_recipient_decisions AS t) AS x
 UNION ALL
  SELECT 'gridex_certificate_trust.recipient_revocations' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_certificate_trust.recipient_revocations'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_certificate_trust.recipient_revocations AS t) AS x
 UNION ALL
  SELECT 'gridex_certificate_trust.platform_crl_sources' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_certificate_trust.platform_crl_sources'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_certificate_trust.platform_crl_sources AS t) AS x
 UNION ALL
  SELECT 'gridex_certificate_trust.crl_sources' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_certificate_trust.crl_sources'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM gridex_certificate_trust.crl_sources AS t) AS x
 UNION ALL
  SELECT 'invoice_export_file_transfers' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.invoice_export_file_transfers'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM public.invoice_export_file_transfers AS t) AS x
 UNION ALL
  SELECT 'communication_routes' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.communication_routes'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.route_name,t.is_active,t.route_scope,t.route_type,t.grid_owner_id,t.target_system,t.endpoint,t.target_email,t.supported_payload_version,t.created_at,t.updated_at,t.environment_type,t.market_party_role,t.counterparty_ediel_id,t.route_group,t.supported_message_families,t.supported_message_codes)::text,'UTF8')) AS h FROM public.communication_routes AS t) AS x
 UNION ALL
  SELECT 'ediel_mailboxes' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_mailboxes'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.environment,t.is_active,t.email_address,t.mailbox_type,t.transport_mode,t.tls_required,t.smtp_from,t.smtp_to,t.signing_mode,t.encryption_mode,t.certificate_id,t.security_status,t.provider,t.is_shared_platform_mailbox,t.smtp_host,t.smtp_port)::text,'UTF8')) AS h FROM public.ediel_mailboxes AS t) AS x
 UNION ALL
  SELECT 'ediel_certificates' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_certificates'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.certificate_fingerprint,t.certificate_valid_from,t.certificate_valid_to,t.encryption_status,t.status,t.scope,t.environment,t.certificate_type,t.fingerprint_sha256,t.valid_from,t.valid_to,t.owner_ediel_id,t.owner_subaddress,t.owner_party_id,t.message_type,t.purpose,t.usage,t.is_private_material_available,t.source,t.needs_verification,t.message_family,t.thumbprint_sha256,t.has_private_material)::text,'UTF8')) AS h FROM public.ediel_certificates AS t) AS x
 UNION ALL
  SELECT 'platform_actor_certificates' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.platform_actor_certificates'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.actor_id,t.ediel_id,t.environment,t.certificate_type,t.purpose,t.fingerprint_sha256,t.valid_from,t.valid_to,t.status,t.source)::text,'UTF8')) AS h FROM public.platform_actor_certificates AS t) AS x
 UNION ALL
  SELECT 'actor_test_results' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.actor_test_results'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.status,t.latest_run_at,t.passed_at,t.portal_status,t.configuration_snapshot_id,t.configuration_hash,t.is_stale,t.updated_at)::text,'UTF8')) AS h FROM public.actor_test_results AS t) AS x
 UNION ALL
  SELECT 'company_actor_test_runs' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.company_actor_test_runs'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.test_area,t.test_case_code,t.environment,t.status,t.started_at,t.completed_at,t.last_message_id,t.updated_at)::text,'UTF8')) AS h FROM public.company_actor_test_runs AS t) AS x
 UNION ALL
  SELECT 'gridex_registry_import.xml_previews' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_registry_import.xml_previews'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.actor_user_id,t.source_sha256,t.generated_at,t.received_at,t.snapshot_sha256,t.plan_sha256)::text,'UTF8')) AS h FROM gridex_registry_import.xml_previews AS t) AS x
 UNION ALL
  SELECT 'gridex_registry_import.batches' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_registry_import.batches'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.source_sha256,t.normalized_sha256,t.source_kind,t.actor_user_id,t.import_run_id,t.ui_run_id,t.created_at)::text,'UTF8')) AS h FROM gridex_registry_import.batches AS t) AS x
 UNION ALL
  SELECT 'ediel_outbox' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_outbox'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.ediel_message_id,t.status,t.message_family,t.message_code,t.environment,t.route_profile_id,t.attempts,t.queued_at,t.sent_at,t.updated_at,t.send_attempt_count,t.current_send_attempt_id,t.immutable_payload_hash,t.blocked_at)::text,'UTF8')) AS h FROM public.ediel_outbox AS t) AS x
 UNION ALL
  SELECT 'ediel_outbound_queue' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_outbound_queue'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.ediel_message_id,t.route_profile_id,t.status,t.raw_payload_hash,t.locked_at,t.sent_at,t.retry_count,t.updated_at,t.high_risk_approval_id)::text,'UTF8')) AS h FROM public.ediel_outbound_queue AS t) AS x
 UNION ALL
  SELECT 'ediel_message_intents' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_message_intents'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.message_family,t.message_code,t.environment,t.ediel_message_id,t.validation_status,t.render_status,t.outbox_status,t.updated_at)::text,'UTF8')) AS h FROM public.ediel_message_intents AS t) AS x
 UNION ALL
  SELECT 'gridex_ediel_transport.attempts' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_ediel_transport.attempts'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.environment,t.message_id,t.created_at,t.entered_at,t.observed_at,t.classification)::text,'UTF8')) AS h FROM gridex_ediel_transport.attempts AS t) AS x
 UNION ALL
  SELECT 'gridex_outbound_dispatch.attempts' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_outbound_dispatch.attempts'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.environment,t.message_id,t.created_at)::text,'UTF8')) AS h FROM gridex_outbound_dispatch.attempts AS t) AS x
 UNION ALL
  SELECT 'gridex_outbound_dispatch.events' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('gridex_outbound_dispatch.events'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.environment,t.message_id,t.attempt_id,t.kind,t.observed_at)::text,'UTF8')) AS h FROM gridex_outbound_dispatch.events AS t) AS x
 UNION ALL
  SELECT 'tenant_email_outbox' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.tenant_email_outbox'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.email_type,t.status,t.provider_message_id,t.sent_at,t.attempts,t.created_at,t.updated_at,t.communication_log_id,t.delivery_uncertain_at,t.blocked_at)::text,'UTF8')) AS h FROM public.tenant_email_outbox AS t) AS x
 UNION ALL
  SELECT 'manual_email_outbox' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.manual_email_outbox'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.status,t.provider_message_id,t.sent_at,t.attempts,t.created_at,t.updated_at,t.external_delivery,t.delivery_status,t.delivery_uncertain_at,t.blocked_at)::text,'UTF8')) AS h FROM public.manual_email_outbox AS t) AS x
 UNION ALL
  SELECT 'customer_contract_confirmation_deliveries' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.customer_contract_confirmation_deliveries'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.customer_contract_id,t.signature_request_id,t.state,t.attempts,t.queued_at,t.document_sha256,t.updated_at)::text,'UTF8')) AS h FROM public.customer_contract_confirmation_deliveries AS t) AS x
 UNION ALL
  SELECT 'communication_logs' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.communication_logs'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.channel,t.event_key,t.status,t.provider_message_id,t.sent_at,t.delivered_at,t.failed_at,t.created_at,t.blocked_at)::text,'UTF8')) AS h FROM public.communication_logs AS t) AS x
 UNION ALL
  SELECT 'invoice_export_attempts' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.invoice_export_attempts'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.invoice_export_item_id,t.export_run_id,t.attempt_no,t.request_hash,t.http_status,t.outcome,t.started_at,t.finished_at)::text,'UTF8')) AS h FROM public.invoice_export_attempts AS t) AS x
 UNION ALL
  SELECT 'partner_exports' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.partner_exports'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.target_system,t.status,t.retry_count,t.queued_at,t.sent_at,t.acknowledged_at,t.failed_at)::text,'UTF8')) AS h FROM public.partner_exports AS t) AS x
 UNION ALL
  SELECT 'outbound_requests' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.outbound_requests'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.status,t.sent_at)::text,'UTF8')) AS h FROM public.outbound_requests AS t) AS x
 UNION ALL
  SELECT 'ediel_messages' AS k, count(*) AS n,
         encode(sha256(coalesce(string_agg(x.h,''::bytea ORDER BY x.h),''::bytea)),'hex') AS fingerprint,
         row_security_active('public.ediel_messages'::regclass)::integer AS filtered
  FROM (SELECT sha256(convert_to(jsonb_build_array(t.id,t.company_id,t.environment,t.message_family,t.message_code,t.direction,t.status,t.route_profile_id,t.communication_route_id,t.message_created_at,t.message_sent_at,t.raw_payload_hash,t.immutable_payload_hash,t.updated_at)::text,'UTF8')) AS h FROM public.ediel_messages AS t WHERE t.direction='outbound') AS x
),
totals AS (
 SELECT count(*) AS tables_checked, sum(filtered) AS filtered,
 jsonb_object_agg(k,jsonb_build_array(n,fingerprint)) AS by_table
 FROM paired
)
SELECT
 (SELECT count(*) FROM ledger WHERE ver<='20270120679241' AND n=1 AND named=1) AS baseline_names_2,
 (SELECT count(*) FROM ledger WHERE ver>'20270120679241' AND n=1 AND named=1) AS new_names_0_then_27,
 (SELECT count(*) FROM ledger WHERE n>1 OR n<>named) AS ledger_ambiguities,
 (SELECT count(*) FROM ledger_scope WHERE intended IS NULL OR seen IS NULL) AS unexpected_ledger_rows_expected_zero,
 (SELECT count(*) FROM ledger_order WHERE seen<=prior_seen) AS new_ledger_order_breaks_expected_zero,
 (SELECT count(*) FROM supabase_migrations.schema_migrations
  WHERE name ~ '792(4[2-9]|5[0-46-9]|6[0-9])') AS later_names_like_release978,
 bodies.present AS procedures_present, bodies.matching AS procedures_matching,
 installed.present AS new_tables, installed.forced AS new_rls_enforced,
 (SELECT count(*) FROM pg_catalog.pg_trigger tr
  WHERE NOT tr.tgisinternal AND tr.tgenabled IN ('O','A')
    AND tr.tgname='registry_previous_test_recipient'
    AND tr.tgfoid=to_regprocedure('gridex_registry_import.refuse_previous_test_recipient_v1()')
    AND tr.tgrelid IN ('gridex_ediel_transport.attempts'::regclass,
         'gridex_outbound_dispatch.attempts'::regclass,'gridex_outbound_dispatch.events'::regclass)) AS new_recipient_guards,
 (SELECT sum(n) FROM new_content) AS new_rows_expected_zero,
 totals.filtered+(SELECT sum(filtered) FROM new_content)
   +row_security_active('supabase_migrations.schema_migrations'::regclass)::integer AS filtered_tables,
 totals.tables_checked AS paired_tables_52,
 jsonb_build_object(
  'settings_match_sha256', encode(sha256(convert_to(jsonb_build_array(current_setting('TimeZone'),
     current_setting('DateStyle'),current_setting('IntervalStyle'),current_setting('bytea_output'),
     current_setting('extra_float_digits'))::text,'UTF8')),'hex'),
  'legacy_proposals',legacy.candidates, 'legacy_automatic',legacy.automatic,'legacy_active',legacy.active,
  'ediel_outbox_without_sent_at',(SELECT count(*) FROM public.ediel_outbox WHERE sent_at IS NULL),
  'ediel_outbox_sent',(SELECT count(*) FROM public.ediel_outbox WHERE sent_at IS NOT NULL),
  'ediel_outbound_sent',(SELECT count(*) FROM public.ediel_messages WHERE direction='outbound' AND message_sent_at IS NOT NULL),
  'ediel_attempts_entered',(SELECT count(*) FROM gridex_ediel_transport.attempts WHERE entered_at IS NOT NULL),
  'provider_calls_entered',(SELECT count(*) FROM gridex_outbound_dispatch.events WHERE kind='provider_call_entered'),
  'customer_sent',(SELECT count(*) FROM public.tenant_email_outbox WHERE sent_at IS NOT NULL),
  'manual_sent',(SELECT count(*) FROM public.manual_email_outbox WHERE sent_at IS NOT NULL),
  'live_approved',(SELECT count(*) FROM public.companies WHERE live_approved_at IS NOT NULL),
  'send_locks',(SELECT count(*) FROM public.ediel_actor_settings WHERE production_send_lock_enabled),
  'first_send_approvals',(SELECT count(*) FROM public.ediel_actor_settings WHERE first_production_send_approved),
  'table_counts_and_sha256',totals.by_table
 ) AS invariant
FROM totals CROSS JOIN legacy CROSS JOIN bodies CROSS JOIN installed;
