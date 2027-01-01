-- Efter migrering 20270120680672. Alla trettiofyra raderna ska visa ok. Kontrollfrågan för 680670 gäller bara före den. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('public.ediel_registry_certificate_candidates_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_registry_certificate_candidates_v1()'))='338be0cc46040291dbec8cfba1ffb504381b4eef82b674dae3371edd8dc5cb90'),
  ('public.ediel_registry_certificate_candidates_v1() anon', has_function_privilege('anon',to_regprocedure('public.ediel_registry_certificate_candidates_v1()'),'execute') IS false),
  ('public.ediel_registry_certificate_candidates_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_registry_certificate_candidates_v1()'),'execute') IS false),
  ('public.ediel_registry_certificate_candidates_v1() service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_registry_certificate_candidates_v1()'),'execute') IS true),
  ('gridex_registry_import.grid_owner_match_key_v1(text)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)'))='dac21505008d8069bb0f27cc256654d12568e29fe3c67a33976f554b578094d9'),
  ('gridex_registry_import.grid_owner_match_key_v1(text) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)'),'execute') IS false),
  ('gridex_registry_import.grid_owner_match_key_v1(text) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)'),'execute') IS false),
  ('gridex_registry_import.grid_owner_match_key_v1(text) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_electricity_owners_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_electricity_owners_v1()'))='324e76eb46bda5260e7e831e6970e5821153ed12864d2331b0a89e22725c9388'),
  ('gridex_registry_import.registry_electricity_owners_v1() anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_electricity_owners_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_electricity_owners_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_electricity_owners_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_electricity_owners_v1() service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_electricity_owners_v1()'),'execute') IS false),
  ('gridex_registry_import.reviewed_grid_area_work_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.reviewed_grid_area_work_v1()'))='fc319c54e92078965ae1b2387ff81d205c6df1138f31a14033d66ad1dbfe4e11'),
  ('gridex_registry_import.reviewed_grid_area_work_v1() anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.reviewed_grid_area_work_v1()'),'execute') IS false),
  ('gridex_registry_import.reviewed_grid_area_work_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.reviewed_grid_area_work_v1()'),'execute') IS false),
  ('gridex_registry_import.reviewed_grid_area_work_v1() service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.reviewed_grid_area_work_v1()'),'execute') IS false),
  ('public.ediel_settle_registry_grid_areas_v1(uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_settle_registry_grid_areas_v1(uuid)'))='9652d93492a6d32372ff1ba3999c1a380ff0503701cacc7b5ffa4aa94bda722a'),
  ('public.ediel_settle_registry_grid_areas_v1(uuid) anon', has_function_privilege('anon',to_regprocedure('public.ediel_settle_registry_grid_areas_v1(uuid)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_areas_v1(uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_settle_registry_grid_areas_v1(uuid)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_areas_v1(uuid) service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_settle_registry_grid_areas_v1(uuid)'),'execute') IS true),
  ('public.ediel_grid_areas_without_owner_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_grid_areas_without_owner_v1()'))='856927790bbdfc90f715e241524f9a422219ca711f8f23efc9377225b717ef05'),
  ('public.ediel_grid_areas_without_owner_v1() anon', has_function_privilege('anon',to_regprocedure('public.ediel_grid_areas_without_owner_v1()'),'execute') IS false),
  ('public.ediel_grid_areas_without_owner_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_grid_areas_without_owner_v1()'),'execute') IS false),
  ('public.ediel_grid_areas_without_owner_v1() service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_grid_areas_without_owner_v1()'),'execute') IS true),
  ('gridex_registry_import.registry_owner_inputs_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'))='d6fd5028512c5ba112608b8c951081979ac89416e7af83c52b07b879a0d9a120'),
  ('gridex_registry_import.registry_owner_inputs_v1() anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_inputs_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_inputs_v1() service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'))='6c002c8854ee9d64632cc1b71d97dda8bed02b0046a23f0d4305f7803b84696a'),
  ('gridex_registry_import.registry_owner_work_v1(text) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('den granskade listan är stängd', (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('gridex_registry_import.reviewed_grid_areas'))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_table_privilege(r,to_regclass('gridex_registry_import.reviewed_grid_areas'),'select,insert,update,delete'))),
  ('den granskade listan har 30 områden', (SELECT count(*) FROM gridex_registry_import.reviewed_grid_areas)=30)
) AS prov(villkor,stammer) ORDER BY villkor;

-- Efter driftsättning och några körningar: 53100 och 53200 ska ha certifikat och byte true.
SELECT i.identifier_value AS ediel_id,g.supplier_switch_ready AS byte,g.utilts_ready_for_metering_flow AS matvarden,
 EXISTS(SELECT FROM public.platform_actor_certificates c WHERE c.actor_id=i.actor_id AND c.purpose='encryption' AND c.environment='production' AND c.status IN ('valid','expires_soon') AND c.valid_to>now()) AS certifikat,
 (SELECT j.status FROM public.ediel_certificate_refresh_jobs j WHERE j.platform_market_actor_id=i.actor_id ORDER BY j.created_at DESC LIMIT 1) AS senaste_sokning
FROM public.platform_actor_identifiers i LEFT JOIN public.grid_owners g ON g.company_id IS NULL AND g.platform_market_actor_id=i.actor_id AND g.ediel_id=i.identifier_value
WHERE i.identifier_type='EdielId' AND i.identifier_value IN ('53100','53200') ORDER BY 1;

-- Delade nätägarposter utan Ediel-id som fortfarande är öppna. De behöver ett besked om vilken nätägare de är.
SELECT count(*) AS kvar_utan_ediel_id FROM public.grid_owners WHERE company_id IS NULL AND is_active AND lifecycle_status='active'
 AND NOT excluded_from_electricity_scope AND nullif(btrim(ediel_id),'') IS NULL;

-- Efter driftsättning och några körningar: alla aktiva nätområden ska leda till en elnätägare i den publicerade filen. Inga undantag.
-- Förväntat: alla 278, klara 278, resultat ok. Räknar med en egen fråga, inte med jobbets funktioner.
SELECT count(*) AS alla,count(*) FILTER (WHERE x.ok) AS klara,CASE WHEN bool_and(x.ok) THEN 'ok' ELSE 'avviker' END AS resultat,
 string_agg(x.grid_area_code,', ' ORDER BY x.grid_area_code) FILTER (WHERE NOT x.ok) AS utan_natagare
FROM (SELECT a.grid_area_code,EXISTS(SELECT FROM public.platform_grid_owners p JOIN public.grid_owners g ON g.id=p.ops_grid_owner_id AND g.is_active
   JOIN gridex_registry_import.market_records m ON m.market='EL' AND m.record->>'edielId'=g.ediel_id AND m.record->'roles' ? 'grid_owner'
   JOIN gridex_registry_import.market_current c ON c.actor_id=m.actor_id AND c.market=m.market AND c.source_sha256=m.source_sha256
   WHERE p.id=a.grid_owner_id AND p.is_active AND c.source_sha256=(SELECT b.source_sha256 FROM gridex_registry_import.batches b WHERE b.source_kind='companies_xml' ORDER BY b.created_at DESC LIMIT 1)) AS ok
  FROM public.platform_grid_areas a WHERE a.is_active) x;
