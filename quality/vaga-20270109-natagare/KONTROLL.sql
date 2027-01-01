-- Efter migreringen. Alla tjugoen rader ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('gridex_registry_import.governing_registry_file_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.governing_registry_file_v1()'))='9884be6bde6f44040c4e3ac9a406176d104857ff5927eff0baef84e04381455f'),
  ('gridex_registry_import.governing_registry_file_v1() anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.governing_registry_file_v1()'),'execute') IS false),
  ('gridex_registry_import.governing_registry_file_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.governing_registry_file_v1()'),'execute') IS false),
  ('gridex_registry_import.governing_registry_file_v1() service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.governing_registry_file_v1()'),'execute') IS false),
  ('gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid)'))='6eb91c4476ad968fc18ca4d032e4dc211787ce661307b0e178d5f0858ac3d56a'),
  ('gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid)'),'execute') IS false),
  ('gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid)'),'execute') IS false),
  ('gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_inputs_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'))='c881ba8a953fd125706494296445ac9db0ec4193a9809edca32a2b3a8a41c3af'),
  ('gridex_registry_import.registry_owner_inputs_v1() anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_inputs_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_inputs_v1() service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'))='b4bf2f11df397fa6136013b831bf1fb557453b110d189e16a5ababf1fd20de96'),
  ('gridex_registry_import.registry_owner_work_v1(text) anon', has_function_privilege('anon',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('gridex_registry_import.registry_owner_work_v1(text) service_role', has_function_privilege('service_role',to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_owners_v1(uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'))='b7bbccd9791c4d17a79946e41ef606ff41317cb49a9c68da20bc669105a65f45'),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) anon', has_function_privilege('anon',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS false),
  ('public.ediel_settle_registry_grid_owners_v1(uuid) service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)'),'execute') IS true),
  ('minnet av senaste kontrollen är stängt', (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('gridex_registry_import.owner_settlement_checks'))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_table_privilege(r,to_regclass('gridex_registry_import.owner_settlement_checks'),'select,insert,update,delete')))
) AS prov(villkor,stammer) ORDER BY villkor;

-- Efter driftsättning och högst två körningar av /api/cron/ediel/recipient-checks (tio minuter).
-- De sexton nätägarna: klar ska vara true. Annars säger orsak varför. Inga adresser visas.
SELECT g.ediel_id,g.name,g.supplier_switch_ready AS klar,g.verification_metadata->'registry_settlement'->>'reason' AS orsak
FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production' AND g.ediel_id IN ('14900','17700','18100','18400','25500','35800','39100','41800','16900','25800','30800','32800','33400','39600','40400','51700') ORDER BY 1;

-- Ska ge 8 pensionerade dubbletter och 8 ersatta kontaktuppgifter.
SELECT action,count(*) FROM public.audit_logs
WHERE action IN ('registry_duplicate_grid_owner_retired','registry_grid_owner_contact_replaced') GROUP BY 1 ORDER BY 1;
