-- Jämförbart underlag för nätägarprövningen. Ett nytt tekniskt id i en
-- återställd simulering ska inte dölja en ändring av adress eller behörighet.
-- Privata bolagsrader och uppgifter utan entydigt Ediel-id får inte skrivas.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.owner_state_v1(p_records jsonb)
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
   'baseline',(SELECT encode(sha256(convert_to(coalesce(string_agg(digest,'' ORDER BY kind,id),''),'UTF8')),'hex') FROM evidence WHERE relevant),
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
REVOKE ALL ON FUNCTION gridex_registry_import.owner_state_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Använd endast kontrollsumman av den verkliga förebilden. Den simulerade
-- efterbilden jämförs på verksamhetsvärden. Varken interna id eller privata
-- rader ingår i resultatet som kan visas för användaren.
CREATE FUNCTION gridex_registry_import.owner_effects_v1(p_before jsonb,p_after jsonb,p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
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
   SELECT i,i->>'edielId' AS eid,coalesce(p_before->'owners'->(i->>'edielId'),'[]'::jsonb) AS old_rows,
     coalesce(p_after->'owners'->(i->>'edielId'),'[]'::jsonb) AS new_rows
   FROM jsonb_array_elements(p_items) i
 )
 SELECT jsonb_object_agg_unique(eid,jsonb_build_object('before',old_rows,'after',new_rows,
          'reason',i->'reason','families',i->'families','newOwner',i->'newOwner'))
 INTO result FROM outcomes;
 IF EXISTS(SELECT FROM jsonb_each(result) e WHERE (
    -- En spärrad nätägarrad ska vara byte för byte oförändrad. En
    -- omprövad väg kan samtidigt ha ändrats och redovisas då före/efter.
    (e.value->>'reason' IS NOT NULL
       AND (p_before->'rowHashes'->e.key) IS NOT DISTINCT FROM (p_after->'rowHashes'->e.key)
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
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.owner_effects_v1(jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
