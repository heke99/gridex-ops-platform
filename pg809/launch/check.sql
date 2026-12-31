-- Fixture-only offline callers. Do not grant the private application functions to any service/app role.
CREATE FUNCTION public.fixture_private_review(u uuid,p uuid,q jsonb,r jsonb,m text,b text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT gridex_registry_import.review_effects_v1(u,p,q,r,m,b)
$$;
CREATE FUNCTION public.fixture_private_commit(u uuid,p uuid,q jsonb,r jsonb,b text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT gridex_registry_import.commit_registry_write_v1(u,p,q,r,b)
$$;
REVOKE ALL ON FUNCTION public.fixture_private_review(uuid,uuid,jsonb,jsonb,text,text),
  public.fixture_private_commit(uuid,uuid,jsonb,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fixture_private_review(uuid,uuid,jsonb,jsonb,text,text),
  public.fixture_private_commit(uuid,uuid,jsonb,jsonb,text) TO service_role;
SET ROLE service_role;
INSERT INTO public.offline_args(actor,preview,plan,records)
 SELECT '@ACTOR@',(public.ediel_archive_registry_preview_v1('@ACTOR@',
   encode(decode('@XML@','hex'),'base64'),encode(sha256(decode('@XML@','hex')),'hex'),
   public.ediel_registry_review_snapshot_v1('@ACTOR@')->>'snapshotHash',@REVIEW@)->>'previewId')::uuid,
   @REVIEW@,@RECORDS@;
UPDATE public.offline_args SET shown=public.ediel_preview_registry_changes_v1(actor,preview,plan,records);
RESET ROLE;
DO $$ DECLARE a public.offline_args%rowtype; i jsonb; h jsonb; BEGIN
 SELECT * INTO STRICT a FROM public.offline_args;
 i:=a.shown#>'{effects,0}'; h:=i->'legacyAutoHolds';
 IF a.shown->'published' IS DISTINCT FROM 'false'::jsonb OR a.shown->'decisionId' IS DISTINCT FROM 'null'::jsonb
    OR i->'version' IS DISTINCT FROM '3'::jsonb OR jsonb_array_length(i->'actors') IS DISTINCT FROM 4
    OR i#>>'{ownerResults,owners,70101,reason}' IS DISTINCT FROM 'certificate'
    OR i#>>'{ownerResults,owners,70104,reason}' IS DISTINCT FROM 'multiple_roles'
    OR i#>'{ownerResults,owners,70103,reason}' IS DISTINCT FROM 'null'::jsonb
    OR i#>'{ownerResults,owners,70103,families}' IS DISTINCT FROM '["UTILTS"]'::jsonb
    OR h IS DISTINCT FROM gridex_registry_import.legacy_auto_holds_v1() OR jsonb_array_length(h) IS DISTINCT FROM 349
    OR (SELECT count(*) FROM jsonb_array_elements(h) l WHERE l#>'{before,autoSend}'='true'::jsonb)<>346
    OR EXISTS(SELECT FROM jsonb_array_elements(h) l WHERE NOT EXISTS(
       SELECT FROM public.offline_routes r WHERE r.n<=176 AND r.id::text=l->>'routeId'
        AND r.actor_id::text=l->>'actorId' AND r.message_family=l->>'family' AND r.party_id=l->>'edielId'
        AND r.communication_address=l->>'address' AND l->'after'='{"status":"needs_review","verified":false,"autoSend":false}'::jsonb))
 THEN RAISE EXCEPTION 'fixture_preview_failed version %, holds %, outcomes %, %, %',i->'version',
   jsonb_array_length(h),i#>>'{ownerResults,owners,70101,reason}',i#>>'{ownerResults,owners,70103,reason}',
   i#>>'{ownerResults,owners,70104,reason}'; END IF;
 IF EXISTS(SELECT FROM public.platform_actor_routes r FULL JOIN public.offline_routes t USING(id)
   WHERE to_jsonb(r) IS DISTINCT FROM to_jsonb(t)-'n')
    OR EXISTS(SELECT FROM gridex_registry_import.route_versions) OR EXISTS(SELECT FROM public.grid_owners)
    OR EXISTS(SELECT FROM gridex_registry_import.electricity_sources) OR EXISTS(SELECT FROM gridex_registry_import.batches)
    OR EXISTS(SELECT FROM public.audit_logs) THEN RAISE EXCEPTION 'simulation_residue'; END IF;
 IF EXISTS(SELECT FROM pg_roles r CROSS JOIN pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE r.rolname IN ('anon','authenticated','service_role') AND n.nspname='gridex_registry_import'
       AND p.proname IN('simulate_registry_write_v3','commit_registry_write_v1','review_effects_v1','apply_legacy_auto_holds_v1')
       AND has_function_privilege(r.oid,p.oid,'execute')) THEN RAISE EXCEPTION 'fixture_unexpected_privilege'; END IF;
 RAISE NOTICE 'PASS preview 349 holds, 4 imported actors, no effective change, no client grants';
 EXECUTE 'SET LOCAL ROLE service_role';
 IF public.ediel_preview_registry_changes_v1(a.actor,a.preview,a.plan,a.records) IS DISTINCT FROM a.shown
 THEN RAISE EXCEPTION 'fixture_non_repeatable_preview'; END IF;
 BEGIN
   EXECUTE 'SET LOCAL ROLE service_role';
   PERFORM public.fixture_private_commit(a.actor,a.preview,a.plan,a.records,a.shown->>'bindingSha256');
   RAISE EXCEPTION 'unconfirmed_application';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ediel_registry_write_confirmation_required' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.fixture_private_review(a.actor,a.preview,a.plan,a.records,'confirm',
      translate(a.shown->>'bindingSha256','0123456789abcdef','123456789abcdef0'));
   RAISE EXCEPTION 'incorrect_binding_accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ediel_registry_write_binding_changed' THEN RAISE; END IF; END;
 i:=public.fixture_private_review(a.actor,a.preview,a.plan,a.records,'confirm',a.shown->>'bindingSha256');
 IF (i-'decisionId') IS DISTINCT FROM (a.shown-'decisionId') OR i->>'decisionId' IS NULL THEN RAISE EXCEPTION 'decision_drift'; END IF;
 UPDATE public.offline_args SET approved=i;
 BEGIN
   EXECUTE 'SET LOCAL ROLE service_role';
   PERFORM public.fixture_private_commit(a.actor,a.preview,a.plan,a.records,a.shown->>'bindingSha256');
   RAISE EXCEPTION 'same_transaction_apply_allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ediel_registry_write_confirmation_required' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS stable preview, unconfirmed commit, wrong digest and same-transaction apply refused';
END $$;
DO $$ DECLARE a public.offline_args%rowtype; BEGIN
 SELECT * INTO STRICT a FROM public.offline_args;
 BEGIN
   UPDATE public.platform_actor_routes SET auto_send_allowed=false WHERE id IN (SELECT id FROM public.offline_routes WHERE n=150 LIMIT 1);
   EXECUTE 'SET LOCAL ROLE service_role';
   PERFORM public.fixture_private_commit(a.actor,a.preview,a.plan,a.records,a.shown->>'bindingSha256');
   RAISE EXCEPTION 'changed_legacy_right_accepted';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM NOT IN('ediel_registry_simulation_stale','ediel_registry_write_binding_changed',
     'ediel_registry_legacy_plan_changed','ediel_registry_write_preview_changed') THEN RAISE; END IF;
   RAISE NOTICE 'PASS stale route rejected, %',SQLERRM;
 END;
 IF EXISTS(SELECT FROM gridex_registry_import.batches) OR EXISTS(SELECT FROM gridex_registry_import.electricity_sources)
    OR EXISTS(SELECT FROM gridex_registry_import.route_versions)
 THEN RAISE EXCEPTION 'stale_attempt_not_restored'; END IF;
END $$;
SET ROLE service_role;
UPDATE public.offline_args SET result=public.fixture_private_commit(actor,preview,plan,records,shown->>'bindingSha256');
RESET ROLE;
DO $$ DECLARE a public.offline_args%rowtype; BEGIN
 SELECT * INTO STRICT a FROM public.offline_args;
 RAISE NOTICE 'measured new EL routes %, projected %, versions %, automatic %, supplier EL %',
    (SELECT count(*) FROM public.platform_actor_routes WHERE registry_market='EL'),
    (SELECT sum(jsonb_array_length(r->'routes')) FROM jsonb_array_elements(a.records) r),
    (SELECT count(*) FROM gridex_registry_import.route_versions v JOIN public.offline_routes t ON v.route_id=t.id),
    (SELECT count(*) FROM public.platform_actor_routes WHERE auto_send_allowed),
    (SELECT count(*) FROM public.platform_actor_routes WHERE registry_market='EL' AND party_id='70102');
 IF a.result->'published' IS DISTINCT FROM 'true'::jsonb
 OR a.result->>'bindingSha256' IS DISTINCT FROM a.shown->>'bindingSha256'
 OR a.result->>'decisionId' IS DISTINCT FROM a.approved->>'decisionId'
 OR (SELECT count(*) FROM gridex_registry_import.electricity_sources)<>1
 OR (SELECT count(*) FROM gridex_registry_import.publication_plans)<>1
 OR (SELECT count(*) FROM gridex_registry_import.batches)<>1
 OR (SELECT count(*) FROM gridex_registry_import.write_decisions)<>1
 OR (SELECT count(*) FROM gridex_registry_import.xml_file_decisions)<>1
 OR (SELECT count(*) FROM public.audit_logs WHERE action='registry_electricity_source_committed')<>1
 OR (SELECT count(*) FROM public.audit_logs WHERE action='imported_grid_owners_verified')<>1
 THEN RAISE EXCEPTION 'commit_receipt_mismatch'; END IF;
 IF EXISTS(SELECT FROM public.offline_routes t LEFT JOIN public.platform_actor_routes r USING(id)
   WHERE CASE WHEN t.n>=177 THEN to_jsonb(r) IS DISTINCT FROM to_jsonb(t)-'n'
    ELSE (to_jsonb(r)-'updated_at') IS DISTINCT FROM
      ((to_jsonb(t)-ARRAY['updated_at','n'])||'{"auto_send_allowed":false,"is_verified":false,"status":"needs_review"}'::jsonb) END)
    OR (SELECT count(*) FROM public.platform_actor_routes WHERE auto_send_allowed)<>47
    OR (SELECT count(*) FROM public.platform_actor_routes WHERE registry_market='EL')<>5
    OR (SELECT sum(jsonb_array_length(r->'routes')) FROM jsonb_array_elements(a.records) r)<>5
    OR (SELECT array_agg(party_id||':'||message_family ORDER BY party_id,message_family)
         FROM public.platform_actor_routes WHERE registry_market='EL') IS DISTINCT FROM
       ARRAY['70101:PRODAT','70101:UTILTS','70103:UTILTS','70104:PRODAT','70104:UTILTS']::text[]
    OR EXISTS(SELECT FROM public.platform_actor_routes WHERE registry_market='EL' AND party_id='70102')
    OR (SELECT count(*) FROM gridex_registry_import.route_versions v JOIN public.offline_routes t ON v.route_id=t.id)<>349
 THEN RAISE EXCEPTION 'legacy_rights_or_history_mismatch'; END IF;
 IF NOT EXISTS(SELECT FROM public.grid_owners g JOIN public.platform_actor_routes r ON r.actor_id=g.platform_market_actor_id
    JOIN public.gridex_o6_3_safe_blank_subaddress_candidates_v c ON c.route_id=r.id
    WHERE g.ediel_id='70103' AND g.utilts_ready_for_metering_flow AND r.registry_market='EL'
      AND r.message_family='UTILTS' AND r.is_verified AND r.status='active' AND NOT r.auto_send_allowed
      AND c.can_auto_confirm AND c.active_route_count=1 AND r.metadata->>'subaddress_status'='not_required_confirmed')
 THEN RAISE EXCEPTION 'new_utilts_not_ready'; END IF;
 RAISE NOTICE 'PASS 349 holds and versions, 47 unchanged, 5 new EL routes (3 grid owners only), 70103 O6.3 unique, 0 new send rights';
 BEGIN
   EXECUTE 'SET LOCAL ROLE service_role';
   PERFORM public.fixture_private_commit(a.actor,a.preview,a.plan,a.records,a.shown->>'bindingSha256');
   RAISE EXCEPTION 'duplicate_commit_accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT IN('ediel_registry_simulation_stale','ediel_registry_write_preview_changed')
   THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS duplicate application stopped';
END $$;
-- Separate rolled-back probe. Unrelated certificate-less suppliers may be held by the original nightly policy.
BEGIN;
DO $$ DECLARE receipt jsonb; BEGIN
 receipt:=public.gridex_apply_actor_auto_send_readiness(NULL);
 IF EXISTS(SELECT FROM public.platform_actor_routes r JOIN public.offline_routes t ON t.id=r.id
    WHERE t.n<=176 AND r.auto_send_allowed) OR EXISTS(SELECT FROM public.platform_actor_routes WHERE registry_market='EL' AND auto_send_allowed)
 THEN RAISE EXCEPTION 'nightly_activation'; END IF;
 RAISE NOTICE 'PASS separate nightly probe, no reactivation, disabled by nightly = %',receipt->>'auto_disabled_count';
END $$;
ROLLBACK;
