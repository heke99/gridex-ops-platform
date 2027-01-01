-- Del 25–27. Endast läsning. Alla 20 rader ska visa ok.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat
FROM (VALUES
    ('public.ediel_registry_route_sources_v1(uuid[])', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_registry_route_sources_v1(uuid[])'))='880a0ba5136b49bf0e81756faede59a0a3cad7449e9bf46b9540eeb3eb879cf6'),
    ('public.ediel_grid_owner_send_review_v1(uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ediel_grid_owner_send_review_v1(uuid)'))='02ce8058ba904ebc3e0563cc54fdfc154eb553a4b8275753585777741704e8bf'),
    ('public.gridex_prepare_company_start_v1()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.gridex_prepare_company_start_v1()'))='66fd6984b9eb147a9ecd51ca685a08415e076bab0cd9d2ec3b2b7ad9c3b289a7'),
    ('Startlista', EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.companies'::regclass AND tgname='gridex_prepare_company_start' AND tgenabled IN ('O','A') AND tgfoid=to_regprocedure('public.gridex_prepare_company_start_v1()'))),
    ('Ingen automatisk publicering', NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.companies'::regclass AND tgname='companies_seed_default_legal_package')),
    ('grid_owners_review_ediel_idx', EXISTS (SELECT FROM pg_index WHERE indexrelid=to_regclass('public.grid_owners_review_ediel_idx') AND indisvalid AND indisready)),
    ('grid_owners_review_name_idx', EXISTS (SELECT FROM pg_index WHERE indexrelid=to_regclass('public.grid_owners_review_name_idx') AND indisvalid AND indisready)),
    ('grid_owners_review_org_idx', EXISTS (SELECT FROM pg_index WHERE indexrelid=to_regclass('public.grid_owners_review_org_idx') AND indisvalid AND indisready)),
    ('grid_owners_review_organization_idx', EXISTS (SELECT FROM pg_index WHERE indexrelid=to_regclass('public.grid_owners_review_organization_idx') AND indisvalid AND indisready)),
    ('platform_actor_routes_recipient_idx', EXISTS (SELECT FROM pg_index WHERE indexrelid=to_regclass('public.platform_actor_routes_recipient_idx') AND indisvalid AND indisready)),
    ('public.ediel_registry_route_sources_v1(uuid[]) anon', has_function_privilege('anon',to_regprocedure('public.ediel_registry_route_sources_v1(uuid[])'),'execute') IS false),
    ('public.ediel_registry_route_sources_v1(uuid[]) authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_registry_route_sources_v1(uuid[])'),'execute') IS false),
    ('public.ediel_registry_route_sources_v1(uuid[]) service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_registry_route_sources_v1(uuid[])'),'execute') IS true),
    ('public.ediel_grid_owner_send_review_v1(uuid) anon', has_function_privilege('anon',to_regprocedure('public.ediel_grid_owner_send_review_v1(uuid)'),'execute') IS false),
    ('public.ediel_grid_owner_send_review_v1(uuid) authenticated', has_function_privilege('authenticated',to_regprocedure('public.ediel_grid_owner_send_review_v1(uuid)'),'execute') IS false),
    ('public.ediel_grid_owner_send_review_v1(uuid) service_role', has_function_privilege('service_role',to_regprocedure('public.ediel_grid_owner_send_review_v1(uuid)'),'execute') IS true),
    ('public.gridex_prepare_company_start_v1() anon', has_function_privilege('anon',to_regprocedure('public.gridex_prepare_company_start_v1()'),'execute') IS false),
    ('public.gridex_prepare_company_start_v1() authenticated', has_function_privilege('authenticated',to_regprocedure('public.gridex_prepare_company_start_v1()'),'execute') IS false),
    ('public.gridex_prepare_company_start_v1() service_role', has_function_privilege('service_role',to_regprocedure('public.gridex_prepare_company_start_v1()'),'execute') IS false),
    ('gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid)'))='3c12dbba679c988b00e1838e51ee0b54dc522c08fa94cf4d74b28ed60617942a')
) AS prov(villkor,stammer)
ORDER BY villkor;
