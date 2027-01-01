-- Efter migreringen. Alla tolv rader ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('gridex_registry_import.governing_registry_file_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.governing_registry_file_v1()'))='7c01f583b2fcd0694ef14631db02f928960d6d696184e50ed4f4729110e99fca'),
  ('gridex_registry_import.governing_registry_file_v1() anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.governing_registry_file_v1()'),'execute') IS false),
  ('gridex_registry_import.governing_registry_file_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.governing_registry_file_v1()'),'execute') IS false),
  ('gridex_registry_import.governing_registry_file_v1() service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.governing_registry_file_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'))='20a938e3cdf438554c39a99a08b807873faf2f9654bdefd6226255ead201fb18'),
  ('gridex_registry_import.registry_owner_work_v1(text) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_owners_v1(uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'))='d483aee92f807f9413f266f43e913f32a3f8906103b27b5ff8e000965c62e1c1'),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) anon', has_function_privilege('anon',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS true)
) AS prov(villkor,stammer) ORDER BY villkor;

-- Efter driftsättning och högst två körningar av /api/cron/ediel/recipient-checks (tio minuter).
-- De sexton nätägarna: klar ska vara true. Annars säger orsak varför. Inga adresser visas.
SELECT g.ediel_id,g.name,g.supplier_switch_ready AS klar,g.verification_metadata->'registry_settlement'->>'reason' AS orsak
FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production' AND g.ediel_id IN ('14900','17700','18100','18400','25500','35800','39100','41800','16900','25800','30800','32800','33400','39600','40400','51700') ORDER BY 1;

-- Ska ge 8 pensionerade dubbletter och 8 ersatta kontaktuppgifter.
SELECT action,count(*) FROM public.audit_logs
WHERE action IN ('registry_duplicate_grid_owner_retired','registry_grid_owner_contact_replaced') GROUP BY 1 ORDER BY 1;
