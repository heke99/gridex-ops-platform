-- Endast lokalt engångsprov i det avskilda PG17-klustret.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL check_function_bodies=on;
DO $guard$
DECLARE
 target constant regprocedure:='gridex_registry_import.commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)'::regprocedure;
 pre record; post record;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
    OR current_setting('server_version_num')::integer/10000<>17
 THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF EXISTS(SELECT FROM (VALUES
     ('gridex_registry_import.simulate_registry_write_v4(uuid,uuid,jsonb,jsonb)'::regprocedure,'4c874146138db1198f75ff96384cc4364a261860ad1ce8244d5bf8e8ee10046b'),
     ('gridex_registry_import.review_effects_v1(uuid,uuid,jsonb,jsonb,text,text)'::regprocedure,'410223af6df9f9f1bd011cfc47a83aa83db98b6297644dec9e3b40297202a3a6'),
     ('gridex_registry_import.write_preview_v1(uuid,uuid,jsonb,jsonb,jsonb,text,text)'::regprocedure,'57affb35ce3bc064e321c4d8c32ff07c4fcfddfc7d0448239e01b4ebd316c654'),
     ('gridex_registry_import.lock_import_graph_v1()'::regprocedure,'f84e16df7d508349c1824f3c8c74acd29143fc1468081bc4013df85447187212'),
     ('gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)'::regprocedure,'ec2072262f589df22f1d3cb3a7d0429a9ce8176a50d79ad06637ef94477e9dfe'),
     ('gridex_registry_import.owner_effects_v1(jsonb,jsonb,jsonb)'::regprocedure,'d0891610508adc8c6b5eb123933e297a902cdb9aa9ed86b5eae1e7cc2d0fd49d'),
     ('gridex_registry_import.install_electricity_source_v1(uuid,uuid,jsonb)'::regprocedure,'7aea16ab6892cc1eff141b6e362a6032bf638449fe93506310348f8a86ecda2e'),
     ('gridex_registry_import.previous_electricity_plan_v1(jsonb,text,uuid)'::regprocedure,'c94c66f2288ae2c9c6b3342225af24dc7db12d87235e3c7672f8228b022ab1a2'),
     ('gridex_registry_import.apply_previous_electricity_stops_v1(jsonb,text,uuid,jsonb)'::regprocedure,'3abfaefbea2fab99ca163ab501040afe1b5c44953ab2083debc20fc973eb89ca'),
     ('gridex_registry_import.require_prior_rights_v1(jsonb,text,jsonb,jsonb,jsonb)'::regprocedure,'36621cd12e1b192fb1b8c488d42299e83efacf5bb3f1cc739b46b15af3de3c19'),
     ('gridex_registry_import.auto_route_image_v1()'::regprocedure,'69faa45bac800b11842a76af8340241c4f99bd1f6d4367e716553aa4ca4fb587'),
     ('gridex_registry_import.electricity_state_v1()'::regprocedure,'44daafb68e4886a87e1a8cef98d1b93b3b8abd70c66cce49b0fe98c87832d50a'),
     ('gridex_registry_import.electricity_effects_v1(jsonb,jsonb)'::regprocedure,'8284df36d3e5246f0c778d95d6d078c8d75cbc060d9831498449cc2ad2f50640'),
     ('public.ediel_apply_actor_registry_v1(uuid,text,text,text,text,jsonb)'::regprocedure,'546f411409110108405434085c2c621ce21109433e734b04d7f2b9fdf43fc830')
    ) AS expected(proc,digest) LEFT JOIN pg_proc p ON p.oid=expected.proc
    WHERE encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') IS DISTINCT FROM expected.digest)
 THEN RAISE EXCEPTION 'registry_commit_dependencies_changed'; END IF;
 SELECT p.proowner,p.proacl,p.proconfig,p.provolatile,p.prosecdef,p.prolang,p.prosrc
   INTO STRICT pre FROM pg_proc p WHERE p.oid=target;
 IF (encode(sha256(convert_to(pre.prosrc,'UTF8')),'hex')='c3986c74ece4b29e35cc61964f7b643f401b7248df43abc66036d32b419cef85'
     AND pre.provolatile='v' AND NOT pre.prosecdef
     AND pre.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
     AND lower(array_to_string(pre.proconfig,','))='search_path=pg_catalog,timezone=utc'
     AND NOT has_function_privilege('anon',target,'execute')
     AND NOT has_function_privilege('authenticated',target,'execute')
     AND NOT has_function_privilege('service_role',target,'execute')
     AND NOT EXISTS(SELECT FROM aclexplode(coalesce(pre.proacl,acldefault('f',pre.proowner))) a
        WHERE a.grantee<>pre.proowner AND a.privilege_type='EXECUTE'))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_commit_version_required'; END IF;
 EXECUTE $replacement$
CREATE OR REPLACE FUNCTION gridex_registry_import.commit_registry_write_v1(
 p_actor uuid,p_preview uuid,p_plan jsonb,p_records jsonb,p_binding text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 previous_plan jsonb; previous_result jsonb;
 v gridex_registry_import.xml_previews%ROWTYPE;
 checked jsonb; decision uuid; pid uuid; records_sha text; receipt jsonb;
 starting_state jsonb; final_state jsonb; before_owners jsonb; outcomes jsonb; changes jsonb; effects jsonb;
 prior_routes jsonb; prior_auto jsonb; prior_stops jsonb; journal uuid;
 p_mode constant text:='require';
 original_state jsonb; holds jsonb; previous_rights uuid[]; current_sha text;
 original_plan jsonb; original_auto jsonb; original_routes jsonb; original_stops jsonb; original_owners jsonb;
 proposal gridex_registry_import.write_previews%ROWTYPE; binding text; actor_changes jsonb;
 validity_start timestamptz; validity_end timestamptz;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF current_setting('transaction_isolation')<>'read committed' OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
    OR p_preview IS NULL OR (p_binding ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_commit_scope_required'; END IF;

 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF (p_mode='preview' AND p_binding IS NULL OR
     p_mode IN('confirm','require') AND p_binding ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_review_binding_required'; END IF;

 -- Hela låsordningen och förebilden ur 79266. Inga lås tas i en
 -- deltransaktion som sedan behöver återställas.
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
 original_state:=gridex_registry_import.electricity_state_v1();
 holds:=gridex_registry_import.legacy_auto_holds_v1();
 previous_plan:=gridex_registry_import.previous_electricity_plan_v1(p_plan->'publication',v.source_sha256,NULL);
 prior_auto:=gridex_registry_import.auto_route_image_v1();
 SELECT coalesce(jsonb_agg(jsonb_build_array(t.id,t.actor_id,t.actor_role) ORDER BY t.id),'[]'::jsonb)
 INTO prior_stops FROM public.platform_actor_roles t WHERE NOT t.is_active;
 before_owners:=gridex_registry_import.owner_state_v1(p_records);
 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO previous_rights
 FROM public.platform_actor_routes WHERE auto_send_allowed;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'actor_id',actor_id,
             'family',upper(message_family),'status',status,'market',registry_market) ORDER BY id),'[]'::jsonb) INTO prior_routes
 FROM public.platform_actor_routes WHERE (registry_market='EL' OR registry_market IS NULL) AND environment='production';
 validity_start:=clock_timestamp();
 original_plan:=previous_plan;
 original_auto:=prior_auto;
 original_routes:=prior_routes;
 original_stops:=prior_stops;
 original_owners:=before_owners;
 -- Läs bara det tidigare serverförslaget. Det utgör jämförelsevärdet.
 SELECT z.* INTO proposal FROM gridex_registry_import.write_previews z
 WHERE z.preview_id=p_preview AND z.binding_sha256=p_binding AND z.records_sha256=records_sha;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_write_preview_required'; END IF;
 effects:=proposal.effects;
 IF (jsonb_typeof(effects)='array' AND jsonb_array_length(effects)=1
     AND effects#>'{0,version}'='4'::jsonb
     AND jsonb_typeof(effects#>'{0,previousElectricityHolds,stops}')='array'
     AND jsonb_array_length(effects#>'{0,previousElectricityHolds,results}')=jsonb_array_length(effects#>'{0,previousElectricityHolds,stops}')
     AND jsonb_typeof(effects#>'{0,legacyAutoHolds}')='array'
     AND effects#>'{0,legacyAutoHolds}'=gridex_registry_import.legacy_auto_holds_v1() AND jsonb_typeof(effects#>'{0,actors}')='array'
     AND jsonb_array_length(effects#>'{0,actors}')>0
     AND effects#>>'{0,ownerResults,baseline}' ~ '^[0-9a-f]{64}$'
     AND jsonb_typeof(effects#>'{0,ownerResults,owners}')='object'
     AND effects#>'{0,ownerResults,owners}'<>'{}'::jsonb) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_combined_review_required'; END IF;

 -- Endast beslutskontrollerna för require i 79249. Inget anrop till
 -- write_preview_v1 med lagrat utfall som om det vore nyberäknat.
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF current_setting('transaction_isolation')<>'read committed' OR p_mode IS NULL
    OR p_mode NOT IN('preview','confirm','require')
    OR (p_mode='preview') IS DISTINCT FROM (p_binding IS NULL)
    OR jsonb_typeof(effects) IS DISTINCT FROM 'array' OR effects='[]'::jsonb
 THEN RAISE EXCEPTION 'ediel_registry_write_request_invalid'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(effects) ef WHERE jsonb_typeof(ef)<>'object' OR ef='{}'::jsonb)
 THEN RAISE EXCEPTION 'ediel_registry_write_effects_required'; END IF;
 current_sha:=public.ediel_registry_review_snapshot_v1(p_actor)->>'snapshotHash';
 SELECT * INTO v FROM gridex_registry_import.xml_previews WHERE id=p_preview AND actor_user_id=p_actor;
 IF NOT FOUND OR p_plan IS DISTINCT FROM v.review_plan OR current_sha IS DISTINCT FROM v.snapshot_sha256 OR v.received_at>clock_timestamp()
    OR v.generated_at<timestamptz '2026-12-27 15:52:55+00'
    OR v.plan_sha256 IS DISTINCT FROM encode(sha256(convert_to(v.review_plan::text,'UTF8')),'hex')
    OR v.source_sha256 IS DISTINCT FROM encode(sha256(v.source_bytes),'hex')
    OR EXISTS(SELECT FROM gridex_registry_import.xml_previews n
       WHERE n.generated_at>v.generated_at OR (n.generated_at=v.generated_at AND n.source_sha256<>v.source_sha256)
          OR (n.source_sha256=v.source_sha256 AND n.received_at>=v.received_at
             AND (n.snapshot_sha256<>v.snapshot_sha256 OR n.plan_sha256<>v.plan_sha256)))
    OR EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.created_at>=v.received_at OR b.source_sha256=v.source_sha256)
 THEN RAISE EXCEPTION 'ediel_registry_write_preview_changed'; END IF;

 records_sha:=encode(sha256(convert_to(p_records::text,'UTF8')),'hex');
 binding:=encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',p_actor,v.id,
    v.source_sha256,v.snapshot_sha256,v.plan_sha256,records_sha,effects)::text,'UTF8')),'hex');
 IF p_binding IS DISTINCT FROM binding THEN
  RAISE EXCEPTION 'ediel_registry_write_binding_changed';
 END IF;
 PERFORM 1 FROM gridex_registry_import.write_previews z
 WHERE z.id=proposal.id AND z.preview_id=v.id AND z.binding_sha256=binding AND z.records_sha256=records_sha
   AND z.effects=proposal.effects;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_write_preview_required'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
  PERFORM gridex_registry_import.require_write_binding_v1(v.source_bytes,v.review_plan->'publication',p_records,proposal.records_sha256);
  IF proposal.shown_at>transaction_timestamp() OR EXISTS(
    SELECT FROM gridex_registry_import.write_previews z
     WHERE z.id=proposal.id AND z.xmin=pg_current_xact_id()::xid)
  THEN RAISE EXCEPTION 'ediel_registry_committed_preview_required'; END IF;
  SELECT d.id INTO decision FROM gridex_registry_import.write_decisions a
   JOIN gridex_registry_import.xml_file_decisions d ON d.id=a.decision_id
   WHERE a.proposal_id=proposal.id AND d.preview_id=v.id AND d.actor_user_id=p_actor AND a.actor_user_id=p_actor
    AND d.source_sha256=v.source_sha256 AND d.plan_sha256=v.plan_sha256 AND d.snapshot_sha256=v.snapshot_sha256
    AND d.generated_at=v.generated_at AND d.approved_at>=v.received_at
    AND a.confirmed_at>=greatest(proposal.shown_at,d.approved_at)
    AND (p_mode='confirm' OR (a.confirmed_at<=transaction_timestamp() AND a.xmin<>pg_current_xact_id()::xid));
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_write_confirmation_required'; END IF;
 receipt:=jsonb_build_object('bindingSha256',binding,'recordsSha256',proposal.records_sha256,
    'decisionId',decision,'previewId',v.id,'published',false);
 IF (receipt->>'previewId'=p_preview::text AND receipt->'published'='false'::jsonb
    AND receipt->>'bindingSha256' ~ '^[0-9a-f]{64}$'
    AND receipt->>'recordsSha256'=encode(sha256(convert_to(p_records::text,'UTF8')),'hex')
    AND ((p_mode='preview' AND receipt->'decisionId'='null'::jsonb)
      OR (p_mode IN('confirm','require') AND receipt->>'bindingSha256'=p_binding
          AND jsonb_typeof(receipt->'decisionId')='string' AND (receipt->>'decisionId')::uuid IS NOT NULL))
    AND jsonb_typeof(effects)='array' AND effects<>'[]'::jsonb) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_review_receipt_mismatch'; END IF;
 checked:=receipt||jsonb_build_object('effects',effects);
 decision:=(checked->>'decisionId')::uuid;
 records_sha:=encode(sha256(convert_to(p_records::text,'UTF8')),'hex');
 SELECT x.* INTO v FROM gridex_registry_import.xml_previews x
 JOIN gridex_registry_import.xml_file_decisions d ON d.preview_id=x.id AND d.actor_user_id=x.actor_user_id
 JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
 JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=x.id
 WHERE d.id=decision AND x.id=p_preview AND x.actor_user_id=p_actor AND x.review_plan=p_plan
   AND w.binding_sha256=p_binding AND w.records_sha256=records_sha AND w.effects=checked->'effects'
   AND a.confirmed_at>=greatest(w.shown_at,d.approved_at) AND a.confirmed_at<transaction_timestamp()
   AND x.source_sha256=encode(sha256(x.source_bytes),'hex')
   AND checked->>'bindingSha256'=w.binding_sha256 AND checked->>'recordsSha256'=w.records_sha256
   AND checked->>'previewId'=x.id::text AND checked->'published'='false'::jsonb
   AND checked#>'{effects,0,version}'='4'::jsonb
   AND jsonb_typeof(checked#>'{effects,0,legacyAutoHolds}')='array';
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_commit_decision_required'; END IF;
 previous_plan:=gridex_registry_import.previous_electricity_plan_v1(p_plan->'publication',v.source_sha256,NULL);
 IF previous_plan IS DISTINCT FROM ((checked#>'{effects,0,previousElectricityHolds}')-'results')
 THEN RAISE EXCEPTION 'ediel_registry_previous_plan_changed'; END IF;

 before_owners:=gridex_registry_import.owner_state_v1(p_records);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'actor_id',actor_id,
             'family',upper(message_family),'status',status,'market',registry_market) ORDER BY id),'[]'::jsonb)
 INTO prior_routes FROM public.platform_actor_routes
 WHERE (registry_market='EL' OR registry_market IS NULL) AND environment='production';
 SELECT coalesce(jsonb_object_agg_unique(r.id::text,jsonb_build_array(
    gridex_registry_import.route_tuple_v1(r),r.is_verified,r.status,r.valid_from,r.valid_to,
    r.requires_poa,r.metadata->'representation_requires_mandate',
    gridex_registry_import.grid_owner_actor_v1(r.actor_id))),'{}'::jsonb)
 INTO prior_auto FROM public.platform_actor_routes r WHERE r.auto_send_allowed;
 SELECT coalesce(jsonb_agg(jsonb_build_array(t.id,t.actor_id,t.actor_role) ORDER BY t.id),'[]'::jsonb)
 INTO prior_stops FROM public.platform_actor_roles t WHERE NOT t.is_active;

 -- Återläs hela förebilden och jämför också visade nätägarvärden.
 IF original_plan IS DISTINCT FROM previous_plan OR original_owners IS DISTINCT FROM before_owners
    OR original_routes IS DISTINCT FROM prior_routes OR original_stops IS DISTINCT FROM prior_stops
    OR original_auto IS DISTINCT FROM prior_auto
    OR before_owners->>'baseline' IS DISTINCT FROM checked#>>'{effects,0,ownerResults,baseline}'
    OR EXISTS(SELECT FROM jsonb_each(checked#>'{effects,0,ownerResults,owners}') o
       WHERE o.value->'before' IS DISTINCT FROM coalesce(before_owners->'owners'->o.key,'[]'::jsonb))
    OR holds IS DISTINCT FROM checked#>'{effects,0,legacyAutoHolds}'
 THEN RAISE EXCEPTION 'ediel_registry_commit_before_changed'; END IF;
 IF previous_plan IS DISTINCT FROM gridex_registry_import.previous_electricity_plan_v1(p_plan->'publication',v.source_sha256,NULL)
    OR EXISTS(SELECT FROM gridex_registry_import.previous_electricity_stops h WHERE h.incoming_sha256=v.source_sha256)
    OR holds IS DISTINCT FROM gridex_registry_import.legacy_auto_holds_v1()
    OR original_state IS DISTINCT FROM gridex_registry_import.electricity_state_v1()
    OR before_owners IS DISTINCT FROM gridex_registry_import.owner_state_v1(p_records)
    OR EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.source_sha256=v.source_sha256)
 THEN RAISE EXCEPTION 'ediel_registry_simulation_not_restored'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_commit_scope_required'; END IF;
 -- 79242/46 kontrollerar förebilden. Installera och importera i samma
 -- transaktion så att ingen annan läser en halv installation.
 pid:=gridex_registry_import.install_electricity_source_v1(p_actor,decision,p_plan->'publication');
 IF NOT EXISTS(SELECT FROM gridex_registry_import.electricity_sources s
     JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
     WHERE s.plan_id=pid AND s.installed_by=p_actor AND s.file_time=v.generated_at
       AND p.decision_id=decision AND p.publication=p_plan->'publication'
       AND s.installed_at>=transaction_timestamp() AND s.installed_at<=clock_timestamp()
       AND NOT EXISTS(SELECT FROM gridex_registry_import.electricity_sources n WHERE n.file_time>s.file_time))
 THEN RAISE EXCEPTION 'ediel_registry_commit_source_required'; END IF;
 PERFORM gridex_registry_import.apply_legacy_auto_holds_v1(checked#>'{effects,0,legacyAutoHolds}');
 PERFORM gridex_registry_import.apply_previous_electricity_stops_v1(p_plan->'publication',v.source_sha256,pid,previous_plan);
 starting_state:=gridex_registry_import.electricity_state_v1();
 IF EXISTS(SELECT FROM jsonb_array_elements(checked#>'{effects,0,actors}') e
      WHERE e->'before' IS DISTINCT FROM coalesce(starting_state->'actors'->(e->>'id'),'null'::jsonb))
 THEN RAISE EXCEPTION 'ediel_registry_commit_before_changed'; END IF;
 receipt:=public.ediel_apply_actor_registry_v1(p_actor,encode(v.source_bytes,'base64'),
        v.source_sha256,'companies_xml','companies.xml',p_records);
 IF (receipt @> '{"errors":0,"conflicts":0,"reusedExistingRun":false}'::jsonb
     AND receipt->>'totalRecords'=jsonb_array_length(p_records)::text
     AND jsonb_typeof(receipt->'routeIds')='array'
     AND EXISTS(SELECT FROM gridex_registry_import.batches b
       WHERE b.source_sha256=v.source_sha256 AND b.source_bytes=v.source_bytes
         AND b.normalized_sha256=records_sha AND b.source_kind='companies_xml'
         AND b.actor_user_id=p_actor AND b.result=receipt
         AND b.ui_run_id::text=receipt->>'uiRunId' AND b.import_run_id::text=receipt->>'importRunId')) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_commit_incomplete'; END IF;
 IF EXISTS(SELECT FROM public.audit_logs l WHERE l.entity_type='platform_actor_import_run'
       AND l.entity_id=receipt->>'uiRunId' AND l.action='imported_grid_owners_verified')
 THEN RAISE EXCEPTION 'ediel_registry_commit_existing_owner_audit'; END IF;
 PERFORM gridex_registry_import.keep_owner_stops_v1(prior_routes,receipt->'routeIds');
 outcomes:=gridex_registry_import.verify_owner_outcomes_v1(
    p_actor,(receipt->>'uiRunId')::uuid,v.source_sha256,p_records);
 changes:=gridex_registry_import.owner_effects_v1(
    before_owners,gridex_registry_import.owner_state_v1(p_records),outcomes);
 IF EXISTS(SELECT FROM jsonb_array_elements(prior_stops) x WHERE NOT EXISTS(
    SELECT FROM public.platform_actor_roles t WHERE t.id=(x->>0)::uuid
       AND t.actor_id=(x->>1)::uuid AND t.actor_role=x->>2 AND NOT t.is_active))
 THEN RAISE EXCEPTION 'ediel_registry_commit_role_reactivated'; END IF;
 final_state:=gridex_registry_import.electricity_state_v1();
 PERFORM gridex_registry_import.require_owner_routes_v1(changes,p_plan->'publication',final_state);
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
 PERFORM gridex_registry_import.require_legacy_auto_holds_v1(checked#>'{effects,0,legacyAutoHolds}');
 PERFORM gridex_registry_import.require_prior_rights_v1(prior_auto,v.source_sha256,receipt,p_plan->'publication',changes);
 previous_result:=gridex_registry_import.previous_electricity_outcome_v1(previous_plan,receipt,changes);
 actor_changes:=gridex_registry_import.electricity_effects_v1(starting_state,final_state);
   IF jsonb_typeof(actor_changes) IS DISTINCT FROM 'array' OR actor_changes='[]'::jsonb THEN
     RAISE EXCEPTION 'ediel_registry_simulation_empty';
   END IF;
   IF EXISTS(SELECT FROM jsonb_array_elements(actor_changes) e
      WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(p_records) r WHERE r->>'edielId'=e->>'id'))
   THEN RAISE EXCEPTION 'ediel_registry_unreviewed_actor'; END IF;
 effects:=jsonb_build_array(jsonb_build_object('version',4,'previousElectricityHolds',previous_result,
    'legacyAutoHolds',holds,
    'actors',actor_changes,'ownerResults',changes));
 IF effects IS DISTINCT FROM checked->'effects'
    OR encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',p_actor,v.id,
       v.source_sha256,v.snapshot_sha256,v.plan_sha256,records_sha,effects)::text,'UTF8')),'hex')
       IS DISTINCT FROM p_binding
 THEN RAISE EXCEPTION 'ediel_registry_commit_effects_changed'; END IF;

 -- Ett befintligt tillstånd får inte flytta till en annan mottagare eller ny adress.
 -- Kontrollera även ett oförändrat id och alla manuellt stängda familjer.
 IF EXISTS(SELECT FROM public.platform_actor_routes r WHERE r.auto_send_allowed
     AND (prior_auto->(r.id::text)) IS DISTINCT FROM jsonb_build_array(
       gridex_registry_import.route_tuple_v1(r),r.is_verified,r.status,r.valid_from,r.valid_to,
       r.requires_poa,r.metadata->'representation_requires_mandate',
       gridex_registry_import.grid_owner_actor_v1(r.actor_id)))
   OR EXISTS(SELECT FROM jsonb_to_recordset(prior_routes) AS x(id uuid,actor_id uuid,family text,status text,market text)
       WHERE x.status IN ('blocked','inactive') AND (
         NOT EXISTS(SELECT FROM public.platform_actor_routes t WHERE t.id=x.id AND t.actor_id=x.actor_id
           AND t.status=x.status AND t.registry_market IS NOT DISTINCT FROM x.market AND t.environment='production'
           AND upper(t.message_family)=x.family)
         OR EXISTS(SELECT FROM public.platform_actor_routes t WHERE t.actor_id=x.actor_id
           AND upper(t.message_family)=x.family AND t.registry_market='EL' AND t.environment='production'
           AND NOT EXISTS(SELECT FROM jsonb_array_elements(prior_routes) old WHERE old->>'id'=t.id::text)
           AND (t.status<>'blocked' OR t.is_verified OR t.auto_send_allowed))))
 THEN RAISE EXCEPTION 'ediel_registry_commit_send_right_changed'; END IF;
 -- Även en tidigare automatisk nätägarväg måste kunna knytas till
 -- den godkända filen och ha ingått i den lyckade nätägarprövningen.
 IF EXISTS(SELECT FROM public.platform_actor_routes r
     WHERE r.auto_send_allowed AND r.environment='production' AND (r.registry_market IS NULL OR r.registry_market='EL')
       AND r.message_family IN ('PRODAT','UTILTS') AND gridex_registry_import.grid_owner_actor_v1(r.actor_id)
       AND (NOT EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=r.actor_id
              AND t.is_active AND lower(t.actor_role)='grid_owner')
         OR (receipt->'routeIds' ? r.id::text) IS NOT TRUE
         OR (changes->'owners'->r.party_id->'reason') IS DISTINCT FROM 'null'::jsonb
         OR (changes->'owners'->r.party_id->'families' ? r.message_family) IS NOT TRUE
         OR gridex_registry_import.electricity_source_hold_v1(pid,r.party_id,'grid_owner',r.message_family,
           gridex_certificate_trust.ca_route_digest_v1(r.party_id,r)) IS NOT NULL))
 THEN RAISE EXCEPTION 'ediel_registry_commit_previous_route_held'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_commit_scope_required'; END IF;

 -- Giltighetsprövningen använder både UTC-datum och väggklockan.
 -- Avbryt om dess underlag korsade en giltighetsgräns under skrivningen.
 validity_end:=clock_timestamp();
 IF validity_end<validity_start OR validity_start::date<>validity_end::date
    OR EXISTS(SELECT FROM public.platform_actor_certificates c
       JOIN public.platform_actor_identifiers i ON i.actor_id=c.actor_id AND i.identifier_type='EdielId'
       WHERE changes->'owners' ? i.identifier_value AND (c.ediel_id IS NULL OR c.ediel_id=i.identifier_value)
         AND c.purpose='encryption' AND c.environment='production' AND c.status IN ('valid','expires_soon')
         AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
         AND ((c.valid_from>validity_start AND c.valid_from<=validity_end)
           OR (c.valid_to>validity_start AND c.valid_to<=validity_end)))
 THEN RAISE EXCEPTION 'ediel_registry_commit_validity_changed'; END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
 VALUES(NULL,p_actor,'platform_actor_import_run',receipt->>'uiRunId','registry_electricity_source_committed',
   jsonb_build_object('previewId',p_preview,'decisionId',decision,'planId',pid,'bindingSha256',p_binding,
     'sourceSha256',v.source_sha256,'recordsSha256',records_sha,'importRunId',receipt->>'importRunId'))
 RETURNING id INTO STRICT journal;
 RETURN jsonb_build_object('decisionId',decision,'planId',pid,'bindingSha256',p_binding,
    'uiRunId',receipt->>'uiRunId','receiptId',journal,'published',true);
END $$;
$replacement$;
 SELECT p.proowner,p.proacl,p.proconfig,p.provolatile,p.prosecdef,p.prolang,p.prosrc
   INTO STRICT post FROM pg_proc p WHERE p.oid=target;
 IF (encode(sha256(convert_to(post.prosrc,'UTF8')),'hex')='2766f7c6e58ba1428ec4931a4372fe78132f010b9e248ce72fd7652b3c0f9962'
     AND ROW(post.proowner,post.proacl,post.proconfig,post.provolatile,post.prosecdef,post.prolang)
       IS NOT DISTINCT FROM ROW(pre.proowner,pre.proacl,pre.proconfig,pre.provolatile,pre.prosecdef,pre.prolang))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_commit_patch_changed'; END IF;
END $guard$;
COMMIT;
