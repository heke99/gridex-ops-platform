-- Privat simulering inför visning. Den inre transaktionen rullas alltid
-- tillbaka, inklusive registerversioner, underlag och följdändringar.
-- Ingen anropare får rätt att publicera eller aktivera en väg här.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.simulate_registry_write_v1(
 p_actor uuid,p_preview uuid,p_plan jsonb,p_records jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 v gridex_registry_import.xml_previews%ROWTYPE;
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
 LOCK TABLE public.grid_owners,public.platform_actor_aliases,gridex_registry_import.batches,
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
   effects:=gridex_registry_import.electricity_effects_v1(starting_state,gridex_registry_import.electricity_state_v1());
   IF jsonb_typeof(effects) IS DISTINCT FROM 'array' OR effects='[]'::jsonb THEN
     RAISE EXCEPTION 'ediel_registry_simulation_empty';
   END IF;
   finished:=true;
   RAISE EXCEPTION USING ERRCODE='GX051',MESSAGE='ediel_registry_simulation_rollback';
 EXCEPTION WHEN SQLSTATE 'GX051' THEN
   IF NOT finished THEN RAISE; END IF;
 END;
 IF starting_state IS DISTINCT FROM gridex_registry_import.electricity_state_v1()
    OR EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.source_sha256=v.source_sha256)
 THEN RAISE EXCEPTION 'ediel_registry_simulation_not_restored'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 RETURN effects;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.simulate_registry_write_v1(uuid,uuid,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
