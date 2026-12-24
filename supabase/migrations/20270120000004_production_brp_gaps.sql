-- NY.53, NY.60, PB.03, PB.04. A signed contract may identify only the
-- area. Use its registered network owner, unless a known point disagrees.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION gridex_production_settings.production_brp_gaps_v1(p_company uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 WITH owners AS (
   SELECT upper(btrim(p.grid_area_code)) AS area, p.grid_owner_ediel_id AS dso
   FROM public.metering_points p
   JOIN public.customer_supply_periods s ON s.company_id=p.company_id AND s.metering_point_id=p.id
   WHERE p.company_id=p_company
     AND coalesce(s.actual_end_date,s.end_date,'infinity'::date)>=gridex_production_settings.stockholm_day_v1(now())
   UNION
   SELECT upper(btrim(coalesce(p.grid_area_code,c.grid_area_code_used))), p.grid_owner_ediel_id
   FROM public.customer_contracts c
   JOIN public.metering_points p ON p.company_id=c.company_id AND p.id=c.metering_point_id
   WHERE c.company_id=p_company AND c.status IN ('signed','active')
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('code','production_brp_undecided','gridArea',a.area)
   ORDER BY a.area),'[]'::jsonb)
 FROM gridex_production_settings.supply_areas_v1(p_company) a(area)
 WHERE NOT EXISTS (
   SELECT FROM gridex_brp_changes.registered_ground_v1(
     p_company,'production',a.area,'production',statement_timestamp()) g
   WHERE g.id IS NOT NULL AND NOT EXISTS (
     SELECT FROM owners o WHERE o.area=a.area AND nullif(btrim(o.dso),'')<>g.dso_ediel_id)
   AND gridex_brp_changes.registered_brp_v1(
     p_company,'production',g.dso_ediel_id,a.area,'production',statement_timestamp())
     @> jsonb_build_object('status','authorized','registryGroundId',g.id)
 )
$$;

COMMIT;
