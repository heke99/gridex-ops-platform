-- r4456: T27, T28, VS-4201, VS-4203, NY.62
-- A Z09B that follows the start of a delivery is sent at once. The month of notice is for a change of
-- balance responsible party on a delivery that is already running.
--
-- 1. notice_exemption_v1: restoration after a loss and the late Z04 are unchanged. New: the delivery starts
--    at the same instant as the Z09B, and its basis is a received Z04 in the same company, environment and
--    installation. It does not matter when the Z04 came. The sources give no first year for this.
-- 2. If other deliveries in the same area change on that very day, an ordinary Z04 is still held, as before.
--    The sources do not say which rule applies to that day. A Z04D is always answered with its own start date.
-- 3. ediel_brp_change_message_exemption_v1: the same answer for a Z09B that already lies in the queue.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Is this delivery's Z04 a Z04D (reason Z70) for this very installation and start?
CREATE FUNCTION gridex_brp_changes.received_z04d_v1(p_company_id uuid, p_message_id uuid, p_metering_point_id uuid, p_effective_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = 'pg_catalog' AS $$
  SELECT EXISTS (SELECT FROM public.ediel_messages m
    JOIN public.metering_points mp ON mp.id = p_metering_point_id AND mp.company_id = m.company_id
    CROSS JOIN LATERAL jsonb_array_elements(gridex_received_sources.normal_switch_wire_v1(m.raw_payload) -> 'objects') own
    WHERE m.id = p_message_id AND m.company_id = p_company_id AND own ->> 'reason' = 'Z70'
      AND own ->> 'point' = mp.ediel_metering_point_id
      AND own ->> 'start' = to_char(p_effective_at AT TIME ZONE 'Etc/GMT-1', 'YYYYMMDDHH24MI'))
$$;

-- Does a delivery that was already running change balance responsible party in the same area at the same instant?
CREATE FUNCTION gridex_brp_changes.planned_switch_same_day_v1(p_company_id uuid, p_environment text, p_metering_point_id uuid, p_effective_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = 'pg_catalog' AS $$
  SELECT EXISTS (SELECT FROM gridex_brp_changes.events e
    JOIN gridex_brp_changes.registry_grounds g ON g.id = e.registry_ground_id AND g.company_id = e.company_id
    JOIN public.customer_supply_periods sp ON sp.id = e.supply_period_id AND sp.company_id = e.company_id
    JOIN public.metering_points mp ON mp.id = p_metering_point_id AND mp.company_id = e.company_id
    WHERE e.company_id = p_company_id AND e.environment = p_environment AND e.effective_at = p_effective_at
      AND e.metering_point_id <> p_metering_point_id
      AND g.grid_area_code = mp.grid_area_code AND g.dso_ediel_id = mp.grid_owner_ediel_id
      AND coalesce(sp.market_start_at, sp.start_date::timestamp AT TIME ZONE 'Etc/GMT-1') < p_effective_at
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'event' AND r.target_id = e.id))
$$;

-- Answers: 'brp_loss_restoration', 'late_z04_same_start', 'z04_supply_start' or NULL.
CREATE OR REPLACE FUNCTION gridex_brp_changes.notice_exemption_v1(
  c uuid, p_environment text, p_metering_point_id uuid, p_supply_period_id uuid,
  p_supply_source_message_id uuid, p_effective_at timestamptz, p_at timestamptz
) RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE received timestamptz;
BEGIN
  IF c IS NULL OR p_environment IS NULL OR p_metering_point_id IS NULL OR p_effective_at IS NULL OR p_at IS NULL THEN
    RETURN NULL;
  END IF;
  -- a) Restoration after a registered loss, within the time limit.
  IF EXISTS (SELECT FROM public.ediel_brp_loss_notices l
    WHERE l.company_id = c AND l.environment = p_environment
      AND l.metering_point_id = p_metering_point_id
      AND l.status = 'open' AND p_at <= l.restore_due_at
      AND p_effective_at > l.notified_at) THEN
    RETURN 'brp_loss_restoration';
  END IF;
  -- The delivery starts at the same instant as the Z09B, on a received Z04 for this installation.
  SELECT m.message_received_at INTO received FROM public.ediel_messages m
    JOIN public.customer_supply_periods sp ON sp.id = p_supply_period_id AND sp.company_id = c
  WHERE m.id = p_supply_source_message_id AND m.company_id = c
    AND m.environment = p_environment AND m.direction = 'inbound'
    AND m.message_family = 'PRODAT' AND m.message_code = 'Z04'
    AND m.message_received_at IS NOT NULL
    AND sp.metering_point_id = p_metering_point_id
    AND (sp.source_message_id IS NULL OR sp.source_message_id = m.id)
    AND p_effective_at = coalesce(sp.market_start_at,
          (sp.start_date::timestamp AT TIME ZONE 'Etc/GMT-1'));
  IF received IS NULL THEN RETURN NULL; END IF;
  -- b) The Z04 came late, after the limit of the month of notice. From 2027-01-01, as before.
  IF p_at >= timestamptz '2027-01-01 00:00:00+01'
     AND received > ((p_effective_at AT TIME ZONE 'Etc/GMT-1' - interval '1 month') AT TIME ZONE 'Etc/GMT-1') THEN
    RETURN 'late_z04_same_start';
  END IF;
  -- c) The Z04 came in time, but the Z09B follows the delivery all the same.
  IF gridex_brp_changes.planned_switch_same_day_v1(c, p_environment, p_metering_point_id, p_effective_at)
     AND NOT gridex_brp_changes.received_z04d_v1(c, p_supply_source_message_id, p_metering_point_id, p_effective_at) THEN
    RETURN NULL;
  END IF;
  RETURN 'z04_supply_start';
END $$;

-- The answer for a Z09B in the queue. NULL when it was not made from one of the company's own changes.
CREATE FUNCTION public.ediel_brp_change_message_exemption_v1(p_company_id uuid, p_message_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = 'pg_catalog' AS $$
DECLARE change_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_message_id IS NULL THEN
    RAISE EXCEPTION 'brp_change_notice_exemption_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT o.event_id INTO change_id FROM gridex_brp_changes.origins o
    JOIN gridex_brp_changes.events e ON e.id = o.event_id AND e.company_id = o.company_id
    JOIN public.ediel_messages m ON m.id = o.message_id AND m.company_id = o.company_id AND m.environment = e.environment AND m.direction = 'outbound'
   WHERE o.company_id = p_company_id AND o.message_id = p_message_id
     AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'event' AND r.target_id = e.id);
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN public.ediel_brp_change_notice_exemption_v1(p_company_id, change_id);
END $$;

REVOKE ALL ON FUNCTION gridex_brp_changes.received_z04d_v1(uuid,uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_brp_changes.planned_switch_same_day_v1(uuid,text,uuid,timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_brp_change_message_exemption_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_brp_change_message_exemption_v1(uuid,uuid) TO service_role;
