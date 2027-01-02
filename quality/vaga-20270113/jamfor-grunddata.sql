-- Kör för jämförelsen i en godkänd miljö med läsrätt till katalogerna.
-- Inga användare, bolagsuppgifter, meddelanden eller nyckelvärden för inloggning.
BEGIN READ ONLY;

SELECT coalesce(m.role_key, r.key) AS roll, r.scope, r.is_active,
       m.membership_role, m.is_assignable,
       count(rp.permission_id) FILTER (WHERE rp.effect = 'allow') AS tillatna,
       count(rp.permission_id) FILTER (WHERE rp.effect = 'deny') AS nekade
FROM public.roles r
FULL JOIN public.canonical_tenant_access_role_mapping m ON m.role_key = r.key
LEFT JOIN public.role_permissions rp ON rp.role_id = r.id
GROUP BY 1, 2, 3, 4, 5
ORDER BY 1;

SELECT p.key AS rattighet, p.is_active, r.key AS roll, rp.effect
FROM public.permissions p
LEFT JOIN public.role_permissions rp ON rp.permission_id = p.id
LEFT JOIN public.roles r ON r.id = rp.role_id
ORDER BY 1, 3, 4;

-- Endast antal. Kontrollera även giltighet, täckning och beslut separat.
SELECT 'price_areas' AS register, count(*) AS antal FROM public.price_areas
UNION ALL SELECT 'price_area_localities', count(*) FROM public.price_area_localities
UNION ALL SELECT 'platform_market_actors', count(*) FROM public.platform_market_actors
UNION ALL SELECT 'platform_actor_routes', count(*) FROM public.platform_actor_routes
UNION ALL SELECT 'platform_actor_contacts', count(*) FROM public.platform_actor_contacts
UNION ALL SELECT 'platform_grid_areas', count(*) FROM public.platform_grid_areas
UNION ALL SELECT 'platform_grid_owners', count(*) FROM public.platform_grid_owners
UNION ALL SELECT 'platform_postal_code_grid_mappings', count(*) FROM public.platform_postal_code_grid_mappings
UNION ALL SELECT 'grid_area_mappings', count(*) FROM public.grid_area_mappings
UNION ALL SELECT 'ediel_market_calendar_entries', count(*) FROM public.ediel_market_calendar_entries
UNION ALL SELECT 'ediel_message_rules', count(*) FROM public.ediel_message_rules
UNION ALL SELECT 'ediel_aperak_error_rules', count(*) FROM public.ediel_aperak_error_rules
UNION ALL SELECT 'ediel_field_matrix_rules', count(*) FROM public.ediel_field_matrix_rules
UNION ALL SELECT 'ediel_message_semantics', count(*) FROM public.ediel_message_semantics
UNION ALL SELECT 'ediel_rule_packs', count(*) FROM public.ediel_rule_packs
UNION ALL SELECT 'spot_price_sources', count(*) FROM public.spot_price_sources
UNION ALL SELECT 'consumption_profiles', count(*) FROM public.consumption_profiles
UNION ALL SELECT 'invoice_provider_catalog', count(*) FROM public.invoice_provider_catalog
ORDER BY 1;

ROLLBACK;
