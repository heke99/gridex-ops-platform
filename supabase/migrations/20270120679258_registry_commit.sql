-- Privat tillämpning efter ett separat, redan sparat beslut om exakt visade följder.
-- Inga anropsrättigheter, knappar, utskick eller dataändringar vid installation.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.commit_registry_write_v1(
 p_actor uuid,p_preview uuid,p_plan jsonb,p_records jsonb,p_binding text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 v gridex_registry_import.xml_previews%ROWTYPE;
 checked jsonb; decision uuid; pid uuid; records_sha text; receipt jsonb;
 starting_state jsonb; final_state jsonb; before_owners jsonb; outcomes jsonb; changes jsonb; effects jsonb;
 prior_routes jsonb; prior_auto jsonb; prior_stops jsonb; journal uuid;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF current_setting('transaction_isolation')<>'read committed' OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
    OR p_preview IS NULL OR (p_binding ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_commit_scope_required'; END IF;

 -- 79257 i require-läge gör om hela prövningen i 79256, tar samtliga
 -- importlås före deltransaktionen och behåller dem efter återställningen.
 -- 79249 kräver ett eget tidigare kvitto och kan inte skapa ett nytt i detta läge.
 checked:=gridex_registry_import.review_effects_v1(p_actor,p_preview,p_plan,p_records,'require',p_binding);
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
   AND checked#>'{effects,0,version}'='2'::jsonb;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_commit_decision_required'; END IF;

 starting_state:=gridex_registry_import.electricity_state_v1();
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
 effects:=jsonb_build_array(jsonb_build_object('version',2,
    'actors',gridex_registry_import.electricity_effects_v1(starting_state,final_state),'ownerResults',changes));
 IF effects IS DISTINCT FROM checked->'effects'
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
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
 VALUES(NULL,p_actor,'platform_actor_import_run',receipt->>'uiRunId','registry_electricity_source_committed',
   jsonb_build_object('previewId',p_preview,'decisionId',decision,'planId',pid,'bindingSha256',p_binding,
     'sourceSha256',v.source_sha256,'recordsSha256',records_sha,'importRunId',receipt->>'importRunId'))
 RETURNING id INTO STRICT journal;
 RETURN jsonb_build_object('decisionId',decision,'planId',pid,'bindingSha256',p_binding,
    'uiRunId',receipt->>'uiRunId','receiptId',journal,'published',true);
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
