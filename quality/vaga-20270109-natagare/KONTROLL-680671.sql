-- Efter migrering 20270120680671. Alla nio raderna ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('gridex_registry_import.registry_owner_recheck_v1(text,uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_recheck_v1(text,uuid)'))='3e334ea13e3f31abc96abba3e08191ece92783ea16f6019c00c9aaa51fd2d114'),
  ('gridex_registry_import.registry_owner_recheck_v1(text,uuid) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_recheck_v1(text,uuid)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_recheck_v1(text,uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_recheck_v1(text,uuid)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_recheck_v1(text,uuid) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_recheck_v1(text,uuid)'),'execute') IS false),
  ('public.ediel_recheck_registry_grid_owners_v1(uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)'))='41d001b99a3dc90c605b217db825f8b7baa89fe257eeb9b6a099b922eb24add5'),
  ('public.ediel_recheck_registry_grid_owners_v1(uuid) anon', has_function_privilege('anon',to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_recheck_registry_grid_owners_v1(uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_recheck_registry_grid_owners_v1(uuid) service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)'),'execute') IS true),
  ('minnet av nya prövningar är stängt', (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('gridex_registry_import.owner_rechecks'))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_table_privilege(r,to_regclass('gridex_registry_import.owner_rechecks'),'select,insert,update,delete')))
) AS prov(villkor,stammer) ORDER BY villkor;

-- Efter driftsättning och en körning. 44300, 44600 och 52300: mätvärden true, byte false, inga öppna granskningar.
-- 53100 och 53200: båda true först när ett giltigt certifikat finns. 10000 och 16405: båda false, oförändrade.
SELECT i.identifier_value AS ediel_id,g.utilts_ready_for_metering_flow AS matvarden,g.supplier_switch_ready AS byte,k.reason AS vantar_pa,
 (SELECT count(*) FROM public.grid_owner_verification_reviews v WHERE (v.grid_owner_id=g.id OR v.platform_market_actor_id=i.actor_id) AND v.severity='blocking' AND v.status IN ('open','acknowledged'))
 +(SELECT count(*) FROM public.platform_actor_import_issues q WHERE q.actor_id=i.actor_id AND q.severity='blocking' AND q.status IN ('open','acknowledged')) AS oppna_granskningar,
 EXISTS(SELECT FROM public.platform_actor_certificates c WHERE c.actor_id=i.actor_id AND c.purpose='encryption' AND c.environment='production' AND c.status IN ('valid','expires_soon') AND c.valid_to>now()) AS certifikat
FROM public.platform_actor_identifiers i LEFT JOIN public.grid_owners g ON g.company_id IS NULL AND g.platform_market_actor_id=i.actor_id AND g.ediel_id=i.identifier_value
LEFT JOIN gridex_registry_import.owner_rechecks k ON k.actor_id=i.actor_id
WHERE i.identifier_type='EdielId' AND i.identifier_value IN ('10000','16405','44300','44600','52300','53100','53200') ORDER BY 1;
