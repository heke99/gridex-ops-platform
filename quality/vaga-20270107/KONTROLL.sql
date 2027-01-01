-- Del 29 och 32. Alla åtta rader ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'))='a9e6088649963e37a6eb68694e30ac6a15501432205cd5c08fd1217771d0645b'),
  ('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb) anon', has_function_privilege('anon',to_regprocedure('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'),'execute') IS false),
  ('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb) authenticated', has_function_privilege('authenticated',to_regprocedure('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'),'execute') IS false),
  ('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb) service_role', has_function_privilege('service_role',to_regprocedure('gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'),'execute') IS false),
  ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'))='8d09bd447121e6237591e2e97041290b4986c506649a621fadb0ee3d06deba14'),
  ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer) anon', has_function_privilege('anon',to_regprocedure('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'),'execute') IS false),
  ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer) authenticated', has_function_privilege('authenticated',to_regprocedure('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'),'execute') IS false),
  ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer) service_role', has_function_privilege('service_role',to_regprocedure('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'),'execute') IS true)
) AS prov(villkor,stammer) ORDER BY villkor;
