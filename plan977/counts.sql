-- Skrivskyddat förslag. Ej kört. Endast för redan behörig operatör efter kontroll
-- av rätt projekt och schema. Observera att inga träffar med begränsad insyn
-- inte styrker att registret saknar spärrar. Inga funktioner som skriver eller låser.
BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;
SET LOCAL statement_timeout = '6s';
SET LOCAL lock_timeout = '500ms';
SET LOCAL search_path = pg_catalog;
WITH parties AS (
  SELECT DISTINCT actor_id FROM public.platform_actor_roles
  WHERE lower(actor_role) IN ('grid_owner','network_owner','netowner','dso',
    'distribution_system_operator','nätägare','elnatsforetag','elnätsföretag')
), routes AS (
  SELECT upper(r.message_family) family,
    r.registry_market IS NULL AND (r.auto_send_allowed OR r.status='active') AND p.actor_id IS NOT NULL legacy,
    r.status IN ('inactive','blocked') AS manual, r.auto_send_allowed, r.is_verified,
    i.n=1 AND (i.eid ~ '^[0-9]{5,6}$') IS TRUE identity_ok
  FROM public.platform_actor_routes r
  LEFT JOIN parties p ON p.actor_id=r.actor_id
  CROSS JOIN LATERAL (
     SELECT count(*) n, min(identifier_value) eid FROM public.platform_actor_identifiers x
     WHERE x.actor_id=r.actor_id AND lower(identifier_type) IN ('edielid','ediel_id')
  ) i
  WHERE r.environment='production' AND (r.registry_market IS NULL OR r.registry_market='EL')
    AND upper(r.message_family) IN ('PRODAT','UTILTS')
)
SELECT family, count(*) AS all_el_or_unknown,
 count(*) FILTER (WHERE legacy) AS legacy_to_hold,
 count(*) FILTER (WHERE legacy AND NOT identity_ok) AS legacy_identity_required,
 count(*) FILTER (WHERE legacy AND auto_send_allowed) AS legacy_auto,
 count(*) FILTER (WHERE manual) AS all_previous_blocked_inactive,
 count(*) FILTER (WHERE manual AND (is_verified OR auto_send_allowed)) AS check_prior_state
FROM routes GROUP BY family ORDER BY family;
SELECT count(*) FILTER (WHERE is_active IS FALSE) AS inactive_roles,
  (SELECT count(*) FROM public.grid_owners WHERE nullif(btrim(ediel_id),'') IS NULL) AS owners_without_id
FROM public.platform_actor_roles;
SELECT count(*) AS files, count(*) FILTER (WHERE source_sha256='ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016') AS archived,
  count(*) FILTER (WHERE generated_at>timestamptz '2026-12-27 15:52:55+00' OR
     (generated_at=timestamptz '2026-12-27 15:52:55+00' AND source_sha256<>'ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016')) AS newer_or_conflicting
FROM gridex_registry_import.xml_previews;
SELECT EXISTS(SELECT FROM gridex_registry_import.batches WHERE source_sha256='ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016') AS source_already_applied,
 EXISTS(SELECT FROM gridex_registry_import.xml_file_decisions WHERE source_sha256='ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016') AS source_already_decided,
 to_regclass('gridex_registry_import.electricity_sources') IS NOT NULL AS publication_table_installed;
ROLLBACK;
