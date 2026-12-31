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

CREATE TABLE public.companies(id uuid primary key);
CREATE TABLE public.ediel_configuration_snapshots(id uuid,company_id uuid,snapshot_version bigint,configuration_hash text);
-- Private PG17 model. Run inside the same transaction after joint1162/link/check.sql.
-- Additional condition for a *joint first* PRODAT activation only. No live RPC.
-- The caller supplies server-verified p_expected, never the browser.
-- Existing actor, state, prepared-route, source, held-message and final guards remain mandatory.
CREATE FUNCTION pg_temp.last_checked(p_company_id uuid, p_actor_user_id uuid,
 p_configuration_snapshot_id uuid, p_readiness_check_id uuid, p_dry_run_id uuid, p_expected jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $last$
DECLARE
 snap record; d public.ediel_go_live_events[]; k public.ediel_production_readiness_checks[];
 ev public.ediel_go_live_events; chk public.ediel_production_readiness_checks;
 view_data jsonb; route text; at_time timestamptz;
BEGIN
 -- Caller already holds this same company row FOR UPDATE, see schema.sql:90684-88.
 -- The three immediate company FKs in the real schema serialize new receipts with this lock.
 IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN false; END IF;
 PERFORM FROM public.companies c WHERE c.id=p_company_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT s.id,s.snapshot_version,s.configuration_hash INTO snap
 FROM public.ediel_configuration_snapshots s WHERE s.company_id=p_company_id
 ORDER BY s.snapshot_version DESC LIMIT 1 FOR SHARE OF s;
 IF NOT FOUND OR (snap.id=p_configuration_snapshot_id AND snap.snapshot_version>0 AND
  snap.configuration_hash ~ '^[0-9a-f]{64}$') IS NOT TRUE THEN RETURN false; END IF;
 -- No prefilter on approval, actor, snapshot or staleness. A failed, stale, tied
 -- or replacement attempt must not cause an older success to be selected instead.
 SELECT array_agg(x.r ORDER BY x.ts DESC) INTO d FROM
  (SELECT e AS r,e.created_at AS ts FROM public.ediel_go_live_events e
   WHERE e.company_id=p_company_id AND e.event_type='production_dry_run'
   ORDER BY e.created_at DESC LIMIT 3 FOR SHARE OF e) x;
 SELECT array_agg(x.r ORDER BY x.ts DESC) INTO k FROM
  (SELECT c AS r,c.checked_at AS ts FROM public.ediel_production_readiness_checks c
   WHERE c.company_id=p_company_id ORDER BY c.checked_at DESC LIMIT 5 FOR SHARE OF c) x;
 at_time:=clock_timestamp();
 -- Newest first. K1 D1 K2 K3 D2 K4 chronologically. K4 is not D2.readiness_check_id.
 IF (cardinality(d)>=2 AND cardinality(k)>=4 AND (d[1]).id=p_dry_run_id AND (k[1]).id=p_readiness_check_id
  AND (cardinality(d)=2 OR (d[3]).created_at<(k[4]).checked_at)
  AND (cardinality(k)=4 OR (k[5]).checked_at<(k[4]).checked_at)
  AND (k[4]).checked_at>(at_time-interval '24 hours')
  AND (k[4]).checked_at<(d[2]).created_at AND (d[2]).created_at<(k[3]).checked_at
  AND (k[3]).checked_at<(k[2]).checked_at AND (k[2]).checked_at<(d[1]).created_at
  AND (d[1]).created_at<(k[1]).checked_at AND (k[1]).checked_at<=at_time) IS NOT TRUE
 THEN RETURN false; END IF;
 IF pg_temp.proven(p_company_id,p_actor_user_id,snap.id,snap.configuration_hash,p_dry_run_id,p_expected)
   IS NOT TRUE THEN RETURN false; END IF;
 FOR n IN 1..4 LOOP
  chk:=k[n]; ev:=d[(n+1)/2]; view_data:=ev.metadata->'previewMetadata';
  route:=view_data#>>'{selection,routeProfileId}';
  IF (ev.expires_at>at_time AND ev.stale_reason IS NULL
   AND ev.readiness_check_id=(k[((n+1)/2)*2]).id
   AND chk.checked_by=p_actor_user_id AND chk.company_id=p_company_id
   AND chk.checked_at=chk.created_at AND chk.target_state='ediel_production_live'
   AND NOT chk.is_stale AND chk.stale_reason IS NULL AND chk.status IN ('ready','warning')
   AND chk.blocking_issues='[]'::jsonb AND chk.configuration_snapshot_id=snap.id
   AND chk.configuration_hash=snap.configuration_hash
   AND view_data->>'productionRouteProfileId'=route AND view_data->>'productionProdatRouteProfileId'=route
   AND view_data ?& ARRAY['edielId','productionMailboxId','senderSubAddress','receiverSubAddress']
   AND chk.readiness_snapshot @> jsonb_build_object('companyId',p_company_id,'status',chk.status,
      'configurationSnapshot',jsonb_build_object('id',snap.id,'hash',snap.configuration_hash),
      'summary',jsonb_build_object('activeProductionRouteProfileId',route,'activeProductionProdatRouteProfileId',route,
       'productionMailboxId',view_data->'productionMailboxId','edielId',view_data->'edielId',
       'senderSubAddress',view_data->'senderSubAddress','receiverSubAddress',view_data->'receiverSubAddress'))
   AND chk.readiness_snapshot->'blockingIssues'='[]'::jsonb) IS NOT TRUE THEN RETURN false; END IF;
  -- latestCheck describes the previous persisted row before the in-memory id is replaced.
  IF n<4 AND (chk.readiness_snapshot#>>'{latestCheck,id}') IS DISTINCT FROM (k[n+1]).id::text THEN RETURN false; END IF;
  IF n<=3 THEN
   ev:=d[CASE WHEN n=1 THEN 1 ELSE 2 END];
   IF (chk.readiness_snapshot#>>'{latestDryRun,id}'=ev.id::text
    AND chk.readiness_snapshot#>>'{latestDryRun,status}'=ev.to_status
    AND chk.readiness_snapshot#>'{latestDryRun,metadata}'=ev.metadata) IS NOT TRUE THEN RETURN false; END IF;
  END IF;
 END LOOP;
 RETURN true;
END $last$;
