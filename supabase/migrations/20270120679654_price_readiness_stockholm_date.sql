-- Färskhetskontrollen läste sessionens dagens datum i stället för svensk dag. Efter
-- svensk midnatt prövades därför gårdagens priser.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE VIEW public.gridex_market_price_readiness_v WITH (security_invoker='true') AS
WITH stockholm_clock AS (
         SELECT ((now() AT TIME ZONE 'Europe/Stockholm'::text))::date AS "current_date",
            (((now() AT TIME ZONE 'Europe/Stockholm'::text))::date - 1) AS previous_date
        ), areas(price_area) AS (
         VALUES ('SE1'::text), ('SE2'::text), ('SE3'::text), ('SE4'::text)
        ), current_missing AS (
         SELECT count(*) AS issue_count
           FROM ((areas a
             CROSS JOIN stockholm_clock c)
             LEFT JOIN public.spot_price_daily_summaries d ON (((d.source = 'elprisetjustnu'::text) AND (d.price_area = a.price_area) AND (d.price_date = c."current_date") AND (d.status = ANY (ARRAY['verified'::text, 'locked'::text])))))
          WHERE (d.id IS NULL)
        ), previous_missing AS (
         SELECT count(*) AS issue_count
           FROM ((areas a
             CROSS JOIN stockholm_clock c)
             LEFT JOIN public.spot_price_daily_summaries d ON (((d.source = 'elprisetjustnu'::text) AND (d.price_area = a.price_area) AND (d.price_date = c.previous_date) AND (d.status = ANY (ARRAY['verified'::text, 'locked'::text])))))
          WHERE (d.id IS NULL)
        ), incomplete_window AS (
         SELECT count(*) AS issue_count
           FROM (areas a
             LEFT JOIN public.market_price_previews p ON (((p.provider = 'elprisetjustnu'::text) AND (p.price_area = a.price_area) AND (p.reference_period = 'rolling_30_days'::text) AND (p.status = 'active'::text))))
          WHERE ((p.id IS NULL) OR (p.requested_days IS DISTINCT FROM 30) OR (p.included_days IS NULL) OR (p.included_days < 30) OR (p.fallback_used = true))
        ), stale_preview AS (
         SELECT count(*) AS issue_count
           FROM public.market_price_previews p
          WHERE ((p.status = 'active'::text) AND (now() > p.stale_after))
        ), policy_conflict AS (
         SELECT count(*) AS issue_count
           FROM (public.company_market_price_sources s
             JOIN public.market_price_previews p ON (((p.provider = s.source_key) AND (p.status = 'active'::text) AND (p.fallback_used = true) AND ((COALESCE(cardinality(s.price_areas), 0) = 0) OR (p.price_area = ANY (s.price_areas))))))
          WHERE ((s.enabled = true) AND (s.allow_indicative_latest = false))
        ), freshness_risk AS (
         SELECT count(*) AS issue_count
           FROM ((public.company_market_price_sources s
             CROSS JOIN areas a)
             LEFT JOIN public.spot_price_daily_summaries d ON (((d.source = s.source_key) AND (d.price_area = a.price_area) AND (d.price_date = ( SELECT c."current_date" FROM stockholm_clock c)) AND (d.status = ANY (ARRAY['verified'::text, 'locked'::text])))))
          WHERE ((s.enabled = true) AND ((COALESCE(cardinality(s.price_areas), 0) = 0) OR (a.price_area = ANY (s.price_areas))) AND ((d.id IS NULL) OR ((COALESCE(d.provider_fetched_at, d.verified_at, d.updated_at) + make_interval(mins => GREATEST(1, s.max_age_minutes))) <= now())))
        )
 SELECT 'spot_current_day_missing'::text AS check_key,
        CASE
            WHEN (current_missing.issue_count = 0) THEN 'ok'::text
            ELSE 'blocking'::text
        END AS status,
    current_missing.issue_count,
    jsonb_build_object('provider', 'elprisetjustnu', 'expected_areas', 4) AS details
   FROM current_missing
UNION ALL
 SELECT 'spot_previous_day_missing'::text AS check_key,
        CASE
            WHEN (previous_missing.issue_count = 0) THEN 'ok'::text
            ELSE 'blocking'::text
        END AS status,
    previous_missing.issue_count,
    jsonb_build_object('provider', 'elprisetjustnu', 'expected_areas', 4) AS details
   FROM previous_missing
UNION ALL
 SELECT 'spot_reference_window_incomplete'::text AS check_key,
        CASE
            WHEN (incomplete_window.issue_count = 0) THEN 'ok'::text
            ELSE 'blocking'::text
        END AS status,
    incomplete_window.issue_count,
    jsonb_build_object('reference_period', 'rolling_30_days', 'requested_days', 30) AS details
   FROM incomplete_window
UNION ALL
 SELECT 'spot_preview_stale'::text AS check_key,
        CASE
            WHEN (stale_preview.issue_count = 0) THEN 'ok'::text
            ELSE 'blocking'::text
        END AS status,
    stale_preview.issue_count,
    '{}'::jsonb AS details
   FROM stale_preview
UNION ALL
 SELECT 'spot_policy_fallback_conflict'::text AS check_key,
        CASE
            WHEN (policy_conflict.issue_count = 0) THEN 'ok'::text
            ELSE 'blocking'::text
        END AS status,
    policy_conflict.issue_count,
    jsonb_build_object('rule', 'fallback_used requires allow_indicative_latest') AS details
   FROM policy_conflict
UNION ALL
 SELECT 'spot_cron_slower_than_freshness_policy'::text AS check_key,
        CASE
            WHEN (freshness_risk.issue_count = 0) THEN 'ok'::text
            ELSE 'blocking'::text
        END AS status,
    freshness_risk.issue_count,
    jsonb_build_object('rule', 'current provider evidence must be newer than tenant max_age_minutes') AS details
   FROM freshness_risk;
COMMIT;
