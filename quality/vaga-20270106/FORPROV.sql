-- Del 25–27. Endast läsning. Alla 17 rader ska visa ok.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat
FROM (VALUES
    ('public.ediel_grid_owner_send_review_v1(uuid)', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.ediel_grid_owner_send_review_v1(uuid)'))='b015cbe95a1ef5e935b82f6c25bad446'),
    ('gridex_certificate_trust.lock_ca_root_v1(uuid)', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('gridex_certificate_trust.lock_ca_root_v1(uuid)'))='66228d6c8d01f2a6fbfb83de32305515'),
    ('gridex_registry_import.send_review_v1()', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.send_review_v1()'))='19ede61c036fc9391b21076d5c34bb53'),
    ('gridex_registry_import.nightly_auto_hold_v1(uuid)', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.nightly_auto_hold_v1(uuid)'))='5eee37cfcc720e1ccf695262ecfa43a1'),
    ('gridex_registry_import.electricity_source_hold_v1(uuid,text,text,text,text)', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.electricity_source_hold_v1(uuid,text,text,text,text)'))='0dc800eacfa8031d134fadd24ee77454'),
    ('public.gridex_seed_default_legal_package_after_company_insert()', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.gridex_seed_default_legal_package_after_company_insert()'))='03bddf9598efde754e03d379fe542a5b4689fefc8db01e54e1311ea610ea772b'),
    ('public.gridex_seed_company_onboarding_tasks(uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.gridex_seed_company_onboarding_tasks(uuid)'))='a795b0bd90e802c658e4e8b3d14e673219d92012701c65cdabefbd865bfa5f48'),
    ('public.ediel_registry_route_sources_v1(uuid[])', to_regprocedure('public.ediel_registry_route_sources_v1(uuid[])') IS NULL),
    ('public.gridex_prepare_company_start_v1()', to_regprocedure('public.gridex_prepare_company_start_v1()') IS NULL),
    ('Tidigare bolagsstart', EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.companies'::regclass AND tgname='companies_seed_default_legal_package' AND tgenabled IN ('O','A') AND tgfoid=to_regprocedure('public.gridex_seed_default_legal_package_after_company_insert()'))),
    ('Tidigare vägfråga', to_regprocedure('public.ediel_registry_route_source_v1(uuid)') IS NOT NULL),
    ('grid_owners_review_ediel_idx', to_regclass('public.grid_owners_review_ediel_idx') IS NULL),
    ('grid_owners_review_name_idx', to_regclass('public.grid_owners_review_name_idx') IS NULL),
    ('grid_owners_review_org_idx', to_regclass('public.grid_owners_review_org_idx') IS NULL),
    ('grid_owners_review_organization_idx', to_regclass('public.grid_owners_review_organization_idx') IS NULL),
    ('platform_actor_routes_recipient_idx', to_regclass('public.platform_actor_routes_recipient_idx') IS NULL),
    ('gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid)', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid)'))='89a1c47ca12876efad50e9e1801956b6c52331cffad13c4cabb4ff05661c117f')
) AS prov(villkor,stammer)
ORDER BY villkor;
