-- R44.5.6, 22.5. Kör med läsbehörighet över alla bolag. Bara antal lämnar databasen.
-- 11.1 (20270120541100) stoppar installationen om något länkat kort saknar mål
-- i samma bolag. Även en länk med tomt bolag ska räknas.
SELECT count(*) AS kundkort_utan_mal_i_eget_bolag
FROM public.customers AS source
WHERE source.merged_into_customer_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.customers AS target
    WHERE target.company_id = source.company_id AND target.id = source.merged_into_customer_id
  );

-- Följande antal visar sådant som kan stoppa arbetet efter installationen.
-- 12.10 (20270120570001). Pröva varje bolags verkliga nummerserier utan att
-- tilldela nummer. Två bindestreck omsluter kundnumret i avtalsnumret.
SELECT count(*) FILTER (WHERE width + next_width > 35) AS bolag_over_35_vid_nasta_kund,
       count(*) FILTER (WHERE width + existing_width > 35) AS bolag_over_35_med_befintlig_kund,
       count(*) FILTER (WHERE width + greatest(next_width, existing_width) > 35) AS bolag_over_35_totalt
FROM (
  SELECT length(coalesce(d.prefix, public.gridex_default_document_prefix(c.id, 'contract')))
           + 2 + coalesce(d.padding, 6) AS width,
         length(public.gridex_default_customer_number_prefix(c.id)) + 1
           + length(greatest(100001::numeric, n.next_number, k.last_number + 1)::text) AS next_width,
         k.existing_width
  FROM public.companies c
  LEFT JOIN public.company_number_sequences d ON d.company_id = c.id AND d.sequence_key = 'contract'
  LEFT JOIN public.company_customer_number_sequences n ON n.company_id = c.id
  LEFT JOIN (
    SELECT company_id, max(length(regexp_replace(customer_number, '[^A-Za-z0-9-]', '', 'g'))) AS existing_width,
           max(substring(customer_number FROM '([0-9]+)$')::numeric) AS last_number
    FROM public.customers GROUP BY company_id
  ) k ON k.company_id = c.id
) widths;

-- 12.6 (20270120565001). Redovisa också överlappet. Ett aktivt sändlås
-- gäller bolaget i samma miljö, oberoende av vilken arbetare som fått raden.
-- Två köposter kan höra till samma meddelande. Räkna därför även originalen.
SELECT count(*) FILTER (WHERE active_lock AND status IN ('prepared', 'queued')) AS ko_med_aktivt_sandlas,
       count(*) FILTER (WHERE cancelled) AS oppna_rader_for_avbruten_prodat,
       count(DISTINCT ediel_message_id) FILTER (WHERE cancelled) AS avbrutna_prodat_med_oppna_rader,
       count(*) FILTER (WHERE cancelled AND active_lock AND status IN ('prepared', 'queued')) AS ko_med_bada_hindren,
       count(*) FILTER (WHERE cancelled AND status = 'sending') AS avbrutna_rader_hamtade_av_arbetare,
       count(*) FILTER (WHERE cancelled AND (
         sent_at IS NOT NULL OR gridex_service_permission.message_may_have_left_v1(company_id, ediel_message_id)
         OR gridex_ediel_transport.uncertain_delivery_at_v1(company_id, ediel_message_id) IS NOT NULL
       )) AS avbrutna_rader_med_mojlig_sandning
FROM (
  SELECT o.company_id, o.ediel_message_id, o.status, o.sent_at,
         EXISTS (
           SELECT 1 FROM public.ediel_send_locks l
           WHERE l.company_id = o.company_id AND (o.environment IS NULL OR l.environment = o.environment)
             AND l.locked AND (l.expires_at IS NULL OR l.expires_at > statement_timestamp())
         ) AS active_lock,
         m.status = 'cancelled' AND m.direction = 'outbound'
           AND m.message_family = 'PRODAT' AND m.message_code NOT IN ('Z13','Z18') AS cancelled
  FROM public.ediel_outbox o
  LEFT JOIN public.ediel_messages m ON m.company_id = o.company_id AND m.id = o.ediel_message_id
    AND m.environment = o.environment
  WHERE o.status IN ('draft','prepared','queued','sending','failed','blocked','blocked_tenant_state')
) queue;

-- 14.2 (20270120542200). Ett marknadsdygn räknas en gång per bolag,
-- område och nätägare, även när många underlag delar det. Kontrollera också
-- dagens pågående leveranser som ännu inte hunnit bilda underlag.
-- Granska registret direkt. Den senare avstämningsfunktionen tar radlås.
SELECT count(*) FILTER (WHERE billing) AS underlagsdygn_utan_styrkt_balansansvar,
       count(*) FILTER (WHERE current_supply) AS omraden_utan_styrkt_balansansvar_idag,
       count(DISTINCT company_id) AS bolag_utan_styrkt_balansansvar
FROM (
  WITH days AS (
    SELECT DISTINCT u.company_id, m.grid_area_code AS area, m.grid_owner_ediel_id AS network,
           (i.period_start AT TIME ZONE 'Etc/GMT-1')::date AS day, true AS billing
    FROM public.billing_underlays u
    JOIN public.metering_points m ON m.company_id = u.company_id AND m.id = u.metering_point_id
    JOIN public.billing_underlay_items i ON i.company_id = u.company_id AND i.billing_underlay_id = u.id
    WHERE u.energy_direction = 'consumption' AND u.settlement_type = 'invoice'
      AND u.source_system = 'normalized_metering_values' AND u.status IN ('validated','exported')
      AND u.readiness_status = 'ready' AND u.missing_values_count = 0
      AND NOT m.is_test_data AND coalesce(m.product_direction,m.measurement_type) = 'consumption'
    UNION ALL
    SELECT DISTINCT p.company_id, m.grid_area_code, m.grid_owner_ediel_id,
           (statement_timestamp() AT TIME ZONE 'Etc/GMT-1')::date, false
    FROM public.customer_supply_periods p
    JOIN public.metering_points m ON m.company_id = p.company_id AND m.id = p.metering_point_id
    WHERE p.status IN ('active','confirmed_by_grid_owner','ending')
      AND p.market_start_at <= statement_timestamp()
      AND (p.market_end_at IS NULL OR p.market_end_at > statement_timestamp())
      AND NOT m.is_test_data AND coalesce(m.product_direction,m.measurement_type) = 'consumption'
  ), scopes AS (
    SELECT company_id, area, network, day, day::timestamp AT TIME ZONE 'Etc/GMT-1' AS starts_at,
           bool_or(billing) AS billing, bool_or(NOT billing) AS current_supply
    FROM days GROUP BY company_id, area, network, day
  )
  SELECT s.company_id, s.billing, s.current_supply
  FROM scopes s
  LEFT JOIN LATERAL gridex_brp_changes.registered_ground_v1(
    s.company_id, 'production', s.area, 'consumption', s.starts_at
  ) g ON true
  WHERE g.id IS NULL OR g.dso_ediel_id IS DISTINCT FROM s.network
    OR g.valid_to < s.starts_at + interval '24 hours'
    OR g.id IS DISTINCT FROM (gridex_brp_changes.registered_ground_v1(
      s.company_id, 'production', s.area, 'consumption', s.starts_at + interval '24 hours' - interval '1 microsecond'
    )).id
    OR g.registry_snapshot IS DISTINCT FROM gridex_brp_changes.registry_snapshot_v1(g.dso_actor_id, g.brp_actor_id)
    OR EXISTS (
      SELECT 1 FROM (VALUES (g.dso_actor_id, g.dso_ediel_id, 'grid_owner'),
                            (g.brp_actor_id, g.brp_ediel_id, 'balance_responsible')) AS role(actor, ediel, kind)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.platform_market_actors a
        JOIN public.platform_actor_roles r ON r.actor_id = a.id AND r.is_active AND r.actor_role = role.kind
        WHERE a.id = role.actor AND a.status = 'active' AND a.match_status = 'verified'
      ) OR NOT EXISTS (
        SELECT 1 FROM public.platform_actor_identifiers i
        WHERE lower(i.identifier_type) IN ('edielid','ediel_id') AND i.identifier_value = role.ediel
          AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from <= s.day)
          AND (i.valid_to IS NULL OR i.valid_to >= s.day)
        HAVING bool_and(i.actor_id = role.actor)
      )
    )
) gaps;
