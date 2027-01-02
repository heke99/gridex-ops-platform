-- Efter migrering 20270120680770. Alla fyra raderna ska visa ok. Endast läsning.
-- Migreringsfilens SHA-256: cf4494e89d69cc15dfa0a4fff3b7f0c6a02d42b79184d9afae727f6cc7614d3d
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('gridex_grid_owner_channels_v1', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.gridex_grid_owner_channels_v1(uuid)'))='999487d635bdc91c0422f21734443cc444b6d417af55d5efecc8f5f3d9a42a92'),
  ('anon nekas', has_function_privilege('anon',to_regprocedure('public.gridex_grid_owner_channels_v1(uuid)'),'execute') IS false),
  ('authenticated nekas', has_function_privilege('authenticated',to_regprocedure('public.gridex_grid_owner_channels_v1(uuid)'),'execute') IS false),
  ('service_role tillåts', has_function_privilege('service_role',to_regprocedure('public.gridex_grid_owner_channels_v1(uuid)'),'execute') IS true)
) AS prov(villkor,stammer) ORDER BY villkor;
