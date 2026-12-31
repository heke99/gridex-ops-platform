-- One isolated application of the new function must already be installed.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='8000ms';
SET LOCAL check_function_bodies=on;
DO $guard$
DECLARE f pg_proc%rowtype;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
    OR current_setting('server_version_num')::integer/10000<>17
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_-]+/data$'
    OR current_database() NOT IN ('postgres','case_positive','case_negative')
    OR current_setting('statement_timeout')<>'8s'
 THEN RAISE EXCEPTION 'isolated_registry_only'; END IF;
 SELECT * INTO STRICT f FROM pg_proc WHERE oid='gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text)'::regprocedure;
 IF f.prosecdef OR f.proisstrict OR f.proretset OR f.provolatile<>'v' OR f.prorettype<>'void'::regtype
   OR f.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql')
   OR f.proargnames IS DISTINCT FROM ARRAY['p_source','p_plan','p_records','p_expected_sha256']::text[]
   OR f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
   OR encode(sha256(convert_to(f.prosrc,'UTF8')),'hex')<>'e7d3fb14be522b004d2fbcdc93b1baf4662688d185ce7ca171b53c3e5dde09c6'
   OR EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) e WHERE e.grantee<>f.proowner)
   OR has_function_privilege('anon',f.oid,'execute') OR has_function_privilege('authenticated',f.oid,'execute')
   OR has_function_privilege('service_role',f.oid,'execute')
 THEN RAISE EXCEPTION 'optimized_binding_contract_changed'; END IF;
END $guard$;
CREATE TEMP TABLE binding_source (payload bytea) ON COMMIT DROP;
ALTER TABLE pg_temp.binding_source ALTER COLUMN payload SET STORAGE EXTERNAL;
INSERT INTO pg_temp.binding_source VALUES (convert_to(repeat('x',131072)||$xml$<CompanyListMessage><Company id="97031"><Name>Fiktiv Ö 0</Name><Route>PRODAT</Route><Route>UTILTS</Route></Company><Company id="97032"><Name>Fiktiv Ö 1</Name><Route>PRODAT</Route></Company><Company id="97033"><Name>Fiktiv Ö 2</Name></Company></CompanyListMessage>$xml$,'UTF8'));
CREATE FUNCTION pg_temp.original_79248(p_source bytea,p_plan jsonb,p_records jsonb,p_expected_sha256 text)
 RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $original$
DECLARE
 a jsonb; t jsonb; eid text; fragment text;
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
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(p_plan->'routes') q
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
END $original$;
REVOKE ALL ON FUNCTION pg_temp.original_79248(bytea,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
DO $test$
DECLARE
 pp jsonb:=$plan${"version":1,"entries":[{"edielId":"97031","role":"grid_owner","status":"candidate","reasons":[]},{"edielId":"97032","role":"grid_owner","status":"candidate","reasons":[]},{"edielId":"97033","role":"electricity_supplier","status":"candidate","reasons":[]}],"routes":[{"edielId":"97031","family":"PRODAT","status":"candidate","reason":null,"routeSha256":"b10154e57f6683c4a8965c6df8cb2047bfc8df7e7d79eae41cdabfa2bef73606"},{"edielId":"97031","family":"UTILTS","status":"candidate","reason":null,"routeSha256":"d17ae01911c01f1c893166ad4d1ee8828d4d2496dc3694b7373fb1b029bdc4a6"},{"edielId":"97032","family":"PRODAT","status":"candidate","reason":null,"routeSha256":"45f6ab41d0d6220d0e71f422565f74833ed500fdf011b4801bdf069148af8c80"},{"edielId":"97032","family":"UTILTS","status":"held","reason":"missing_route","routeSha256":null}]}$plan$;
 rr jsonb:=$records$[{"edielId":"97031","market":"EL","countryCode":"SE","name":"Fiktiv Ö 0","roles":["grid_owner"],"routes":[{"messageFamily":"PRODAT","market":"EL","environment":"production","communicationType":"SMTP","communicationAddress":"same@fiction.invalid","subaddress":"EX1","partyId":"97031","interchangePartyId":"97031","status":"active","isVerified":true,"metadata":{"source":"xml_import","sourceFragment":"<Route>PRODAT</Route>"}},{"messageFamily":"UTILTS","market":"EL","environment":"production","communicationType":"SMTP","communicationAddress":"same@fiction.invalid","subaddress":null,"partyId":"97031","interchangePartyId":"97031","status":"active","isVerified":true,"metadata":{"source":"xml_import","sourceFragment":"<Route>UTILTS</Route>"}}],"certificates":[],"raw":{"sourceFragment":"<Company id=\"97031\"><Name>Fiktiv Ö 0</Name><Route>PRODAT</Route><Route>UTILTS</Route></Company>"}},{"edielId":"97032","market":"EL","countryCode":"SE","name":"Fiktiv Ö 1","roles":["grid_owner"],"routes":[{"messageFamily":"PRODAT","market":"EL","environment":"production","communicationType":"SMTP","communicationAddress":"same@fiction.invalid","subaddress":null,"partyId":"97032","interchangePartyId":"97032","status":"active","isVerified":true,"metadata":{"source":"xml_import","sourceFragment":"<Route>PRODAT</Route>"}}],"certificates":[],"raw":{"sourceFragment":"<Company id=\"97032\"><Name>Fiktiv Ö 1</Name><Route>PRODAT</Route></Company>"}},{"edielId":"97033","market":"EL","countryCode":"SE","name":"Fiktiv Ö 2","roles":["electricity_supplier"],"routes":[],"certificates":[],"raw":{"sourceFragment":"<Company id=\"97033\"><Name>Fiktiv Ö 2</Name></Company>"}}]$records$;
 bb bytea:=convert_to($xml$<CompanyListMessage><Company id="97031"><Name>Fiktiv Ö 0</Name><Route>PRODAT</Route><Route>UTILTS</Route></Company><Company id="97032"><Name>Fiktiv Ö 1</Name><Route>PRODAT</Route></Company><Company id="97033"><Name>Fiktiv Ö 2</Name></Company></CompanyListMessage>$xml$,'UTF8');
 item record; h text; prior text; actual text; accepted integer:=0; n integer:=0;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
     WHERE oid='pg_temp.original_79248(bytea,jsonb,jsonb,text)'::regprocedure) IS DISTINCT FROM '9c2bd2c8a07f8d19589d2faaca8af42aad76f35cb261223fd124fef9b315456e'
 THEN RAISE EXCEPTION 'original_binding_changed'; END IF;
 FOR item IN SELECT * FROM (VALUES
 ('exact','ok',rr,pp,bb,'hash'),
 ('reordered_routes','ok',rr,jsonb_set(pp,'{routes}',jsonb_build_array(pp#>'{routes,3}',pp#>'{routes,1}',pp#>'{routes,2}',pp#>'{routes,0}')),bb,'hash'),
 ('reordered_records','ok',jsonb_build_array(rr->2,rr->1,rr->0),pp,bb,'hash'),
 ('empty_source','ediel_registry_record_binding_required',rr,pp,''::bytea,'hash'),
 ('null_source','ediel_registry_record_binding_required',rr,pp,NULL::bytea,'hash'),
 ('external_source','ok',rr,pp,(SELECT payload FROM pg_temp.binding_source),'hash'),
 ('wrong_source','ediel_registry_record_invalid',rr,pp,convert_to('<Other/>','UTF8'),'hash'),
 ('absent_hash','ediel_registry_record_binding_required',rr,pp,bb,'null'),
 ('wrong_hash','ediel_registry_record_binding_required',rr,pp,bb,'wrong'),
 ('missing_records','ediel_registry_record_binding_required',NULL::jsonb,pp,bb,'hash'),
 ('empty_set','ediel_registry_record_scope_invalid','[]'::jsonb,pp,bb,'hash'),
 ('duplicate_party','ediel_registry_record_scope_invalid',rr||jsonb_build_array(rr->0),pp,bb,'hash'),
 ('remove_supplier','ediel_registry_record_scope_changed',rr-2,pp,bb,'hash'),
 ('missing_role','ediel_registry_record_scope_changed',jsonb_set(rr,'{2,roles}','["grid_owner"]'::jsonb),pp,bb,'hash'),
 ('duplicate_role','ediel_registry_record_scope_changed',jsonb_set(rr,'{0,roles}','["grid_owner","grid_owner"]'::jsonb),pp,bb,'hash'),
 ('remove_family','ediel_registry_record_scope_changed',rr#-'{0,routes,1}',pp,bb,'hash'),
 ('duplicate_family','ediel_registry_record_scope_changed',jsonb_set(rr,'{0,routes}','[{"messageFamily":"PRODAT","market":"EL","environment":"production","communicationType":"SMTP","communicationAddress":"same@fiction.invalid","subaddress":"EX1","partyId":"97031","interchangePartyId":"97031","status":"active","isVerified":true,"metadata":{"source":"xml_import","sourceFragment":"<Route>PRODAT</Route>"}},{"messageFamily":"UTILTS","market":"EL","environment":"production","communicationType":"SMTP","communicationAddress":"same@fiction.invalid","subaddress":null,"partyId":"97031","interchangePartyId":"97031","status":"active","isVerified":true,"metadata":{"source":"xml_import","sourceFragment":"<Route>UTILTS</Route>"}},{"messageFamily":"PRODAT","market":"EL","environment":"production","communicationType":"SMTP","communicationAddress":"same@fiction.invalid","subaddress":"EX1","partyId":"97031","interchangePartyId":"97031","status":"active","isVerified":true,"metadata":{"source":"xml_import","sourceFragment":"<Route>PRODAT</Route>"}}]'::jsonb),pp,bb,'hash'),
 ('held_route','ediel_registry_record_route_changed',jsonb_set(rr,'{1,routes,0,messageFamily}','"UTILTS"'::jsonb),pp,bb,'hash'),
 ('swapped_route_digests','ediel_registry_record_route_changed',rr,jsonb_set(jsonb_set(pp,'{routes,2,routeSha256}','"b10154e57f6683c4a8965c6df8cb2047bfc8df7e7d79eae41cdabfa2bef73606"'::jsonb),'{routes,0,routeSha256}','"45f6ab41d0d6220d0e71f422565f74833ed500fdf011b4801bdf069148af8c80"'::jsonb),bb,'hash'),
 ('duplicate_plan','ediel_registry_publication_duplicate',rr,jsonb_set(pp,'{routes}',(pp->'routes')||jsonb_build_array(pp#>'{routes,0}')),bb,'hash'),
 ('missing_plan_family','ediel_registry_publication_route_scope_invalid',rr,pp#-'{routes,3}',bb,'hash'),
 ('plan_unknown_party','ediel_registry_publication_route_scope_invalid',rr,jsonb_set(pp,'{routes,1,edielId}','"97039"'::jsonb),bb,'hash'),
 ('plan_numeric_id','ediel_registry_publication_route_invalid',rr,jsonb_set(pp,'{routes,1,edielId}','97031'::jsonb),bb,'hash'),
 ('id_type','ediel_registry_record_invalid',jsonb_set(rr,'{0,edielId}','97031'::jsonb),pp,bb,'hash'),
 ('cert_injection','ediel_registry_record_invalid',jsonb_set(rr,'{0,certificates}','[{}]'::jsonb),pp,bb,'hash'),
 ('gas','ediel_registry_record_invalid',jsonb_set(rr,'{0,market}','"GAS"'::jsonb),pp,bb,'hash'),
 ('bad_raw','ediel_registry_record_invalid',jsonb_set(rr,'{0,raw,anotherKey}','true'::jsonb),pp,bb,'hash'),
 ('disallowed_id','ediel_registry_publication_entry_invalid',rr,jsonb_set(pp,'{entries,0,edielId}','"91999"'::jsonb),bb,'hash'),
 ('scoped','ok',jsonb_set(jsonb_set(rr,'{0,raw,originalRoles}','["Netowner","ESP"]'::jsonb),'{0,raw,importRoleScope}','{"includedRoles":["grid_owner","electricity_supplier","balance_responsible"],"skippedRoles":["edi_operator"]}'::jsonb),pp,bb,'hash'),
 ('skipped_role','ediel_registry_record_role_scope_invalid',jsonb_set(jsonb_set(jsonb_set(rr,'{0,raw,originalRoles}','["Netowner","ESP"]'::jsonb),'{0,raw,importRoleScope}','{"includedRoles":["grid_owner","electricity_supplier","balance_responsible"],"skippedRoles":["edi_operator"]}'::jsonb),'{0,raw,importRoleScope,skippedRoles}','["grid_owner"]'::jsonb),pp,bb,'hash'),
 ('status','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,status}','"held"'::jsonb),pp,bb,'hash'),
 ('isverified','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,isVerified}','false'::jsonb),pp,bb,'hash'),
 ('partyid','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,partyId}','"97032"'::jsonb),pp,bb,'hash'),
 ('interchangepartyid','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,interchangePartyId}','"97032"'::jsonb),pp,bb,'hash'),
 ('communicationtype','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,communicationType}','"HTTP"'::jsonb),pp,bb,'hash'),
 ('environment','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,environment}','"test"'::jsonb),pp,bb,'hash'),
 ('autosendallowed','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,autoSendAllowed}','true'::jsonb),pp,bb,'hash'),
 ('metadata_source','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,metadata,source}','"manual"'::jsonb),pp,bb,'hash'),
 ('metadata_representation_requires_mandate','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,metadata,representation_requires_mandate}','true'::jsonb),pp,bb,'hash'),
 ('metadata_sourcefragment','ediel_registry_record_route_invalid',jsonb_set(rr,'{0,routes,0,metadata,sourceFragment}','"<Route>Other</Route>"'::jsonb),pp,bb,'hash'),
 ('communicationaddress','ediel_registry_record_route_changed',jsonb_set(rr,'{0,routes,0,communicationAddress}','"other@fiction.invalid"'::jsonb),pp,bb,'hash'),
 ('edicharset','ediel_registry_record_route_changed',jsonb_set(rr,'{0,routes,0,ediCharset}','"changed"'::jsonb),pp,bb,'hash'),
 ('edisyntax','ediel_registry_record_route_changed',jsonb_set(rr,'{0,routes,0,ediSyntax}','"4"'::jsonb),pp,bb,'hash'),
 ('applicationreference','ediel_registry_record_route_changed',jsonb_set(rr,'{0,routes,0,applicationReference}','"OTHER"'::jsonb),pp,bb,'hash'),
 ('subaddress','ediel_registry_record_route_changed',jsonb_set(rr,'{0,routes,0,subaddress}','null'::jsonb),pp,bb,'hash'),
 ('partyidqualifier','ediel_registry_record_route_changed',jsonb_set(rr,'{0,routes,0,partyIdQualifier}','"1"'::jsonb),pp,bb,'hash'),
 ('partyidresponsible','ediel_registry_record_route_changed',jsonb_set(rr,'{0,routes,0,partyIdResponsible}','"2"'::jsonb),pp,bb,'hash'),
 ('interchangeidqualifier','ediel_registry_record_route_changed',jsonb_set(rr,'{0,routes,0,interchangeIdQualifier}','"3"'::jsonb),pp,bb,'hash')
 ) AS fixture(label,want,payload,plan,bytes,hash_kind)
 LOOP
   h:=CASE item.hash_kind WHEN 'null' THEN NULL WHEN 'wrong' THEN repeat('0',64)
      ELSE encode(sha256(convert_to(item.payload::text,'UTF8')),'hex') END;
   prior:='ok'; actual:='ok';
   BEGIN
     PERFORM pg_temp.original_79248(item.bytes,item.plan,item.payload,h);
   EXCEPTION WHEN SQLSTATE 'P0001' THEN prior:=SQLERRM; END;
   BEGIN
     PERFORM gridex_registry_import.require_write_binding_v1(item.bytes,item.plan,item.payload,h);
   EXCEPTION WHEN SQLSTATE 'P0001' THEN actual:=SQLERRM; END;
   IF prior IS DISTINCT FROM item.want OR actual IS DISTINCT FROM item.want
   THEN RAISE EXCEPTION 'binding_case % expected % original % proposed %',item.label,item.want,prior,actual; END IF;
   IF actual='ok' THEN accepted:=accepted+1; END IF;
   n:=n+1;
 END LOOP;
 IF n<>48 OR accepted<>5 THEN RAISE EXCEPTION 'binding_cases_incomplete'; END IF;
END $test$;
SELECT '48|5|43';
ROLLBACK;
