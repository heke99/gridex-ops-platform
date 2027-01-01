-- Efter migrering 20270120680672. Alla sexton raderna ska visa ok. Kontrollfrågan för 680670 gäller bara före den. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('public.ediel_registry_certificate_candidates_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_registry_certificate_candidates_v1()'))='50f42d36b51c5176458aeaf574fce40e52ae56a10e353e81f9589a439bd23647'),
  ('public.ediel_registry_certificate_candidates_v1() anon', has_function_privilege('anon',to_regprocedure('public.ediel_registry_certificate_candidates_v1()'),'execute') IS false),
  ('public.ediel_registry_certificate_candidates_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_registry_certificate_candidates_v1()'),'execute') IS false),
  ('public.ediel_registry_certificate_candidates_v1() service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_registry_certificate_candidates_v1()'),'execute') IS true),
  ('gridex_registry_import.grid_owner_match_key_v1(text)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)'))='dac21505008d8069bb0f27cc256654d12568e29fe3c67a33976f554b578094d9'),
  ('gridex_registry_import.grid_owner_match_key_v1(text) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)'),'execute') IS false),
  ('gridex_registry_import.grid_owner_match_key_v1(text) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)'),'execute') IS false),
  ('gridex_registry_import.grid_owner_match_key_v1(text) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_inputs_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'))='5500429d31b195cdb93fd713aaf8d2d8e70b20af9c1d4810cde9672e7946b724'),
  ('gridex_registry_import.registry_owner_inputs_v1() anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_inputs_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_inputs_v1() service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'))='52e8cee0240061a01a7add56f9b3762418bda9939a1a7c0b21f4854e26458caf'),
  ('gridex_registry_import.registry_owner_work_v1(text) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false)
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
