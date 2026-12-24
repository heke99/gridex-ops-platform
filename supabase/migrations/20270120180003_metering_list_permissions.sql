-- r4456: NY.42, NY.46. Only the service list. No persisted decisions.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- The invoker has no direct execute right on the internal lock function.
-- Fail on drift before expressing that same predicate over the site set.
DO $guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
     WHERE oid='gridex_ediel_ack_replay.permission_site_locked_v1(uuid,uuid)'::regprocedure)
     IS DISTINCT FROM 'cf401f8d84580d4e57683131c8bea04d542c840cfb9efb708b611187a070438c'
 THEN RAISE EXCEPTION 'metering_list_site_lock_changed'; END IF;
END $guard$;

-- Evaluate deadlines once per site and once per grant in this statement.
-- Only expose the IDs with an open link, never the assignment or evidence.
CREATE VIEW gridex_ediel_ack_replay.open_metering_links_v1 WITH (security_barrier=true) AS
 WITH sites AS MATERIALIZED (
   SELECT d.company_id,d.permission_site_id FROM gridex_ediel_ack_replay.metering_permission_limits d
   WHERE coalesce(least(d.lifetime_end_at,d.received_data_until,d.assignment_until)>statement_timestamp(),true)
     AND NOT EXISTS (SELECT FROM gridex_ediel_ack_replay.metering_permission_data_locks l
       WHERE l.company_id=d.company_id AND l.permission_site_id=d.permission_site_id AND l.unlocked_at IS NULL)
 ), grants AS MATERIALIZED (
   SELECT g.company_id,g.id FROM public.ediel_data_access_grants g
   JOIN public.ediel_service_assignments a ON a.company_id=g.company_id AND a.id=g.assignment_id
   WHERE g.status='active' AND g.revoked_at IS NULL AND a.status='active'
   AND greatest(g.valid_from,a.valid_from)<=statement_timestamp()
   AND coalesce(least(g.valid_to,a.valid_to)>statement_timestamp(),true)
   AND NOT EXISTS (SELECT FROM public.ediel_service_evidence e WHERE e.company_id=g.company_id AND e.assignment_id=a.id
    AND e.kind='service_contract' AND e.status='verified' AND e.approved_assignment_version=a.scope_basis_version
    AND e.permission_termination_reason IN ('B78','B79','B80','E37') AND e.permission_termination_at<=statement_timestamp())
 )
 SELECT k.company_id,k.metering_value_id FROM gridex_ediel_ack_replay.metering_value_permission_links k
 WHERE (k.company_id,k.permission_site_id) IN (SELECT * FROM sites)
 AND (k.company_id,k.grant_id) IN (SELECT * FROM grants);
REVOKE ALL ON gridex_ediel_ack_replay.open_metering_links_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON gridex_ediel_ack_replay.open_metering_links_v1 TO service_role;

CREATE OR REPLACE VIEW public.metering_values_list_readable_v1
 WITH (security_barrier=true,security_invoker=true) AS
 SELECT m.* FROM public.metering_values m
 WHERE CASE
 WHEN m.source_ediel_message_id IS NULL AND m.source_message_id IS NULL AND NOT EXISTS (
   SELECT FROM public.metering_value_sources s WHERE s.company_id=m.company_id AND s.metering_value_id=m.id
 ) THEN m.permission_id IS NULL
 ELSE (SELECT coalesce(bool_or(e.direction='inbound' AND e.message_family='UTILTS' AND e.message_code='E66'
              AND e.application_reference IN ('23-DDQ-E66-S','23-DDQ-E66-T')),false)
       OR (m.permission_id IS NULL AND NOT coalesce(bool_or(e.application_reference LIKE '23-DGI-E66-%'),false))
       FROM (SELECT unnest(ARRAY[m.source_ediel_message_id,m.source_message_id]) id
         UNION ALL SELECT s.source_ediel_message_id FROM public.metering_value_sources s
          WHERE s.company_id=m.company_id AND s.metering_value_id=m.id) refs
       JOIN public.ediel_messages e ON e.company_id=m.company_id AND e.id=refs.id)
 END OR EXISTS (SELECT FROM gridex_ediel_ack_replay.open_metering_links_v1 k
                WHERE k.company_id=m.company_id AND k.metering_value_id=m.id)
 ORDER BY m.company_id,m.read_at DESC,m.id ASC;
COMMIT;
