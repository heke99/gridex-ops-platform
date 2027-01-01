-- Den stora versionen, efter migrering 20270120680682. Alla fjorton raderna ska visa ok. Endast läsning.
-- Ersätter KONTROLL-680671.sql när 680682 är inlagd. Version 2 använder fortfarande KONTROLL-680671.sql.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('gridex_registry_import.registry_owner_recheck_v1(text,uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_recheck_v1(text,uuid)'))='3e334ea13e3f31abc96abba3e08191ece92783ea16f6019c00c9aaa51fd2d114'),
  ('gridex_registry_import.registry_owner_recheck_v1(text,uuid) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_recheck_v1(text,uuid)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_recheck_v1(text,uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_recheck_v1(text,uuid)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_recheck_v1(text,uuid) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_recheck_v1(text,uuid)'),'execute') IS false),
  ('public.ediel_recheck_registry_grid_owners_v1(uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)'))='3a8295b20e338aa5a31cb7073063bae46e559bce183979bb14b46176fcc55dea'),
  ('public.ediel_recheck_registry_grid_owners_v1(uuid) anon', has_function_privilege('anon',to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_recheck_registry_grid_owners_v1(uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_recheck_registry_grid_owners_v1(uuid) service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)'),'execute') IS true),
  ('public.ediel_settle_registry_grid_owners_v1(uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'))='bba2f0369c09acd03bb57a92080403e00c19c7b7412f482772134be4f694cf94'),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) anon', has_function_privilege('anon',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS true),
  ('minnet av nya prövningar är stängt', (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('gridex_registry_import.owner_rechecks'))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_table_privilege(r,to_regclass('gridex_registry_import.owner_rechecks'),'select,insert,update,delete'))),
  ('minnet av fel i köerna är stängt', (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('gridex_registry_import.owner_queue_failures'))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_table_privilege(r,to_regclass('gridex_registry_import.owner_queue_failures'),'select,insert,update,delete')))
) AS prov(villkor,stammer) ORDER BY villkor;
