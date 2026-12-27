-- r4456: T27, T28, VS-4201, VS-4203, NY.62
-- A Z09B that follows a new delivery is not held by the month of notice. Handbook 26B sections 4.1.12, 4.2.1, 4.2.3
-- and 4.2.4. The limit is counted from the planned change, not from the start of the delivery.
--
-- 1. The Z04 came during the calendar month before the change: sent at once, whether the delivery starts before, on
--    or after the day of the change. The date is the day of the change, or the start when that is later.
-- 2. The Z04 came earlier, and the company has a planned change on or before the start: the last day is the day
--    before that calendar month. After it the answer is 'plan_notice_passed' and a person decides.
-- 3. A Z04D is always answered at once with its own start. Restoration after a loss is unchanged.
-- 4. No planned change: the limit is counted from the date of the Z09B itself, by the main rule in 4.2.2. A Z04 from
--    the calendar month before it, or later, is sent at once. For an earlier Z04 the ordinary last day applies.
-- The grid area does not matter: the handbook speaks of the company's change, not of a change in one area.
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

-- The first instant, Swedish time, of the calendar month before the day of the change.
CREATE FUNCTION gridex_brp_changes.notice_month_v1(p_change_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = 'pg_catalog' AS $$
  SELECT (date_trunc('month', p_change_at AT TIME ZONE 'Etc/GMT-1') - interval '1 month') AT TIME ZONE 'Europe/Stockholm'
$$;

-- The received Z04 behind this delivery, and when the delivery starts.
CREATE FUNCTION gridex_brp_changes.supply_z04_v1(p_company_id uuid, p_environment text, p_metering_point_id uuid, p_supply_period_id uuid, p_message_id uuid)
RETURNS TABLE (received_at timestamptz, starts_at timestamptz) LANGUAGE sql STABLE SET search_path = 'pg_catalog' AS $$
  SELECT m.message_received_at, coalesce(sp.market_start_at, sp.start_date::timestamp AT TIME ZONE 'Etc/GMT-1')
    FROM public.ediel_messages m JOIN public.customer_supply_periods sp ON sp.id = p_supply_period_id AND sp.company_id = p_company_id
   WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.environment = p_environment AND m.direction = 'inbound'
     AND m.message_family = 'PRODAT' AND m.message_code = 'Z04' AND m.message_received_at IS NOT NULL
     AND sp.metering_point_id = p_metering_point_id AND (sp.source_message_id IS NULL OR sp.source_message_id = m.id)
$$;

-- The company's planned changes to the same balance responsible party, in any grid area, on deliveries that were already running.
-- Only a change whose own Z09B was sent in time counts. A draft, a stopped message or one that the grid owner has rejected
-- is not a notification.
CREATE FUNCTION gridex_brp_changes.planned_changes_v1(p_company_id uuid, p_environment text, p_metering_point_id uuid, p_supply_period_id uuid, p_effective_at timestamptz)
RETURNS TABLE (event_id uuid, change_at timestamptz) LANGUAGE sql STABLE SET search_path = 'pg_catalog' AS $$
  SELECT e.id, e.effective_at FROM gridex_brp_changes.events e
    JOIN gridex_brp_changes.registry_grounds g ON g.id = e.registry_ground_id AND g.company_id = e.company_id
    JOIN public.customer_supply_periods sp ON sp.id = e.supply_period_id AND sp.company_id = e.company_id
    WHERE e.company_id = p_company_id AND e.environment = p_environment AND e.effective_at <= p_effective_at
      AND e.metering_point_id <> p_metering_point_id
      AND coalesce(sp.market_start_at, sp.start_date::timestamp AT TIME ZONE 'Etc/GMT-1') < e.effective_at
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'event' AND r.target_id = e.id)
      AND EXISTS (SELECT FROM gridex_brp_changes.origins o JOIN public.ediel_messages m ON m.id = o.message_id AND m.company_id = o.company_id
        WHERE o.event_id = e.id AND o.company_id = p_company_id AND m.environment = p_environment AND m.direction = 'outbound'
          AND m.message_sent_at < gridex_brp_changes.notice_month_v1(e.effective_at)
          AND (m.contrl_status IN ('rejected', 'failed') OR m.aperak_status IN ('rejected', 'failed') OR m.ack_outcome = 'negative') IS NOT TRUE)
      AND EXISTS (SELECT FROM gridex_brp_changes.events own JOIN gridex_brp_changes.registry_grounds og ON og.id = own.registry_ground_id AND og.company_id = own.company_id
        WHERE own.company_id = p_company_id AND own.environment = p_environment AND own.metering_point_id = p_metering_point_id
          AND own.supply_period_id = p_supply_period_id AND own.effective_at = p_effective_at AND og.brp_ediel_id = g.brp_ediel_id)
$$;

-- The Z04 came before the calendar month of notice, and that month has begun. The latest planned change that was sent in time counts. A change
-- that had already happened when the Z04 came is not planned. Without a planned change the date of the Z09B counts.
CREATE FUNCTION gridex_brp_changes.plan_notice_passed_v1(p_company_id uuid, p_environment text, p_metering_point_id uuid, p_supply_period_id uuid, p_message_id uuid, p_effective_at timestamptz, p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = 'pg_catalog' AS $$
  SELECT EXISTS (SELECT FROM gridex_brp_changes.supply_z04_v1(p_company_id, p_environment, p_metering_point_id, p_supply_period_id, p_message_id) z
    CROSS JOIN LATERAL (SELECT gridex_brp_changes.notice_month_v1(coalesce(max(c.change_at), p_effective_at)) AS begins
      FROM gridex_brp_changes.planned_changes_v1(p_company_id, p_environment, p_metering_point_id, p_supply_period_id, p_effective_at) c
      WHERE c.change_at > z.received_at) month
    WHERE z.starts_at = p_effective_at AND z.received_at < month.begins AND p_at >= month.begins
      AND NOT gridex_brp_changes.received_z04d_v1(p_company_id, p_message_id, p_metering_point_id, p_effective_at))
$$;

-- Answers: 'brp_loss_restoration', 'late_z04_same_start', 'z04_supply_start', 'z04_before_change' or NULL.
CREATE OR REPLACE FUNCTION gridex_brp_changes.notice_exemption_v1(
  c uuid, p_environment text, p_metering_point_id uuid, p_supply_period_id uuid,
  p_supply_source_message_id uuid, p_effective_at timestamptz, p_at timestamptz
) RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE z04 record; month_begins timestamptz;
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
  SELECT * INTO z04 FROM gridex_brp_changes.supply_z04_v1(c, p_environment, p_metering_point_id, p_supply_period_id, p_supply_source_message_id);
  IF NOT FOUND OR z04.starts_at > p_effective_at THEN RETURN NULL; END IF;
  -- b) The delivery starts before the change, and its Z04 came during the calendar month before it. The change must
  --    have been sent in time for another installation, in any area.
  IF z04.starts_at < p_effective_at THEN
    month_begins := gridex_brp_changes.notice_month_v1(p_effective_at);
    IF z04.received_at >= month_begins AND EXISTS (SELECT FROM gridex_brp_changes.planned_changes_v1(c, p_environment, p_metering_point_id, p_supply_period_id, p_effective_at) p
      WHERE p.change_at = p_effective_at) THEN
      RETURN 'z04_before_change';
    END IF;
    RETURN NULL;
  END IF;
  -- c) The Z04 came late, after the limit of the month of notice. From 2027-01-01, as before.
  IF p_at >= timestamptz '2027-01-01 00:00:00+01'
     AND z04.received_at > ((p_effective_at AT TIME ZONE 'Etc/GMT-1' - interval '1 month') AT TIME ZONE 'Etc/GMT-1') THEN
    RETURN 'late_z04_same_start';
  END IF;
  -- d) The Z09B has the start of the delivery as its date.
  IF gridex_brp_changes.plan_notice_passed_v1(c, p_environment, p_metering_point_id, p_supply_period_id, p_supply_source_message_id, p_effective_at, p_at) THEN
    RETURN NULL;
  END IF;
  RETURN 'z04_supply_start';
END $$;

-- As before, and 'plan_notice_passed' when the last day of the planned change has passed. That is not an exemption.
CREATE OR REPLACE FUNCTION public.ediel_brp_change_notice_exemption_v1(p_company_id uuid, p_event_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  e gridex_brp_changes.events%ROWTYPE; moment timestamptz := now(); exemption text;
BEGIN
  IF p_company_id IS NULL OR p_event_id IS NULL THEN
    RAISE EXCEPTION 'brp_change_notice_exemption_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM gridex_brp_changes.events WHERE id = p_event_id AND company_id = p_company_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  exemption := gridex_brp_changes.notice_exemption_v1(e.company_id, e.environment, e.metering_point_id,
    e.supply_period_id, e.supply_source_message_id, e.effective_at, moment);
  IF exemption IS NULL AND gridex_brp_changes.plan_notice_passed_v1(e.company_id, e.environment, e.metering_point_id,
    e.supply_period_id, e.supply_source_message_id, e.effective_at, moment) THEN RETURN 'plan_notice_passed'; END IF;
  RETURN exemption;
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
REVOKE ALL ON FUNCTION gridex_brp_changes.notice_month_v1(timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_brp_changes.supply_z04_v1(uuid,text,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_brp_changes.planned_changes_v1(uuid,text,uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_brp_changes.plan_notice_passed_v1(uuid,text,uuid,uuid,uuid,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_brp_change_message_exemption_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_brp_change_message_exemption_v1(uuid,uuid) TO service_role;
