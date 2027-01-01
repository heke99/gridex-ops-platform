-- Del 29 och 32. Alla åtta rader ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'))='e606a7536c213a5f1c9016f56478a749e2eb600c9f4fe2b1c033c5332d09057c'),
  ('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb) anon', has_function_privilege('anon',to_regprocedure('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'),'execute') IS false),
  ('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'),'execute') IS false),
  ('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb) service_role', has_function_privilege('service_role',to_regprocedure('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'),'execute') IS false),
  ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'))='943d17014f6648cbe251ad5537b508652e876362232142638a6b546ac35f2f3a'),
  ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer) anon', has_function_privilege('anon',to_regprocedure('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'),'execute') IS false),
  ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer) authenticated', has_function_privilege('authenticated',to_regprocedure('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'),'execute') IS false),
  ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer) service_role', has_function_privilege('service_role',to_regprocedure('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'),'execute') IS true)
) AS prov(villkor,stammer) ORDER BY villkor;
