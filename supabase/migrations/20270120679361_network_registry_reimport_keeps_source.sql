-- EL-06, AT-60 (SIM-13): en ny inläsning av aktörsregistret märker om nätägarens id och roll med inläsningens nummer.
-- Kontrollsummorna i den granskade källan täckte även märkningen. Källan blev då ogiltig fast nätägaren var oförändrad.
-- Summorna räknas nu utan inläsningens märkning men med namn, organisationsnummer och land. Ändras något av det, eller
-- id, giltighetstid, roll eller marknad, gäller källan inte. Den gäller inte heller när nätägaren saknas eller är tvetydig i den senast godkända filen.
-- En källa som granskades med den äldre summan gäller så länge raderna är helt orörda, precis som förut.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION gridex_network_registry_sources.network_content_v1(network_id uuid,identifier_id uuid,role_id uuid,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $f$
DECLARE a public.platform_market_actors%rowtype;i public.platform_actor_identifiers%rowtype;r public.platform_actor_roles%rowtype;
 orgs text[];newest jsonb;entry jsonb;old_i text;old_r text;new_i text;new_r text;
BEGIN
 SELECT * INTO a FROM public.platform_market_actors WHERE id=network_id;
 SELECT * INTO i FROM public.platform_actor_identifiers WHERE id=identifier_id AND actor_id=network_id;
 SELECT * INTO r FROM public.platform_actor_roles WHERE id=role_id AND actor_id=network_id;
 SELECT coalesce(array_agg(DISTINCT v ORDER BY v),'{}') INTO orgs FROM (
  SELECT upper(regexp_replace(a.org_number,'[^0-9A-Za-z]','','g')) v UNION ALL
  SELECT upper(regexp_replace(o.identifier_value,'[^0-9A-Za-z]','','g')) FROM public.platform_actor_identifiers o WHERE o.actor_id=network_id AND lower(o.identifier_type) IN('orgno','org_number')
 ) x WHERE nullif(v,'') IS NOT NULL;
 -- Den senast godkända filen avgör om nätägaren finns kvar och är entydig. Testmotparter får finnas i testmiljön.
 SELECT s.publication INTO newest FROM gridex_registry_import.electricity_sources e JOIN gridex_registry_import.publication_plans s ON s.id=e.plan_id ORDER BY e.file_time DESC LIMIT 1;
 SELECT v INTO entry FROM jsonb_array_elements(newest->'entries') v WHERE v->>'edielId'=i.identifier_value AND v->>'role'='grid_owner';
 IF a.id IS NULL OR i.id IS NULL OR r.id IS NULL OR a.not_seen_in_latest_import OR cardinality(orgs)>1
  OR (entry->>'status' IS DISTINCT FROM 'candidate' AND EXISTS(SELECT FROM jsonb_array_elements_text(entry->'reasons') why WHERE why<>'test_actor' OR p->>'environment' IS DISTINCT FROM 'test'))
  OR EXISTS(SELECT FROM public.platform_actor_identifiers other WHERE other.identifier_value=i.identifier_value AND lower(other.identifier_type) IN('edielid','ediel_id') AND other.id<>i.id AND (other.valid_from IS NULL OR other.valid_from<=current_date) AND (other.valid_to IS NULL OR other.valid_to>=current_date))
 THEN RAISE EXCEPTION 'network_registry_current_verified_network_scope_required';END IF;
 old_i:=encode(sha256(convert_to((to_jsonb(i)-ARRAY['updated_at','created_at'])::text,'UTF8')),'hex');
 old_r:=encode(sha256(convert_to((to_jsonb(r)-ARRAY['updated_at','created_at'])::text,'UTF8')),'hex');
 -- Bara inläsningens egen märkning räknas bort. En roll som lagts in för hand saknar marknad och gäller el.
 new_i:=encode(sha256(convert_to(jsonb_build_object('version',2,'identifier',(to_jsonb(i)-ARRAY['updated_at','created_at','source'])||jsonb_build_object('metadata',i.metadata-ARRAY['importRunId','sourceSha256']),'legalName',coalesce(nullif(a.legal_name,''),a.name),'organizationNumbers',to_jsonb(orgs),'country',a.country_code)::text,'UTF8')),'hex');
 new_r:=encode(sha256(convert_to(jsonb_build_object('version',2,'role',(to_jsonb(r)-ARRAY['updated_at','created_at','role_source'])||jsonb_build_object('metadata','{"market":"EL"}'::jsonb||(r.metadata-ARRAY['importRunId','sourceSha256'])))::text,'UTF8')),'hex');
 RETURN jsonb_build_object('identifierHash',CASE WHEN p->>'identifierHash'=old_i THEN old_i ELSE new_i END,'roleHash',CASE WHEN p->>'roleHash'=old_r THEN old_r ELSE new_r END);
END$f$;
REVOKE ALL ON FUNCTION gridex_network_registry_sources.network_content_v1(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
DO $m$
DECLARE own regprocedure;body text;grants aclitem[];settings text[];
 anchor constant text:=$a$'identifierHash',encode(sha256(convert_to((to_jsonb(identifier)-ARRAY['updated_at','created_at'])::text,'UTF8')),'hex'),'roleHash',encode(sha256(convert_to((to_jsonb(role)-ARRAY['updated_at','created_at'])::text,'UTF8')),'hex'),'validFrom',from_at,'validUntil',until_at,'sourceClass','authenticated_original_network_registry')$a$;
BEGIN
 FOREACH own IN ARRAY ARRAY['gridex_network_registry_sources.claims_v1(uuid,jsonb)','gridex_network_registry_sources.bi_claims_v1(uuid,jsonb)']::regprocedure[] LOOP
  body:=pg_get_functiondef(own);SELECT proacl,proconfig INTO grants,settings FROM pg_proc WHERE oid=own;
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'network_registry_reimport_anchor:%',own;END IF;
  EXECUTE replace(body,anchor,$n$'validFrom',from_at,'validUntil',until_at,'sourceClass','authenticated_original_network_registry')||gridex_network_registry_sources.network_content_v1(network.id,identifier.id,role.id,p)$n$);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=own AND p.proacl IS NOT DISTINCT FROM grants AND p.proconfig IS NOT DISTINCT FROM settings AND p.prosecdef) THEN RAISE EXCEPTION 'network_registry_reimport_rights:%',own;END IF;
 END LOOP;
END $m$;
COMMIT;
