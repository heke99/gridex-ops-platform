-- Elnätägarna i den senaste publicerade registerfilen och vilken kanal som gäller.
-- Har filen en godtagen elektronisk väg är kanalen alltid elektronisk, även när certifikat
-- eller någon annan uppgift tillfälligt saknas. Mejl blir aldrig en tyst reserv. Annars är
-- kanalen mejl. Kanalen räknas fram vid varje läsning, så att en ny elektronisk väg i filen
-- gäller direkt. Inget sparas eller skickas här.
-- Poster som filen inte godtar som elnätägare (gamla poster, gas och test) ingår inte.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Utan bolag räknas bara gemensamma mejladresser.
CREATE FUNCTION public.gridex_grid_owner_channels_v1(p_company_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET statement_timeout='30s' AS $$
 WITH plan AS MATERIALIZED (
  SELECT p.publication FROM gridex_registry_import.electricity_sources s
  JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id ORDER BY s.file_time DESC LIMIT 1
 ), listed AS (
  SELECT e->>'edielId' AS ediel_id FROM plan CROSS JOIN LATERAL jsonb_array_elements(plan.publication->'entries') e
  WHERE e->>'role'='grid_owner' GROUP BY 1 HAVING bool_and(e->>'status'='candidate')
 ), routes AS (
  SELECT e->>'edielId' AS ediel_id,bool_or(e->>'family'='PRODAT') AS switching,bool_or(e->>'family'='UTILTS') AS metering
  FROM plan CROSS JOIN LATERAL jsonb_array_elements(plan.publication->'routes') e WHERE e->>'status'='candidate' GROUP BY 1
 ), owners AS (
  SELECT l.ediel_id,min(g.name) AS name,array_agg(g.id) FILTER (WHERE g.id IS NOT NULL) AS ids,
   bool_or(r.switching) IS TRUE AS switching,bool_or(r.metering) IS TRUE AS metering
  FROM listed l LEFT JOIN routes r USING(ediel_id) LEFT JOIN public.grid_owners g ON btrim(g.ediel_id)=l.ediel_id
   AND g.company_id IS NULL AND g.environment='production' AND g.is_active
  GROUP BY l.ediel_id
 )
 SELECT CASE WHEN EXISTS(SELECT FROM plan) AND (p_company_id IS NULL OR EXISTS(SELECT FROM public.companies WHERE id=p_company_id)) THEN
  (SELECT coalesce(jsonb_agg(jsonb_build_object('edielId',o.ediel_id,'name',o.name,
    'agreements',CASE WHEN o.switching THEN 'electronic' ELSE 'mail' END,
    'metering',CASE WHEN o.metering THEN 'electronic' ELSE 'mail' END,
    -- Adressen för elektroniska meddelanden läses av ett system och räknas aldrig som mejladress.
    'mailAddress',CASE WHEN o.switching AND o.metering THEN NULL ELSE EXISTS(
      SELECT FROM public.grid_owner_manual_contact_candidates_v1 c WHERE c.grid_owner_id=ANY(o.ids)
       AND (c.company_id IS NULL OR c.company_id=p_company_id) AND NOT c.is_technical_address
       AND c.channel_type IN ('facility_information_request','supplier_switch_manual')
       AND btrim(coalesce(c.email,''))<>'') END) ORDER BY o.name,o.ediel_id),'[]'::jsonb) FROM owners o) END
$$;
REVOKE ALL ON FUNCTION public.gridex_grid_owner_channels_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_grid_owner_channels_v1(uuid) TO service_role;
COMMIT;
