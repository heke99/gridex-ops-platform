-- Bind historical annotations to the exact reviewed electricity export.
-- No data migration. Existing approvals, locks and manual holds stay in force.
-- All helper functions remain private and the caller must be a superadmin.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $registry_owner_history$
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17 OR current_setting('session_replication_role')<>'origin'
 THEN RAISE EXCEPTION 'registry_postgres17_origin_required'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)'::regprocedure)
      IS DISTINCT FROM '7e1b8ed8663d922fdff830c59f8b45ccef8543ac2322d09e2c5f53580666d8e1'
 THEN RAISE EXCEPTION 'owner_check_basis_changed'; END IF;
 IF (SELECT count(*) FROM pg_attribute a WHERE a.attrelid IN ('public.platform_market_actors'::regclass,'public.grid_owners'::regclass)
    AND a.attname='name' AND NOT a.attisdropped AND a.atttypid='text'::regtype
    AND a.attcollation='pg_catalog."default"'::regcollation)<>2
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_grid_owner_name_key(text)'::regprocedure
    AND provolatile='i' AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='b4597732d33dd066a4c6883db44b62948e56769c894a4ea9b2cf99c23c9118ef')
 THEN RAISE EXCEPTION 'name_function_or_columns_changed'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.refresh_grid_owners_v1(uuid)'::regprocedure)
      IS DISTINCT FROM '4255eefdf86051dbfd4f7a50961acba047840c69ca35d3cab93b9c160169116d' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.refresh_grid_owners_v1(uuid)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.lock_import_graph_v1()'::regprocedure)
      IS DISTINCT FROM 'f84e16df7d508349c1824f3c8c74acd29143fc1468081bc4013df85447187212' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.lock_import_graph_v1()'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_grid_owner_name_key(text)'::regprocedure)
      IS DISTINCT FROM 'b4597732d33dd066a4c6883db44b62948e56769c894a4ea9b2cf99c23c9118ef' THEN RAISE EXCEPTION 'frozen_source_required public.gridex_grid_owner_name_key(text)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_audit_critical_row_change()'::regprocedure)
      IS DISTINCT FROM 'e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0' THEN RAISE EXCEPTION 'frozen_source_required public.gridex_audit_critical_row_change()'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_internal.actor_open_blocking_conflict_counts()'::regprocedure)
      IS DISTINCT FROM 'e4f8707f05a0c7634766475fa549f4caa36d53584b8f10ba2a8cfa042016202c' THEN RAISE EXCEPTION 'frozen_source_required gridex_internal.actor_open_blocking_conflict_counts()'; END IF;
 -- Keep the original SELECT authorizations and relation locks. No source rows are evaluated here.
 PERFORM origin.actor_id,origin.route_id,origin.can_auto_confirm FROM public.gridex_o6_3_safe_blank_subaddress_candidates_v AS origin WHERE false;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_class vw
   WHERE vw.oid='public.gridex_o6_3_safe_blank_subaddress_candidates_v'::regclass AND vw.relkind='v'
    AND vw.reloptions=ARRAY['security_invoker=true']::text[]
    AND pg_catalog.has_column_privilege(vw.oid,'actor_id','SELECT')
    AND pg_catalog.has_column_privilege(vw.oid,'route_id','SELECT')
    AND pg_catalog.has_column_privilege(vw.oid,'can_auto_confirm','SELECT')
    AND encode(sha256(convert_to(pg_catalog.pg_get_viewdef(vw.oid),'UTF8')),'hex')='3d20f5cfe8a48b1c3eea8379c73e0f1ea69e9e861936e1165886744b2f63c35d'
    AND (SELECT count(DISTINCT dep.refobjid)=4 AND bool_and(dep.refobjid IN (
              'public.platform_actor_identifiers'::regclass,
              'public.platform_actor_roles'::regclass,
              'public.platform_actor_routes'::regclass,
              'public.platform_market_actors'::regclass))
         FROM pg_catalog.pg_rewrite rw JOIN pg_catalog.pg_depend dep
           ON dep.classid='pg_catalog.pg_rewrite'::regclass AND dep.objid=rw.oid
         WHERE rw.ev_class=vw.oid AND rw.rulename='_RETURN' AND dep.refclassid='pg_catalog.pg_class'::regclass
           AND dep.refobjid<>vw.oid))
 THEN RAISE EXCEPTION 'registry_subaddress_view_source_changed'; END IF;
END $registry_owner_history$;

-- Check the installed implementation and its ACL before replacing it.
DO $change$
DECLARE
 target constant regprocedure:='gridex_registry_import.owner_state_v1(jsonb)'::regprocedure;
 pre record; post record;
BEGIN
 SELECT p.proowner,p.proacl,p.proconfig,p.provolatile,p.prosecdef,p.prolang,p.prosrc
   INTO STRICT pre FROM pg_catalog.pg_proc p WHERE p.oid=target;
 IF (pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pre.prosrc,'UTF8')),'hex')='4174f20fd6731f99b6aecc2bf21fee37154c81c50213c1af2c6b23e3836197fa'
     AND pre.provolatile='s' AND NOT pre.prosecdef
     AND pre.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='sql')
     AND pg_catalog.lower(pg_catalog.array_to_string(pre.proconfig,','))='search_path=pg_catalog,timezone=utc'
     AND NOT pg_catalog.has_function_privilege('anon',target,'execute')
     AND NOT pg_catalog.has_function_privilege('authenticated',target,'execute')
     AND NOT pg_catalog.has_function_privilege('service_role',target,'execute'))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_owner_state_version_required'; END IF;
 EXECUTE $replacement$
CREATE OR REPLACE FUNCTION gridex_registry_import.owner_state_v1(p_records jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
 WITH requested AS (
   SELECT r->>'edielId' AS eid FROM jsonb_array_elements(p_records) r
    WHERE r->>'market'='EL' AND r->'roles' ? 'grid_owner' AND r->>'edielId' ~ '^[0-9]{5}$'
 ), owners AS MATERIALIZED (
   SELECT g.*,CASE WHEN g.company_id IS NULL AND g.environment='production' THEN q.eid END AS scope_id
   FROM public.grid_owners g LEFT JOIN requested q ON q.eid=g.ediel_id
 ), visible AS (
   SELECT g.scope_id, g.id, jsonb_build_object(
     'name',g.name,'code',g.owner_code,'edielId',g.ediel_id,'country',g.country,
     'orgNumber',g.org_number,'organizationNumber',g.organization_number,'source',g.source,
     'active',g.is_active,'lifecycle',g.lifecycle_status,'address',g.communication_email,
     'prodatSubaddress',g.default_prodat_subaddress,'utiltsSubaddress',g.default_utilts_subaddress,
     'actor',CASE WHEN g.platform_market_actor_id IS NULL THEN NULL
       WHEN a.n=1 THEN a.eid ELSE 'unresolved' END,
     'routes',paths.items,'actorStatus',g.actor_registry_status,'review',g.manual_review_required,
     'reviewReason',g.manual_review_reason,'status',g.verification_status,
     'reasons',ARRAY(SELECT reason FROM unnest(g.verification_reasons) reason ORDER BY reason),
     'scope',g.electricity_scope_status,'excluded',g.excluded_from_electricity_scope,
     'customer',g.verified_for_customer_flow,'switch',g.supplier_switch_ready,
     'prodat',g.prodat_ready_for_customer_flow,'utilts',g.utilts_ready_for_metering_flow
   ) AS item
   FROM owners g
   LEFT JOIN LATERAL (
     SELECT count(*) n,min(i.identifier_value) eid FROM public.platform_actor_identifiers i
     WHERE i.actor_id=g.platform_market_actor_id AND lower(i.identifier_type) IN ('edielid','ediel_id')
   ) a ON true
   LEFT JOIN LATERAL (
     SELECT coalesce(jsonb_agg(digest ORDER BY digest),'[]'::jsonb) items FROM (
       SELECT CASE WHEN t.id IS NULL OR t.actor_id IS DISTINCT FROM g.platform_market_actor_id
          THEN 'unresolved' ELSE gridex_certificate_trust.ca_route_digest_v1(g.ediel_id,t) END digest
       FROM jsonb_array_elements_text(g.verification_metadata->'verified_registry_routes') rid
       LEFT JOIN public.platform_actor_routes t ON t.id::text=rid
     ) wires
   ) paths ON true
   WHERE g.scope_id IS NOT NULL
 ), grouped AS (
   SELECT scope_id,jsonb_agg(item ORDER BY item) items FROM visible GROUP BY scope_id
 ), related AS (
   SELECT actor_id id FROM public.platform_actor_identifiers i JOIN requested q ON q.eid=i.identifier_value
   WHERE lower(i.identifier_type) IN ('edielid','ediel_id')
   UNION SELECT platform_market_actor_id FROM owners WHERE scope_id IS NOT NULL AND platform_market_actor_id IS NOT NULL
 ), evidence AS (
   SELECT 'owner' AS kind,g.id,encode(sha256(convert_to(to_jsonb(g)::text,'UTF8')),'hex') AS digest,
        g.scope_id IS NOT NULL AS relevant
     FROM owners g
   UNION ALL SELECT 'certificate',c.id,encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex')
        ,c.actor_id IN (SELECT id FROM related) OR c.ediel_id IN (SELECT eid FROM requested)
     FROM public.platform_actor_certificates c
   UNION ALL SELECT 'review',v.id,encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex')
        ,v.platform_market_actor_id IN (SELECT id FROM related) OR v.grid_owner_id IN (SELECT id FROM owners WHERE scope_id IS NOT NULL)
     FROM public.grid_owner_verification_reviews v
   UNION ALL SELECT 'conflict',k.id,encode(sha256(convert_to(to_jsonb(k)::text,'UTF8')),'hex')
        ,k.company_id IS NULL AND (k.actor_id IN (SELECT id FROM related) OR k.grid_owner_id IN (SELECT id FROM owners WHERE scope_id IS NOT NULL))
     FROM public.actor_registry_conflicts k
 )
 SELECT jsonb_build_object(
   'owners',(SELECT coalesce(jsonb_object_agg_unique(scope_id,items),'{}'::jsonb) FROM grouped),
   -- Only the pre-import baseline enters owner_effects_v1. Include every additional
   -- role on either related path, including inactive, manual and unknown roles.
   -- No raw row, source, identifier or technical key leaves the digest.
   'baseline',(
     WITH extra AS MATERIALIZED (
       SELECT r.actor_id,
         CASE WHEN jsonb_typeof(r.metadata->'importRunId')='string'
              THEN r.metadata->>'importRunId' END AS run_ref,
         encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') AS digest
       FROM public.platform_actor_roles r WHERE r.actor_id IN (SELECT id FROM related)
         AND r.actor_role IS DISTINCT FROM 'grid_owner'
     ), bindings AS (
       SELECT 1 AS tag,digest FROM extra
       UNION ALL
       SELECT 2,encode(sha256(convert_to(to_jsonb(i)::text,'UTF8')),'hex')
       FROM public.platform_actor_identifiers i WHERE i.actor_id IN (SELECT actor_id FROM extra)
         AND lower(i.identifier_type) IN ('edielid','ediel_id','ediel')
       UNION ALL
       -- A change to a referenced historical import invalidates the preview.
       -- Its status or counters are never proof of a role or an authorization.
       SELECT 3,encode(sha256(convert_to(jsonb_build_array(
         u.id,u.import_type,u.started_at,u.safe,u.status,u.completed_at,u.records_failed,u.created_by,u.metadata
       )::text,'UTF8')),'hex')
       FROM public.platform_actor_import_runs u
       WHERE u.id::text COLLATE "C" IN (SELECT run_ref FROM extra WHERE run_ref IS NOT NULL)
       UNION ALL
       SELECT 4,encode(sha256(convert_to(to_jsonb(k)::text,'UTF8')),'hex')
       FROM public.platform_actor_aliases k
       WHERE k.actor_id IN (SELECT actor_id FROM extra WHERE run_ref IS NOT NULL)
         AND k.alias_source='actor_registry_ui'
     )
     SELECT encode(sha256(convert_to(coalesce(string_agg(digest,'' ORDER BY kind,id),'') ||
       coalesce((SELECT ':owner-role-input-v1:'||string_agg(tag::text||digest,'' ORDER BY tag,digest COLLATE "C") FROM bindings),''),
       'UTF8')),'hex') FROM evidence WHERE relevant
   ),
   'protected',(SELECT encode(sha256(convert_to(coalesce(string_agg(digest,'' ORDER BY kind,id),''),'UTF8')),'hex') FROM evidence WHERE kind<>'owner'),
   'outside',(SELECT encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(g)::text,'UTF8')),'hex'),
       '' ORDER BY g.id),''),'UTF8')),'hex') FROM owners g WHERE g.scope_id IS NULL),
   'rowHashes',(SELECT coalesce(jsonb_object_agg_unique(eid,digest),'{}'::jsonb) FROM (
     SELECT g.scope_id eid,encode(sha256(convert_to(jsonb_agg(to_jsonb(g) ORDER BY g.id)::text,'UTF8')),'hex') digest
     FROM owners g WHERE g.scope_id IS NOT NULL GROUP BY g.scope_id
   ) hashes),
   'existing',(SELECT coalesce(jsonb_object_agg_unique(id::text,scope_id),'{}'::jsonb) FROM owners WHERE scope_id IS NOT NULL)
 )
$$;
$replacement$;
 SELECT p.proowner,p.proacl,p.proconfig,p.provolatile,p.prosecdef,p.prolang,p.prosrc
   INTO STRICT post FROM pg_catalog.pg_proc p WHERE p.oid=target;
 IF (pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(post.prosrc,'UTF8')),'hex')='c7c1600464d11f6281df84ee77dddbf2dc6eba0e4dfc05679d9a0209a92498cd'
     AND ROW(post.proowner,post.proacl,post.proconfig,post.provolatile,post.prosecdef,post.prolang)
       IS NOT DISTINCT FROM ROW(pre.proowner,pre.proacl,pre.proconfig,pre.provolatile,pre.prosecdef,pre.prolang))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_owner_state_patch_changed'; END IF;
END $change$;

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

CREATE FUNCTION gridex_registry_import.batch_current_el_actor_source_v1(p_actor_id uuid, p_scope jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE s text;rec gridex_registry_import.market_records%rowtype;n record;b record;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current IN SHARE MODE;
 IF p_actor_id IS NULL THEN RAISE EXCEPTION 'ediel_registry_actual_legal_actor_required';END IF;
 SELECT source_sha256 INTO s FROM gridex_registry_import.market_current WHERE actor_id=p_actor_id AND market='EL' FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','held','actorId',p_actor_id,'reason','current_original_legal_actor_source_required');END IF;
 SELECT * INTO rec FROM gridex_registry_import.market_records WHERE actor_id=p_actor_id AND market='EL' AND source_sha256=s FOR SHARE;
 SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO n FROM gridex_registry_import.normalized_batches WHERE source_sha256=s FOR SHARE;
 SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO b FROM gridex_registry_import.batches WHERE source_sha256=s FOR SHARE;
 PERFORM 1 FROM public.platform_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.identifier_value=rec.record->>'edielId' ORDER BY i.actor_id FOR SHARE;
 IF NOT EXISTS(SELECT FROM public.platform_market_actors WHERE id=p_actor_id AND status='active') OR rec.actor_id IS NULL OR n.source_sha256 IS NULL OR b.source_sha256 IS NULL OR rec.record->>'market' IS DISTINCT FROM 'EL'
  OR nullif(rec.record->>'name','') IS NULL OR nullif(rec.record->>'countryCode','') IS NULL OR (rec.record->>'edielId' ~ '^[0-9]{5}$') IS NOT TRUE
  OR rec.record_sha256 IS DISTINCT FROM encode(sha256(convert_to(rec.record::text,'UTF8')),'hex')
  OR b.created_at>clock_timestamp()
  OR (CASE WHEN (
       jsonb_typeof(rec.record->'edielId')='string'
       AND p_scope->'party'=rec.record->'edielId'
       AND jsonb_typeof(p_scope->'items')='array'
       AND p_scope->'stamp'=jsonb_build_array(b.source_sha256,b.normalized_sha256,
          b.proof_table,b.proof_tid,b.proof_xid,n.proof_table,n.proof_tid,n.proof_xid)
      ) IS TRUE THEN
        (SELECT count(*) FROM jsonb_array_elements(p_scope->'items') item WHERE item=rec.record)<>1
      ELSE
       b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes),'hex')
       OR b.normalized_sha256 IS DISTINCT FROM encode(sha256(convert_to(n.records::text,'UTF8')),'hex')
       OR (SELECT count(*) FROM jsonb_array_elements(n.records) item WHERE item=rec.record)<>1
      END)
  OR(SELECT count(*) FROM public.platform_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.identifier_value=rec.record->>'edielId' AND i.actor_id=p_actor_id AND(i.valid_from IS NULL OR i.valid_from<=clock_timestamp()::date) AND(i.valid_to IS NULL OR clock_timestamp()::date<=i.valid_to))<>1 THEN
  RETURN jsonb_build_object('status','held','actorId',p_actor_id,'reason','current_original_legal_actor_source_required');END IF;
 RETURN jsonb_build_object('status','source_qualified','actorId',p_actor_id,'market','EL','legalEdielId',rec.record->>'edielId','legalName',rec.record->>'name','countryCode',rec.record->>'countryCode','roles',rec.record->'roles','sourceSha256',s,'sourceRecordSha256',rec.record_sha256);
END$_$;
REVOKE ALL ON FUNCTION gridex_registry_import.batch_current_el_actor_source_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION gridex_registry_import.batch_plan_verified_grid_owner_family_v1(v public.actor_readiness_status, p_company_id uuid, p_family text) RETURNS boolean
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $plan$
BEGIN
 RETURN (v.is_electricity_grid_owner_scope AND v.ediel_id IS NOT NULL AND CASE
   WHEN v.open_blocking_conflicts=0 THEN CASE p_family
    WHEN 'PRODAT' THEN v.can_start_supplier_switch
    WHEN 'UTILTS' THEN v.can_use_for_utilts END
   WHEN v.open_blocking_conflicts>0 AND v.open_blocking_conflicts=(
     SELECT count(*) FROM public.actor_registry_conflicts x WHERE x.actor_id=v.platform_market_actor_id
      AND x.status='open' AND x.severity='blocking' AND x.company_id IS NOT NULL AND x.company_id IS DISTINCT FROM p_company_id)
   THEN CASE p_family
    WHEN 'PRODAT' THEN v.blocking_reasons=ARRAY['open_blocking_conflicts']::text[] AND v.has_prodat_route AND v.has_valid_prodat_certificate
    WHEN 'UTILTS' THEN v.has_utilts_route AND v.has_safe_subaddress AND v.has_contact_path END
 END) IS TRUE;
END
$plan$;
REVOKE ALL ON FUNCTION gridex_registry_import.batch_plan_verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.batch_plan_verified_grid_owner_group_v1(p_owner public.grid_owners) RETURNS boolean
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $plan$
BEGIN
 RETURN coalesce(
  (p_owner).duplicate_count=0 OR (
   (p_owner).duplicate_group_key='ediel:'||lower(btrim((p_owner).ediel_id))
   AND ((p_owner).duplicate_count=1 OR ((p_owner).duplicate_count>1 AND EXISTS(
    SELECT FROM public.grid_owners d WHERE lower(btrim(d.ediel_id))=lower(btrim((p_owner).ediel_id))
    HAVING count(*)=(p_owner).duplicate_count AND count(*) FILTER(WHERE d.company_id IS NULL)=1
     AND count(DISTINCT d.company_id)=count(*)-1
   )))
  ),false);
END
$plan$;
REVOKE ALL ON FUNCTION gridex_registry_import.batch_plan_verified_grid_owner_group_v1(public.grid_owners) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.batch_plan_route_tuple_v1(r public.platform_actor_routes) RETURNS jsonb
 LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $plan$
BEGIN
 RETURN jsonb_build_object('actorId',r.actor_id,'market',r.registry_market,'family',r.message_family,'environment',r.environment,'subaddress',r.subaddress,'applicationReference',r.application_reference,'address',r.communication_address,'transport',r.communication_type,'partyId',r.party_id,'interchangePartyId',r.interchange_party_id,'partyQualifier',r.party_id_qualifier,'partyResponsible',r.party_id_responsible,'interchangeQualifier',r.interchange_id_qualifier,'charset',r.edi_charset,'syntax',r.edi_syntax);
END
$plan$;
REVOKE ALL ON FUNCTION gridex_registry_import.batch_plan_route_tuple_v1(public.platform_actor_routes) FROM PUBLIC,anon,authenticated,service_role;

DO $plans$ BEGIN
 IF EXISTS (SELECT FROM (VALUES
   ('gridex_ediel_readiness.verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text)'::regprocedure,'s','boolean'::regtype,'9788d8218b50b525eadc8fc15095b9679ac6eb737e779588a0082df0fd24a649'),
   ('gridex_registry_import.batch_plan_verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text)'::regprocedure,'s','boolean'::regtype,'7f21c566e74a96c543665cc8aade38943a11697fd22a4b9a3b37a48857459d9e'),
   ('gridex_registry_import.verified_grid_owner_group_v1(public.grid_owners)'::regprocedure,'s','boolean'::regtype,'acd8463c66606e0c3259960f366e8fd78d89557fe41520433bbc0614a0178724'),
   ('gridex_registry_import.batch_plan_verified_grid_owner_group_v1(public.grid_owners)'::regprocedure,'s','boolean'::regtype,'d3b9fe0ab8e60e2d16e299eba82f963518ea0032f22e4211916f334ba5079ffb'),
   ('gridex_registry_import.route_tuple_v1(public.platform_actor_routes)'::regprocedure,'i','jsonb'::regtype,'d555603e2d3ed64c8ca55b6cdb40e064da7e36eb039469a5139467d773bd7893'),
   ('gridex_registry_import.batch_plan_route_tuple_v1(public.platform_actor_routes)'::regprocedure,'i','jsonb'::regtype,'f78cd983411c299c57345c425e5734aa716d68df9c9e7595b6c9732916645e21')
 ) expected(proc,volatility,ret,digest) LEFT JOIN pg_catalog.pg_proc plan_fn ON plan_fn.oid=expected.proc
 WHERE (plan_fn.provolatile::text=expected.volatility AND plan_fn.prorettype=expected.ret
    AND NOT plan_fn.proisstrict AND NOT plan_fn.prosecdef AND NOT plan_fn.proretset
    AND plan_fn.proconfig=ARRAY['search_path=pg_catalog']::text[]
    AND pg_catalog.has_function_privilege(plan_fn.oid,'execute')
    AND encode(sha256(convert_to(plan_fn.prosrc,'UTF8')),'hex')=expected.digest) IS NOT TRUE)
 THEN RAISE EXCEPTION 'batch_plan_source_required'; END IF;
END $plans$;

CREATE FUNCTION gridex_registry_import.batch_route_source_v1(rid uuid, p_scope jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE r public.platform_actor_routes%rowtype;own gridex_registry_import.route_market_sources%rowtype;rec gridex_registry_import.market_records%rowtype;n record;b record;s text;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current IN SHARE MODE;
 SELECT * INTO r FROM public.platform_actor_routes WHERE id=rid FOR SHARE;
 IF r.id IS NULL OR r.registry_market IS NULL OR(r.valid_from IS NOT NULL AND r.valid_from>clock_timestamp()::date) OR(r.valid_to IS NOT NULL AND r.valid_to<clock_timestamp()::date) THEN RETURN jsonb_build_object('status','held','routeId',rid,'reason','source_declared_registry_market_required');END IF;
 SELECT source_sha256 INTO s FROM gridex_registry_import.route_market_current WHERE route_id=r.id FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','held','routeId',rid,'reason','prospective_route_market_basis_required');END IF;
 SELECT * INTO own FROM gridex_registry_import.route_market_sources WHERE route_id=r.id AND source_sha256=s FOR SHARE;
 SELECT * INTO rec FROM gridex_registry_import.market_records WHERE actor_id=own.actor_id AND market=own.market AND source_sha256=own.source_sha256 FOR SHARE;
 SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO n FROM gridex_registry_import.normalized_batches WHERE source_sha256=own.source_sha256 FOR SHARE;
 SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO b FROM gridex_registry_import.batches WHERE source_sha256=own.source_sha256 FOR SHARE;
 IF NOT EXISTS(SELECT FROM public.platform_market_actors WHERE id=r.actor_id AND status='active') OR own.route_id IS NULL OR rec.actor_id IS NULL OR b.source_sha256 IS NULL OR n.source_sha256 IS NULL OR own.actor_id IS DISTINCT FROM r.actor_id OR own.market IS DISTINCT FROM r.registry_market
  OR own.wire_tuple IS DISTINCT FROM gridex_registry_import.batch_plan_route_tuple_v1(r) OR rec.record_sha256 IS DISTINCT FROM own.record_sha256
  OR (rec.record->>'edielId' ~ '^[0-9]{5}$') IS NOT TRUE OR rec.record->>'market' IS DISTINCT FROM own.market OR nullif(rec.record->>'countryCode','') IS NULL OR rec.record->>'edielId' IS DISTINCT FROM r.party_id
  OR b.created_at>clock_timestamp()
  OR (CASE WHEN (
       jsonb_typeof(rec.record->'edielId')='string'
       AND p_scope->'party'=rec.record->'edielId'
       AND jsonb_typeof(p_scope->'items')='array'
       AND p_scope->'stamp'=jsonb_build_array(b.source_sha256,b.normalized_sha256,
          b.proof_table,b.proof_tid,b.proof_xid,n.proof_table,n.proof_tid,n.proof_xid)
      ) IS TRUE THEN
        (SELECT count(*) FROM jsonb_array_elements(p_scope->'items') item WHERE item=rec.record)<>1
      ELSE
       b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes),'hex')
       OR b.normalized_sha256 IS DISTINCT FROM encode(sha256(convert_to(n.records::text,'UTF8')),'hex')
       OR (SELECT count(*) FROM jsonb_array_elements(n.records) item WHERE item=rec.record)<>1
      END)
  OR NOT EXISTS(SELECT FROM gridex_registry_import.market_current p WHERE p.actor_id=own.actor_id AND p.market=own.market AND p.source_sha256=own.source_sha256)
  OR NOT EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=own.actor_id AND i.identifier_type='EdielId' AND i.identifier_value=rec.record->>'edielId' AND(i.valid_from IS NULL OR i.valid_from<=clock_timestamp()::date) AND(i.valid_to IS NULL OR clock_timestamp()::date<=i.valid_to)) THEN
  RETURN jsonb_build_object('status','held','routeId',rid,'reason','current_exact_registry_market_source_required');END IF;
 RETURN jsonb_build_object('status','source_qualified','routeId',r.id,'actorId',r.actor_id,'market',own.market,'sourceSha256',own.source_sha256,'sourceRecordSha256',own.record_sha256,'countryCode',rec.record->>'countryCode','legalName',rec.record->>'name','roles',rec.record->'roles','legalEdielId',rec.record->>'edielId','wire',own.wire_tuple);
END$_$;
REVOKE ALL ON FUNCTION gridex_registry_import.batch_route_source_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION gridex_registry_import.batch_require_el_route_v1(rid uuid, p_scope jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    AS $$DECLARE q jsonb;BEGIN
 q:=gridex_registry_import.batch_route_source_v1(rid,p_scope);
 IF q->>'status' IS DISTINCT FROM 'source_qualified' OR q->>'market' IS DISTINCT FROM 'EL' THEN RAISE EXCEPTION 'ediel_registry_current_el_route_source_required';END IF;RETURN q;
END$$;
REVOKE ALL ON FUNCTION gridex_registry_import.batch_require_el_route_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION gridex_registry_import.batch_ediel_verify_registry_el_actor_v1(p_actor_user_id uuid, p_actor_id uuid, p_route_id uuid, p_scope jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE r public.platform_actor_routes%rowtype;q jsonb;ids uuid[]:='{}';BEGIN
 PERFORM gridex_registry_import.lock_import_graph_v1();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current IN SHARE ROW EXCLUSIVE MODE;
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'ediel_registry_service_required' USING ERRCODE='42501';END IF;
 IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN RAISE EXCEPTION 'ediel_registry_platform_actor_required' USING ERRCODE='42501';END IF;
 PERFORM u.id FROM public.user_profiles u WHERE u.id=p_actor_user_id FOR SHARE;PERFORM u.id FROM auth.users u WHERE u.id=p_actor_user_id FOR SHARE;PERFORM a.user_id FROM public.admin_users a WHERE a.user_id=p_actor_user_id FOR SHARE;PERFORM u.id FROM public.user_roles u WHERE u.user_id=p_actor_user_id FOR SHARE;
 IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN RAISE EXCEPTION 'ediel_registry_platform_actor_revoked' USING ERRCODE='42501';END IF;
 PERFORM a.id FROM public.platform_market_actors a WHERE a.id=p_actor_id FOR UPDATE;IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_actor_required';END IF;
 PERFORM i.id FROM public.platform_actor_identifiers i WHERE i.actor_id=p_actor_id ORDER BY i.id FOR SHARE;
 IF p_route_id IS NULL AND EXISTS (SELECT FROM public.platform_actor_roles t
  WHERE t.actor_id=p_actor_id AND t.actor_role='grid_owner' AND t.is_active) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_atomic_action_required';
 END IF;
 FOR r IN SELECT * FROM public.platform_actor_routes x WHERE x.actor_id=p_actor_id AND(p_route_id IS NULL OR x.id=p_route_id) ORDER BY x.id FOR UPDATE LOOP
  q:=gridex_registry_import.batch_route_source_v1(r.id,p_scope);
  IF q->>'status'='source_qualified' AND q->>'market'='EL' THEN ids:=array_append(ids,r.id);END IF;
 END LOOP;
 IF cardinality(ids)=0 OR p_route_id IS NOT NULL AND(cardinality(ids)<>1 OR ids[1] IS DISTINCT FROM p_route_id) THEN RAISE EXCEPTION 'ediel_registry_current_el_route_source_required';END IF;
 UPDATE public.platform_market_actors SET match_status='verified',visible_to_tenants=true,verified_at=clock_timestamp(),verified_by=p_actor_user_id,status='active',updated_at=clock_timestamp() WHERE id=p_actor_id;
 UPDATE public.platform_actor_routes SET status='active',is_verified=true,auto_send_allowed=false,updated_at=clock_timestamp() WHERE id=ANY(ids);
 RETURN jsonb_build_object('actorId',p_actor_id,'routeIds',ids,'market','EL','autoSendAllowed',false);
END$$;
REVOKE ALL ON FUNCTION gridex_registry_import.batch_ediel_verify_registry_el_actor_v1(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(p_actor_user_id uuid, p_actor_id uuid, p_scope jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $_$
DECLARE
 a public.platform_market_actors%rowtype;
 r public.platform_actor_routes%rowtype;
 g public.grid_owners%rowtype;
 ready public.actor_readiness_status%rowtype; owner_name_key text; local_name_keys jsonb; ready_refresh_count bigint;
 actor_source jsonb; rec jsonb; q jsonb; legal text; org text;
 owners uuid[]; routes uuid[]:='{}'; retained uuid[]:='{}'; families text[]:='{}'; declared text[]:='{}';
 prodat_email text; prodat_sub text;
 -- Det finns ännu ingen separat orsakskod för den första importgranskningen.
 -- Kräv därför hela den ursprungliga orsaken, aldrig ett prefix eller delord.
 initial_reason constant text:='Skapad från ediel.se-aktörslistan (Netowner). Route, kontakt och certifikat kräver verifiering innan kundflöde.';
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'ediel_registry_service_required' USING ERRCODE='42501';
 END IF;
 PERFORM gridex_registry_import.lock_import_graph_v1();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,
  public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current
  IN SHARE ROW EXCLUSIVE MODE;
 IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_required' USING ERRCODE='42501';
 END IF;
 -- Lås även frånvarande kopplingar och kontrollera eventuella konflikter
 -- på samma bild av registret som används vid verifiering och skrivning.
 LOCK TABLE public.grid_owners IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.actor_registry_conflicts,public.grid_owner_verification_reviews,public.platform_actor_import_issues IN SHARE MODE;

 SELECT * INTO a FROM public.platform_market_actors WHERE id=p_actor_id FOR UPDATE;
 IF a.id IS NULL OR a.status<>'active' OR a.not_seen_in_latest_import OR a.country_code<>'SE'
   OR NOT EXISTS (SELECT FROM public.platform_actor_roles t WHERE t.actor_id=a.id AND t.actor_role='grid_owner' AND t.is_active) THEN
  RAISE EXCEPTION 'ediel_registry_active_grid_owner_required';
 END IF;
 local_name_keys:=p_scope->'raw_name_keys';
 p_scope:=p_scope-'raw_name_keys';
 actor_source:=gridex_registry_import.batch_current_el_actor_source_v1(a.id,p_scope);
 legal:=actor_source->>'legalEdielId';
 SELECT m.record INTO rec FROM gridex_registry_import.market_records m
  JOIN gridex_registry_import.batches b ON b.source_sha256=m.source_sha256 AND b.source_kind='companies_xml'
  WHERE m.actor_id=a.id AND m.market='EL' AND m.source_sha256=actor_source->>'sourceSha256'
   AND m.record_sha256=actor_source->>'sourceRecordSha256'
   AND position(convert_to(nullif(m.record#>>'{raw,sourceFragment}',''),'UTF8') IN b.source_bytes)>0;
 org:=translate(a.org_number,' -','');
 IF (actor_source->>'status'='source_qualified' AND legal ~ '^[0-9]{5}$' AND legal NOT IN ('91100','91109')
    AND rec->>'countryCode'=a.country_code AND rec->'roles' ? 'grid_owner' AND rec->>'edielId'=legal
    AND rec->>'orgNumber'=a.org_number AND org ~ '^[0-9]{10}$'
    AND translate(rec#>>'{raw,declaredOrgNumber}',' -','')=org AND rec#>>'{raw,originalMarket}'='EL'
    AND rec#>'{raw,registryDiagnostics}'='[]'::jsonb) IS NOT TRUE
   OR (SELECT count(*) FROM public.platform_actor_identifiers k WHERE k.actor_id=a.id AND lower(k.identifier_type) IN ('edielid','ediel_id'))<>1
   OR NOT EXISTS (SELECT FROM public.platform_actor_identifiers k
     WHERE k.actor_id=a.id AND k.identifier_type='EdielId' AND k.identifier_value=legal AND k.is_verified) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_identity_required';
 END IF;

 owner_name_key:=public.gridex_grid_owner_name_key(a.name);
 SELECT array_agg(x.id) INTO owners FROM public.grid_owners x
  WHERE x.company_id IS NULL AND x.environment='production' AND
   (x.platform_market_actor_id=a.id OR lower(btrim(x.ediel_id))=legal OR org IN (translate(x.org_number,' -',''),translate(x.organization_number,' -',''))
    OR coalesce(local_name_keys->>x.name,public.gridex_grid_owner_name_key(x.name))=owner_name_key);
 IF cardinality(owners)>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_ambiguous'; END IF;
 IF cardinality(owners)=1 THEN
  SELECT * INTO STRICT g FROM public.grid_owners WHERE id=owners[1] FOR UPDATE;
  IF g.ediel_id IS DISTINCT FROM legal OR (g.platform_market_actor_id IS NOT NULL AND g.platform_market_actor_id<>a.id)
    OR g.country<>a.country_code OR NOT g.is_active OR g.lifecycle_status<>'active' OR g.excluded_from_electricity_scope
    OR g.not_seen_in_latest_import OR g.actor_registry_status IN ('blocked','excluded_from_electricity_scope')
    OR gridex_registry_import.batch_plan_verified_grid_owner_group_v1(g) IS NOT TRUE
    OR EXISTS (SELECT FROM unnest(ARRAY[g.org_number,g.organization_number]) n
      WHERE nullif(btrim(n),'') IS NOT NULL AND translate(n,' -','')<>org) THEN
   RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict';
  END IF;
  IF (g.manual_review_required OR g.manual_review_reason IS NOT NULL)
    AND NOT coalesce(g.platform_market_actor_id=a.id AND g.manual_review_required AND g.manual_review_reason='missing_prodat_route'
      AND g.verification_metadata ? 'o6_4_role_aware_readiness_at'
      AND g.verification_metadata @> '{"manual_review_required":true,"manual_review_reason":"missing_prodat_route"}',false) AND
    (g.manual_review_required AND g.manual_review_reason=initial_reason AND g.source='ediel_registry_import'
     AND g.platform_market_actor_id IS NULL AND NOT g.verified_for_customer_flow AND g.actor_registry_status='under_review'
     AND g.owner_code=legal AND translate(g.org_number,' -','')=org AND translate(g.organization_number,' -','')=org) IS NOT TRUE THEN
   RAISE EXCEPTION 'ediel_registry_grid_owner_manual_review';
  END IF;
 END IF;

 IF EXISTS (SELECT FROM public.actor_registry_conflicts x
      WHERE x.company_id IS NULL AND (x.actor_id=a.id OR x.grid_owner_id=g.id)
       AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
   OR EXISTS (SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=a.id OR x.grid_owner_id=g.id)
      AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
   OR EXISTS (SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=a.id AND x.severity='blocking' AND x.status IN ('open','acknowledged')) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_manual_review';
 END IF;

 -- Använd bara de aktuella produktionsvägar som originalet själv deklarerar.
 -- Gas, test och inaktuella eller manuellt stängda vägar verifieras aldrig här.
 FOR r IN SELECT * FROM public.platform_actor_routes t
   WHERE t.actor_id=a.id AND t.environment='production' AND t.registry_market='EL' AND t.message_family IN ('PRODAT','UTILTS')
     AND NOT gridex_registry_import.retired_el_route_v1(t)
   ORDER BY t.id FOR UPDATE LOOP
  q:=gridex_registry_import.batch_require_el_route_v1(r.id,p_scope);
  IF r.message_family=ANY(declared) THEN RAISE EXCEPTION 'ediel_registry_grid_owner_route_conflict'; END IF;
  declared:=array_append(declared,r.message_family);
  IF r.status IN ('blocked','inactive') THEN CONTINUE; END IF;
  IF r.message_family='PRODAT' THEN prodat_email:=r.communication_address; prodat_sub:=r.subaddress; END IF;
  IF (q->>'sourceSha256'=actor_source->>'sourceSha256' AND q->>'sourceRecordSha256'=actor_source->>'sourceRecordSha256'
     AND r.party_id=legal AND r.interchange_party_id=legal AND lower(r.communication_type)='smtp'
     AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
     AND ((r.status='active' AND r.is_verified) OR (r.status='needs_review' AND NOT r.is_verified AND r.source='xml_import'))
     AND (NOT r.auto_send_allowed OR (r.is_verified AND a.match_status='verified'))
     AND NOT r.metadata @> '{"sourceTargetConflict":true}'
     AND (r.message_family<>'UTILTS' OR (nullif(btrim(r.subaddress),'') IS NULL AND
       gridex_registry_import.grid_owner_utilts_tls_v1(r.metadata) AND
       (r.application_reference IS NULL OR gridex_registry_import.utilts_request_application_v1(r.application_reference))))) IS NOT TRUE
    THEN RAISE EXCEPTION 'ediel_registry_grid_owner_route_conflict';
  END IF;
  IF r.auto_send_allowed THEN retained:=array_append(retained,r.id); END IF;
  routes:=array_append(routes,r.id); families:=array_append(families,r.message_family);
 END LOOP;
 -- communication_email hör till PRODAT. En familj som inte verifieras
 -- här får varken ge behörighet eller skriva över den andras kontakt.
 IF cardinality(routes)=0 OR cardinality(declared)<>(SELECT count(*) FROM jsonb_array_elements(rec->'routes') d
    WHERE d->>'environment'='production' AND d->>'messageFamily' IN ('PRODAT','UTILTS'))
   OR ('PRODAT'=ANY(families) AND (
       (nullif(btrim(g.communication_email),'') IS NOT NULL AND lower(g.communication_email) IS DISTINCT FROM lower(prodat_email))
       OR (nullif(btrim(g.default_prodat_subaddress),'') IS NOT NULL AND g.default_prodat_subaddress IS DISTINCT FROM prodat_sub)))
   OR ('UTILTS'=ANY(families) AND nullif(btrim(g.default_utilts_subaddress),'') IS NOT NULL) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_contact_conflict';
 END IF;

 -- Den ordinarie verifieringen arbetar per väg. Alla ändringar återställs om
 -- exempelvis certifikat, adress eller klartecken för någon familj saknas.
 -- En redan godkänd väg ska inte få sitt tidigare sändtillstånd återkallat.
 PERFORM gridex_registry_import.batch_ediel_verify_registry_el_actor_v1(p_actor_user_id,a.id,id,p_scope)
  FROM unnest(routes) id WHERE NOT id=ANY(retained);
 -- O6.3 kontrollerar den just verifierade vägens unikhet, identiteter och
 -- adress. Bekräfta enbart dessa id. Kör ingen global omräkning här.
 UPDATE public.platform_actor_routes t SET metadata=t.metadata||jsonb_build_object(
   'subaddress_status','not_required_confirmed','subaddress_confirmation_source','unique_active_verified_production_route_without_subaddress',
   'subaddress_confirmation_policy','blank_allowed_only_for_unique_active_route','subaddress_confirmed_by','system',
   'subaddress_confirmed_at',now(),'subaddress_confirmation_batch','O6.3','subaddress_confirmation_trigger','manual_actor_check',
   'blank_subaddress_requires_review',false),updated_at=now()
 -- Only actor_id partitions the original active_routes relation here.
 -- Keep every family, approval state, address and route for this actor in the view's own grouping.
 FROM (
 WITH actor_ediel_ids AS (
         SELECT platform_actor_identifiers.actor_id,
            array_agg(DISTINCT platform_actor_identifiers.identifier_value ORDER BY platform_actor_identifiers.identifier_value) FILTER (WHERE ((lower(platform_actor_identifiers.identifier_type) = ANY (ARRAY['edielid'::text, 'ediel_id'::text, 'ediel'::text])) AND (NULLIF(btrim(platform_actor_identifiers.identifier_value), ''::text) IS NOT NULL))) AS ediel_ids,
            array_agg(DISTINCT platform_actor_identifiers.identifier_value ORDER BY platform_actor_identifiers.identifier_value) FILTER (WHERE ((lower(platform_actor_identifiers.identifier_type) = ANY (ARRAY['edielid'::text, 'ediel_id'::text, 'ediel'::text])) AND (COALESCE(platform_actor_identifiers.is_verified, false) = true) AND (NULLIF(btrim(platform_actor_identifiers.identifier_value), ''::text) IS NOT NULL))) AS verified_ediel_ids
           FROM public.platform_actor_identifiers
          GROUP BY platform_actor_identifiers.actor_id
        ), actor_roles AS (
         SELECT platform_actor_roles.actor_id,
            array_agg(DISTINCT lower(platform_actor_roles.actor_role) ORDER BY (lower(platform_actor_roles.actor_role))) FILTER (WHERE (NULLIF(btrim(platform_actor_roles.actor_role), ''::text) IS NOT NULL)) AS actor_roles,
            bool_or((lower(platform_actor_roles.actor_role) = ANY (ARRAY['grid_owner'::text, 'network_owner'::text, 'netowner'::text, 'dso'::text, 'distribution_system_operator'::text, 'nätägare'::text, 'elnatsforetag'::text, 'elnätsföretag'::text]))) AS has_grid_owner_role
           FROM public.platform_actor_roles
          WHERE (COALESCE(platform_actor_roles.is_active, true) = true)
          GROUP BY platform_actor_roles.actor_id
        ), active_routes AS (
         SELECT view_part_r.id,
            view_part_r.actor_id,
            view_part_r.message_family,
            view_part_r.application_reference,
            view_part_r.environment,
            view_part_r.subaddress,
            view_part_r.communication_type,
            view_part_r.communication_address,
            view_part_r.edi_charset,
            view_part_r.edi_syntax,
            view_part_r.party_id,
            view_part_r.party_id_qualifier,
            view_part_r.party_id_responsible,
            view_part_r.interchange_party_id,
            view_part_r.interchange_id_qualifier,
            view_part_r.requires_poa,
            view_part_r.is_verified,
            view_part_r.auto_send_allowed,
            view_part_r.status,
            view_part_r.valid_from,
            view_part_r.valid_to,
            view_part_r.source,
            view_part_r.metadata,
            view_part_r.created_at,
            view_part_r.updated_at,
            upper(COALESCE(view_part_r.message_family, ''::text)) AS family,
            lower(COALESCE(view_part_r.environment, ''::text)) AS env,
            NULLIF(btrim(COALESCE(view_part_r.subaddress, ''::text)), ''::text) AS clean_subaddress,
            NULLIF(btrim(COALESCE(view_part_r.communication_address, ''::text)), ''::text) AS clean_communication_address,
            NULLIF(btrim(COALESCE(view_part_r.party_id, ''::text)), ''::text) AS clean_party_id,
            NULLIF(btrim(COALESCE(view_part_r.interchange_party_id, ''::text)), ''::text) AS clean_interchange_party_id
           FROM public.platform_actor_routes view_part_r
          WHERE view_part_r.actor_id = batch_ediel_verify_registry_grid_owner_v1.p_actor_id AND ((upper(COALESCE(view_part_r.message_family, ''::text)) = ANY (ARRAY['PRODAT'::text, 'UTILTS'::text])) AND (lower(COALESCE(view_part_r.environment, ''::text)) = 'production'::text) AND (lower(COALESCE(view_part_r.status, ''::text)) = 'active'::text))
        ), grouped AS (
         SELECT active_routes.actor_id,
            active_routes.family,
            active_routes.env,
            (count(*))::integer AS active_route_count,
            (count(*) FILTER (WHERE (active_routes.clean_subaddress IS NULL)))::integer AS blank_subaddress_count,
            (count(*) FILTER (WHERE (active_routes.clean_subaddress IS NOT NULL)))::integer AS explicit_subaddress_count,
            (count(DISTINCT active_routes.clean_communication_address) FILTER (WHERE (active_routes.clean_communication_address IS NOT NULL)))::integer AS distinct_communication_address_count,
            array_agg(active_routes.id ORDER BY active_routes.created_at, active_routes.id) AS route_ids,
            array_agg(DISTINCT active_routes.clean_communication_address) FILTER (WHERE (active_routes.clean_communication_address IS NOT NULL)) AS communication_addresses,
            array_agg(DISTINCT active_routes.clean_party_id) FILTER (WHERE (active_routes.clean_party_id IS NOT NULL)) AS party_ids,
            array_agg(DISTINCT active_routes.clean_interchange_party_id) FILTER (WHERE (active_routes.clean_interchange_party_id IS NOT NULL)) AS interchange_party_ids,
            bool_and(COALESCE(active_routes.is_verified, false)) AS all_active_routes_verified
           FROM active_routes
          GROUP BY active_routes.actor_id, active_routes.family, active_routes.env
        ), route_rows AS (
         SELECT view_part_r.id AS route_id,
            view_part_r.actor_id,
            view_part_r.family AS message_family,
            view_part_r.env AS environment,
            view_part_r.clean_subaddress,
            view_part_r.clean_communication_address,
            view_part_r.clean_party_id,
            view_part_r.clean_interchange_party_id,
            view_part_r.metadata,
            view_part_g.active_route_count,
            view_part_g.blank_subaddress_count,
            view_part_g.explicit_subaddress_count,
            view_part_g.distinct_communication_address_count,
            view_part_g.route_ids,
            view_part_g.communication_addresses,
            view_part_g.party_ids,
            view_part_g.interchange_party_ids,
            view_part_g.all_active_routes_verified
           FROM (active_routes view_part_r
             JOIN grouped view_part_g ON (((view_part_g.actor_id = view_part_r.actor_id) AND (view_part_g.family = view_part_r.family) AND (view_part_g.env = view_part_r.env))))
        )
 SELECT view_part_a.name AS actor_name,
    rr.actor_id,
    rr.route_id,
    COALESCE(rr.clean_party_id, ai.verified_ediel_ids[1], ai.ediel_ids[1]) AS ediel_id,
    ai.ediel_ids,
    ai.verified_ediel_ids,
    COALESCE(ar.actor_roles, '{}'::text[]) AS actor_roles,
    COALESCE(ar.has_grid_owner_role, false) AS has_grid_owner_role,
    rr.message_family,
    rr.environment,
    rr.active_route_count,
    rr.blank_subaddress_count,
    rr.explicit_subaddress_count,
    rr.distinct_communication_address_count,
    rr.communication_addresses,
    rr.party_ids,
    rr.interchange_party_ids,
    COALESCE((rr.metadata ->> 'subaddress_status'::text), 'missing'::text) AS current_subaddress_status,
        CASE
            WHEN (COALESCE(ar.has_grid_owner_role, false) IS NOT TRUE) THEN false
            WHEN (rr.active_route_count <> 1) THEN false
            WHEN (rr.blank_subaddress_count <> 1) THEN false
            WHEN (rr.explicit_subaddress_count <> 0) THEN false
            WHEN (rr.clean_subaddress IS NOT NULL) THEN false
            WHEN (rr.clean_communication_address IS NULL) THEN false
            WHEN (rr.all_active_routes_verified IS NOT TRUE) THEN false
            WHEN (rr.clean_party_id IS NULL) THEN false
            WHEN (rr.clean_interchange_party_id IS NULL) THEN false
            WHEN (rr.clean_party_id <> rr.clean_interchange_party_id) THEN false
            WHEN ((COALESCE(array_length(ai.verified_ediel_ids, 1), 0) > 0) AND (NOT (rr.clean_party_id = ANY (ai.verified_ediel_ids)))) THEN false
            WHEN (COALESCE((rr.metadata ->> 'subaddress_status'::text), ''::text) = ANY (ARRAY['verified'::text, 'not_required_confirmed'::text])) THEN true
            ELSE true
        END AS can_auto_confirm,
    array_remove(ARRAY[
        CASE
            WHEN (COALESCE(ar.has_grid_owner_role, false) IS NOT TRUE) THEN 'actor_not_grid_owner'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.active_route_count <> 1) THEN 'not_unique_active_route'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.blank_subaddress_count <> 1) THEN 'blank_route_count_not_one'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.explicit_subaddress_count <> 0) THEN 'explicit_subaddress_exists'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_subaddress IS NOT NULL) THEN 'subaddress_already_explicit'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_communication_address IS NULL) THEN 'missing_communication_address'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.all_active_routes_verified IS NOT TRUE) THEN 'route_not_verified'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_party_id IS NULL) THEN 'missing_party_id'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_interchange_party_id IS NULL) THEN 'missing_interchange_party_id'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((rr.clean_party_id IS NOT NULL) AND (rr.clean_interchange_party_id IS NOT NULL) AND (rr.clean_party_id <> rr.clean_interchange_party_id)) THEN 'party_id_interchange_mismatch'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((COALESCE(array_length(ai.verified_ediel_ids, 1), 0) > 0) AND (rr.clean_party_id IS NOT NULL) AND (NOT (rr.clean_party_id = ANY (ai.verified_ediel_ids)))) THEN 'party_id_not_verified_ediel_id'::text
            ELSE NULL::text
        END], NULL::text) AS skip_reasons
   FROM (((route_rows rr
     JOIN public.platform_market_actors view_part_a ON ((view_part_a.id = rr.actor_id)))
     LEFT JOIN actor_ediel_ids ai ON ((ai.actor_id = rr.actor_id)))
     LEFT JOIN actor_roles ar ON ((ar.actor_id = rr.actor_id)))
 ) c
 WHERE c.actor_id=a.id AND c.route_id=t.id AND c.can_auto_confirm AND t.id=ANY(routes)
   AND t.metadata->>'subaddress_status' IS DISTINCT FROM 'not_required_confirmed';
 IF EXISTS (SELECT FROM public.platform_actor_routes t WHERE t.id=ANY(routes) AND nullif(btrim(t.subaddress),'') IS NULL
      AND t.metadata->>'subaddress_status' IS DISTINCT FROM 'not_required_confirmed') THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_route_conflict';
 END IF;
 SELECT * INTO ready FROM public.actor_readiness_status WHERE platform_market_actor_id=a.id;
 IF (ready.ediel_id=legal AND translate(ready.org_number,' -','')=org AND ready.is_electricity_grid_owner_scope
    AND (NOT 'PRODAT'=ANY(families) OR gridex_registry_import.batch_plan_verified_grid_owner_family_v1(ready,NULL,'PRODAT'))
    AND (NOT 'UTILTS'=ANY(families) OR gridex_registry_import.batch_plan_verified_grid_owner_family_v1(ready,NULL,'UTILTS'))) IS NOT TRUE
   OR ('PRODAT'=ANY(families) AND NOT EXISTS (SELECT FROM public.platform_actor_certificates c
     WHERE c.actor_id=a.id AND (c.ediel_id=legal OR c.ediel_id IS NULL) AND c.environment='production'
      AND c.purpose='encryption' AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
      AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
      AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND c.valid_to>clock_timestamp())) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_not_ready';
 END IF;

 -- Ändra aldrig en bolagsrad, manuell kontakt eller rätt att sända. Enbart
 -- UTILTS ger ingen ny rätt att välja nätägaren för leverantörsbyte.
 IF g.id IS NULL THEN
  INSERT INTO public.grid_owners(company_id,environment,platform_market_actor_id,name,owner_code,ediel_id,org_number,organization_number,
    country,communication_email,default_prodat_subaddress,source,actor_registry_status,verified_for_customer_flow,created_by,updated_by,verification_metadata)
  VALUES (NULL,'production',a.id,a.name,legal,legal,a.org_number,a.org_number,a.country_code,prodat_email,prodat_sub,
    'ediel_registry_import','verified','PRODAT'=ANY(families),p_actor_user_id,p_actor_user_id,jsonb_build_object('verified_registry_routes',routes))
  RETURNING id INTO g.id;
 ELSE
  UPDATE public.grid_owners SET platform_market_actor_id=a.id,actor_registry_status='verified',
    verification_metadata=g.verification_metadata||jsonb_build_object('verified_registry_routes',routes),
    manual_review_required=false,manual_review_reason=NULL,updated_by=p_actor_user_id,updated_at=clock_timestamp()
   WHERE id=g.id AND company_id IS NULL AND environment='production' AND ediel_id=legal;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;
 END IF;
 -- Preserve the original materialization if latest certificate ordering could be ambiguous.
 IF ready.platform_market_actor_id IS DISTINCT FROM a.id OR a.id IS DISTINCT FROM p_actor_id OR EXISTS(
   SELECT FROM public.platform_actor_certificates rc WHERE rc.actor_id=p_actor_id
    AND rc.environment='production' AND rc.purpose='encryption'
    GROUP BY rc.valid_to HAVING count(*)>1
 ) THEN
 IF gridex_registry_import.refresh_grid_owners_v1(a.id)<>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;
 ELSE
 WITH scoped AS (
  SELECT fresh_g.id, ready.electricity_scope_status, ready.primary_role_group, ready.manual_review_required, ready.manual_review_reason,
   CASE WHEN conflicts.blocked THEN array_append(array_remove(ready.blocking_reasons,'open_blocking_conflicts'),'open_blocking_conflicts')
        ELSE array_remove(ready.blocking_reasons,'open_blocking_conflicts') END AS blocking_reasons,
   gridex_registry_import.batch_plan_verified_grid_owner_family_v1(ready,NULL,'PRODAT') AS can_switch,
   gridex_registry_import.batch_plan_verified_grid_owner_family_v1(ready,NULL,'UTILTS') AS can_meter,
   (fresh_g.manual_review_required OR fresh_g.manual_review_reason IS NOT NULL) AND NOT coalesce(
     fresh_g.manual_review_required AND fresh_g.manual_review_reason='missing_prodat_route'
     AND fresh_g.verification_metadata ? 'o6_4_role_aware_readiness_at'
     AND fresh_g.verification_metadata @> '{"manual_review_required":true,"manual_review_reason":"missing_prodat_route"}',false) AS manual_hold,
   (fresh_g.is_active AND fresh_g.lifecycle_status='active' AND NOT fresh_g.excluded_from_electricity_scope
    AND fresh_g.actor_registry_status NOT IN ('blocked','excluded_from_electricity_scope')
    AND ready.is_electricity_grid_owner_scope AND ready.ediel_id=fresh_g.ediel_id AND fresh_a.status='active' AND NOT fresh_a.not_seen_in_latest_import
    AND NOT fresh_g.not_seen_in_latest_import AND fresh_a.match_status='verified'
    AND fresh_a.country_code='SE' AND fresh_g.country=fresh_a.country_code
    AND translate(ready.org_number,' -','') IS NOT DISTINCT FROM translate(fresh_a.org_number,' -','')
    AND (fresh_a.org_number IS NULL OR translate(fresh_a.org_number,' -','') ~ '^[0-9]{10}$')
    -- Dubblettvyn räknar även lokala rader. Pröva gruppens storlek
    -- separat från dagens globala träffar på aktör eller Ediel-id.
    AND gridex_registry_import.batch_plan_verified_grid_owner_group_v1(fresh_g)
    AND NOT EXISTS (SELECT FROM public.grid_owners x
      WHERE x.company_id IS NULL AND x.environment='production' AND x.id<>fresh_g.id
       AND (x.platform_market_actor_id=fresh_a.id OR lower(btrim(x.ediel_id))=lower(btrim(fresh_g.ediel_id))))
    AND (SELECT count(*) FROM public.platform_actor_identifiers k
      WHERE k.actor_id=fresh_a.id AND lower(k.identifier_type) IN ('edielid','ediel_id'))=1
    AND EXISTS (SELECT FROM public.platform_actor_identifiers k
      WHERE k.actor_id=fresh_a.id AND k.identifier_type='EdielId' AND k.identifier_value=fresh_g.ediel_id AND k.is_verified
       AND (k.valid_from IS NULL OR k.valid_from<=current_date) AND (k.valid_to IS NULL OR k.valid_to>=current_date))

    AND NOT conflicts.blocked
    AND NOT EXISTS (SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=fresh_a.id OR x.grid_owner_id=fresh_g.id)
      AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS (SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=fresh_a.id AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS (SELECT FROM unnest(ARRAY[fresh_g.org_number,fresh_g.organization_number]) v
     WHERE nullif(btrim(v),'') IS NOT NULL AND translate(v,' -','') IS DISTINCT FROM translate(fresh_a.org_number,' -',''))) AS eligible,
   paths.prodat,paths.utilts,
    EXISTS (SELECT FROM public.platform_actor_certificates c
      WHERE c.actor_id=fresh_a.id AND (c.ediel_id=fresh_g.ediel_id OR c.ediel_id IS NULL) AND c.environment='production'
       AND c.purpose='encryption' AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
       AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
       AND (c.valid_from IS NULL OR c.valid_from<=now()) AND c.valid_to>now()) AS prodat_certificate
  FROM public.grid_owners fresh_g
  JOIN public.platform_market_actors fresh_a ON fresh_a.id=fresh_g.platform_market_actor_id
  CROSS JOIN LATERAL (
   SELECT EXISTS (SELECT FROM public.actor_registry_conflicts x
      WHERE x.company_id IS NULL AND (x.actor_id=fresh_a.id OR x.grid_owner_id=fresh_g.id)
       AND x.severity='blocking' AND x.status IN ('open','acknowledged')) AS blocked
  ) conflicts
  CROSS JOIN LATERAL (
   SELECT count(*) FILTER(WHERE t.message_family='PRODAT'
           AND (nullif(btrim(fresh_g.communication_email),'') IS NULL OR lower(fresh_g.communication_email)=lower(t.communication_address))
           AND (nullif(btrim(fresh_g.default_prodat_subaddress),'') IS NULL OR fresh_g.default_prodat_subaddress=t.subaddress))=1 AS prodat,
          count(*) FILTER(WHERE t.message_family='UTILTS' AND nullif(btrim(t.subaddress),'') IS NULL
           AND gridex_registry_import.grid_owner_utilts_tls_v1(t.metadata)
           AND nullif(btrim(fresh_g.default_utilts_subaddress),'') IS NULL)=1 AS utilts
   FROM public.platform_actor_routes t
   WHERE t.actor_id=p_actor_id AND t.actor_id=fresh_a.id AND t.status='active' AND t.is_verified AND t.environment='production'
    AND t.party_id=fresh_g.ediel_id AND t.interchange_party_id=fresh_g.ediel_id
    AND (t.valid_from IS NULL OR t.valid_from<=current_date) AND (t.valid_to IS NULL OR t.valid_to>=current_date)
    AND (nullif(btrim(t.subaddress),'') IS NOT NULL OR t.metadata->>'subaddress_status'='not_required_confirmed')
    AND (t.metadata->>'market' IS NULL OR t.metadata->>'market'='EL')
    AND coalesce(t.metadata->>'sourceTargetConflict','false')='false'
    AND coalesce(t.metadata->>'representation_requires_mandate','false')='false'
    AND coalesce(t.metadata->>'blank_subaddress_requires_review','false')='false'
    AND (NOT fresh_g.verification_metadata ? 'verified_registry_routes' OR
      (jsonb_typeof(fresh_g.verification_metadata->'verified_registry_routes')='array'
       AND fresh_g.verification_metadata->'verified_registry_routes' ? t.id::text))
    AND ((t.registry_market IS NULL AND NOT fresh_g.verification_metadata ? 'verified_registry_routes')
      OR (t.registry_market='EL' AND EXISTS (
       SELECT FROM gridex_registry_import.route_market_current c
        JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
        JOIN gridex_registry_import.market_current m USING(actor_id,market,source_sha256)
        JOIN gridex_registry_import.market_records b ON b.actor_id=m.actor_id AND b.market=m.market
          AND b.source_sha256=m.source_sha256 AND b.record_sha256=z.record_sha256
       WHERE c.route_id=t.id AND z.actor_id=fresh_a.id AND z.market='EL' AND z.wire_tuple=gridex_registry_import.batch_plan_route_tuple_v1(t)
        AND b.record->>'countryCode'=fresh_a.country_code AND b.record->>'edielId'=t.party_id AND b.record->'roles' ? 'grid_owner'
        AND translate(b.record->>'orgNumber',' -','') IS NOT DISTINCT FROM translate(fresh_a.org_number,' -',''))))
  ) paths
  WHERE fresh_g.company_id IS NULL AND fresh_g.environment='production'
    AND fresh_g.platform_market_actor_id=p_actor_id AND fresh_a.id=p_actor_id
    AND fresh_g.platform_market_actor_id=ready.platform_market_actor_id
  ORDER BY fresh_g.id FOR UPDATE OF fresh_g
 ), checked AS (
  SELECT s.*,coalesce(eligible AND NOT manual_hold AND prodat AND can_switch AND prodat_certificate,false) AS switch_ok,
   coalesce(eligible AND NOT manual_hold AND utilts AND can_meter,false) AS meter_ok
  FROM scoped s
 )
 UPDATE public.grid_owners fresh_g SET
  verified_for_customer_flow=fresh_r.switch_ok, supplier_switch_ready=fresh_r.switch_ok, prodat_ready_for_customer_flow=fresh_r.switch_ok,
  utilts_ready_for_metering_flow=fresh_r.meter_ok,
  excluded_from_electricity_scope=fresh_g.excluded_from_electricity_scope OR fresh_r.electricity_scope_status='excluded_from_electricity_scope',
  electricity_scope_status=fresh_r.electricity_scope_status,
  manual_review_required=CASE WHEN fresh_r.manual_hold THEN fresh_g.manual_review_required ELSE fresh_r.manual_review_required AND NOT fresh_r.meter_ok END,
  manual_review_reason=CASE WHEN fresh_r.manual_hold THEN fresh_g.manual_review_reason WHEN NOT fresh_r.meter_ok THEN fresh_r.manual_review_reason END,
  actor_registry_status=CASE
    WHEN fresh_g.actor_registry_status IN ('blocked','excluded_from_electricity_scope') THEN fresh_g.actor_registry_status
    WHEN fresh_r.switch_ok OR fresh_r.meter_ok THEN 'verified'
    WHEN fresh_r.electricity_scope_status='excluded_from_electricity_scope' THEN 'excluded_from_electricity_scope'
    ELSE 'under_review' END,
  verification_status=CASE
    WHEN fresh_g.excluded_from_electricity_scope OR fresh_r.electricity_scope_status='excluded_from_electricity_scope' THEN 'excluded_from_electricity_scope'
    WHEN fresh_r.switch_ok THEN 'verified'
    WHEN 'open_blocking_conflicts'=ANY(fresh_r.blocking_reasons) THEN 'unresolved_duplicate'
    WHEN 'missing_prodat_route'=ANY(fresh_r.blocking_reasons) THEN 'needs_route'
    WHEN 'missing_or_invalid_certificate'=ANY(fresh_r.blocking_reasons) THEN 'needs_certificate'
    WHEN 'unsafe_or_missing_subaddress'=ANY(fresh_r.blocking_reasons) THEN 'needs_subaddress'
    WHEN 'missing_contact_path'=ANY(fresh_r.blocking_reasons) THEN 'needs_contact'
    WHEN 'missing_ediel_id'=ANY(fresh_r.blocking_reasons) THEN 'needs_ediel_id'
    ELSE 'unknown' END,
  verification_reasons=coalesce(fresh_r.blocking_reasons,'{}'), verification_checked_at=now(),
  verified_at=CASE WHEN fresh_r.switch_ok THEN coalesce(fresh_g.verified_at,now()) ELSE fresh_g.verified_at END,
  verification_metadata=CASE WHEN fresh_r.manual_hold THEN fresh_g.verification_metadata ELSE fresh_g.verification_metadata || jsonb_build_object(
    'o6_4_role_aware_readiness_at',now(),'electricity_scope_status',fresh_r.electricity_scope_status,'primary_role_group',fresh_r.primary_role_group,
    'manual_review_required',fresh_r.manual_review_required AND NOT fresh_r.meter_ok,
    'manual_review_reason',CASE WHEN NOT fresh_r.meter_ok THEN fresh_r.manual_review_reason END) END,
  updated_at=now()
 FROM checked fresh_r WHERE fresh_r.id=fresh_g.id AND fresh_g.platform_market_actor_id=p_actor_id AND fresh_g.company_id IS NULL AND fresh_g.environment='production';
 GET DIAGNOSTICS ready_refresh_count=ROW_COUNT;
 IF ready_refresh_count<>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;
 END IF;
 IF NOT EXISTS (SELECT FROM public.grid_owners x WHERE x.id=g.id AND NOT x.manual_review_required
    AND (NOT 'PRODAT'=ANY(families) OR x.supplier_switch_ready) AND (NOT 'UTILTS'=ANY(families) OR x.utilts_ready_for_metering_flow)) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_not_ready';
 END IF;
 RETURN jsonb_build_object('actorId',a.id,'gridOwnerId',g.id,'routeIds',routes,'market','EL','autoSendAllowed',false,'retainedRouteIds',retained);
END $_$;

REVOKE ALL ON FUNCTION gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1(p_actor_user_id uuid, p_ui_run_id uuid, p_apply boolean, p_preview_digest text) RETURNS jsonb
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

 IF EXISTS (SELECT FROM (VALUES
   ('gridex_ediel_readiness.verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text)'::regprocedure,'s','boolean'::regtype,'9788d8218b50b525eadc8fc15095b9679ac6eb737e779588a0082df0fd24a649'),
   ('gridex_registry_import.batch_plan_verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text)'::regprocedure,'s','boolean'::regtype,'7f21c566e74a96c543665cc8aade38943a11697fd22a4b9a3b37a48857459d9e'),
   ('gridex_registry_import.verified_grid_owner_group_v1(public.grid_owners)'::regprocedure,'s','boolean'::regtype,'acd8463c66606e0c3259960f366e8fd78d89557fe41520433bbc0614a0178724'),
   ('gridex_registry_import.batch_plan_verified_grid_owner_group_v1(public.grid_owners)'::regprocedure,'s','boolean'::regtype,'d3b9fe0ab8e60e2d16e299eba82f963518ea0032f22e4211916f334ba5079ffb'),
   ('gridex_registry_import.route_tuple_v1(public.platform_actor_routes)'::regprocedure,'i','jsonb'::regtype,'d555603e2d3ed64c8ca55b6cdb40e064da7e36eb039469a5139467d773bd7893'),
   ('gridex_registry_import.batch_plan_route_tuple_v1(public.platform_actor_routes)'::regprocedure,'i','jsonb'::regtype,'f78cd983411c299c57345c425e5734aa716d68df9c9e7595b6c9732916645e21')
 ) expected(proc,volatility,ret,digest) LEFT JOIN pg_catalog.pg_proc plan_fn ON plan_fn.oid=expected.proc
 WHERE (plan_fn.provolatile::text=expected.volatility AND plan_fn.prorettype=expected.ret
    AND NOT plan_fn.proisstrict AND NOT plan_fn.prosecdef AND NOT plan_fn.proretset
    AND plan_fn.proconfig=ARRAY['search_path=pg_catalog']::text[]
    AND pg_catalog.has_function_privilege(plan_fn.oid,'execute')
    AND encode(sha256(convert_to(plan_fn.prosrc,'UTF8')),'hex')=expected.digest) IS NOT TRUE)
 THEN RAISE EXCEPTION 'batch_plan_source_required'; END IF;
 -- Keep the original SELECT authorizations and relation locks. No source rows are evaluated here.
 PERFORM origin.actor_id,origin.route_id,origin.can_auto_confirm FROM public.gridex_o6_3_safe_blank_subaddress_candidates_v AS origin WHERE false;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_class vw
   WHERE vw.oid='public.gridex_o6_3_safe_blank_subaddress_candidates_v'::regclass AND vw.relkind='v'
    AND vw.reloptions=ARRAY['security_invoker=true']::text[]
    AND pg_catalog.has_column_privilege(vw.oid,'actor_id','SELECT')
    AND pg_catalog.has_column_privilege(vw.oid,'route_id','SELECT')
    AND pg_catalog.has_column_privilege(vw.oid,'can_auto_confirm','SELECT')
    AND encode(sha256(convert_to(pg_catalog.pg_get_viewdef(vw.oid),'UTF8')),'hex')='3d20f5cfe8a48b1c3eea8379c73e0f1ea69e9e861936e1165886744b2f63c35d'
    AND (SELECT count(DISTINCT dep.refobjid)=4 AND bool_and(dep.refobjid IN (
              'public.platform_actor_identifiers'::regclass,
              'public.platform_actor_roles'::regclass,
              'public.platform_actor_routes'::regclass,
              'public.platform_market_actors'::regclass))
         FROM pg_catalog.pg_rewrite rw JOIN pg_catalog.pg_depend dep
           ON dep.classid='pg_catalog.pg_rewrite'::regclass AND dep.objid=rw.oid
         WHERE rw.ev_class=vw.oid AND rw.rulename='_RETURN' AND dep.refclassid='pg_catalog.pg_class'::regclass
           AND dep.refobjid<>vw.oid))
 THEN RAISE EXCEPTION 'registry_subaddress_view_source_changed'; END IF;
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
             WHERE x.id=CASE WHEN h.metadata->>'importRunId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    THEN (h.metadata->>'importRunId')::uuid END
             AND x.id::text=h.metadata->>'importRunId' AND x.id<>p_ui_run_id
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

DO $guard$
DECLARE x regprocedure:='gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)'::regprocedure;
BEGIN

 IF NOT EXISTS (SELECT FROM pg_proc p JOIN pg_language l ON p.prolang=l.oid WHERE p.oid=x
  AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='d3716ed8aa152828601bdef9036a69caaf6ee06b2b0d100cee7070a37567334a'
  AND p.provolatile='s' AND l.lanname='sql' AND NOT p.prosecdef)
  OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=x AND a.grantee<>p.proowner)
  THEN RAISE EXCEPTION 'private_frozen_retired_required'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION gridex_registry_import.retired_el_route_v1(r public.platform_actor_routes) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF (r.registry_market='EL' AND r.environment='production'
     AND NOT r.auto_send_allowed AND NOT r.is_verified AND r.status='needs_review') IS NOT TRUE THEN
  RETURN false;
 END IF;
 RETURN EXISTS(
   SELECT FROM gridex_registry_import.previous_electricity_stops s
   JOIN gridex_registry_import.route_market_current c ON c.route_id=s.route_id AND c.source_sha256=s.previous_sha256
   JOIN gridex_registry_import.route_market_sources z ON z.route_id=c.route_id AND z.source_sha256=c.source_sha256
     AND z.actor_id=s.actor_id AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r)
   JOIN gridex_registry_import.market_current m ON m.actor_id=s.actor_id AND m.market='EL' AND m.source_sha256<>s.previous_sha256
   JOIN gridex_registry_import.batches b ON b.source_sha256=m.source_sha256 AND b.source_kind='companies_xml'
   WHERE s.route_id=r.id AND s.actor_id=r.actor_id AND r.registry_market='EL' AND r.environment='production'
     AND NOT r.auto_send_allowed AND NOT r.is_verified AND r.status='needs_review'
     AND s.old_wire=gridex_certificate_trust.ca_route_digest_v1(r.party_id,r)
     AND jsonb_typeof(b.result->'routeIds')='array' AND NOT (b.result->'routeIds' ? r.id::text)
 );
END
$$;

DO $guard$
DECLARE
 target constant regprocedure:='gridex_registry_import.commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)'::regprocedure;
 pre record; post record;
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17 OR current_setting('session_replication_role')<>'origin'
 THEN RAISE EXCEPTION 'registry_postgres17_origin_required'; END IF;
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
 validity_start timestamptz:=transaction_timestamp(); validity_end timestamptz;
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
       WHERE o.value->'before' IS DISTINCT FROM coalesce((SELECT before_owners->'owners')->o.key,'[]'::jsonb))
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
      WHERE e->'before' IS DISTINCT FROM coalesce((SELECT starting_state->'actors')->(e->>'id'),'null'::jsonb))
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
         OR ((SELECT changes->'owners')->r.party_id->'reason') IS DISTINCT FROM 'null'::jsonb
         OR ((SELECT changes->'owners')->r.party_id->'families' ? r.message_family) IS NOT TRUE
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
       WHERE (SELECT changes->'owners') ? i.identifier_value AND (c.ediel_id IS NULL OR c.ediel_id=i.identifier_value)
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
 IF (encode(sha256(convert_to(post.prosrc,'UTF8')),'hex')='cf2c543770b89983194fe33cd8bb44ac71a35a73031026fb6fc0534098f9f022'
     AND ROW(post.proowner,post.proacl,post.proconfig,post.provolatile,post.prosecdef,post.prolang)
       IS NOT DISTINCT FROM ROW(pre.proowner,pre.proacl,pre.proconfig,pre.provolatile,pre.prosecdef,pre.prolang))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_commit_patch_changed'; END IF;
END $guard$;

DO $maps$
DECLARE
 target constant regprocedure:='gridex_registry_import.electricity_effects_v1(jsonb,jsonb)'::regprocedure;
 pre pg_proc%ROWTYPE; post pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO STRICT pre FROM pg_proc WHERE oid=target;
 IF (encode(sha256(convert_to(pre.prosrc,'UTF8')),'hex')='8284df36d3e5246f0c778d95d6d078c8d75cbc060d9831498449cc2ad2f50640'
     AND pre.provolatile='i' AND NOT pre.prosecdef AND NOT pre.proisstrict AND NOT pre.proretset
     AND pre.prorettype='jsonb'::regtype AND pre.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
     AND pre.proconfig=ARRAY['search_path=pg_catalog']::text[]
     AND NOT has_function_privilege('anon',target,'execute')
     AND NOT has_function_privilege('authenticated',target,'execute')
     AND NOT has_function_privilege('service_role',target,'execute')
     AND NOT EXISTS(SELECT FROM aclexplode(coalesce(pre.proacl,acldefault('f',pre.proowner))) a
        WHERE a.grantee<>pre.proowner))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_effects_version_required electricity_effects_v1'; END IF;
 EXECUTE $replacement$
CREATE OR REPLACE FUNCTION gridex_registry_import.electricity_effects_v1(p_before jsonb, p_after jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE result jsonb;
BEGIN
 IF jsonb_typeof(p_before->'actors') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_after->'actors') IS DISTINCT FROM 'object'
    OR (p_before->>'protected' ~ '^[0-9a-f]{64}$') IS NOT TRUE
    OR p_before->'protected' IS DISTINCT FROM p_after->'protected'
 THEN RAISE EXCEPTION 'ediel_registry_attestation_changed'; END IF;
 IF EXISTS(SELECT FROM jsonb_object_keys(p_before->'actors') k WHERE NOT ((SELECT p_after->'actors') ? k))
 THEN RAISE EXCEPTION 'ediel_registry_actor_removed'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.key,'change',CASE WHEN o.key IS NULL THEN 'new' ELSE 'changed' END,
    'before',o.value,'after',n.value) ORDER BY n.key),'[]'::jsonb) INTO result
 FROM jsonb_each(p_after->'actors') n LEFT JOIN jsonb_each(p_before->'actors') o USING(key)
 WHERE n.value IS DISTINCT FROM o.value;
 RETURN result;
END $_$;
$replacement$;
 SELECT * INTO STRICT post FROM pg_proc WHERE oid=target;
 IF (encode(sha256(convert_to(post.prosrc,'UTF8')),'hex')='ed54ce16e36f1b23c265fe05f2e124ae9c6a382097bb5a2be05998bc5454bdce'
     AND (to_jsonb(post)-'prosrc') IS NOT DISTINCT FROM (to_jsonb(pre)-'prosrc'))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_effects_patch_changed electricity_effects_v1'; END IF;
END $maps$;

DO $maps$
DECLARE
 target constant regprocedure:='gridex_registry_import.owner_effects_v1(jsonb,jsonb,jsonb)'::regprocedure;
 pre pg_proc%ROWTYPE; post pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO STRICT pre FROM pg_proc WHERE oid=target;
 IF (encode(sha256(convert_to(pre.prosrc,'UTF8')),'hex')='d0891610508adc8c6b5eb123933e297a902cdb9aa9ed86b5eae1e7cc2d0fd49d'
     AND pre.provolatile='i' AND NOT pre.prosecdef AND NOT pre.proisstrict AND NOT pre.proretset
     AND pre.prorettype='jsonb'::regtype AND pre.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
     AND pre.proconfig=ARRAY['search_path=pg_catalog']::text[]
     AND NOT has_function_privilege('anon',target,'execute')
     AND NOT has_function_privilege('authenticated',target,'execute')
     AND NOT has_function_privilege('service_role',target,'execute')
     AND NOT EXISTS(SELECT FROM aclexplode(coalesce(pre.proacl,acldefault('f',pre.proowner))) a
        WHERE a.grantee<>pre.proowner))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_effects_version_required owner_effects_v1'; END IF;
 EXECUTE $replacement$
CREATE OR REPLACE FUNCTION gridex_registry_import.owner_effects_v1(p_before jsonb, p_after jsonb, p_items jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE result jsonb;
BEGIN
 IF (p_before->>'baseline' ~ '^[0-9a-f]{64}$' AND p_before->>'outside' ~ '^[0-9a-f]{64}$'
     AND p_before->'outside'=p_after->'outside'
     AND p_before->>'protected' ~ '^[0-9a-f]{64}$' AND p_before->'protected'=p_after->'protected'
     AND jsonb_typeof(p_before->'existing')='object' AND jsonb_typeof(p_after->'existing')='object'
     AND (p_after->'existing') @> (p_before->'existing')
     AND jsonb_typeof(p_before->'owners')='object' AND jsonb_typeof(p_after->'owners')='object'
     AND jsonb_typeof(p_before->'rowHashes')='object' AND jsonb_typeof(p_after->'rowHashes')='object'
     AND jsonb_typeof(p_items)='array') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_protected_owner_changed'; END IF;
 IF EXISTS(SELECT FROM jsonb_object_keys((p_before->'owners')||(p_after->'owners')) eid
    WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(p_items) i WHERE i->>'edielId'=eid))
 THEN RAISE EXCEPTION 'ediel_registry_owner_not_reviewed'; END IF;
 WITH outcomes AS (
   SELECT i,i->>'edielId' AS eid,coalesce((SELECT p_before->'owners')->(i->>'edielId'),'[]'::jsonb) AS old_rows,
     coalesce((SELECT p_after->'owners')->(i->>'edielId'),'[]'::jsonb) AS new_rows
   FROM jsonb_array_elements(p_items) i
 )
 SELECT jsonb_object_agg_unique(eid,jsonb_build_object('before',old_rows,'after',new_rows,
          'reason',i->'reason','families',i->'families','newOwner',i->'newOwner'))
 INTO result FROM outcomes;
 IF EXISTS(SELECT FROM jsonb_each(result) e WHERE (
    -- En spärrad nätägarrad ska vara byte för byte oförändrad. En
    -- omprövad väg kan samtidigt ha ändrats och redovisas då före/efter.
    (e.value->>'reason' IS NOT NULL
       AND ((SELECT p_before->'rowHashes')->e.key) IS NOT DISTINCT FROM ((SELECT p_after->'rowHashes')->e.key)
       AND jsonb_array_length(e.value->'before')=jsonb_array_length(e.value->'after'))
    OR (e.value->'reason'='null'::jsonb AND jsonb_array_length(e.value->'after')=1
        AND jsonb_array_length(e.value->'before')=CASE WHEN (e.value->>'newOwner')::boolean THEN 0 ELSE 1 END
        AND e.value#>>'{after,0,actor}'=e.key AND e.value#>>'{after,0,edielId}'=e.key
        AND jsonb_typeof(e.value#>'{after,0,routes}')='array'
        AND jsonb_array_length(e.value#>'{after,0,routes}')=jsonb_array_length(e.value->'families')
        AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(e.value#>'{after,0,routes}') x
                       WHERE (x ~ '^[0-9a-f]{64}$') IS NOT TRUE)))
   IS NOT TRUE)
 THEN RAISE EXCEPTION 'ediel_registry_owner_effect_changed'; END IF;
 RETURN jsonb_build_object('baseline',p_before->'baseline','owners',coalesce(result,'{}'::jsonb));
END $_$;
$replacement$;
 SELECT * INTO STRICT post FROM pg_proc WHERE oid=target;
 IF (encode(sha256(convert_to(post.prosrc,'UTF8')),'hex')='dc29bbbade6d609c0b5e8695db0fab8d2b9045b317f715d5a7f7e9b00df257e0'
     AND (to_jsonb(post)-'prosrc') IS NOT DISTINCT FROM (to_jsonb(pre)-'prosrc'))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_effects_patch_changed owner_effects_v1'; END IF;
END $maps$;

DO $only$
DECLARE f regprocedure:='gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text)'::regprocedure;
BEGIN

 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=f AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND provolatile='v' AND prolang=(select oid from pg_language where lanname='plpgsql') AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='9c2bd2c8a07f8d19589d2faaca8af42aad76f35cb261223fd124fef9b315456e')
   OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=f AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'require_binding_changed';END IF;
END $only$;
CREATE OR REPLACE FUNCTION gridex_registry_import.require_write_binding_v1(p_source bytea, p_plan jsonb, p_records jsonb, p_expected_sha256 text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
 a jsonb; t jsonb; eid text; fragment text; candidate_routes jsonb;
 r public.platform_actor_routes%ROWTYPE;
BEGIN
 IF p_source IS NULL OR octet_length(p_source) NOT BETWEEN 1 AND 16777216
   OR jsonb_typeof(p_records) IS DISTINCT FROM 'array'
   OR p_expected_sha256 IS NULL
   OR encode(sha256(convert_to(p_records::text,'UTF8')),'hex') IS DISTINCT FROM p_expected_sha256
 THEN RAISE EXCEPTION 'ediel_registry_record_binding_required'; END IF;
 PERFORM gridex_registry_import.validate_publication_plan_v1(p_plan);
 IF jsonb_array_length(p_records) NOT BETWEEN 1 AND 4096
   OR EXISTS(SELECT FROM jsonb_array_elements(p_records) a1 GROUP BY a1->>'edielId' HAVING count(*)>1)
   OR NOT EXISTS(SELECT FROM jsonb_array_elements(p_plan->'routes') t1
                 WHERE t1->>'family'='PRODAT' AND t1->>'status'='candidate')
 THEN RAISE EXCEPTION 'ediel_registry_record_scope_invalid'; END IF;

 -- Decode each route only once, without deduplication or type conversion.
 SELECT coalesce(jsonb_object_agg(k,bucket),'{}'::jsonb) INTO candidate_routes
 FROM (
   SELECT q->>'edielId' AS k,jsonb_agg(q) AS bucket
   FROM jsonb_array_elements(p_plan->'routes') q
   WHERE q->>'status'='candidate' AND q->>'edielId' IS NOT NULL
   GROUP BY q->>'edielId'
 ) per_party;
 -- Materialize toasted source bytes once before searching each fragment.
 p_source:=p_source || ''::bytea;
 FOR a IN SELECT value FROM jsonb_array_elements(p_records) LOOP
  eid:=a->>'edielId';
  fragment:=a#>>'{raw,sourceFragment}';
  IF (jsonb_typeof(a)='object'
      AND a-ARRAY['edielId','market','countryCode','name','legalName','orgNumber','eic','svkId',
                  'roles','routes','certificates','raw']='{}'::jsonb
      AND jsonb_typeof(a->'edielId')='string' AND eid ~ '^[0-9]{5}$'
      AND a->>'market'='EL' AND a->>'countryCode'='SE'
      AND jsonb_typeof(a->'name')='string' AND btrim(a->>'name')<>''
      AND jsonb_typeof(a->'roles')='array' AND a->'roles'<>'[]'::jsonb
      AND jsonb_typeof(a->'routes')='array' AND a->'certificates'='[]'::jsonb
      AND jsonb_typeof(a->'raw')='object'
      AND (a->'raw')-ARRAY['declaredOrgNumber','sourceFragment','sourceFragmentLength','originalMarket',
          'originalCountry','originalParentMarket','originalCompanyMarket','originalParentCountry',
          'originalCompanyCountry','originalPostalCountries','originalRoles','registryDiagnostics',
          'extractedWith','heldAmbiguousSecondaryIdentifiers','importRoleScope']='{}'::jsonb
      AND jsonb_typeof(a#>'{raw,sourceFragment}')='string' AND btrim(fragment)<>''
      AND position(convert_to(fragment,'UTF8') IN p_source)>0) IS NOT TRUE
  THEN RAISE EXCEPTION 'ediel_registry_record_invalid'; END IF;

  -- Rollavgränsningen är bevis för utelämnade roller, aldrig ett tillstånd.
  -- Den senare nätägarprövningen granskar även källans roller enligt 79089.
  IF a->'raw' ? 'importRoleScope' AND (
     jsonb_typeof(a#>'{raw,importRoleScope}')='object'
     AND (a#>'{raw,importRoleScope}')-ARRAY['includedRoles','skippedRoles']='{}'::jsonb
     AND a#>'{raw,importRoleScope,includedRoles}'='["grid_owner","electricity_supplier","balance_responsible"]'::jsonb
     AND jsonb_typeof(a#>'{raw,originalRoles}')='array'
     AND jsonb_array_length(a#>'{raw,originalRoles}')>1
     AND jsonb_typeof(a#>'{raw,importRoleScope,skippedRoles}')='array'
     AND a#>'{raw,importRoleScope,skippedRoles}'<>'[]'::jsonb
     AND a#>'{raw,importRoleScope,skippedRoles}' <@ '["edi_operator","energy_service_company","system_supplier","other"]'::jsonb
  ) IS NOT TRUE THEN RAISE EXCEPTION 'ediel_registry_record_role_scope_invalid'; END IF;
  FOR t IN SELECT value FROM jsonb_array_elements(a->'routes') LOOP
   IF (a->'roles' ? 'grid_owner' AND t @> '{"market":"EL","environment":"production","status":"active","isVerified":true}'::jsonb
       AND t->>'partyId'=eid AND t->>'interchangePartyId'=eid AND upper(t->>'communicationType')='SMTP'
       AND btrim(t->>'communicationAddress')<>'' AND lower(t->>'communicationAddress') NOT LIKE '%@ediel.se'
       AND t-ARRAY['messageFamily','market','environment','applicationReference','subaddress','communicationType',
           'communicationAddress','partyId','interchangePartyId','partyIdQualifier','partyIdResponsible',
           'interchangeIdQualifier','ediCharset','ediSyntax','status','isVerified','metadata']='{}'::jsonb
       AND jsonb_typeof(t->'metadata')='object'
       AND (t->'metadata')-ARRAY['source','representation_requires_mandate','originalFamily','sourceFragment']='{}'::jsonb
       AND (t#>'{metadata,representation_requires_mandate}') IS DISTINCT FROM 'true'::jsonb
       AND t#>>'{metadata,source}'='xml_import'
       AND strpos(fragment,nullif(t#>>'{metadata,sourceFragment}',''))>0) IS NOT TRUE
   THEN RAISE EXCEPTION 'ediel_registry_record_route_invalid'; END IF;
   r.registry_market:=t->>'market'; r.environment:=t->>'environment'; r.message_family:=t->>'messageFamily';
   r.communication_type:=t->>'communicationType'; r.communication_address:=t->>'communicationAddress';
   r.subaddress:=t->>'subaddress'; r.party_id:=t->>'partyId'; r.party_id_qualifier:=t->>'partyIdQualifier';
   r.party_id_responsible:=t->>'partyIdResponsible'; r.interchange_party_id:=t->>'interchangePartyId';
   r.interchange_id_qualifier:=t->>'interchangeIdQualifier'; r.application_reference:=t->>'applicationReference';
   r.edi_charset:=t->>'ediCharset'; r.edi_syntax:=t->>'ediSyntax';
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(candidate_routes->eid) q
      WHERE q->>'edielId'=eid AND q->>'family'=r.message_family AND q->>'status'='candidate'
        AND q->>'routeSha256'=gridex_certificate_trust.ca_route_digest_v1(eid,r))
   THEN RAISE EXCEPTION 'ediel_registry_record_route_changed'; END IF;
  END LOOP;
 END LOOP;

 -- Jämför i båda riktningarna med bibehållen multiplicitet. Ett bortfall
 -- är lika avgörande som en extra rad, även för roller utan meddelandeväg.
 IF EXISTS(
  WITH expected AS (
   SELECT x->>'edielId' id,'role' kind,x->>'role' val FROM jsonb_array_elements(p_plan->'entries') x WHERE x->>'status'='candidate'
   UNION ALL
   SELECT x->>'edielId','route',x->>'family' FROM jsonb_array_elements(p_plan->'routes') x WHERE x->>'status'='candidate'
  ), actual AS (
   SELECT x->>'edielId' id,'role' kind,y#>>'{}' val FROM jsonb_array_elements(p_records) x
     CROSS JOIN LATERAL jsonb_array_elements(x->'roles') y
   UNION ALL
   SELECT x->>'edielId','route',y->>'messageFamily' FROM jsonb_array_elements(p_records) x
     CROSS JOIN LATERAL jsonb_array_elements(x->'routes') y
  )
  (TABLE expected EXCEPT ALL TABLE actual) UNION ALL (TABLE actual EXCEPT ALL TABLE expected)
 ) THEN RAISE EXCEPTION 'ediel_registry_record_scope_changed'; END IF;
END $_$;

DO $acl$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.pronamespace='gridex_registry_import'::regnamespace
    AND p.proname IN ('batch_plan_verified_grid_owner_family_v1','batch_plan_verified_grid_owner_group_v1','batch_plan_route_tuple_v1',
     'historical_owner_roles_v1','owner_xml_declarations_v1','historical_identity_v1','reviewed_owners_with_history_v1',
     'batch_current_el_actor_source_v1','batch_route_source_v1','batch_require_el_route_v1','batch_ediel_verify_registry_el_actor_v1',
     'batch_ediel_verify_registry_grid_owner_v1','verify_owner_outcomes_v1','owner_state_v1','retired_el_route_v1','commit_registry_write_v1','require_write_binding_v1',
     'electricity_effects_v1','owner_effects_v1')
    AND (a.grantee<>p.proowner OR p.prosecdef))
 THEN RAISE EXCEPTION 'private_registry_scope_required';END IF;
END $acl$;
COMMIT;
