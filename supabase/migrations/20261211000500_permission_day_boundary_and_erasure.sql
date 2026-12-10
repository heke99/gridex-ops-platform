-- Steg 9: tillståndets slut vid dygnsskiftet och radering per tillstånd
-- (G2-D-Z15-DYGNSSKIFTE, G2-RADERING-TILLSTAND). Idempotent och bara framåt.
--
-- 1. Matris v55 ES-07 och BD-05: rapporteringen upphör vid nästkommande
--    dygnsskifte efter avslutat tillstånd; GP7-02: marknadsperioden ändras inte
--    utifrån 327. Z15-effekten (gridex_received_sources, 20261001044351) satte
--    metering_permission_sites.end_at = least(end_at, 327) och status 'ended' så
--    snart 327 passerats, så åtkomsten slutade några timmar för tidigt.
--    En trigger flyttar nu end_at till nästa dygnsskifte i svensk tid efter 327
--    (327 vid midnatt står kvar), behåller permission_end_at = 327 och låter
--    platsen och tillståndet vara aktiva tills dygnsskiftet har passerat.
--    Funktionen för Z15-effekten ändras inte.
-- 2. Matris v55 J1: radering per tillstånd styrs av tillståndets
--    raderingstidsstämpel när den finns, och ingen automatisk radering sker
--    utöver den. metering_permissions.data_erase_at är stämpeln och
--    data_erased_at kvittot. gridex_purge_permission_data_v1 raderar, per bolag,
--    mätvärden som lagrats under ett avslutat tillstånd vars stämpel har
--    passerats. Utan stämpel raderas ingenting. Samma funktion stänger först
--    platser och tillstånd vars dygnsskifte har passerats; den körs i det
--    dagliga jobbet per bolag.

CREATE OR REPLACE FUNCTION public.gridex_stockholm_next_day_boundary_v1(p_at timestamptz)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT CASE
    WHEN p_at IS NULL THEN NULL
    WHEN (p_at AT TIME ZONE 'Europe/Stockholm')::time = time '00:00' THEN p_at
    ELSE ((p_at AT TIME ZONE 'Europe/Stockholm')::date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm'
  END
$$;

CREATE OR REPLACE FUNCTION public.gridex_permission_site_day_boundary_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_boundary timestamptz;
BEGIN
  IF NEW.permission_end_at IS NULL OR NEW.permission_end_at IS NOT DISTINCT FROM OLD.permission_end_at THEN
    RETURN NEW;
  END IF;
  -- Bara när Z15-effekten satt slutet exakt till 327.
  IF NEW.end_at IS DISTINCT FROM NEW.permission_end_at THEN
    RETURN NEW;
  END IF;
  v_boundary := public.gridex_stockholm_next_day_boundary_v1(NEW.permission_end_at);
  NEW.end_at := CASE WHEN OLD.end_at IS NULL THEN v_boundary ELSE least(OLD.end_at, v_boundary) END;
  IF NEW.status = 'ended' AND OLD.status IS DISTINCT FROM 'ended' AND NEW.end_at > statement_timestamp() THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS metering_permission_sites_day_boundary_tg ON public.metering_permission_sites;
CREATE TRIGGER metering_permission_sites_day_boundary_tg
  BEFORE UPDATE OF permission_end_at, end_at, status ON public.metering_permission_sites
  FOR EACH ROW EXECUTE FUNCTION public.gridex_permission_site_day_boundary_v1();

-- Tillståndet blir inte 'ended' medan någon plats fortfarande är öppen till dygnsskiftet.
CREATE OR REPLACE FUNCTION public.gridex_permission_day_boundary_status_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  IF NEW.status = 'ended' AND OLD.status IS DISTINCT FROM 'ended' AND EXISTS (
       SELECT 1 FROM public.metering_permission_sites ps
        WHERE ps.company_id = NEW.company_id AND ps.metering_permission_id = NEW.id
          AND ps.permission_end_at IS NOT NULL AND ps.end_at > statement_timestamp()
          AND ps.status IS DISTINCT FROM 'ended') THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_permission_day_boundary_status_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS metering_permissions_day_boundary_status_tg ON public.metering_permissions;
CREATE TRIGGER metering_permissions_day_boundary_status_tg
  BEFORE UPDATE OF status ON public.metering_permissions
  FOR EACH ROW EXECUTE FUNCTION public.gridex_permission_day_boundary_status_v1();

-- Raderingstidsstämpel per tillstånd (J1).
ALTER TABLE public.metering_permissions ADD COLUMN IF NOT EXISTS data_erase_at timestamptz;
ALTER TABLE public.metering_permissions ADD COLUMN IF NOT EXISTS data_erased_at timestamptz;
COMMENT ON COLUMN public.metering_permissions.data_erase_at IS
  'Tillståndets raderingstidsstämpel (matris v55 J1, VE-04-SVAR). När den har passerats och tillståndet är avslutat raderas mätvärden som lagrats under tillståndet. NULL: ingen automatisk radering.';
COMMENT ON COLUMN public.metering_permissions.data_erased_at IS 'När mätvärdena under tillståndet raderades enligt data_erase_at.';

CREATE OR REPLACE FUNCTION public.gridex_purge_permission_data_v1(p_company_id uuid, p_now timestamptz DEFAULT statement_timestamp())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_permission record;
  v_values integer;
  v_normalized integer;
  v_total_values integer := 0;
  v_total_normalized integer := 0;
  v_permissions integer := 0;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'company_required' USING ERRCODE = '22004';
  END IF;
  -- Platser och tillstånd som hölls öppna till dygnsskiftet stängs när det har passerats.
  UPDATE public.metering_permission_sites ps
     SET status = 'ended', updated_at = p_now
   WHERE ps.company_id = p_company_id AND ps.permission_end_at IS NOT NULL
     AND ps.end_at <= p_now AND ps.status IS DISTINCT FROM 'ended';
  UPDATE public.metering_permissions p
     SET status = 'ended', updated_at = p_now
   WHERE p.company_id = p_company_id
     AND p.status IN ('active', 'approved', 'partially_approved', 'z14_received')
     AND EXISTS (SELECT 1 FROM public.metering_permission_sites ps
                  WHERE ps.company_id = p_company_id AND ps.metering_permission_id = p.id AND ps.permission_end_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM public.metering_permission_sites ps
                      WHERE ps.company_id = p_company_id AND ps.metering_permission_id = p.id AND ps.status IS DISTINCT FROM 'ended');
  FOR v_permission IN
    SELECT p.id FROM public.metering_permissions p
     WHERE p.company_id = p_company_id
       AND p.data_erase_at IS NOT NULL AND p.data_erase_at <= p_now
       AND p.data_erased_at IS NULL
       AND p.status IN ('ended', 'cancelled', 'rejected_active', 'rejected_passive_timeout')
     ORDER BY p.id
     FOR UPDATE
  LOOP
    DELETE FROM public.normalized_metering_values n
     WHERE n.company_id = p_company_id
       AND n.source_metering_value_id IN (
         SELECT v.id FROM public.metering_values v WHERE v.company_id = p_company_id AND v.permission_id = v_permission.id);
    GET DIAGNOSTICS v_normalized = ROW_COUNT;
    DELETE FROM public.metering_values v WHERE v.company_id = p_company_id AND v.permission_id = v_permission.id;
    GET DIAGNOSTICS v_values = ROW_COUNT;
    UPDATE public.metering_permissions SET data_erased_at = p_now, updated_at = p_now
     WHERE id = v_permission.id AND company_id = p_company_id;
    v_total_values := v_total_values + v_values;
    v_total_normalized := v_total_normalized + v_normalized;
    v_permissions := v_permissions + 1;
  END LOOP;
  RETURN jsonb_build_object('companyId', p_company_id, 'permissions', v_permissions,
                            'meteringValues', v_total_values, 'normalizedValues', v_total_normalized);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_purge_permission_data_v1(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_permission_data_v1(uuid, timestamptz) TO service_role;
