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
   ids int PATH 'count(../../descendant::Key[@Type="EdielId"])',
   country text PATH '../../../@CountryCode',
   containers int PATH 'count(../../Roles)',
   conflicts int PATH 'count(../../@* | ../../Market | ../../Country | ../../CountryCode | ../../Roles/@* | ../../Roles/Role/@* | ../../descendant::ActorRole | ../../descendant::MarketRole | ../../descendant::Role[not(parent::Roles)] | ../../Identifiers/@* | ./*)',
   rolecount int PATH 'count(../../Roles/*)',
   codes xml PATH '../../Roles') x
 )
 SELECT jsonb_object_agg_unique(eid,to_jsonb(xpath('/Roles/Role/text()',codes)::text[])) INTO result
 FROM el WHERE cnt=1 AND ids=1 AND country='SE' AND conflicts=0 AND eid ~ '^[0-9]{5}$'
   AND containers=1 AND rolecount BETWEEN 1 AND 3
   AND rolecount=cardinality(xpath('/Roles/Role[not(*)]/text()',codes));
 RETURN result;
EXCEPTION WHEN SQLSTATE '2200M' THEN
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.owner_xml_declarations_v1(bytea) FROM PUBLIC,anon,authenticated,service_role;
