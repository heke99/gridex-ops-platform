-- Local proposal only. The guard and the single replacement are atomic.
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
