-- Single aggregate SELECT. Run before applying any new XML and with full read
-- coverage. If rls_active_tables is nonzero, treat the counts as incomplete.
-- No ids, addresses, names, times, raw metadata or decisions are returned.
-- 1f25c88a1 app/admin/ediel/actors/actions.ts 95-123, 477-565, 583-612, 681-722:
-- old apply stored platform_actor_import_runs.id on each UI role, actor,
-- EdielId, OrgNo, alias and route. These were separate requests. A run by
-- itself is not evidence that this actor was in that file. Other was also
-- inserted by c3f8de350 lib/actor-registry/importActorRegistry.ts 237-248
-- as xml_import with no UI run. Never infer the run from the actor name.
-- Later imports may replace those fields (schema.sql 91434-91448).
-- Counts describe surviving evidence only. No tenant authority, current XML
-- role, usable certificate, release permission or transmission follows here.
WITH settings AS (
  SELECT timestamptz '2026-12-27 15:52:55+00' AS file_time,
         (SELECT count(*) FROM unnest(ARRAY[
           'public.platform_market_actors'::regclass,'public.platform_actor_roles'::regclass,
           'public.platform_actor_import_runs'::regclass,'public.platform_actor_identifiers'::regclass,
           'public.platform_actor_aliases'::regclass,'public.platform_actor_routes'::regclass
         ]) z(rel) WHERE pg_catalog.row_security_active(z.rel)) AS rls_active_tables
), active_owners AS (
  SELECT DISTINCT actor_id FROM public.platform_actor_roles
  WHERE actor_role='grid_owner' AND is_active
), identity_rows AS (
  SELECT i.actor_id,i.identifier_type,i.identifier_value,i.is_verified,i.source,
         i.metadata->'importRunId' AS run_token,
         (i.valid_from IS NULL OR i.valid_from<=current_date)
           AND (i.valid_to IS NULL OR i.valid_to>=current_date) AS current_id
  FROM public.platform_actor_identifiers i
  WHERE lower(i.identifier_type) IN ('edielid','ediel_id','ediel','orgno','org_number','orgnr')
), evidence AS (
  SELECT h.actor_id,h.actor_role,h.created_at,h.updated_at,s.file_time,
         h.metadata='{"source":"xml_import"}'::jsonb AND h.role_source='xml_import' AS exact_other,
         h.role_source='actor_registry_ui' AND h.metadata=jsonb_build_object('importRunId',p.id)
           AND p.id IS NOT NULL AND p.id<>'00000000-0000-0000-0000-000000000000'::uuid AS exact_ui,
         p.id AS run_id,p.status AS run_status,p.started_at,p.completed_at,p.safe,p.import_type,
         p.metadata @> '{"mode":"apply","importedFromUi":true,"source":"actor_registry_ui"}'::jsonb AS ui_apply,
         p.metadata->>'mode'='preview' AS preview_only,
         p.records_failed=0 AND p.records_seen>0 AND p.records_seen=p.records_upserted AS clean_counts,
         a.metadata->'importRunId'=to_jsonb(p.id) AS actor_run,
         p.created_by IS NOT NULL AND a.metadata->'importedBy'=to_jsonb(p.created_by) AS actor_operator,
         a.metadata->'roles' @> jsonb_build_array(h.actor_role) AND jsonb_typeof(a.metadata->'roles')='array' AS actor_has_role,
         a.metadata->'edielId'=to_jsonb(i.eid) AS actor_has_id,
         i.n_eid=1 AND i.valid_eid=1 AND i.eid~'^[0-9]{5}$' AND NOT EXISTS (
           SELECT FROM identity_rows alt WHERE alt.actor_id<>h.actor_id
             AND lower(alt.identifier_type) IN ('edielid','ediel_id','ediel')
             AND alt.identifier_value=i.eid
         ) AS unique_id,
         i.n_org=1 AND i.valid_org=1 AND i.org~'^[0-9]{6}-?[0-9]{4}$'
           AND a.org_number~'^[0-9]{6}-?[0-9]{4}$' AND replace(i.org,'-','')=replace(a.org_number,'-','') AS same_org,
         i.eid_link AS eid_run,i.org_link AS org_run,
         EXISTS(SELECT FROM public.platform_actor_aliases l WHERE l.actor_id=h.actor_id AND l.alias_source='actor_registry_ui'
           AND l.metadata->'importRunId'=to_jsonb(p.id) AND l.alias=a.name AND l.is_verified) AS alias_run,
         EXISTS(SELECT FROM public.platform_actor_routes r WHERE r.actor_id=h.actor_id AND r.source='actor_registry_ui'
           AND r.metadata->'importRunId'=to_jsonb(p.id) AND r.party_id=i.eid AND r.interchange_party_id=i.eid) AS route_run
  FROM public.platform_actor_roles h
  JOIN active_owners o USING(actor_id)
  JOIN public.platform_market_actors a ON a.id=h.actor_id
  CROSS JOIN settings s
  LEFT JOIN public.platform_actor_import_runs p ON p.id::text=h.metadata->>'importRunId'
  CROSS JOIN LATERAL (
     SELECT count(*) FILTER(WHERE lower(x.identifier_type) IN ('edielid','ediel_id','ediel')) AS n_eid,
       count(*) FILTER(WHERE lower(x.identifier_type) IN ('orgno','org_number','orgnr')) AS n_org,
       count(*) FILTER(WHERE x.identifier_type='EdielId' AND x.is_verified AND x.current_id) AS valid_eid,
       count(*) FILTER(WHERE x.identifier_type='OrgNo' AND x.is_verified AND x.current_id) AS valid_org,
       max(x.identifier_value) FILTER(WHERE x.identifier_type='EdielId') AS eid,
       max(x.identifier_value) FILTER(WHERE x.identifier_type='OrgNo') AS org,
       bool_or(x.identifier_type='EdielId' AND x.run_token=to_jsonb(p.id)) AS eid_link,
       bool_or(x.identifier_type='OrgNo' AND x.run_token=to_jsonb(p.id)) AS org_link
     FROM identity_rows x WHERE x.actor_id=h.actor_id
  ) i
  WHERE h.is_active AND h.actor_role IN ('ESP','ASP','other')
), classified AS (
  SELECT e.*,
    (isfinite(created_at) AND isfinite(updated_at) AND created_at<=updated_at AND updated_at<file_time) AS role_time,
    (exact_ui AND safe AND import_type='companies_xml' AND ui_apply AND run_status='completed'
      AND clean_counts AND isfinite(started_at) AND isfinite(completed_at)
      AND started_at<=updated_at AND updated_at<=completed_at AND completed_at<file_time) AS completed_ui,
    (unique_id AND same_org AND actor_run AND actor_operator AND actor_has_id AND eid_run AND org_run) AS linked_ui
  FROM evidence e
), per_owner AS (
  SELECT actor_id,
    bool_or(actor_role='ESP') AS esp, bool_or(actor_role='ASP') AS asp,
    bool_or(actor_role='other' AND exact_other AND role_time) AS prior_other,
    bool_and((role_time AND completed_ui AND linked_ui) IS TRUE) FILTER(WHERE actor_role IN ('ESP','ASP')) AS all_ui_linked
  FROM classified GROUP BY actor_id
), totals AS (
  SELECT count(*) FILTER(WHERE esp OR asp) AS owners_with_ui_roles,
         count(*) FILTER(WHERE esp AND asp) AS owners_with_both_roles,
         count(*) FILTER(WHERE (esp OR asp) AND prior_other AND all_ui_linked) AS owners_all_linked_with_prior_other
  FROM per_owner
)
SELECT k.role_group AS category,
       (SELECT rls_active_tables FROM settings) AS rls_active_tables,
       (SELECT count(*) FROM active_owners) AS active_grid_owner_roles,
       (SELECT owners_with_ui_roles FROM totals) AS owners_with_ui_roles,
       (SELECT owners_with_both_roles FROM totals) AS owners_with_both_roles,
       (SELECT owners_all_linked_with_prior_other FROM totals) AS owners_all_linked_with_prior_other,
       count(c.actor_id) AS role_rows,
       count(*) FILTER(WHERE role_time) AS ordered_before_file,
       count(*) FILTER(WHERE created_at>updated_at) AS reversed_created_updated,
       count(*) FILTER(WHERE updated_at>=file_time OR created_at>=file_time) AS on_or_after_file,
       count(*) FILTER(WHERE c.actor_role='other' AND exact_other AND role_time) AS old_xml_other,
       count(*) FILTER(WHERE exact_ui) AS exact_ui_and_run_exists,
       count(*) FILTER(WHERE c.actor_role IN ('ESP','ASP') AND run_id IS NULL) AS missing_ui_run,
       count(DISTINCT run_id) AS linked_runs,
       count(*) FILTER(WHERE preview_only) AS preview_mode,
       count(*) FILTER(WHERE ui_apply) AS apply_mode,
       count(*) FILTER(WHERE run_status='completed') AS completed,
       count(*) FILTER(WHERE run_status='completed_with_warnings') AS completed_with_warnings,
       count(*) FILTER(WHERE run_status='running') AS running,
       count(*) FILTER(WHERE run_status IN ('failed','cancelled')) AS failed_or_cancelled,
       count(*) FILTER(WHERE started_at>created_at AND started_at<=updated_at) AS started_after_creation,
       count(*) FILTER(WHERE completed_ui) AS completed_ui_in_window,
       count(*) FILTER(WHERE unique_id) AS exact_unique_verified_id,
       count(*) FILTER(WHERE same_org) AS verified_org_matches_actor,
       count(*) FILTER(WHERE actor_run) AS same_run_actor,
       count(*) FILTER(WHERE actor_operator) AS same_operator_actor,
       count(*) FILTER(WHERE actor_has_id) AS actor_metadata_matches_id,
       count(*) FILTER(WHERE actor_has_role) AS actor_metadata_matches_role,
       count(*) FILTER(WHERE eid_run) AS same_run_ediel_id,
       count(*) FILTER(WHERE org_run) AS same_run_org,
       count(*) FILTER(WHERE alias_run) AS same_run_verified_alias,
       count(*) FILTER(WHERE route_run) AS same_run_route_with_id,
       count(*) FILTER(WHERE completed_ui AND role_time AND linked_ui) AS aligned_roles,
       count(*) FILTER(WHERE completed_ui AND role_time AND linked_ui AND actor_has_role) AS aligned_including_role_list
FROM (VALUES ('ESP'),('ASP'),('other')) k(role_group)
LEFT JOIN classified c ON c.actor_role=k.role_group
GROUP BY k.role_group ORDER BY k.role_group;

