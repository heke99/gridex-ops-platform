-- SV.09 och R5.14: hur länge mätvärden ska sparas. Ägarbeslut 2026-12-21.
--
-- 1. Mätvärden bakom en faktura är räkenskapsinformation och sparas till och med det sjunde
--    kalenderåret efter det år då räkenskapsåret slutade. Övriga mätvärden sparas till och med
--    det sjätte kalenderåret efter det år de avser. Tiden är en inställning som ett bolag kan
--    förlänga men inte korta.
-- 2. Räkenskapsårets slut är en inställning per bolag. Saknas den räknas fakturadatum plus 18
--    månader som senaste möjliga slut, samma försiktiga räkning som för andra verifikationer.
-- 3. gridex_metering_retention_list_v1 visar vad som är gallringsbart och varför resten behålls.
--    Den raderar inget och lämnar inte ut något mätvärde.
-- 4. Raderingen av mätvärden är inte påslagen. De två funktioner som kunde radera dem tar inga
--    mätvärden, vilket läge jobben än körs i.
-- 5. Ett avslutat tillstånd får inte längre en raderingstid 30 dagar efter slutet. Tider som den
--    regeln har satt tas bort. En uttryckligen avtalad tid står kvar.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- Tillstånden: 30-dagarstiden upphör.
-- ---------------------------------------------------------------------------
DROP TRIGGER metering_permissions_erase_default_tg ON public.metering_permissions;
DROP FUNCTION public.gridex_permission_default_erase_at_v1();

COMMENT ON COLUMN public.metering_permissions.data_erase_at IS
  'Uttryckligen avtalad tid då mätvärdena under tillståndet ska vara raderade. Sätts inte av databasen när tillståndet avslutas. Hur länge värdena ska sparas räknas av gridex_metering_earliest_erasure_day_v1.';
COMMENT ON COLUMN public.metering_permissions.data_erased_at IS
  'När mätvärdena under tillståndet raderades. NULL så länge inget har raderats.';

-- Första gången tiden syns avgör, i revisionsloggen och i mottagningens kvitton. Var tillståndet
-- öppet då är tiden avtalad. Var det avslutat är den 30-dagarstiden bara om den är exakt slutet
-- plus 30 dagar, eller utan känt slut 30 dagar efter att den skrevs. Saknas spår krävs dessutom att
-- tillståndet är avslutat nu. Går det inte att visa står tiden kvar.
UPDATE public.metering_permissions p SET data_erase_at = NULL
  FROM public.metering_permissions own
  LEFT JOIN LATERAL (
    SELECT a.new_values AS state, a.created_at AS at FROM public.audit_logs a
     WHERE a.company_id = own.company_id AND a.entity_type = 'metering_permissions' AND a.entity_id = own.id::text
       AND (a.new_values ->> 'data_erase_at')::timestamptz = own.data_erase_at
       AND (a.old_values ->> 'data_erase_at')::timestamptz IS DISTINCT FROM own.data_erase_at
     ORDER BY a.created_at, a.id LIMIT 1) logged ON true
  LEFT JOIN LATERAL (
    SELECT s.state, tr.applied_at AS at FROM gridex_received_sources.permission_effect_transitions_v1 tr
     CROSS JOIN LATERAL (VALUES (0, tr.previous_state), (1, tr.resulting_state)) s(ord, state)
     WHERE tr.company_id = own.company_id AND tr.permission_id = own.id AND (s.state ->> 'data_erase_at')::timestamptz = own.data_erase_at
     ORDER BY (tr.resulting_state ->> 'market_state_version')::bigint, s.ord LIMIT 1) received ON true
  CROSS JOIN LATERAL (
    SELECT coalesce(logged.state, received.state, to_jsonb(own)) AS state, coalesce(logged.at, received.at) AS at,
           (SELECT max(ps.end_at) FROM public.metering_permission_sites ps WHERE ps.company_id = own.company_id AND ps.metering_permission_id = own.id) AS site_end) first_seen
 WHERE p.id = own.id AND p.company_id = own.company_id AND own.data_erase_at IS NOT NULL
   AND first_seen.state ->> 'status' IN ('ended', 'cancelled', 'rejected_active', 'rejected_passive_timeout')
   AND (received.state IS NULL OR received.state ->> 'status' IN ('ended', 'cancelled', 'rejected_active', 'rejected_passive_timeout'))
   AND CASE WHEN first_seen.state ->> 'approved_end_at' IS NOT NULL
         THEN own.data_erase_at = (first_seen.state ->> 'approved_end_at')::timestamptz + interval '30 days'
         ELSE coalesce(own.data_erase_at = first_seen.site_end + interval '30 days', false)
           OR coalesce(own.data_erase_at - first_seen.at BETWEEN interval '30 days' AND interval '30 days 1 hour', false) END;

-- Kvitton på en radering som inte tog något värde är inte sanna.
UPDATE public.metering_permissions p SET data_erased_at = NULL
 WHERE p.data_erased_at IS NOT NULL
   AND (SELECT bool_and(coalesce((a.new_values ->> 'metering_values')::integer, 1) = 0
                    AND coalesce((a.new_values ->> 'normalized_metering_values')::integer, 1) = 0
                    AND coalesce((a.new_values ->> 'e66_stage_effects')::integer, 1) = 0)
          FROM public.audit_logs a
         WHERE a.company_id = p.company_id AND a.entity_type = 'metering_permission' AND a.entity_id = p.id::text
           AND a.action = 'metering_permission.data_erased');

-- ---------------------------------------------------------------------------
-- Tiden: två lägen i den tabell där gallringstiderna redan ställs in.
-- ---------------------------------------------------------------------------
ALTER TABLE public.customer_data_purge_policies DROP CONSTRAINT customer_data_purge_policies_category_check;
ALTER TABLE public.customer_data_purge_policies ADD CONSTRAINT customer_data_purge_policies_category_check
  CHECK (category IN ('customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments', 'metering_values_accounting', 'metering_values_other'));
ALTER TABLE public.customer_data_purge_policies DROP CONSTRAINT customer_data_purge_policies_basis_check;
ALTER TABLE public.customer_data_purge_policies ADD CONSTRAINT customer_data_purge_policies_basis_check
  CHECK (basis IN ('end_of_statistics_month', 'end_of_metering_period', 'last_case_closure', 'end_of_fiscal_year_calendar_year', 'end_of_metering_calendar_year'));

-- Den gamla tiden för normaliserade mätvärden (36 månader) blir den nya. Ett längre eget beslut behålls.
UPDATE public.customer_data_purge_policies
   SET category = 'metering_values_other', retention_months = greatest(retention_months, 72), basis = 'end_of_metering_calendar_year',
       source = left('Ägarbeslut 2026-12-21 (SV.09, R5.14). Tidigare ' || retention_months || ' månader: ' || source, 500)
 WHERE category = 'normalized_metering_values';
INSERT INTO public.customer_data_purge_policies (company_id, category, actor_role, retention_months, basis, source) VALUES
  (NULL, 'metering_values_other', NULL, 72, 'end_of_metering_calendar_year', 'Ägarbeslut 2026-12-21 (SV.09, R5.14)'),
  (NULL, 'metering_values_accounting', NULL, 84, 'end_of_fiscal_year_calendar_year', 'Ägarbeslut 2026-12-21 (SV.09, R5.14)')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- Räkenskapsårets slut per bolag.
-- ---------------------------------------------------------------------------
CREATE TABLE public.company_fiscal_year_ends (
  company_id uuid PRIMARY KEY REFERENCES public.companies (id) ON DELETE CASCADE,
  -- Sista dagen i ett räkenskapsår. Senare år antas sluta samma månad.
  fiscal_year_end date NOT NULL CHECK (extract(day FROM fiscal_year_end + 1) = 1),
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.company_fiscal_year_ends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.company_fiscal_year_ends FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.company_fiscal_year_ends TO service_role;
CREATE POLICY company_fiscal_year_ends_service_role_read ON public.company_fiscal_year_ends FOR SELECT TO service_role USING (true);
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('company_fiscal_year_ends', 'tenant', 'Bolagets räkenskapsårs slut, för lagringstiden av räkenskapsinformation. En rad per bolag. Bara spara-funktionen skriver, och bara tjänsterollen läser.',
  NULL, 'migration:20261227700000')
ON CONFLICT (table_name) DO NOTHING;

-- NULL tar bort inställningen, och den försiktiga räkningen gäller igen.
CREATE FUNCTION public.gridex_set_company_fiscal_year_end_v1(p_company_id uuid, p_actor_user_id uuid, p_fiscal_year_end date) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_previous date;
BEGIN
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'company_fiscal_year_end_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_fiscal_year_end IS NOT NULL AND (extract(day FROM p_fiscal_year_end + 1) <> 1
     OR p_fiscal_year_end NOT BETWEEN DATE '2000-01-01' AND (current_date + interval '18 months')::date) THEN
    RAISE EXCEPTION 'company_fiscal_year_end_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('company_fiscal_year_end:' || p_company_id, 0));
  SELECT f.fiscal_year_end INTO v_previous FROM public.company_fiscal_year_ends f WHERE f.company_id = p_company_id;
  IF p_fiscal_year_end IS NULL THEN
    DELETE FROM public.company_fiscal_year_ends WHERE company_id = p_company_id;
  ELSE
    INSERT INTO public.company_fiscal_year_ends (company_id, fiscal_year_end, decided_by) VALUES (p_company_id, p_fiscal_year_end, p_actor_user_id)
    ON CONFLICT (company_id) DO UPDATE SET fiscal_year_end = excluded.fiscal_year_end, decided_by = excluded.decided_by, decided_at = now();
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'company_fiscal_year_end', p_company_id::text, 'company.fiscal_year_end_set',
    jsonb_build_object('fiscal_year_end', v_previous), jsonb_build_object('fiscal_year_end', p_fiscal_year_end), jsonb_build_object('rule', 'SV.09'));
  RETURN jsonb_build_object('fiscalYearEnd', p_fiscal_year_end);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_set_company_fiscal_year_end_v1(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_set_company_fiscal_year_end_v1(uuid, uuid, date) TO service_role;

-- ---------------------------------------------------------------------------
-- Tidigaste dag ett mätvärde får raderas.
-- ---------------------------------------------------------------------------
-- p_period_end: när perioden slutar (exklusive). p_role: 'supplier' när värdet säkert togs emot som
-- elleverantör. Alla andra värden räknas som energitjänstens och släpps aldrig före 2029-01-01.
-- p_bookkeeping_date: fakturans datum när värdet är räkenskapsinformation, annars NULL.
-- NULL som svar: ingen beslutad tid, värdet får inte raderas.
CREATE FUNCTION public.gridex_metering_earliest_erasure_day_v1(p_company_id uuid, p_period_end timestamptz, p_role text, p_bookkeeping_date date DEFAULT NULL) RETURNS date
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  WITH setting AS (
    SELECT public.gridex_customer_data_purge_retention_months_v1(p_company_id, 'metering_values_other') AS other_months,
           public.gridex_customer_data_purge_retention_months_v1(p_company_id, 'metering_values_accounting') AS accounting_months,
           -- Inställningen säger inget om bokföring före det angivna räkenskapsåret.
           (SELECT f.fiscal_year_end FROM public.company_fiscal_year_ends f
             WHERE f.company_id = p_company_id AND p_bookkeeping_date > (f.fiscal_year_end - interval '1 year')::date) AS fiscal_year_end
  ), earliest AS (
    SELECT s.*,
      make_date(extract(year FROM (p_period_end - interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm')::integer + 1, 1, 1)
        + make_interval(months => s.other_months) AS other_day,
      public.gridex_bookkeeping_retention_end_v1(p_bookkeeping_date,
        (make_date(extract(year FROM p_bookkeeping_date)::integer
                   + CASE WHEN extract(month FROM p_bookkeeping_date) > extract(month FROM s.fiscal_year_end) THEN 1 ELSE 0 END,
                   extract(month FROM s.fiscal_year_end)::integer, 1) + interval '1 month - 1 day')::date)
        + 1 + make_interval(months => greatest(s.accounting_months - 84, 0)) AS accounting_day
    FROM setting s
  )
  SELECT CASE WHEN e.other_day IS NOT NULL AND (p_bookkeeping_date IS NULL OR e.accounting_months IS NOT NULL) THEN
    greatest(e.other_day, e.accounting_day, CASE WHEN p_role IS DISTINCT FROM 'supplier' THEN DATE '2029-01-01' END)::date END
  FROM earliest e
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_earliest_erasure_day_v1(uuid, timestamptz, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_metering_earliest_erasure_day_v1(uuid, timestamptz, text, date) TO service_role;

-- ---------------------------------------------------------------------------
-- Prövningen, per anläggning och månad. Intern: läses av listan och torrkörningen.
-- ---------------------------------------------------------------------------
-- Alla kopior av samma månad prövas ihop (originalrad, normaliserad rad och sparad serie), så ett
-- skäl att behålla en av dem behåller alla. p_due_only hoppar över perioder som är för unga.
CREATE FUNCTION public.gridex_metering_retention_periods_v1(p_company_id uuid, p_day date, p_facilities text[], p_due_only boolean)
RETURNS TABLE (facility_id text, metering_point_id uuid, period_start timestamptz, period_end timestamptz, roles text[], permission_ids uuid[],
  earliest_erasure_day date, reason_codes text[], record_count bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    SET plan_cache_mode TO 'force_custom_plan'
    AS $$
DECLARE
  v_due_before timestamptz;
BEGIN
  IF p_due_only THEN
    v_due_before := make_timestamptz(extract(year FROM p_day - make_interval(months =>
      coalesce(public.gridex_customer_data_purge_retention_months_v1(p_company_id, 'metering_values_other'), 0)))::integer, 1, 1, 0, 0, 0, 'Europe/Stockholm');
  END IF;
  RETURN QUERY
  WITH point AS MATERIALIZED (
    SELECT m.id, m.metering_point_id AS facility, m.customer_id FROM public.metering_points m
     WHERE m.company_id = p_company_id AND (p_facilities IS NULL OR m.metering_point_id = ANY (p_facilities))
  ), copies AS (
    SELECT pt.facility, v.customer_id, v.period_start AS starts, coalesce(v.period_end, greatest(v.period_start, v.read_at, v.created_at)) AS ends,
           coalesce(v.source_ediel_message_id, v.source_message_id) AS message_id, v.billing_status IN ('invoiced', 'credited') AS billed
      FROM point pt JOIN public.metering_values v ON v.company_id = p_company_id AND v.metering_point_id = pt.id
     WHERE v_due_before IS NULL OR v.period_start < v_due_before OR v.period_start IS NULL
    UNION ALL
    SELECT pt.facility, n.customer_id, n.period_start, n.period_end, n.source_message_id, n.billing_status IN ('invoiced', 'credited')
      FROM point pt JOIN public.normalized_metering_values n ON n.company_id = p_company_id AND n.metering_point_id = pt.id
     WHERE v_due_before IS NULL OR n.period_start < v_due_before
    UNION ALL
    SELECT coalesce(pt.facility, s.external_metering_point_id), s.attributed_customer_id, s.period_start, coalesce(s.period_end, greatest(s.period_start, s.created_at)),
           s.source_ediel_message_id, false
      FROM public.meter_reading_series s LEFT JOIN point pt ON pt.id = s.metering_point_id
     WHERE s.company_id = p_company_id AND s.series_kind <> 'request' AND coalesce(pt.facility, s.external_metering_point_id) IS NOT NULL
       AND (p_facilities IS NULL OR coalesce(pt.facility, s.external_metering_point_id) = ANY (p_facilities))
       AND (v_due_before IS NULL OR s.period_start < v_due_before OR s.period_start IS NULL)
  ), delivery AS (
    -- Först per originalmeddelande, så att kvartsvärden inte sorteras ett och ett.
    SELECT c.facility, date_trunc('month', (c.ends - interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm') AS month, c.customer_id, c.message_id,
           min(least(c.starts, c.ends - interval '1 microsecond')) AS starts, max(c.ends) AS ends, count(*) AS records, bool_or(c.billed) AS billed
      FROM copies c WHERE v_due_before IS NULL OR c.ends <= v_due_before
     GROUP BY 1, 2, 3, 4
  ), segment AS MATERIALIZED (
    SELECT v.facility, min(v.starts) AS starts, max(v.ends) AS ends, sum(v.records)::bigint AS records, bool_or(v.billed) AS billed,
           array_agg(DISTINCT v.customer_id) FILTER (WHERE v.customer_id IS NOT NULL) AS customers,
           -- Rollen läses ur originalmeddelandet: energitjänsteföretag, elleverantör eller okänd.
           array_agg(DISTINCT CASE WHEN em.application_reference LIKE '23-DGI-%' THEN 'energy_service'
                                   WHEN em.application_reference LIKE '23-DDQ-%' THEN 'supplier' ELSE 'unknown' END) AS roles
      FROM delivery v LEFT JOIN public.ediel_messages em ON em.id = v.message_id AND em.company_id = p_company_id
     GROUP BY v.facility, v.month
  ), permitted AS MATERIALIZED (
    SELECT coalesce(s.facility_id, pt.facility) AS facility, p.id, p.customer_id, p.data_legal_hold,
           p.status IN ('active', 'approved', 'partially_approved', 'z14_received') AND coalesce(s.status IN ('approved', 'active'), true)
             AND coalesce(s.permission_end_at > p_day::timestamp AT TIME ZONE 'Europe/Stockholm', true) AS valid,
           coalesce(s.start_at, s.start_date::timestamp AT TIME ZONE 'Europe/Stockholm', '-infinity') AS starts,
           coalesce(s.end_at, (s.end_date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity') AS ends
      FROM public.metering_permissions p
      LEFT JOIN public.metering_permission_sites s ON s.metering_permission_id = p.id AND s.company_id = p_company_id
      LEFT JOIN point pt ON pt.id = coalesce(s.metering_point_id, p.metering_point_id)
     WHERE p.company_id = p_company_id
  ), attributed AS MATERIALIZED (
    SELECT sg.*, pt.id AS point_id, pm.ids AS permission_ids, pm.held, pm.valid,
           CASE WHEN sg.customers IS NULL AND pm.customers IS NULL THEN array_remove(ARRAY[pt.customer_id], NULL)
                ELSE ARRAY(SELECT DISTINCT unnest(sg.customers || pm.customers)) END AS holders
      FROM segment sg LEFT JOIN point pt ON pt.facility = sg.facility
      CROSS JOIN LATERAL (
        SELECT coalesce(array_agg(DISTINCT x.id), '{}') AS ids, array_agg(DISTINCT x.customer_id) AS customers, bool_or(x.data_legal_hold) AS held, bool_or(x.valid) AS valid
          FROM permitted x WHERE x.facility = sg.facility AND x.starts < sg.ends AND x.ends > sg.starts) pm
  ), found AS MATERIALIZED (
    SELECT pt.* FROM point pt WHERE pt.facility IN (SELECT sg.facility FROM segment sg)
  ), underlay AS MATERIALIZED (
    -- Fakturaunderlag för mätpunkten. Ett underlag utan mätpunkt gäller kunden.
    SELECT u.id, pt.facility, NULL::uuid AS customer_id, coalesce(u.billing_period_start::timestamp AT TIME ZONE 'Europe/Stockholm', '-infinity') AS starts,
           coalesce(u.billing_period_end::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity') AS ends
      FROM found pt JOIN public.billing_underlays u ON u.company_id = p_company_id AND u.metering_point_id = pt.id WHERE u.status <> 'failed'
    UNION ALL
    SELECT u.id, pt.facility, NULL, b.period_start, b.period_end
      FROM found pt JOIN public.billing_underlay_items b ON b.company_id = p_company_id AND b.metering_point_id = pt.id
      JOIN public.billing_underlays u ON u.company_id = p_company_id AND u.id = b.billing_underlay_id WHERE u.status <> 'failed'
    UNION ALL
    SELECT u.id, NULL, u.customer_id, coalesce(u.billing_period_start::timestamp AT TIME ZONE 'Europe/Stockholm', '-infinity'),
           coalesce(u.billing_period_end::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity')
      FROM public.billing_underlays u WHERE u.company_id = p_company_id AND u.metering_point_id IS NULL AND u.status <> 'failed'
       AND u.customer_id IN (SELECT unnest(a.holders) FROM attributed a)
       AND NOT EXISTS (SELECT FROM public.billing_underlay_items b WHERE b.company_id = p_company_id AND b.billing_underlay_id = u.id AND b.metering_point_id IS NOT NULL)
  ), booked AS MATERIALIZED (
    -- Senaste kända datum för fakturan bakom underlaget. NULL när inget datum finns.
    SELECT u.facility, u.customer_id, u.starts, u.ends, (SELECT max(d.at) FROM (
        SELECT i.issued_at AS at FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.billing_underlay_id = u.id AND i.status NOT IN ('draft', 'failed')
        UNION ALL
        SELECT i.issued_at FROM gridex_invoice_groups.sources g JOIN public.customer_invoices i ON i.company_id = p_company_id AND i.id = g.invoice_id
         WHERE g.company_id = p_company_id AND g.billing_underlay_id = u.id AND i.status NOT IN ('draft', 'failed')
        UNION ALL
        SELECT greatest(e.sent_at, e.provider_confirmed_at) FROM public.invoice_export_items e WHERE e.company_id = p_company_id AND e.billing_underlay_id = u.id) d) AS at
      FROM underlay u
    UNION ALL
    -- Kundens fakturor som inte pekar på något underlag.
    SELECT NULL, i.customer_id, coalesce(i.period_start::timestamp AT TIME ZONE 'Europe/Stockholm', '-infinity'),
           coalesce((i.period_end + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity'), i.issued_at
      FROM public.customer_invoices i
     WHERE i.company_id = p_company_id AND i.billing_underlay_id IS NULL AND i.status NOT IN ('draft', 'failed')
       AND i.customer_id IN (SELECT unnest(a.holders) FROM attributed a)
       AND NOT EXISTS (SELECT FROM gridex_invoice_groups.sources g WHERE g.company_id = p_company_id AND g.invoice_id = i.id)
  ), corrected AS MATERIALIZED (
    SELECT pt.facility, n.period_start AS starts, n.period_end AS ends
      FROM (SELECT a.source_normalized_metering_value_id AS id FROM public.billing_adjustment_cases a WHERE a.company_id = p_company_id
            UNION SELECT unnest(ARRAY[j.previous_normalized_value_id, j.new_normalized_value_id]) FROM gridex_billing_source.correction_journal j WHERE j.company_id = p_company_id
            UNION SELECT unnest(ARRAY[h.previous_normalized_value_id, h.new_normalized_value_id]) FROM gridex_e66_intake.mixed_billing_correction_holds h WHERE h.company_id = p_company_id) c
      JOIN public.normalized_metering_values n ON n.id = c.id AND n.company_id = p_company_id JOIN point pt ON pt.id = n.metering_point_id
  ), disputed AS MATERIALIZED (
    SELECT coalesce(e.customer_id, u.customer_id) AS customer_id, coalesce(e.period_start::timestamp AT TIME ZONE 'Europe/Stockholm', '-infinity') AS starts,
           coalesce((e.period_end + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity') AS ends
      FROM public.invoice_export_items e LEFT JOIN public.billing_underlays u ON u.company_id = p_company_id AND u.id = e.billing_underlay_id
     WHERE e.company_id = p_company_id AND 'disputed' IN (e.status, e.provider_status)
    UNION ALL
    SELECT c.customer_id, '-infinity', 'infinity' FROM public.customer_cases c
     WHERE c.company_id = p_company_id AND c.case_type = 'contract_validity_disputed' AND c.status NOT IN ('resolved', 'cancelled', 'closed')
  )
  SELECT a.facility, a.point_id, a.starts, a.ends, a.roles, a.permission_ids, d.earliest, array_remove(ARRAY[
      CASE WHEN d.other IS NULL OR (acc.latest IS NOT NULL AND d.earliest IS NULL) THEN 'no_decided_retention_period' END,
      CASE WHEN d.other > p_day THEN 'within_retention_period' END,
      CASE WHEN acc.used AND (acc.latest IS NULL OR d.earliest > p_day) THEN 'accounting_information' END,
      CASE WHEN acc.used AND acc.latest IS NULL THEN 'accounting_date_missing' END,
      CASE WHEN cust.known < greatest(cardinality(a.holders), 1) THEN 'customer_unresolved' END,
      CASE WHEN cust.held OR a.held THEN 'legal_hold' END,
      CASE WHEN EXISTS (SELECT FROM disputed x WHERE x.customer_id = ANY (a.holders) AND x.starts < a.ends AND x.ends > a.starts) THEN 'open_dispute' END,
      -- Vilket tillstånd ett värde kom under sparas inte, så varje gällande tillstånd för tiden behåller det.
      CASE WHEN a.valid THEN 'other_valid_permission' END,
      CASE WHEN cust.restricted THEN 'processing_restriction_active' END,
      CASE WHEN EXISTS (SELECT FROM corrected x WHERE x.facility = a.facility AND x.starts < a.ends AND x.ends > a.starts) THEN 'correction_basis' END
    ]::text[], NULL), a.records
  FROM attributed a
  CROSS JOIN LATERAL (
    -- Saknar någon av fakturorna datum är dagen okänd.
    SELECT a.billed OR count(*) > 0 AS used, CASE WHEN bool_and(b.at IS NOT NULL) THEN (max(b.at) AT TIME ZONE 'Europe/Stockholm')::date END AS latest
      FROM booked b WHERE (b.facility = a.facility OR (b.customer_id = ANY (a.holders) AND a.roles <> ARRAY['energy_service'])) AND b.starts < a.ends AND b.ends > a.starts) acc
  CROSS JOIN LATERAL (
    SELECT count(*) AS known, bool_or(c.legal_hold) AS held, bool_or(EXISTS (SELECT FROM public.customer_processing_restrictions r
             WHERE r.company_id = p_company_id AND r.customer_id = c.id AND r.status IN ('active', 'lift_decided'))) AS restricted
      FROM public.customers c WHERE c.company_id = p_company_id AND c.id = ANY (a.holders)) cust
  CROSS JOIN LATERAL (
    SELECT x.other, CASE WHEN acc.latest IS NOT NULL THEN public.gridex_metering_earliest_erasure_day_v1(p_company_id, a.ends, x.role, acc.latest)
                         WHEN NOT acc.used THEN x.other END AS earliest
      FROM (SELECT r.role, public.gridex_metering_earliest_erasure_day_v1(p_company_id, a.ends, r.role) AS other
              FROM (SELECT CASE WHEN a.roles = ARRAY['supplier'] THEN 'supplier' END AS role) r) x) d;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_retention_periods_v1(uuid, date, text[], boolean) FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Listan. Inga mätvärden lämnas ut och inget raderas.
-- ---------------------------------------------------------------------------
-- En rad per anläggning, kalenderår och prövningsresultat. Bläddra med nextFacility tills den är NULL.
CREATE FUNCTION public.gridex_metering_retention_list_v1(p_company_id uuid, p_day date, p_after_facility text DEFAULT NULL, p_facility_limit integer DEFAULT 10) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_facilities text[];
  v_rows jsonb;
BEGIN
  IF p_company_id IS NULL OR p_day IS NULL OR p_facility_limit IS NULL OR p_facility_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'metering_retention_invalid_query' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(f.facility ORDER BY f.facility) INTO v_facilities FROM (
    SELECT x.facility FROM (
      SELECT m.metering_point_id COLLATE "C" AS facility FROM public.metering_points m WHERE m.company_id = p_company_id
         AND (EXISTS (SELECT FROM public.metering_values v WHERE v.company_id = p_company_id AND v.metering_point_id = m.id)
           OR EXISTS (SELECT FROM public.normalized_metering_values n WHERE n.company_id = p_company_id AND n.metering_point_id = m.id))
      UNION
      SELECT coalesce(m.metering_point_id, s.external_metering_point_id) COLLATE "C" FROM public.meter_reading_series s
        LEFT JOIN public.metering_points m ON m.company_id = p_company_id AND m.id = s.metering_point_id
       WHERE s.company_id = p_company_id AND s.series_kind <> 'request') x
     WHERE x.facility > coalesce(p_after_facility, '') ORDER BY x.facility LIMIT p_facility_limit + 1) f;
  SELECT jsonb_agg(jsonb_build_object('facilityId', r.facility_id, 'meteringPointId', r.metering_point_id, 'calendarYear', r.year, 'periodStart', r.starts, 'periodEnd', r.ends,
           'roles', r.roles, 'permissionIds', r.permission_ids, 'earliestErasureDay', r.earliest_erasure_day, 'erasable', r.reason_codes = '{}', 'reasonCodes', r.reason_codes, 'records', r.records)
         ORDER BY r.facility_id COLLATE "C", r.starts, r.earliest_erasure_day, r.reason_codes) INTO v_rows
    FROM (SELECT p.facility_id, p.metering_point_id, extract(year FROM (p.period_end - interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm')::integer AS year,
                 min(p.period_start) AS starts, max(p.period_end) AS ends, p.roles, p.permission_ids, p.earliest_erasure_day, p.reason_codes, sum(p.record_count) AS records
            FROM public.gridex_metering_retention_periods_v1(p_company_id, p_day, coalesce(v_facilities[1:p_facility_limit], '{}'), false) p
           GROUP BY 1, 2, 3, 6, 7, 8, 9) r;
  RETURN jsonb_build_object('companyId', p_company_id, 'day', p_day, 'deletionActivated', false,
    'policy', jsonb_build_object('otherMonths', public.gridex_customer_data_purge_retention_months_v1(p_company_id, 'metering_values_other'),
      'accountingMonths', public.gridex_customer_data_purge_retention_months_v1(p_company_id, 'metering_values_accounting'),
      'fiscalYearEnd', (SELECT f.fiscal_year_end FROM public.company_fiscal_year_ends f WHERE f.company_id = p_company_id)),
    'rows', coalesce(v_rows, '[]'), 'nextFacility', CASE WHEN cardinality(v_facilities) > p_facility_limit THEN v_facilities[p_facility_limit] END);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_retention_list_v1(uuid, date, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_metering_retention_list_v1(uuid, date, text, integer) TO service_role;

-- ---------------------------------------------------------------------------
-- Första raderingsvägen: tillståndens mätvärden. Raderar inte, räknar bara.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gridex_purge_permission_data_v1(p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean, p_now timestamptz DEFAULT statement_timestamp()) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_due integer;
  v_kept integer;
  v_reasons jsonb;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR p_now IS NULL OR (NOT p_dry_run AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'permission_data_retention_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT p_dry_run THEN
    RAISE EXCEPTION 'permission_data_retention_deletion_not_activated' USING ERRCODE = '55000';
  END IF;
  WITH period AS MATERIALIZED (
    SELECT p.reason_codes FROM public.gridex_metering_retention_periods_v1(p_company_id, (p_now AT TIME ZONE 'Europe/Stockholm')::date, NULL, true) p
  )
  SELECT count(*) FILTER (WHERE reason_codes = '{}'), count(*) FILTER (WHERE reason_codes <> '{}'),
         coalesce((SELECT jsonb_object_agg(r.reason, r.n) FROM (SELECT x.reason, count(*) AS n FROM period, unnest(period.reason_codes) AS x(reason) GROUP BY x.reason) r), '{}')
    INTO v_due, v_kept, v_reasons FROM period;
  -- due och kept räknar månader per anläggning.
  RETURN jsonb_build_object('companyId', p_company_id, 'mode', 'dry_run', 'deletionActivated', false, 'due', v_due, 'kept', v_kept, 'keptByReason', v_reasons);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_purge_permission_data_v1(uuid, uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_permission_data_v1(uuid, uuid, boolean, timestamptz) TO service_role;

-- ---------------------------------------------------------------------------
-- Andra raderingsvägen: normaliserade mätvärden bland kundens härledda uppgifter.
-- Ändrat jämfört med 20261208300000: bara delen för mätvärden (nmv).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gridex_customer_data_purge_candidates_v1(p_company_id uuid, p_categories text[]) RETURNS TABLE(category text, record_id uuid, customer_id uuid, reason_codes text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
WITH pol AS (
  SELECT c.category, public.gridex_customer_data_purge_retention_months_v1(p_company_id,
           CASE c.category WHEN 'normalized_metering_values' THEN 'metering_values_other' ELSE c.category END) AS months
  FROM unnest(ARRAY['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) AS c(category)
), cust AS (
  SELECT c.id, c.legal_hold,
    EXISTS (SELECT FROM public.customer_processing_restrictions r
            WHERE r.company_id = c.company_id AND r.customer_id = c.id AND r.status IN ('active', 'lift_decided')) AS restricted
  FROM public.customers c WHERE c.company_id = p_company_id
), mm AS (
  SELECT 'customer_monthly_metrics'::text AS category, m.id, m.customer_id, ARRAY_REMOVE(ARRAY[
    CASE WHEN pol.months IS NULL THEN 'no_decided_retention_period' END,
    CASE WHEN m.customer_id IS NULL THEN 'anonymised_statistics_retained' END,
    CASE WHEN m.customer_id IS NOT NULL AND cu.id IS NULL THEN 'customer_unresolved' END,
    CASE WHEN cu.legal_hold THEN 'legal_hold' END,
    CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
    CASE WHEN EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.customer_id = m.customer_id
           AND i.status = 'draft' AND i.period_start < (m.month + interval '1 month')::date AND i.period_end >= m.month)
         THEN 'pending_invoicing' END,
    CASE WHEN pol.months IS NOT NULL AND (date_trunc('month', m.month) + interval '1 month') + make_interval(months => pol.months) > now()
         THEN 'within_retention_period' END
  ]::text[], NULL) AS reasons
  FROM public.customer_monthly_metrics m
  LEFT JOIN cust cu ON cu.id = m.customer_id
  CROSS JOIN pol WHERE pol.category = 'customer_monthly_metrics'
    AND m.company_id = p_company_id AND 'customer_monthly_metrics' = ANY (p_categories)
), nmv_day AS (
  -- Tidigaste dag per kalenderår. Rollen prövas inte här, så den försiktiga dagen gäller.
  SELECT y.year, public.gridex_metering_earliest_erasure_day_v1(p_company_id, make_timestamptz(y.year + 1, 1, 1, 0, 0, 0, 'Europe/Stockholm'), NULL) AS earliest
  FROM (SELECT DISTINCT extract(year FROM (n.period_end - interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm')::integer AS year
        FROM public.normalized_metering_values n WHERE n.company_id = p_company_id AND 'normalized_metering_values' = ANY (p_categories)) y
), nmv AS (
  SELECT 'normalized_metering_values'::text AS category, n.id, n.customer_id, ARRAY_REMOVE(ARRAY[
    CASE WHEN pol.months IS NULL THEN 'no_decided_retention_period' END,
    CASE WHEN cu.id IS NULL THEN 'customer_unresolved' END,
    CASE WHEN cu.legal_hold THEN 'legal_hold' END,
    CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
    CASE WHEN n.billing_status IN ('pending_match', 'billable', 'blocked', 'conflict') THEN 'pending_invoicing' END,
    -- Fakturerat eller i fakturaunderlag: räkenskapsinformation (SV.09), även när fakturan kan återskapas.
    CASE WHEN n.billing_status IN ('invoiced', 'credited')
           OR EXISTS (SELECT FROM public.billing_underlay_items b WHERE b.company_id = p_company_id
                      AND (b.source_normalized_metering_value_id = n.id OR b.meter_value_id IN (n.id, n.source_metering_value_id)))
         THEN 'accounting_information' END,
    -- Värden och versioner i rättelsekedjor.
    CASE WHEN EXISTS (SELECT FROM public.billing_adjustment_cases a WHERE a.company_id = p_company_id AND a.source_normalized_metering_value_id = n.id)
           OR EXISTS (SELECT FROM gridex_billing_source.correction_journal j WHERE j.previous_normalized_value_id = n.id OR j.new_normalized_value_id = n.id)
           OR EXISTS (SELECT FROM gridex_e66_intake.mixed_billing_correction_holds h WHERE h.previous_normalized_value_id = n.id OR h.new_normalized_value_id = n.id)
           OR EXISTS (SELECT FROM public.normalized_metering_values v WHERE v.company_id = p_company_id AND v.id <> n.id
                      AND v.source_metering_value_id IS NOT NULL AND v.source_metering_value_id = n.source_metering_value_id
                      AND EXISTS (SELECT FROM public.billing_adjustment_cases a2 WHERE a2.company_id = p_company_id
                                  AND a2.source_normalized_metering_value_id = v.id AND a2.status NOT IN ('completed', 'rejected')))
         THEN 'correction_basis' END,
    CASE WHEN EXISTS (SELECT FROM gridex_e66_metering_stage.effects e WHERE e.normalized_id = n.id)
         THEN 'statutory_reporting_basis' END,
    CASE WHEN nd.earliest > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN 'within_retention_period' END,
    -- Raderingen av mätvärden är inte påslagen. Raden gör att inget värde någonsin blir gallringsbart här.
    'metering_deletion_not_activated'
  ]::text[], NULL) AS reasons
  FROM public.normalized_metering_values n
  LEFT JOIN cust cu ON cu.id = n.customer_id
  LEFT JOIN nmv_day nd ON nd.year = extract(year FROM (n.period_end - interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm')::integer
  CROSS JOIN pol WHERE pol.category = 'normalized_metering_values'
    AND n.company_id = p_company_id AND 'normalized_metering_values' = ANY (p_categories)
), att AS (
  -- Samma gemensamma prövning som GDPR-raderingen använder.
  SELECT 'customer_case_attachments'::text AS category, a.id, a.customer_id,
    ARRAY(SELECT jsonb_array_elements_text(public.gridex_case_attachment_retention_decision_v1(p_company_id, a.id, 'purge')->'reason_codes')) AS reasons
  FROM public.customer_case_attachments a
  WHERE a.company_id = p_company_id AND 'customer_case_attachments' = ANY (p_categories)
)
SELECT category, id, customer_id, reasons FROM mm
UNION ALL SELECT category, id, customer_id, reasons FROM nmv
UNION ALL SELECT category, id, customer_id, reasons FROM att
$$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_candidates_v1(uuid, text[]) FROM PUBLIC, anon, authenticated;
