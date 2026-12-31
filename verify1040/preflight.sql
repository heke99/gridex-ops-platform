-- Skrivskyddad kontroll av de 25 äldre funktionerna före 79276.
-- Båda grupperna jämförs med den avsedda källan efter 79269.
-- Före 79240 förväntas 9 matchningar och 16 saknade. Efter 79269 ska alla 25 matcha.
WITH expected(stage, ns, fn, argument_types, expected_sha) AS (
  VALUES
    ('01_before_79240','gridex_ediel_readiness','verified_grid_owner_family_v1','public.actor_readiness_status,pg_catalog.uuid,pg_catalog.text','9788d8218b50b525eadc8fc15095b9679ac6eb737e779588a0082df0fd24a649'),
    ('01_before_79240','gridex_internal','actor_open_blocking_conflict_counts','','e4f8707f05a0c7634766475fa549f4caa36d53584b8f10ba2a8cfa042016202c'),
    ('01_before_79240','gridex_registry_import','lock_import_graph_v1','','f84e16df7d508349c1824f3c8c74acd29143fc1468081bc4013df85447187212'),
    ('01_before_79240','gridex_registry_import','refresh_grid_owners_v1','pg_catalog.uuid','4255eefdf86051dbfd4f7a50961acba047840c69ca35d3cab93b9c160169116d'),
    ('01_before_79240','gridex_registry_import','route_tuple_v1','public.platform_actor_routes','d555603e2d3ed64c8ca55b6cdb40e064da7e36eb039469a5139467d773bd7893'),
    ('01_before_79240','gridex_registry_import','verified_grid_owner_group_v1','public.grid_owners','acd8463c66606e0c3259960f366e8fd78d89557fe41520433bbc0614a0178724'),
    ('01_before_79240','public','ediel_apply_actor_registry_v1','pg_catalog.uuid,pg_catalog.text,pg_catalog.text,pg_catalog.text,pg_catalog.text,pg_catalog.jsonb','546f411409110108405434085c2c621ce21109433e734b04d7f2b9fdf43fc830'),
    ('01_before_79240','public','gridex_audit_critical_row_change','','e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0'),
    ('01_before_79240','public','gridex_grid_owner_name_key','pg_catalog.text','b4597732d33dd066a4c6883db44b62948e56769c894a4ea9b2cf99c23c9118ef'),
    ('02_added_79240_79269','gridex_registry_import','apply_previous_electricity_stops_v1','pg_catalog.jsonb,pg_catalog.text,pg_catalog.uuid,pg_catalog.jsonb','3abfaefbea2fab99ca163ab501040afe1b5c44953ab2083debc20fc973eb89ca'),
    ('02_added_79240_79269','gridex_registry_import','auto_route_image_v1','','69faa45bac800b11842a76af8340241c4f99bd1f6d4367e716553aa4ca4fb587'),
    ('02_added_79240_79269','gridex_registry_import','commit_registry_write_v1','pg_catalog.uuid,pg_catalog.uuid,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.text','c3986c74ece4b29e35cc61964f7b643f401b7248df43abc66036d32b419cef85'),
    ('02_added_79240_79269','gridex_registry_import','electricity_effects_v1','pg_catalog.jsonb,pg_catalog.jsonb','8284df36d3e5246f0c778d95d6d078c8d75cbc060d9831498449cc2ad2f50640'),
    ('02_added_79240_79269','gridex_registry_import','electricity_state_v1','','44daafb68e4886a87e1a8cef98d1b93b3b8abd70c66cce49b0fe98c87832d50a'),
    ('02_added_79240_79269','gridex_registry_import','install_electricity_source_v1','pg_catalog.uuid,pg_catalog.uuid,pg_catalog.jsonb','7aea16ab6892cc1eff141b6e362a6032bf638449fe93506310348f8a86ecda2e'),
    ('02_added_79240_79269','gridex_registry_import','owner_effects_v1','pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.jsonb','d0891610508adc8c6b5eb123933e297a902cdb9aa9ed86b5eae1e7cc2d0fd49d'),
    ('02_added_79240_79269','gridex_registry_import','owner_state_v1','pg_catalog.jsonb','4174f20fd6731f99b6aecc2bf21fee37154c81c50213c1af2c6b23e3836197fa'),
    ('02_added_79240_79269','gridex_registry_import','previous_electricity_plan_v1','pg_catalog.jsonb,pg_catalog.text,pg_catalog.uuid','c94c66f2288ae2c9c6b3342225af24dc7db12d87235e3c7672f8228b022ab1a2'),
    ('02_added_79240_79269','gridex_registry_import','require_prior_rights_v1','pg_catalog.jsonb,pg_catalog.text,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.jsonb','36621cd12e1b192fb1b8c488d42299e83efacf5bb3f1cc739b46b15af3de3c19'),
    ('02_added_79240_79269','gridex_registry_import','require_write_binding_v1','pg_catalog.bytea,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.text','9c2bd2c8a07f8d19589d2faaca8af42aad76f35cb261223fd124fef9b315456e'),
    ('02_added_79240_79269','gridex_registry_import','retired_el_route_v1','public.platform_actor_routes','d3716ed8aa152828601bdef9036a69caaf6ee06b2b0d100cee7070a37567334a'),
    ('02_added_79240_79269','gridex_registry_import','review_effects_v1','pg_catalog.uuid,pg_catalog.uuid,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.text,pg_catalog.text','410223af6df9f9f1bd011cfc47a83aa83db98b6297644dec9e3b40297202a3a6'),
    ('02_added_79240_79269','gridex_registry_import','simulate_registry_write_v4','pg_catalog.uuid,pg_catalog.uuid,pg_catalog.jsonb,pg_catalog.jsonb','4c874146138db1198f75ff96384cc4364a261860ad1ce8244d5bf8e8ee10046b'),
    ('02_added_79240_79269','gridex_registry_import','verify_owner_outcomes_v1','pg_catalog.uuid,pg_catalog.uuid,pg_catalog.text,pg_catalog.jsonb','7e1b8ed8663d922fdff830c59f8b45ccef8543ac2322d09e2c5f53580666d8e1'),
    ('02_added_79240_79269','gridex_registry_import','write_preview_v1','pg_catalog.uuid,pg_catalog.uuid,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.text,pg_catalog.text','57affb35ce3bc064e321c4d8c32ff07c4fcfddfc7d0448239e01b4ebd316c654')
), results AS (
  SELECT e.stage, e.ns || '.' || e.fn AS function_name,
         CASE WHEN p.oid IS NULL THEN 'missing'
              WHEN pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex') = e.expected_sha
              THEN 'matching' ELSE 'mismatch' END AS status
  FROM expected AS e
  LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname::pg_catalog.text = e.ns
  LEFT JOIN pg_catalog.pg_proc AS p
    ON p.pronamespace = n.oid AND p.proname::pg_catalog.text = e.fn AND p.prokind = 'f'
   AND pg_catalog.array_to_string(ARRAY(
       SELECT tn.nspname::pg_catalog.text || '.' || t.typname::pg_catalog.text
       FROM pg_catalog.unnest(p.proargtypes::pg_catalog.oid[]) WITH ORDINALITY AS a(type_oid, pos)
       JOIN pg_catalog.pg_type AS t ON t.oid = a.type_oid
       JOIN pg_catalog.pg_namespace AS tn ON tn.oid = t.typnamespace
       ORDER BY a.pos
   ), ',') = e.argument_types
)
SELECT stage,
       pg_catalog.count(*) FILTER (WHERE status='matching') AS matching,
       pg_catalog.count(*) FILTER (WHERE status='missing') AS missing,
       pg_catalog.count(*) FILTER (WHERE status='mismatch') AS mismatch,
       COALESCE(pg_catalog.array_agg(function_name ORDER BY function_name) FILTER (WHERE status='missing'), ARRAY[]::pg_catalog.text[]) AS missing_functions,
       COALESCE(pg_catalog.array_agg(function_name ORDER BY function_name) FILTER (WHERE status='mismatch'), ARRAY[]::pg_catalog.text[]) AS mismatched_functions
FROM results
GROUP BY stage
ORDER BY stage;
