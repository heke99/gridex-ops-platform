-- Private PG17 exercise only. Compare two event receipts with the server's locked,
-- independently verified PRODAT projections. Never construct p_expected from a form.
-- Supplemental condition only. Not a replacement for the activation checks.
CREATE FUNCTION pg_temp.proven(p_company uuid,p_actor uuid,p_snapshot uuid,p_hash text,p_last uuid,p_expected jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
WITH anchor AS (
 SELECT e.id,e.created_at,e.metadata#>>'{previewMetadata,selection,trialGroupId}' AS run
 FROM public.ediel_go_live_events e WHERE e.id=p_last AND e.company_id=p_company
), pair AS (
 SELECT e.*,a.run,a.created_at AS ends,e.metadata->'previewMetadata' AS v,
  e.metadata#>'{previewMetadata,selection}' AS s
 FROM anchor a JOIN public.ediel_go_live_events e ON e.company_id=p_company
 AND e.metadata#>>'{previewMetadata,selection,trialGroupId}'=a.run
), checked AS (
 SELECT p.*,c.checked_at,c.checked_by,c.is_stale AS outdated,c.blocking_issues,c.status,
  c.configuration_hash AS recorded_hash,c.configuration_snapshot_id AS recorded_snapshot,
  p_expected->(p.s->>'actorRole') AS expected
 FROM pair p LEFT JOIN public.ediel_production_readiness_checks c ON c.company_id=p_company AND c.id=p.readiness_check_id
)
SELECT (count(*)=2 AND count(DISTINCT id)=2 AND count(DISTINCT readiness_check_id)=2
 AND count(DISTINCT s->>'actorRole')=2 AND count(DISTINCT lower(s->>'trialId'))=2
 AND count(DISTINCT s->>'routeProfileId')=2 AND count(*) FILTER(WHERE id=p_last)=1
 AND bool_and((
    s->>'actorRole' IN ('supplier','esco') AND s->>'messageFamily'='PRODAT'
    AND run ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND s->>'trialId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND s->>'trialId'<>run AND event_type='production_dry_run' AND to_status IN ('allowed','warning')
    AND actor_user_id=p_actor AND checked_by=p_actor AND isfinite(checked_at) AND checked_at<=created_at AND created_at<=ends
    AND isfinite(created_at) AND isfinite(expires_at)
    AND created_at>statement_timestamp()-interval '24 hours' AND created_at<=statement_timestamp() AND expires_at>statement_timestamp()
    AND NOT is_stale AND NOT outdated AND blocking_issues='[]' AND status IN ('ready','warning','live')
    AND configuration_snapshot_id=p_snapshot AND recorded_snapshot=p_snapshot
    AND configuration_hash=p_hash AND recorded_hash=p_hash AND length(p_hash)>0
    AND metadata->'blockingIssues'='[]'::jsonb
    AND metadata @> '{"success":true,"edifactPreview":null}'::jsonb
    AND metadata->>'status'=to_status AND v->>'companyId'=p_company::text
    AND v @> '{"environment":"production","dryRunOnly":true,"wouldSend":false,"wouldBeBlocked":false}'::jsonb
    AND (s->'actorRole')=expected->'actorRole' AND (s->'messageFamily')=expected->'messageFamily'
    AND v->'productionRouteProfileId'=expected->'routeProfileId'
    AND v->'productionProdatRouteProfileId'=expected->'routeProfileId'
    AND jsonb_typeof(expected->'routeProfileId')='string' AND length(expected->>'routeProfileId')>0
    AND jsonb_typeof(expected->'productionMailboxId')='string' AND length(expected->>'productionMailboxId')>0
    AND jsonb_typeof(expected->'edielId')='string' AND expected->>'edielId' ~ '^[0-9]{5}$'
    AND v->'productionMailboxId'=expected->'productionMailboxId' AND v->'edielId'=expected->'edielId'
    AND jsonb_typeof(expected->'senderSubAddress') IN ('string','null')
    AND jsonb_typeof(expected->'receiverSubAddress') IN ('string','null')
    AND v->'senderSubAddress'=expected->'senderSubAddress'
    AND v->'receiverSubAddress'=expected->'receiverSubAddress'
    AND s->>'routeProfileId'=expected->>'routeProfileId' AND s->>'routeVersion'=expected->>'routeVersion'
    AND jsonb_typeof(s->'routeVersion')='string'
    AND CASE WHEN s->>'routeVersion' ~ '^[1-9][0-9]{0,9}$' THEN (s->>'routeVersion')::bigint<=2147483647 ELSE false END
    AND jsonb_typeof(v->'excludedCapabilities')='array'
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v->'excludedCapabilities')='array'
      THEN v->'excludedCapabilities' ELSE '[]'::jsonb END) e(ex)
      WHERE ex->>'messageFamily'='PRODAT' AND ex->>'actorRole' IN ('supplier','esco'))
    AND s->>'messageCode'=expected->>'messageCode'
    AND NOT EXISTS (
      SELECT FROM (VALUES ('supplier'),('esco')) roles(role_key)
      CROSS JOIN LATERAL (
        SELECT count(*) n,bool_and(rec= jsonb_build_object('actorRole',role_key,'messageFamily','PRODAT',
         'evidenceReference',p_expected->role_key->>'evidenceReference','approvedAt',p_expected->role_key->>'approvedAt')) ok
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v->'approvedCapabilities')='array'
              THEN v->'approvedCapabilities' ELSE '[]'::jsonb END) cap(rec)
        WHERE rec->>'messageFamily'='PRODAT' AND rec->>'actorRole'=role_key
      ) proof WHERE proof.n<>1 OR proof.ok IS NOT TRUE)
    AND length(expected->>'evidenceReference')>0 AND length(expected->>'approvedAt')>0
 ) IS TRUE)) IS TRUE FROM checked
$$;
