-- Privat simulering inför visning. Den inre transaktionen rullas alltid
-- tillbaka, inklusive registerversioner, underlag och följdändringar.
-- Ingen anropare får rätt att publicera eller aktivera en väg här.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.require_owner_routes_v1(p_changes jsonb,p_publication jsonb,p_state jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_changes->'owners') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_publication->'routes') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_publication->'entries') IS DISTINCT FROM 'array'
    OR EXISTS(
      WITH planned AS (
        SELECT r->>'edielId' eid FROM jsonb_array_elements(p_publication->'entries') r
        WHERE r->>'role'='grid_owner' AND r->>'status'='candidate'
      ), verified AS (
        SELECT key AS eid FROM jsonb_each(p_changes->'owners')
      )
      (TABLE planned EXCEPT ALL TABLE verified) UNION ALL (TABLE verified EXCEPT ALL TABLE planned)
    )
    OR EXISTS(SELECT FROM jsonb_each(p_changes->'owners') e
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(r->>'routeSha256' ORDER BY r->>'routeSha256') hashes,
                jsonb_agg(r->>'family' ORDER BY r->>'family') families
         FROM jsonb_array_elements(p_publication->'routes') r
         WHERE r->>'edielId'=e.key AND r->>'status'='candidate'
           -- En manuellt avstängd familj kan inte ersättas med en annan
           -- väg. Kräv just den visade vägen och ett styrkt sändstopp.
           AND ((e.value->'families') ? (r->>'family') OR NOT EXISTS(
             SELECT FROM jsonb_array_elements(p_state->'actors'->e.key->'routes') t
             WHERE t->>'family'=r->>'family' AND t->>'market'='EL' AND t->>'environment'='production'
             HAVING count(*)=1 AND bool_and((t->>'wire'=r->>'routeSha256'
                AND t->>'status' IN ('blocked','inactive') AND t->'autoSend'='false'::jsonb) IS TRUE)
           ))
       ) listed ON true
       WHERE e.value->>'reason' IS NULL AND (listed.hashes IS NULL
          OR listed.hashes IS DISTINCT FROM e.value#>'{after,0,routes}'
          OR listed.families IS DISTINCT FROM e.value->'families'))
 THEN RAISE EXCEPTION 'ediel_registry_owner_routes_not_reviewed'; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.require_owner_routes_v1(jsonb,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Importören kan återställa status till needs_review när ett tekniskt
-- fält ändras. Behåll spärren även för en ny adress i samma familj.
CREATE FUNCTION gridex_registry_import.keep_owner_stops_v1(p_prior jsonb,p_imported jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_prior) IS DISTINCT FROM 'array' OR jsonb_typeof(p_imported) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'ediel_registry_owner_stop_snapshot_missing'; END IF;
 WITH prior AS (
   SELECT * FROM jsonb_to_recordset(p_prior) AS x(id uuid, actor_id uuid, family text, status text, market text)
 ), affected AS (
   SELECT t.id,CASE WHEN o.status='inactive' THEN 'inactive' ELSE 'blocked' END AS status
   FROM public.platform_actor_routes t
   LEFT JOIN prior o ON o.id=t.id
   WHERE t.registry_market='EL' AND t.environment='production' AND (
      (o.status IN ('blocked','inactive') AND t.status IS DISTINCT FROM o.status)
      OR ((o.id IS NULL OR o.status='needs_review') AND p_imported ? t.id::text AND EXISTS(
         SELECT FROM prior s WHERE s.actor_id=t.actor_id AND s.family=upper(t.message_family)
            AND s.status IN ('blocked','inactive') AND (s.market IS NULL OR s.market='EL'))))
 )
 UPDATE public.platform_actor_routes t SET status=a.status,is_verified=false,auto_send_allowed=false
 FROM affected a WHERE t.id=a.id;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.keep_owner_stops_v1(jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.simulate_registry_write_v2(
 p_actor uuid,p_preview uuid,p_plan jsonb,p_records jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 v gridex_registry_import.xml_previews%ROWTYPE;
 before_owners jsonb; outcomes jsonb; changes jsonb; previous_rights uuid[]; prior_routes jsonb;
 current_sha text; records_sha text; receipt jsonb;
 starting_state jsonb; effects jsonb; finished boolean:=false;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF current_setting('transaction_isolation')<>'read committed' THEN
   RAISE EXCEPTION 'ediel_registry_current_snapshot_required';
 END IF;
 PERFORM gridex_registry_import.lock_import_graph_v1();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,
  public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current
  IN SHARE ROW EXCLUSIVE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_registry_atomic_apply_v1',0));
 LOCK TABLE public.grid_owners IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.actor_registry_conflicts,public.grid_owner_verification_reviews,public.platform_actor_import_issues,
    public.actor_registry_import_runs,public.actor_registry_import_items,public.platform_actor_import_runs,
    gridex_registry_import.batches,gridex_registry_import.normalized_batches,gridex_registry_import.market_records,
    gridex_registry_import.route_market_sources,public.ediel_actor_settings,public.ediel_configuration_snapshots,
    public.ediel_route_profiles,public.platform_actor_aliases,
    public.ediel_agt_readiness,public.ediel_retest_invalidations,gridex_ediel_readiness.production_attestations IN SHARE MODE;
 current_sha:=public.ediel_registry_review_snapshot_v1(p_actor)->>'snapshotHash';
 SELECT * INTO v FROM gridex_registry_import.xml_previews WHERE id=p_preview AND actor_user_id=p_actor;
 IF NOT FOUND OR current_sha IS DISTINCT FROM v.snapshot_sha256 OR p_plan IS DISTINCT FROM v.review_plan
    OR v.generated_at<timestamptz '2026-12-27 15:52:55+00' OR v.received_at>clock_timestamp()
    OR v.plan_sha256 IS DISTINCT FROM encode(sha256(convert_to(v.review_plan::text,'UTF8')),'hex')
    OR v.source_sha256 IS DISTINCT FROM encode(sha256(v.source_bytes),'hex')
    OR EXISTS(SELECT FROM gridex_registry_import.xml_previews x
      WHERE x.generated_at>v.generated_at OR (x.generated_at=v.generated_at AND x.source_sha256<>v.source_sha256)
         OR (x.source_sha256=v.source_sha256 AND x.received_at>=v.received_at
             AND (x.snapshot_sha256<>v.snapshot_sha256 OR x.plan_sha256<>v.plan_sha256)))
    OR EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.created_at>=v.received_at OR b.source_sha256=v.source_sha256)
 THEN RAISE EXCEPTION 'ediel_registry_simulation_stale'; END IF;
 records_sha:=encode(sha256(convert_to(p_records::text,'UTF8')),'hex');
 PERFORM gridex_registry_import.require_write_binding_v1(v.source_bytes,p_plan->'publication',p_records,records_sha);
 starting_state:=gridex_registry_import.electricity_state_v1();
 before_owners:=gridex_registry_import.owner_state_v1(p_records);
 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO previous_rights
 FROM public.platform_actor_routes WHERE auto_send_allowed;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'actor_id',actor_id,
             'family',upper(message_family),'status',status,'market',registry_market) ORDER BY id),'[]'::jsonb) INTO prior_routes
 FROM public.platform_actor_routes WHERE (registry_market='EL' OR registry_market IS NULL) AND environment='production';
 BEGIN
   receipt:=public.ediel_apply_actor_registry_v1(p_actor,encode(v.source_bytes,'base64'),
        v.source_sha256,'companies_xml','companies.xml',p_records);
   IF (receipt @> '{"errors":0,"conflicts":0,"reusedExistingRun":false}'::jsonb
       AND receipt->>'totalRecords'=jsonb_array_length(p_records)::text
       AND EXISTS(SELECT FROM gridex_registry_import.batches b
         WHERE b.source_sha256=v.source_sha256 AND b.source_bytes=v.source_bytes
           AND b.normalized_sha256=records_sha AND b.source_kind='companies_xml'
           AND b.actor_user_id=p_actor AND b.result=receipt
           AND b.ui_run_id::text=receipt->>'uiRunId' AND b.import_run_id::text=receipt->>'importRunId')) IS NOT TRUE
   THEN RAISE EXCEPTION 'ediel_registry_simulation_incomplete'; END IF;
   PERFORM gridex_registry_import.keep_owner_stops_v1(prior_routes,receipt->'routeIds');
   outcomes:=gridex_registry_import.verify_owner_outcomes_v1(
     p_actor,(receipt->>'uiRunId')::uuid,v.source_sha256,p_records);
   changes:=gridex_registry_import.owner_effects_v1(
     before_owners,gridex_registry_import.owner_state_v1(p_records),outcomes);
   -- Bara vägar som visats för exakt den juridiska mottagaren får
   -- räknas vid verifieringen. Gamla vägar får aldrig fylla en lucka.
   PERFORM gridex_registry_import.require_owner_routes_v1(
     changes,p_plan->'publication',gridex_registry_import.electricity_state_v1());
   IF EXISTS(SELECT FROM public.platform_actor_routes t
             WHERE t.auto_send_allowed AND NOT t.id=ANY(previous_rights))
   THEN RAISE EXCEPTION 'ediel_registry_simulation_granted_send'; END IF;
   IF EXISTS(SELECT FROM jsonb_to_recordset(prior_routes) AS x(id uuid,actor_id uuid,family text,status text,market text)
       WHERE x.status IN ('blocked','inactive') AND (
         NOT EXISTS(SELECT FROM public.platform_actor_routes t WHERE t.id=x.id AND t.actor_id=x.actor_id
           AND t.status=x.status AND t.registry_market IS NOT DISTINCT FROM x.market AND t.environment='production'
           AND upper(t.message_family)=x.family)
         OR EXISTS(SELECT FROM public.platform_actor_routes t WHERE t.actor_id=x.actor_id
           AND upper(t.message_family)=x.family AND t.registry_market='EL' AND t.environment='production'
           AND NOT EXISTS(SELECT FROM jsonb_array_elements(prior_routes) old WHERE old->>'id'=t.id::text)
           AND (t.status<>'blocked' OR t.is_verified OR t.auto_send_allowed))))
   THEN RAISE EXCEPTION 'ediel_registry_owner_stop_changed'; END IF;
   effects:=gridex_registry_import.electricity_effects_v1(starting_state,gridex_registry_import.electricity_state_v1());
   IF jsonb_typeof(effects) IS DISTINCT FROM 'array' OR effects='[]'::jsonb THEN
     RAISE EXCEPTION 'ediel_registry_simulation_empty';
   END IF;
   IF EXISTS(SELECT FROM jsonb_array_elements(effects) e
      WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(p_records) r WHERE r->>'edielId'=e->>'id'))
   THEN RAISE EXCEPTION 'ediel_registry_unreviewed_actor'; END IF;
   effects:=jsonb_build_array(jsonb_build_object('version',2,'actors',effects,'ownerResults',changes));
   finished:=true;
   RAISE EXCEPTION USING ERRCODE='GX051',MESSAGE='ediel_registry_simulation_rollback';
 EXCEPTION WHEN SQLSTATE 'GX051' THEN
   IF NOT finished THEN RAISE; END IF;
 END;
 IF starting_state IS DISTINCT FROM gridex_registry_import.electricity_state_v1()
    OR before_owners IS DISTINCT FROM gridex_registry_import.owner_state_v1(p_records)
    OR EXISTS(SELECT FROM public.audit_logs l WHERE l.entity_type='platform_actor_import_run'
       AND l.entity_id=receipt->>'uiRunId' AND l.action='imported_grid_owners_verified')
    OR EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.source_sha256=v.source_sha256)
 THEN RAISE EXCEPTION 'ediel_registry_simulation_not_restored'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 RETURN effects;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.simulate_registry_write_v2(uuid,uuid,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
