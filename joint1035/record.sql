-- Local only. Identical route predicates, including multiplicity.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $only$
DECLARE f regprocedure:='gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text)'::regprocedure;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=f AND NOT prosecdef AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='9c2bd2c8a07f8d19589d2faaca8af42aad76f35cb261223fd124fef9b315456e')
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
COMMIT;
