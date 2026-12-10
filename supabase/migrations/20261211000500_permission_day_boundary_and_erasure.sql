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
--    raderingstidsstämpel. metering_permissions.data_erase_at är stämpeln och
--    data_erased_at kvittot. Ägarbeslut 2026-12-10 (stänger VE-04-LUCKA): när
--    inget annat avtalats sätts stämpeln till tillståndets upphörande + 30
--    dagar, både när tillståndet avslutas och i en backfill för redan avslutade
--    tillstånd utan stämpel. En avtalad stämpel skrivs aldrig över.
--    gridex_close_permissions_at_day_boundary_v1 stänger platser och tillstånd
--    vars dygnsskifte har passerats (dagligt jobb). gridex_purge_permission_data_v1
--    raderar per bolag mätvärden under avslutade tillstånd vars stämpel har
--    passerats, med dry-run, legal hold (data_legal_hold) och revisionslogg;
--    den körs i det befintliga gdpr-gallringsjobbet.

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

-- Raderingstidsstämpel per tillstånd (J1, ägarbeslut 2026-12-10).
ALTER TABLE public.metering_permissions ADD COLUMN IF NOT EXISTS data_erase_at timestamptz;
ALTER TABLE public.metering_permissions ADD COLUMN IF NOT EXISTS data_erased_at timestamptz;
ALTER TABLE public.metering_permissions ADD COLUMN IF NOT EXISTS data_legal_hold boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.metering_permissions.data_erase_at IS
  'Tillståndets raderingstidsstämpel (matris v55 J1). Standard när inget annat avtalats: tillståndets upphörande + 30 dagar (ägarbeslut 2026-12-10, VE-04-LUCKA). En avtalad stämpel skrivs inte över.';
COMMENT ON COLUMN public.metering_permissions.data_erased_at IS 'När mätvärdena under tillståndet raderades enligt data_erase_at.';
COMMENT ON COLUMN public.metering_permissions.data_legal_hold IS 'Legal hold: mätvärdena under tillståndet raderas inte så länge den är satt.';

-- Tillståndets upphörande: approved_end_at, annars platsernas senaste slut, annars nu.
CREATE OR REPLACE FUNCTION public.gridex_permission_ended_at_v1(p_company_id uuid, p_permission_id uuid, p_approved_end_at timestamptz)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT coalesce(p_approved_end_at,
                  (SELECT max(ps.end_at) FROM public.metering_permission_sites ps
                    WHERE ps.company_id = p_company_id AND ps.metering_permission_id = p_permission_id),
                  statement_timestamp())
$$;
REVOKE ALL ON FUNCTION public.gridex_permission_ended_at_v1(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gridex_permission_default_erase_at_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  IF NEW.data_erase_at IS NULL
     AND NEW.status IN ('ended', 'cancelled', 'rejected_active', 'rejected_passive_timeout')
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.data_erase_at := public.gridex_permission_ended_at_v1(NEW.company_id, NEW.id, NEW.approved_end_at) + interval '30 days';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_permission_default_erase_at_v1() FROM PUBLIC, anon, authenticated;

-- Namnet sorterar efter day_boundary_status_tg, så en återställd status inte får stämpel.
DROP TRIGGER IF EXISTS metering_permissions_erase_default_tg ON public.metering_permissions;
CREATE TRIGGER metering_permissions_erase_default_tg
  BEFORE UPDATE OF status ON public.metering_permissions
  FOR EACH ROW EXECUTE FUNCTION public.gridex_permission_default_erase_at_v1();

-- Backfill: redan avslutade tillstånd utan stämpel får standardstämpeln.
UPDATE public.metering_permissions p
   SET data_erase_at = public.gridex_permission_ended_at_v1(p.company_id, p.id, p.approved_end_at) + interval '30 days'
 WHERE p.data_erase_at IS NULL AND p.data_erased_at IS NULL
   AND p.status IN ('ended', 'cancelled', 'rejected_active', 'rejected_passive_timeout');

-- Stänger platser och tillstånd som hölls öppna till dygnsskiftet. Dagligt jobb.
CREATE OR REPLACE FUNCTION public.gridex_close_permissions_at_day_boundary_v1(p_company_id uuid, p_now timestamptz DEFAULT statement_timestamp())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_sites integer;
  v_permissions integer;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'company_required' USING ERRCODE = '22004';
  END IF;
  UPDATE public.metering_permission_sites ps
     SET status = 'ended', updated_at = p_now
   WHERE ps.company_id = p_company_id AND ps.permission_end_at IS NOT NULL
     AND ps.end_at <= p_now AND ps.status IS DISTINCT FROM 'ended';
  GET DIAGNOSTICS v_sites = ROW_COUNT;
  UPDATE public.metering_permissions p
     SET status = 'ended', updated_at = p_now
   WHERE p.company_id = p_company_id
     AND p.status IN ('active', 'approved', 'partially_approved', 'z14_received')
     AND EXISTS (SELECT 1 FROM public.metering_permission_sites ps
                  WHERE ps.company_id = p_company_id AND ps.metering_permission_id = p.id AND ps.permission_end_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM public.metering_permission_sites ps
                      WHERE ps.company_id = p_company_id AND ps.metering_permission_id = p.id AND ps.status IS DISTINCT FROM 'ended');
  GET DIAGNOSTICS v_permissions = ROW_COUNT;
  RETURN jsonb_build_object('companyId', p_company_id, 'closedSites', v_sites, 'closedPermissions', v_permissions);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_close_permissions_at_day_boundary_v1(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_close_permissions_at_day_boundary_v1(uuid, timestamptz) TO service_role;

-- Radering per tillstånd. Dry-run räknar bara; skarp körning kräver aktör och
-- skriver en revisionsrad per tillstånd. Legal hold spärrar. Värden som ingår i
-- fakturaunderlag eller fakturarättelser raderas inte (blockedByBilling).
-- E66-stegets effektrader (gridex_e66_metering_stage.effects, FK utan ON DELETE)
-- raderas för samma värden inom bolaget, och revisionsraden behåller
-- källmeddelandenas id och antalet.
CREATE OR REPLACE FUNCTION public.gridex_purge_permission_data_v1(
  p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean, p_now timestamptz DEFAULT statement_timestamp()
) RETURNS jsonb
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
  v_due integer := 0;
  v_held integer;
  v_value_ids uuid[];
  v_normalized_ids uuid[];
  v_effects integer;
  v_effect_sources uuid[];
  v_total_effects integer := 0;
  v_blocked integer := 0;
  v_erased integer := 0;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR (NOT p_dry_run AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'permission_data_retention_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_held FROM public.metering_permissions p
   WHERE p.company_id = p_company_id AND p.data_legal_hold
     AND p.data_erase_at IS NOT NULL AND p.data_erase_at <= p_now AND p.data_erased_at IS NULL;
  FOR v_permission IN
    SELECT p.id FROM public.metering_permissions p
     WHERE p.company_id = p_company_id
       AND p.data_erase_at IS NOT NULL AND p.data_erase_at <= p_now
       AND p.data_erased_at IS NULL AND NOT p.data_legal_hold
       AND p.status IN ('ended', 'cancelled', 'rejected_active', 'rejected_passive_timeout')
     ORDER BY p.id
     FOR UPDATE
  LOOP
    v_due := v_due + 1;
    SELECT coalesce(array_agg(v.id ORDER BY v.id), '{}') INTO v_value_ids
      FROM public.metering_values v WHERE v.company_id = p_company_id AND v.permission_id = v_permission.id;
    -- De normaliserade värdena: via source_metering_value_id och via E66-stegets
    -- effektrader för samma värden (jobbet avgränsar bolaget).
    SELECT coalesce(array_agg(DISTINCT x.id ORDER BY x.id), '{}') INTO v_normalized_ids FROM (
      SELECT n.id FROM public.normalized_metering_values n
       WHERE n.company_id = p_company_id AND n.source_metering_value_id = ANY (v_value_ids)
      UNION
      SELECT e.normalized_id FROM gridex_e66_metering_stage.effects e
        JOIN gridex_e66_metering_stage.jobs j ON j.source_id = e.source_id AND j.company_id = p_company_id
       WHERE e.metering_id = ANY (v_value_ids)) x;
    -- Värden som ingår i fakturaunderlag eller fakturarättelser raderas inte;
    -- tillståndet hålls och rapporteras för manuell prövning.
    IF EXISTS (SELECT 1 FROM public.billing_underlay_items b WHERE b.meter_value_id = ANY (v_value_ids))
       OR EXISTS (SELECT 1 FROM gridex_billing_source.correction_journal c
                   WHERE c.new_normalized_value_id = ANY (v_normalized_ids) OR c.previous_normalized_value_id = ANY (v_normalized_ids))
       OR EXISTS (SELECT 1 FROM gridex_e66_intake.mixed_billing_correction_holds h
                   WHERE h.new_normalized_value_id = ANY (v_normalized_ids) OR h.previous_normalized_value_id = ANY (v_normalized_ids)) THEN
      v_blocked := v_blocked + 1;
      CONTINUE;
    END IF;
    CONTINUE WHEN p_dry_run;
    -- E66-stegets effektrader pekar på värdena (FK utan ON DELETE). De bär bara
    -- id och raderas med värdena; revisionsraden behåller källmeddelandenas id
    -- och antalet, utan personuppgifter.
    SELECT coalesce(array_agg(DISTINCT e.source_id ORDER BY e.source_id), '{}') INTO v_effect_sources
      FROM gridex_e66_metering_stage.effects e
      JOIN gridex_e66_metering_stage.jobs j ON j.source_id = e.source_id AND j.company_id = p_company_id
     WHERE e.metering_id = ANY (v_value_ids) OR e.normalized_id = ANY (v_normalized_ids);
    DELETE FROM gridex_e66_metering_stage.effects e
     USING gridex_e66_metering_stage.jobs j
     WHERE j.source_id = e.source_id AND j.company_id = p_company_id
       AND (e.metering_id = ANY (v_value_ids) OR e.normalized_id = ANY (v_normalized_ids));
    GET DIAGNOSTICS v_effects = ROW_COUNT;
    DELETE FROM public.normalized_metering_values n WHERE n.company_id = p_company_id AND n.id = ANY (v_normalized_ids);
    GET DIAGNOSTICS v_normalized = ROW_COUNT;
    DELETE FROM public.metering_values v WHERE v.company_id = p_company_id AND v.id = ANY (v_value_ids);
    GET DIAGNOSTICS v_values = ROW_COUNT;
    UPDATE public.metering_permissions SET data_erased_at = p_now, updated_at = p_now
     WHERE id = v_permission.id AND company_id = p_company_id;
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'metering_permission', v_permission.id::text, 'metering_permission.data_erased',
            jsonb_build_object('metering_values', v_values, 'normalized_metering_values', v_normalized, 'e66_stage_effects', v_effects),
            jsonb_build_object('finding', 'G2-RADERING-TILLSTAND', 'rule', 'J1', 'decision', 'agarbeslut-2026-12-10',
                               'e66_stage_source_message_ids', to_jsonb(v_effect_sources)));
    v_erased := v_erased + 1;
    v_total_values := v_total_values + v_values;
    v_total_normalized := v_total_normalized + v_normalized;
    v_total_effects := v_total_effects + v_effects;
  END LOOP;
  RETURN jsonb_build_object('companyId', p_company_id, 'mode', CASE WHEN p_dry_run THEN 'dry_run' ELSE 'execute' END,
                            'due', v_due - v_blocked, 'legalHold', v_held, 'blockedByBilling', v_blocked,
                            'permissions', v_erased,
                            'meteringValues', v_total_values, 'normalizedValues', v_total_normalized, 'stageEffects', v_total_effects);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_purge_permission_data_v1(uuid, uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_permission_data_v1(uuid, uuid, boolean, timestamptz) TO service_role;
