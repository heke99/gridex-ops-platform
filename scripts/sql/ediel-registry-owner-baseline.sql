-- Installed PG17 only. Tests the real XML and role functions on synthetic input.
-- No imported rows, users, business records or publication RPCs are needed.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '8s';
SET LOCAL timezone = 'UTC';

DO $catalog$
DECLARE
  sig text;
  f pg_proc%ROWTYPE;
  private_signatures constant text[] := ARRAY[
    'historical_owner_roles_v1(jsonb,jsonb,jsonb,integer)',
    'owner_xml_declarations_v1(bytea)',
    'historical_identity_v1(jsonb,jsonb,timestamptz,timestamptz,timestamptz)',
    'batch_current_el_actor_source_v1(uuid,jsonb)',
    'batch_plan_route_tuple_v1(public.platform_actor_routes)',
    'batch_plan_verified_grid_owner_group_v1(public.grid_owners)',
    'batch_plan_verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text)',
    'batch_route_source_v1(uuid,jsonb)',
    'batch_require_el_route_v1(uuid,jsonb)',
    'batch_ediel_verify_registry_el_actor_v1(uuid,uuid,uuid,jsonb)',
    'batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)',
    'reviewed_owners_with_history_v1(uuid,uuid,boolean,text)',
    'verify_owner_outcomes_v1(uuid,uuid,text,jsonb)',
    'owner_state_v1(jsonb)',
    'retired_el_route_v1(public.platform_actor_routes)',
    'require_write_binding_v1(bytea,jsonb,jsonb,text)',
    'commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)',
    'electricity_effects_v1(jsonb,jsonb)',
    'owner_effects_v1(jsonb,jsonb,jsonb)'
  ];
BEGIN
  IF current_setting('server_version_num')::integer / 10000 <> 17
    OR current_setting('transaction_read_only') <> 'on'
    OR current_setting('statement_timeout') <> '8s'
  THEN RAISE EXCEPTION 'registry_native_test_environment'; END IF;
  IF (SELECT count(DISTINCT value) FROM unnest(private_signatures) AS s(value))<>19
    OR cardinality(private_signatures)<>19
  THEN RAISE EXCEPTION 'registry_private_signatures_incomplete'; END IF;
  FOREACH sig IN ARRAY private_signatures LOOP
    SELECT p.* INTO STRICT f FROM pg_proc p
      WHERE p.oid = ('gridex_registry_import.' || sig)::regprocedure;
    IF f.prosecdef OR ('search_path=pg_catalog'=ANY(f.proconfig)) IS NOT TRUE
      OR has_function_privilege('anon',f.oid,'EXECUTE')
      OR has_function_privilege('authenticated',f.oid,'EXECUTE')
      OR has_function_privilege('service_role',f.oid,'EXECUTE')
      OR EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
        WHERE a.grantee<>f.proowner)
    THEN RAISE EXCEPTION 'registry_private_callable %',sig; END IF;
    IF left(f.proname::text,11)='batch_plan_' AND (
         f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
         OR f.proisstrict OR f.proretset
         OR f.provolatile::text IS DISTINCT FROM
             (CASE WHEN f.proname='batch_plan_route_tuple_v1' THEN 'i' ELSE 's' END)
         OR f.prorettype IS DISTINCT FROM
             (CASE WHEN f.proname='batch_plan_route_tuple_v1' THEN 'jsonb'::regtype::oid ELSE 'boolean'::regtype::oid END))
    THEN RAISE EXCEPTION 'registry_plan_contract_changed %',sig; END IF;
  END LOOP;
  FOREACH sig IN ARRAY ARRAY[
    'public.ediel_preview_registry_changes_v1(uuid,uuid,jsonb,jsonb)',
    'public.ediel_confirm_registry_changes_v1(uuid,uuid,jsonb,jsonb,text)',
    'public.ediel_commit_registry_changes_v1(uuid,uuid,jsonb,jsonb,text)'
  ] LOOP
    SELECT p.* INTO STRICT f FROM pg_proc p WHERE p.oid=sig::regprocedure;
    IF NOT f.prosecdef OR ('search_path=pg_catalog'=ANY(f.proconfig)) IS NOT TRUE
      OR NOT has_function_privilege('service_role',f.oid,'EXECUTE')
      OR has_function_privilege('anon',f.oid,'EXECUTE')
      OR has_function_privilege('authenticated',f.oid,'EXECUTE')
      OR EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
        WHERE a.grantee NOT IN (f.proowner,'service_role'::regrole::oid))
    THEN RAISE EXCEPTION 'registry_entrypoint_acl %',sig; END IF;
  END LOOP;
END $catalog$;

DO $identity$
DECLARE
  participant constant text := '<Company><Name>Fiktiva Provnat AB</Name><Identifiers>'
    '<Key Type="EdielId">97001</Key><Key Type="OrgNo">999991-0011</Key></Identifiers>'
    '<Roles><Role>Netowner</Role><Role>ESP</Role><Role>ASP</Role></Roles></Company>';
  source_xml constant text := '<CompanyListMessage><Header GeneratedAt="2027-01-03T00:00:00Z"/>'
    '<Market Code="EL" CountryCode="SE">' || participant || '</Market></CompanyListMessage>';
  rec constant jsonb := '{
    "countryCode":"SE","market":"EL","roles":["grid_owner"],
    "edielId":"97001","name":"Fiktiva Provnat AB","orgNumber":"999991-0011",
    "raw":{"originalCountry":"SE","originalMarket":"EL","originalParentCountry":"SE",
      "originalParentMarket":"EL","declaredOrgNumber":"999991-0011","originalRoles":["Netowner","ESP","ASP"],
      "importRoleScope":{"includedRoles":["grid_owner","electricity_supplier","balance_responsible"],
        "skippedRoles":["edi_operator","other"]}}}';
  extras constant jsonb := '[
    {"actor_role":"other","role_source":"xml_import","metadata":{"source":"xml_import"}},
    {"actor_role":"ESP","role_source":"actor_registry_ui","metadata":{"importRunId":"20000000-0000-4000-8000-000000000001"}},
    {"actor_role":"ASP","role_source":"actor_registry_ui","metadata":{"importRunId":"20000000-0000-4000-8000-000000000001"}}]';
  gen constant timestamptz := '2027-01-03T00:00:00Z';
  prior constant timestamptz := gen - interval '1 microsecond';
  decl jsonb;
  roles jsonb;
  item record;
  observed boolean;
  checks integer := 0;
BEGIN
  decl := gridex_registry_import.owner_xml_declarations_v1(convert_to(source_xml,'UTF8'))->'97001';
  roles := decl->'roles';
  IF roles IS DISTINCT FROM rec#>'{raw,originalRoles}' OR decl->'valid' IS DISTINCT FROM 'true'::jsonb
  THEN RAISE EXCEPTION 'registry_xml_declaration_mismatch'; END IF;

  FOR item IN SELECT * FROM (VALUES
    ('exact',source_xml,true),
    ('duplicate company',replace(source_xml,participant,participant||participant),false),
    ('foreign country',replace(source_xml,'CountryCode="SE"','CountryCode="NO"'),false),
    ('gas only',replace(source_xml,'Code="EL"','Code="GAS"'),false),
    ('another id',replace(source_xml,'97001','97002'),false),
    ('another name',replace(source_xml,'Provnat','Annat'),false),
    ('another organisation',replace(source_xml,'999991-0011','999991-0091'),false),
    ('two names',replace(source_xml,'</Name>','</Name><Name>Other</Name>'),false),
    ('two ids',replace(source_xml,'</Identifiers>','<Key Type="EdielId">97002</Key></Identifiers>'),false),
    ('two orgs',replace(source_xml,'</Identifiers>','<Key Type="OrgNo">999991-0091</Key></Identifiers>'),false),
    ('wrong timestamp form',replace(source_xml,'00:00:00Z','00:00:00+00:00'),false),
    ('impossible timestamp',replace(source_xml,'2027-01-03','2027-02-31'),false)
  ) AS t(label,src,want) LOOP
    observed := gridex_registry_import.historical_identity_v1(rec,
      gridex_registry_import.owner_xml_declarations_v1(convert_to(item.src,'UTF8'))->'97001',prior,prior,gen);
    IF observed IS DISTINCT FROM item.want THEN RAISE EXCEPTION 'registry_xml_case %',item.label; END IF;
    checks:=checks+1;
  END LOOP;

  FOR item IN SELECT * FROM (VALUES
    ('boundary equality',rec,prior,prior,gen,true),
    ('normalised org',rec||'{"orgNumber":"9999910011"}'::jsonb,prior,prior,gen,true),
    ('unproven hyphen',rec#-'{raw,declaredOrgNumber}',prior,prior,gen,false),
    ('contradictory raw',jsonb_set(rec,'{raw,declaredOrgNumber}','"999991-0091"'),prior,prior,gen,false),
    ('newer creation',rec,gen,prior,gen,false),
    ('update at generation',rec,prior,gen,gen,false),
    ('update after generation',rec,prior,gen+interval '1 second',gen+interval '1 day',false),
    ('early import',rec,prior,prior,prior,false),
    ('missing update',rec,prior,NULL,gen,false),
    ('open creation',rec,'-infinity'::timestamptz,prior,gen,false),
    ('open import',rec,prior,prior,'infinity'::timestamptz,false)
  ) AS t(label,r,created,updated,imported,want) LOOP
    observed:=gridex_registry_import.historical_identity_v1(item.r,decl,item.created,item.updated,item.imported);
    IF observed IS DISTINCT FROM item.want THEN RAISE EXCEPTION 'registry_time_case %',item.label; END IF;
    checks:=checks+1;
  END LOOP;

  FOR item IN SELECT * FROM (VALUES
    ('matched',rec,extras,roles,1,true),
    ('only other',rec,jsonb_build_array(extras->0),roles,1,true),
    ('duplicate claim',rec,extras,roles,2,false),
    ('gas record',rec||'{"market":"GAS"}'::jsonb,extras,roles,1,false),
    ('gas parent',jsonb_set(rec,'{raw,originalParentMarket}','"GAS"'),extras,roles,1,false),
    ('wrong active role',rec||'{"roles":["electricity_supplier"]}'::jsonb,extras,roles,1,false),
    ('wrong source roles',rec,extras,'["Netowner","ESP"]'::jsonb,1,false),
    ('missing other',rec,extras-0,roles,1,false),
    ('manual role',rec,jsonb_set(extras,'{1,role_source}','"manual"'),roles,1,false),
    ('unrecognised role',rec,jsonb_set(extras,'{2,actor_role}','"BalanceResponsible"'),roles,1,false),
    ('missing evidence',rec,extras#-'{2,metadata,importRunId}',roles,1,false),
    ('placeholder import',rec,jsonb_set(extras,'{1,metadata,importRunId}','"00000000-0000-0000-0000-000000000000"'),roles,1,false),
    ('wrong filter',jsonb_set(rec,'{raw,importRoleScope,skippedRoles}','["other"]'),extras,roles,1,false),
    ('duplicate extra',rec,extras||jsonb_build_array(extras->1),roles,1,false)
  ) AS t(label,r,history,xml_roles,claims,want) LOOP
    observed:=gridex_registry_import.historical_owner_roles_v1(item.r,item.history,item.xml_roles,item.claims);
    IF observed IS DISTINCT FROM item.want THEN RAISE EXCEPTION 'registry_role_case %',item.label; END IF;
    checks:=checks+1;
  END LOOP;
  IF checks<>37 THEN RAISE EXCEPTION 'registry_incomplete_test %',checks; END IF;
END $identity$;

SELECT jsonb_build_object('pgMajor',current_setting('server_version_num')::integer/10000,
  'readOnly',current_setting('transaction_read_only')='on',
  'privateFunctions',19,'entryPoints',3,'xmlCases',12,'identityCases',11,'roleCases',14);
ROLLBACK;
