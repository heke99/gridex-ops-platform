begin;
set local lock_timeout='5s';
-- Only for the private reviewed import. No role is changed or granted.
CREATE FUNCTION gridex_registry_import.historical_owner_roles_v1(rec jsonb, extras jsonb, source_roles jsonb, claims integer)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 original jsonb:=rec#>'{raw,originalRoles}';
 omitted jsonb; extra jsonb; tag text; n integer:=0;
BEGIN
 IF (claims=1 AND rec->>'market'='EL' AND rec->>'countryCode'='SE'
   AND rec->'roles'='["grid_owner"]'::jsonb
   AND rec->'raw' @> '{"originalCountry":"SE","originalMarket":"EL","originalParentCountry":"SE","originalParentMarket":"EL"}'
   AND original=source_roles AND jsonb_typeof(original)='array'
   AND jsonb_typeof(extras)='array') IS NOT TRUE THEN RETURN false; END IF;
 IF jsonb_array_length(original) NOT BETWEEN 1 AND 3 OR NOT original ? 'Netowner'
   OR jsonb_array_length(original)<>(SELECT count(DISTINCT value) FROM jsonb_array_elements(original))
   OR EXISTS (SELECT FROM jsonb_array_elements(original) r WHERE r NOT IN ('"Netowner"','"ESP"','"ASP"'))
   OR jsonb_array_length(extras) NOT BETWEEN 1 AND 3
   OR jsonb_array_length(extras)<>(SELECT count(DISTINCT v->>'actor_role') FROM jsonb_array_elements(extras) v)
 THEN RETURN false; END IF;
 SELECT jsonb_agg(CASE WHEN k='ESP' THEN 'edi_operator' ELSE 'other' END ORDER BY pos)
 INTO omitted FROM jsonb_array_elements_text(original) WITH ORDINALITY AS r(k,pos) WHERE k<>'Netowner';
 IF omitted IS NULL THEN
  IF rec->'raw' ? 'importRoleScope' THEN RETURN false; END IF;
 ELSIF rec#>'{raw,importRoleScope}' IS DISTINCT FROM jsonb_build_object(
   'includedRoles','["grid_owner","electricity_supplier","balance_responsible"]'::jsonb,'skippedRoles',omitted)
 THEN RETURN false; END IF;
 FOR extra IN SELECT value FROM jsonb_array_elements(extras) LOOP
  tag:=extra->>'actor_role';
  IF extra='{"actor_role":"other","role_source":"xml_import","metadata":{"source":"xml_import"}}' THEN
   n:=n+1;
  ELSIF (tag IN ('ESP','ASP') AND original ? tag AND extra->>'role_source'='actor_registry_ui'
     AND extra-ARRAY['actor_role','role_source','metadata']='{}'::jsonb
     AND jsonb_typeof(extra->'metadata')='object' AND extra->'metadata'=jsonb_build_object('importRunId',extra#>'{metadata,importRunId}')
     AND jsonb_typeof(extra#>'{metadata,importRunId}')='string'
     AND extra#>>'{metadata,importRunId}' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND extra#>>'{metadata,importRunId}'<>'00000000-0000-0000-0000-000000000000') IS NOT TRUE
  THEN RETURN false; END IF;
 END LOOP;
 RETURN n=1;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.historical_owner_roles_v1(jsonb,jsonb,jsonb,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Decode the immutable source only once per verification, never from a browser field.
CREATE FUNCTION gridex_registry_import.owner_xml_declarations_v1(p_source bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE doc xml; body text; result jsonb;
BEGIN
 IF p_source IS NULL OR octet_length(p_source) NOT BETWEEN 1 AND 16777216 THEN RETURN NULL; END IF;
 body:=convert_from(p_source,'UTF8');
 IF body ~* '<![[:space:]]*(DOCTYPE|ENTITY)' THEN RETURN NULL; END IF;
 doc:=xmlparse(document body);
 IF cardinality(xpath('/CompanyListMessage/Header',doc))<>1 THEN RETURN NULL; END IF;
 WITH el AS (
 SELECT x.*,count(*) OVER (PARTITION BY eid) cnt FROM XMLTABLE(
   '/CompanyListMessage/Market[@Code="EL"]/Company/Identifiers/Key[@Type="EdielId"]' PASSING doc COLUMNS
   eid text PATH 'string(.)',
   stamp text PATH '../../../../Header/@GeneratedAt',
   nm text PATH 'string(../../Name[1])',
   org text PATH 'string(../../Identifiers/Key[@Type="OrgNo"][1])',
   valid_node boolean PATH 'count(../../Name)=1 and count(../../Identifiers)=1 and count(../../descendant::Key[@Type="OrgNo"])=1 and count(../../Identifiers/Key[@Type="OrgNo"])=1 and count(../../Name/@*|../../Name/*|../../Identifiers/Key[@Type="OrgNo" or @Type="EdielId"]/*|../../Identifiers/Key[@Type="OrgNo" or @Type="EdielId"]/@*[name()!="Type"]|../../CompanyName|../../LegalName|../../OrganisationName|../../OrganizationName|../../EdielId|../../EdielID|../../EDIELID|../../Ediel|../../PartyId|../../OrgNo|../../OrgNumber|../../OrganizationNumber|../../OrganisationNumber|../../CompanyRegistrationNumber)=0',
   ids int PATH 'count(../../descendant::Key[@Type="EdielId"])',
   country text PATH '../../../@CountryCode',
   containers int PATH 'count(../../Roles)',
   conflicts int PATH 'count(../../@* | ../../Market | ../../Country | ../../CountryCode | ../../Roles/@* | ../../Roles/Role/@* | ../../descendant::ActorRole | ../../descendant::MarketRole | ../../descendant::Role[not(parent::Roles)] | ../../Identifiers/@* | ./*)',
   rolecount int PATH 'count(../../Roles/*)',
   codes xml PATH '../../Roles') x
 )
 SELECT jsonb_object_agg_unique(eid,jsonb_build_object('roles',to_jsonb(xpath('/Roles/Role/text()',codes)::text[]),
   'edielId',eid,'name',nm,'orgNumber',org,'generatedAt',stamp,'valid',valid_node)) INTO result
 FROM el WHERE cnt=1 AND ids=1 AND country='SE' AND conflicts=0 AND eid ~ '^[0-9]{5}$'
   AND containers=1 AND rolecount BETWEEN 1 AND 3
   AND rolecount=cardinality(xpath('/Roles/Role[not(*)]/text()',codes));
 RETURN result;
EXCEPTION WHEN SQLSTATE '2200M' THEN
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.owner_xml_declarations_v1(bytea) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.historical_identity_v1(rec jsonb, declaration jsonb, created_at timestamptz, updated_at timestamptz, imported_at timestamptz)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE stamp text:=declaration->>'generatedAt'; generated timestamptz;
BEGIN
 IF (declaration->'valid'='true'::jsonb AND stamp ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]Z$'
  AND declaration->'edielId'=rec->'edielId' AND rec->>'edielId' ~ '^[0-9]{5}$'
  AND declaration->'name'=rec->'name' AND btrim(rec->>'name')<>''
  AND declaration->>'orgNumber' ~ '^[0-9]{6}-?[0-9]{4}$'
  AND (to_jsonb(replace(declaration->>'orgNumber','-',''))=rec->'orgNumber'
    OR (declaration->'orgNumber'=rec->'orgNumber' AND rec#>'{raw,declaredOrgNumber}'=declaration->'orgNumber'))
  AND (rec#>'{raw,declaredOrgNumber}' IS NULL OR rec#>'{raw,declaredOrgNumber}'=declaration->'orgNumber')
  AND isfinite(created_at) AND isfinite(updated_at) AND isfinite(imported_at) AND created_at<=updated_at) IS NOT TRUE
 THEN RETURN false; END IF;
 generated:=stamp::timestamptz;
 RETURN updated_at<generated AND generated<=imported_at;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.historical_identity_v1(jsonb,jsonb,timestamptz,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1(p_actor_user_id uuid, p_ui_run_id uuid, p_apply boolean, p_preview_digest text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $_$
DECLARE
 declarations jsonb;
 b gridex_registry_import.batches%ROWTYPE;
 records jsonb; candidate record; evidence text; outcome jsonb; reason text; summary jsonb;
 receipt uuid; created boolean; address text; sub text; families text[]; ready integer:=0;
 items jsonb:='[]'; preview text; complete boolean:=false;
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
 evidence:=jsonb_build_array(p_actor_user_id,p_ui_run_id,b.source_sha256,b.normalized_sha256)::text;

 -- Förhandsvisningen kör samma beslutsfunktion som bekräftelsen. PostgreSQL
 -- återställer hela deltransaktionen men behåller de lokala resultatvariablerna.
 BEGIN
  FOR candidate IN
   SELECT i.normalized_payload rec,i.matched_actor_id actor,i.match_status,i.review_required,i.id item_id,
    i.normalized_payload->>'edielId' legal,i.normalized_payload->>'name' label,
    m.source_sha256 source_sha,current_market.source_sha256 current_sha,a.match_status actor_status,
    a.name actor_name,a.org_number org,a.status lifecycle,
    (SELECT count(*) FROM jsonb_array_elements(records) d WHERE d->>'edielId'=i.normalized_payload->>'edielId') claims
   FROM public.actor_registry_import_items i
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
     OR NOT b.result->'actors' @> jsonb_build_array(jsonb_build_object('actorId',candidate.actor,'importItemId',candidate.item_id))
     OR EXISTS(SELECT FROM public.platform_actor_routes p LEFT JOIN gridex_registry_import.route_market_current o ON o.route_id=p.id
       WHERE p.actor_id=candidate.actor AND b.result->'routeIds' ? p.id::text AND o.source_sha256 IS DISTINCT FROM b.source_sha256) THEN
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
             AND h.updated_at<b.created_at))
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
     outcome:=public.ediel_verify_registry_grid_owner_v1(p_actor_user_id,candidate.actor);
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
   items:=items||jsonb_build_array(jsonb_build_object('edielId',candidate.legal,'name',candidate.label,'reason',reason,
     'families',families,'newOwner',created AND reason IS NULL,'prodatAddress',address,'prodatSubaddress',sub,
     'orgNumber',CASE WHEN created AND reason IS NULL THEN candidate.org END));
  END LOOP;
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
REVOKE ALL ON FUNCTION gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION gridex_registry_import.verify_owner_outcomes_v1(p_actor uuid, p_run uuid, p_source text, p_records jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $_$
DECLARE
 preview jsonb; confirmed jsonb; expected text[]; actual text[];
 eligible integer; initial_auto uuid[]; items jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF current_setting('transaction_isolation')<>'read committed' OR jsonb_typeof(p_records) IS DISTINCT FROM 'array'
    OR (p_source ~ '^[0-9a-f]{64}$') IS NOT TRUE OR NOT EXISTS(
      SELECT FROM gridex_registry_import.batches b
      WHERE b.ui_run_id=p_run AND b.actor_user_id=p_actor AND b.source_kind='companies_xml'
       AND b.source_sha256=p_source AND b.normalized_sha256=encode(sha256(convert_to(p_records::text,'UTF8')),'hex')
       AND b.result @> '{"errors":0,"conflicts":0,"reusedExistingRun":false}'::jsonb)
 THEN RAISE EXCEPTION 'ediel_registry_owner_batch_required'; END IF;

 SELECT coalesce(array_agg(r->>'edielId' ORDER BY r->>'edielId'),'{}') INTO expected
 FROM jsonb_array_elements(p_records) r WHERE r->'roles' ? 'grid_owner';
 IF EXISTS(SELECT FROM jsonb_array_elements(p_records) r
           WHERE r->>'market' IS DISTINCT FROM 'EL' OR (r->>'edielId' ~ '^[0-9]{5}$') IS NOT TRUE
              OR r->>'edielId' IN ('91100','91109','91999','65999'))
    OR cardinality(expected)<>(SELECT count(DISTINCT id) FROM unnest(expected) id)
 THEN RAISE EXCEPTION 'ediel_registry_owner_scope_changed'; END IF;

 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO initial_auto FROM public.platform_actor_routes WHERE auto_send_allowed;
 preview:=gridex_registry_import.reviewed_owners_with_history_v1(p_actor,p_run,false,NULL);
 items:=preview->'items';
 IF (preview->>'uiRunId'=p_run::text AND preview->>'sourceSha256'=p_source
     AND preview->'applied'='false'::jsonb AND preview->'receiptId'='null'::jsonb
     AND preview->>'previewDigest' ~ '^[0-9a-f]{64}$' AND jsonb_typeof(items)='array') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_owner_preview_invalid'; END IF;

 SELECT coalesce(array_agg(i->>'edielId' ORDER BY i->>'edielId'),'{}'),
        count(*) FILTER(WHERE i->'reason'='null'::jsonb)
 INTO actual,eligible FROM jsonb_array_elements(items) i;
 IF actual IS DISTINCT FROM expected OR preview->'eligible' IS DISTINCT FROM to_jsonb(eligible)
    OR preview->'blocked' IS DISTINCT FROM to_jsonb(cardinality(expected)-eligible)
    OR EXISTS(SELECT FROM jsonb_array_elements(items) i WHERE (
      jsonb_typeof(i->'newOwner')='boolean' AND
      ((i->'reason'='null'::jsonb AND i->'families' IN ('["PRODAT"]'::jsonb,'["UTILTS"]'::jsonb,'["PRODAT","UTILTS"]'::jsonb))
       OR (i->>'reason' IN ('identity','manual_review','own_actor','scope','multiple_roles','certificate',
             'ambiguous','binding','route','contact','readiness')
           AND i->'newOwner'='false'::jsonb AND i->'families'='[]'::jsonb))
     ) IS NOT TRUE)
 THEN RAISE EXCEPTION 'ediel_registry_owner_coverage_invalid'; END IF;

 -- Lokalt kvitto från samma körning. Det får inte bli ett nytt filbeslut.
 IF eligible>0 THEN
   confirmed:=gridex_registry_import.reviewed_owners_with_history_v1(p_actor,p_run,true,preview->>'previewDigest');
   IF (confirmed-'receiptId'-'applied') IS DISTINCT FROM (preview-'receiptId'-'applied')
      OR confirmed->'applied' IS DISTINCT FROM 'true'::jsonb
      OR NOT EXISTS(SELECT FROM public.audit_logs l WHERE l.id::text=confirmed->>'receiptId'
         AND l.company_id IS NULL AND l.actor_user_id=p_actor AND l.entity_type='platform_actor_import_run'
         AND l.entity_id=p_run::text AND l.action='imported_grid_owners_verified'
         AND l.metadata->>'previewDigest'=preview->>'previewDigest')
   THEN RAISE EXCEPTION 'ediel_registry_owner_verification_changed'; END IF;
 END IF;
 IF initial_auto IS DISTINCT FROM (SELECT coalesce(array_agg(id ORDER BY id),'{}')
                                    FROM public.platform_actor_routes WHERE auto_send_allowed)
 THEN RAISE EXCEPTION 'ediel_registry_owner_send_right_changed'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 RETURN (SELECT coalesce(jsonb_agg(i ORDER BY i->>'edielId'),'[]'::jsonb) FROM jsonb_array_elements(items) i);
END $_$;
commit;
