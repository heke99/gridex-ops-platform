-- Offline comparison only in the isolated PG17 fixture.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
DECLARE x text;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF (SELECT count(*) FROM pg_attribute a WHERE a.attrelid IN ('public.platform_market_actors'::regclass,'public.grid_owners'::regclass)
    AND a.attname='name' AND NOT a.attisdropped AND a.atttypid='text'::regtype
    AND a.attcollation='pg_catalog."default"'::regcollation)<>2
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_grid_owner_name_key(text)'::regprocedure
    AND provolatile='i' AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='b4597732d33dd066a4c6883db44b62948e56769c894a4ea9b2cf99c23c9118ef')
 THEN RAISE EXCEPTION 'name_function_or_columns_changed'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'::regprocedure)
      IS DISTINCT FROM 'a6c3ace03c87adc2db46d97e87b15ffaebfa36f8c6271942a0708faff9b74ded' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text)'::regprocedure)
      IS DISTINCT FROM '7b7f5ecbf9fedda377e1dc48aa84e71ade738ae0f0facec2127b72fe46816cdb' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)'::regprocedure)
      IS DISTINCT FROM 'ec2072262f589df22f1d3cb3a7d0429a9ce8176a50d79ad06637ef94477e9dfe' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)'::regprocedure)
      IS DISTINCT FROM '1a0e5401ebe8ffb1f313b02cd7fe95fbbfe8d038f5de7e7d54167011d79a2502' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)'; END IF;
 FOREACH x IN ARRAY ARRAY['gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)','gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text)','gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)','gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)'] LOOP
  IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=x::regprocedure AND a.grantee<>p.proowner)
   OR (SELECT prosecdef FROM pg_proc WHERE oid=x::regprocedure) IS NOT FALSE
  THEN RAISE EXCEPTION 'private_scope_required'; END IF;
 END LOOP;
END $guard$;
CREATE OR REPLACE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1(p_actor_user_id uuid, p_ui_run_id uuid, p_apply boolean, p_preview_digest text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $_$
<<verified_batch_source>>
DECLARE
 declarations jsonb; local_stamp jsonb; local_buckets jsonb; local_name_keys jsonb;
 b gridex_registry_import.batches%ROWTYPE;
 records jsonb; candidate record; evidence text; outcome jsonb; reason text; summary jsonb;
 receipt uuid; created boolean; address text; sub text; families text[]; ready integer:=0;
 items jsonb:='[]'; pending_items jsonb[]:='{}'; local_actors jsonb; local_route_ids jsonb; preview text; complete boolean:=false;
BEGIN
 IF (current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role')
   OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_required' USING ERRCODE='42501';
 END IF;
 IF p_ui_run_id IS NULL OR p_apply IS NULL OR
   (p_apply AND (p_preview_digest ~ '^[0-9a-f]{64}$') IS NOT TRUE) OR
   (NOT p_apply AND p_preview_digest IS NOT NULL) THEN
  RAISE EXCEPTION 'ediel_registry_preview_required';
 END IF;

 -- Samma låsordning som ordinarie import och enskild nätägarverifiering.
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
  public.ediel_agt_readiness,public.ediel_route_profiles IN SHARE MODE;
 IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_revoked' USING ERRCODE='42501';
 END IF;

 SELECT x.* INTO b FROM gridex_registry_import.batches x
 JOIN public.actor_registry_import_runs f ON f.id=x.import_run_id AND f.source=x.source_kind AND f.company_id IS NULL
  AND f.source_hash=x.source_sha256 AND f.uploaded_by=x.actor_user_id AND f.error_count=0 AND f.finished_at IS NOT NULL
  AND f.metadata->>'normalizedSha256'=x.normalized_sha256 AND f.metadata->>'atomicApplyVersion'='1'
 JOIN public.platform_actor_import_runs u ON u.id=x.ui_run_id AND u.import_type=x.source_kind AND u.created_by=x.actor_user_id
  AND u.metadata->>'sourceSha256'=x.source_sha256 AND u.metadata->>'actorRegistryImportRunId'=f.id::text
  AND u.metadata->>'atomicApplyVersion'='1' AND coalesce(u.metadata->>'mode','apply')='apply' AND u.status=f.status AND u.status IN ('completed','completed_with_warnings')
  AND u.completed_at IS NOT NULL AND u.records_seen=f.total_records
 WHERE x.source_kind='companies_xml' AND x.ui_run_id=p_ui_run_id AND x.created_at<=clock_timestamp()
  AND x.result->>'errors'='0' AND x.result->>'uiRunId'=u.id::text AND x.result->>'importRunId'=f.id::text
  AND NOT EXISTS(SELECT FROM gridex_registry_import.batches other WHERE other.source_kind=x.source_kind
    AND other.source_sha256<>x.source_sha256 AND other.created_at>=x.created_at);
 SELECT n.records INTO records FROM gridex_registry_import.normalized_batches n WHERE n.source_sha256=b.source_sha256;
 IF b.source_sha256 IS NULL OR b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes),'hex')
   OR b.normalized_sha256 IS DISTINCT FROM encode(sha256(convert_to(records::text,'UTF8')),'hex')
   OR jsonb_array_length(records) IS DISTINCT FROM (SELECT count(*) FROM public.actor_registry_import_items i WHERE i.import_run_id=b.import_run_id)
   OR EXISTS(SELECT value FROM jsonb_array_elements(records) EXCEPT ALL
      SELECT i.normalized_payload FROM public.actor_registry_import_items i WHERE i.import_run_id=b.import_run_id AND i.company_id IS NULL) THEN
  RAISE EXCEPTION 'ediel_registry_import_changed';
 END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 declarations:=gridex_registry_import.owner_xml_declarations_v1(b.source_bytes);
 -- The ordinary aggregate checks have succeeded. These exact locked
 -- versions belong to this invocation, never to the session or caller.
 SELECT jsonb_build_array(bx.source_sha256,bx.normalized_sha256,
             bx.tableoid::text,bx.ctid::text,bx.xmin::text,nx.tableoid::text,nx.ctid::text,nx.xmin::text)
   INTO STRICT local_stamp
   FROM gridex_registry_import.batches bx
   JOIN gridex_registry_import.normalized_batches nx USING(source_sha256)
   WHERE bx.source_sha256=b.source_sha256 AND bx.normalized_sha256=b.normalized_sha256
     AND bx.source_bytes=b.source_bytes
     AND convert_to(nx.records::text,'UTF8')=convert_to(verified_batch_source.records::text,'UTF8')
   FOR SHARE OF bx,nx;
 -- Keep the multiplicity of every record. Equal JSONB rows with a
 -- string EdielId necessarily occur under the very same string key.
 SELECT jsonb_object_agg(k,bucket) INTO local_buckets FROM (
   SELECT value->>'edielId' k,jsonb_agg(value) bucket
     FROM jsonb_array_elements(records)
    WHERE jsonb_typeof(value->'edielId')='string'
    GROUP BY value->>'edielId'
 ) per_party;

 -- Only raw name -> immutable key. No ownership, address, role,
 -- identifier or qualifying decision goes into the name lookup.
 SELECT jsonb_object_agg(raw_name,public.gridex_grid_owner_name_key(raw_name))
 INTO local_name_keys
 FROM (
   SELECT names.raw_name
   FROM (
     SELECT g.name AS raw_name FROM public.grid_owners g
       WHERE g.company_id IS NULL AND g.environment='production' AND octet_length(g.name)<=512
     UNION
     SELECT a.name FROM public.actor_registry_import_items i
       JOIN public.platform_market_actors a ON a.id=i.matched_actor_id
       WHERE i.import_run_id=b.import_run_id AND i.normalized_payload->>'market'='EL'
         AND i.normalized_payload->'roles' ? 'grid_owner' AND octet_length(a.name)<=512
   ) names ORDER BY names.raw_name LIMIT 2048
 ) name_inputs;
 local_actors:=b.result->'actors';
 local_route_ids:=b.result->'routeIds';
 evidence:=jsonb_build_array(p_actor_user_id,p_ui_run_id,b.source_sha256,b.normalized_sha256)::text;

 -- Förhandsvisningen kör samma beslutsfunktion som bekräftelsen. PostgreSQL
 -- återställer hela deltransaktionen men behåller de lokala resultatvariablerna.
 BEGIN
  FOR candidate IN
   WITH claim_counts AS MATERIALIZED (
    SELECT d.value->>'edielId' AS claim_party, count(*) AS n_claims
      FROM jsonb_array_elements(verified_batch_source.records) AS d(value)
     GROUP BY d.value->>'edielId'
   )
   SELECT i.normalized_payload rec,i.matched_actor_id actor,i.match_status,i.review_required,i.id item_id,
    i.normalized_payload->>'edielId' legal,i.normalized_payload->>'name' label,
    m.source_sha256 source_sha,current_market.source_sha256 current_sha,a.match_status actor_status,
    a.name actor_name,a.org_number org,a.status lifecycle,
    coalesce(cc.n_claims,0::bigint) claims
   FROM public.actor_registry_import_items i
   LEFT JOIN claim_counts cc ON cc.claim_party=i.normalized_payload->>'edielId'
   LEFT JOIN public.platform_market_actors a ON a.id=i.matched_actor_id
   LEFT JOIN gridex_registry_import.market_records m ON m.actor_id=i.matched_actor_id AND m.market='EL'
    AND m.record=i.normalized_payload AND m.source_sha256=b.source_sha256
   LEFT JOIN gridex_registry_import.market_current current_market ON current_market.actor_id=m.actor_id AND current_market.market='EL'
   WHERE i.import_run_id=b.import_run_id AND i.normalized_payload->>'market'='EL' AND i.normalized_payload->'roles' ? 'grid_owner'
   ORDER BY i.normalized_payload->>'edielId',i.id
  LOOP
   reason:=NULL; outcome:=NULL; families:='{}'; created:=false; address:=NULL; sub:=NULL;
   IF candidate.match_status='skipped' AND candidate.actor IS NULL AND candidate.review_required THEN
    reason:='identity';
   ELSIF candidate.source_sha IS DISTINCT FROM b.source_sha256 OR candidate.current_sha IS DISTINCT FROM b.source_sha256
     OR NOT local_actors @> jsonb_build_array(jsonb_build_object('actorId',candidate.actor,'importItemId',candidate.item_id))
     OR EXISTS(SELECT FROM public.platform_actor_routes p LEFT JOIN gridex_registry_import.route_market_current o ON o.route_id=p.id
       WHERE p.actor_id=candidate.actor AND local_route_ids ? p.id::text AND o.source_sha256 IS DISTINCT FROM b.source_sha256) THEN
    RAISE EXCEPTION 'ediel_registry_import_changed';
   ELSIF candidate.review_required OR candidate.actor_status='needs_review' OR candidate.lifecycle<>'active' THEN
    reason:='manual_review';
   ELSIF candidate.rec->>'countryCode' IS DISTINCT FROM 'SE' OR (candidate.legal ~ '^[0-9]{5}$') IS NOT TRUE
     OR candidate.rec->>'orgNumber' IS DISTINCT FROM candidate.org
     OR nullif(public.gridex_grid_owner_name_key(candidate.label),'') IS DISTINCT FROM public.gridex_grid_owner_name_key(candidate.actor_name)
     OR (translate(candidate.org,' -','') ~ '^[0-9]{10}$') IS NOT TRUE THEN
    reason:='identity';
   ELSIF gridex_unattributed_intake.own_party_v1(candidate.legal) THEN
    reason:='own_actor';
   ELSIF candidate.legal IN ('91100','91109') OR NOT EXISTS(SELECT FROM public.actor_electricity_scope_classification_v s
     WHERE s.platform_market_actor_id=candidate.actor AND s.is_electricity_grid_owner_scope AND NOT s.is_dummy_or_test_actor AND NOT s.is_gas_actor)
     OR EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor AND t.is_active
       AND t.actor_role IN ('ediel_portal','test_counterparty','grid_owner_in_agt_context','system_supplier')) THEN
    reason:='scope';
   ELSIF candidate.claims<>1 OR candidate.rec->'roles'<>'["grid_owner"]'::jsonb
     -- Rollurvalet kan ha utelämnat roller som aldrig importerades.
     -- Kräv uttrycklig nätägarroll i originalet och endast denna i registret.
     OR NOT EXISTS(SELECT FROM jsonb_array_elements_text(candidate.rec#>'{raw,originalRoles}') role
       WHERE lower(regexp_replace(translate(role,'åäöÅÄÖ','aaoAAO'),'[[:space:]-]+','_','g'))
       IN ('grid_owner','network_owner','netowner','dso','distribution_system_operator','natagare','elnatsforetag'))
     OR EXISTS(SELECT FROM jsonb_array_elements_text(candidate.rec#>'{raw,originalRoles}') role
       WHERE lower(role) ~ '(test|dummy|system[ _-]?(supplier|leverant[oö]r)|agt|ediel[ _-]?portal)')
     OR (jsonb_array_length(candidate.rec#>'{raw,originalRoles}')>1 AND (
       (candidate.rec#>'{raw,importRoleScope,includedRoles}' ? 'grid_owner') IS NOT TRUE
       OR coalesce(jsonb_array_length(candidate.rec#>'{raw,importRoleScope,skippedRoles}'),0)=0
       OR (candidate.rec#>'{raw,importRoleScope,skippedRoles}' <@ '["edi_operator","other"]'::jsonb) IS NOT TRUE))
     OR (EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor AND t.is_active AND t.actor_role<>'grid_owner')
       AND (candidate.actor_status='verified' AND candidate.claims=1
         AND EXISTS(SELECT FROM public.platform_actor_roles g WHERE g.actor_id=candidate.actor AND g.is_active
           AND g.actor_role='grid_owner' AND g.role_source='xml_import'
           AND g.metadata @> jsonb_build_object('market','EL','importRunId',b.import_run_id))
         AND NOT EXISTS(
           SELECT FROM public.platform_actor_roles h
           WHERE h.actor_id=candidate.actor AND h.is_active AND h.actor_role<>'grid_owner'
           AND gridex_registry_import.historical_identity_v1(candidate.rec,declarations->candidate.legal,
                h.created_at,h.updated_at,b.created_at) IS NOT TRUE)
         AND NOT EXISTS(SELECT FROM public.platform_actor_roles h
           WHERE h.actor_id=candidate.actor AND h.actor_role IN ('ESP','ASP') AND h.is_active
           AND NOT EXISTS(SELECT FROM public.platform_actor_import_runs x
             WHERE x.id::text=h.metadata->>'importRunId' AND x.id<>p_ui_run_id
             AND x.import_type='companies_xml' AND x.safe AND isfinite(x.started_at) AND x.started_at<=h.updated_at
             AND h.updated_at<b.created_at
             -- Historical traces only corroborate origin. Only the reviewed source can supply a role.
             AND x.created_by IS NOT NULL
             AND x.metadata @> '{"importedFromUi":true,"source":"actor_registry_ui"}'::jsonb
             AND x.status IN ('completed','completed_with_warnings','running')
             AND (NOT (x.metadata ? 'mode') OR x.metadata->>'mode'='apply')
             AND CASE WHEN x.status='running' THEN
               x.completed_at IS NULL AND x.records_failed=0
               AND x.metadata @> '{"mode":"apply","importedFromUi":true,"source":"actor_registry_ui"}'::jsonb
             ELSE x.completed_at IS NOT NULL AND h.updated_at<=x.completed_at AND isfinite(x.completed_at)
               AND gridex_registry_import.historical_identity_v1(candidate.rec,declarations->candidate.legal,
                   x.started_at,x.completed_at,b.created_at) END
             AND EXISTS(SELECT FROM public.platform_actor_aliases z
               WHERE z.actor_id=h.actor_id AND z.alias=candidate.label
                 AND z.alias_source='actor_registry_ui' AND z.is_verified AND z.confidence=1
                 AND (x.completed_at IS NULL OR z.updated_at<=x.completed_at)
                 AND z.metadata=jsonb_build_object('importRunId',x.id)
                 AND gridex_registry_import.historical_identity_v1(candidate.rec,declarations->candidate.legal,
                     z.created_at,z.updated_at,b.created_at))))
         AND gridex_registry_import.historical_owner_roles_v1(candidate.rec,
          (SELECT jsonb_agg(jsonb_build_object('actor_role',t.actor_role,'role_source',t.role_source,'metadata',t.metadata)
             ORDER BY t.id) FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor AND t.is_active
             AND t.actor_role<>'grid_owner'),declarations->candidate.legal->'roles',candidate.claims::integer)) IS NOT TRUE)
     OR EXISTS(SELECT FROM gridex_registry_import.market_current m WHERE m.actor_id=candidate.actor AND m.market<>'EL') THEN
    reason:='multiple_roles';
   ELSIF EXISTS(SELECT FROM public.platform_actor_routes r
     WHERE r.actor_id=candidate.actor AND r.environment='production' AND r.registry_market='EL'
      AND r.message_family='PRODAT' AND r.status NOT IN ('blocked','inactive')
     AND NOT gridex_registry_import.retired_el_route_v1(r))
     AND NOT EXISTS(SELECT FROM public.platform_actor_certificates c WHERE c.actor_id=candidate.actor
     AND (c.ediel_id IS NULL OR c.ediel_id=candidate.legal) AND c.purpose='encryption' AND c.environment='production'
     AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
     AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND c.valid_to>clock_timestamp()) THEN
    reason:='certificate';
   END IF;

   -- Bind varje beslut till läget innan det verkställs. En annan handläggare
   -- eller ändrat certifikat mellan visning och klick kräver en ny granskning.
   SELECT evidence||encode(sha256(convert_to(jsonb_build_array(candidate.item_id,candidate.actor,
     (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor),
     (SELECT to_jsonb(a) FROM public.platform_market_actors a WHERE a.id=candidate.actor),
     (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production'
       AND (g.platform_market_actor_id=candidate.actor OR g.ediel_id=candidate.legal)),
     (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.platform_actor_routes t WHERE t.actor_id=candidate.actor),
     (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.platform_actor_certificates c WHERE c.actor_id=candidate.actor),
     (SELECT jsonb_agg(to_jsonb(k) ORDER BY k.id) FROM public.platform_actor_identifiers k WHERE k.actor_id=candidate.actor)
   )::text,'UTF8')),'hex') INTO evidence;
   IF reason IS NULL THEN
    SELECT NOT EXISTS(SELECT FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production'
       AND (g.platform_market_actor_id=candidate.actor OR g.ediel_id=candidate.legal)) INTO created;
    BEGIN
     outcome:=gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(p_actor_user_id,candidate.actor,
         jsonb_build_object('raw_name_keys',local_name_keys,'stamp',local_stamp,'party',candidate.legal,'items',local_buckets->(candidate.legal)));
    EXCEPTION WHEN raise_exception THEN
     reason:=CASE SQLERRM
      WHEN 'ediel_registry_active_grid_owner_required' THEN 'scope'
      WHEN 'ediel_registry_grid_owner_identity_required' THEN 'identity'
      WHEN 'ediel_registry_grid_owner_ambiguous' THEN 'ambiguous'
      WHEN 'ediel_registry_grid_owner_binding_conflict' THEN 'binding'
      WHEN 'ediel_registry_grid_owner_manual_review' THEN 'manual_review'
      WHEN 'ediel_registry_grid_owner_route_conflict' THEN 'route'
      WHEN 'ediel_registry_current_el_route_source_required' THEN 'route'
      WHEN 'ediel_registry_grid_owner_contact_conflict' THEN 'contact'
      WHEN 'ediel_registry_grid_owner_not_ready' THEN 'readiness' END;
     IF reason IS NULL THEN RAISE; END IF;
    END;
    IF reason IS NULL THEN
     SELECT array_agg(r.message_family ORDER BY r.message_family) INTO families
       FROM public.platform_actor_routes r WHERE r.actor_id=candidate.actor AND r.registry_market='EL'
         AND r.is_verified AND r.status='active' AND outcome->'routeIds' ? r.id::text;
     IF outcome->>'actorId' IS DISTINCT FROM candidate.actor::text OR outcome->>'market' IS DISTINCT FROM 'EL'
       OR outcome->>'autoSendAllowed' IS DISTINCT FROM 'false' OR cardinality(families) IS NULL
       OR jsonb_array_length(outcome->'routeIds') IS DISTINCT FROM cardinality(families) THEN
      RAISE EXCEPTION 'ediel_registry_grid_owner_result_invalid';
     END IF;
     IF created THEN
      SELECT g.communication_email,g.default_prodat_subaddress INTO STRICT address,sub
       FROM public.grid_owners g WHERE g.id=(outcome->>'gridOwnerId')::uuid AND g.company_id IS NULL
       AND g.platform_market_actor_id=candidate.actor AND g.ediel_id=candidate.legal;
     END IF;
     ready:=ready+1;
    END IF;
   END IF;
   pending_items:=array_append(pending_items,jsonb_build_object('edielId',candidate.legal,'name',candidate.label,'reason',reason,
     'families',families,'newOwner',created AND reason IS NULL,'prodatAddress',address,'prodatSubaddress',sub,
     'orgNumber',CASE WHEN created AND reason IS NULL THEN candidate.org END));
  END LOOP;
  items:=to_jsonb(pending_items);
  complete:=true;
  IF NOT p_apply THEN RAISE EXCEPTION 'ediel_registry_preview_only' USING ERRCODE='GX089'; END IF;
 EXCEPTION WHEN SQLSTATE 'GX089' THEN
  IF p_apply OR NOT complete THEN RAISE; END IF;
 END;

 preview:=encode(sha256(convert_to(evidence||items::text,'UTF8')),'hex');
 summary:=jsonb_build_object('uiRunId',p_ui_run_id,'sourceSha256',b.source_sha256,'previewDigest',preview,
  'applied',p_apply,'eligible',ready,'blocked',jsonb_array_length(items)-ready,'items',items);
 IF p_apply THEN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
   RAISE EXCEPTION 'ediel_registry_platform_actor_revoked' USING ERRCODE='42501';
  END IF;
  IF ready=0 OR preview IS DISTINCT FROM p_preview_digest OR EXISTS(
    SELECT FROM public.audit_logs l WHERE l.company_id IS NULL AND l.entity_type='platform_actor_import_run'
      AND l.entity_id=p_ui_run_id::text AND l.action='imported_grid_owners_verified' AND l.metadata->>'previewDigest'=preview) THEN
   RAISE EXCEPTION 'ediel_registry_preview_changed';
  END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
   VALUES(NULL,p_actor_user_id,'platform_actor_import_run',p_ui_run_id::text,'imported_grid_owners_verified',
     (summary-'items')||jsonb_build_object('decisions',(SELECT jsonb_agg(i-'prodatAddress'-'prodatSubaddress'-'orgNumber'-'name')
       FROM jsonb_array_elements(items) i))) RETURNING id INTO STRICT receipt;
 END IF;
 RETURN summary||jsonb_build_object('receiptId',receipt);
END $_$;
COMMIT;
