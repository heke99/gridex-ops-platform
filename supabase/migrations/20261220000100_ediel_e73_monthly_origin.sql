-- The monthly producers store the UTC dates as lookup keys and the exact
-- instants in JSON. Stockholm midnight falls on the preceding UTC date.
-- Keep ordinary manual and customer-calendar periods outside this constraint.
ALTER TABLE public.grid_owner_data_requests
  ADD CONSTRAINT grid_owner_monthly_source_check CHECK (
    CASE WHEN automation_key LIKE 'meter-values:%'
           OR automation_origin IN ('metering_market_data_autopilot_v1', 'staff_bulk_metering_v1')
    THEN (
      automation_origin IN ('metering_market_data_autopilot_v1', 'staff_bulk_metering_v1')
      AND request_scope = 'meter_values'
      AND automation_key = 'meter-values:' || company_id::text || ':' || metering_point_id::text
                           || ':' || (request_payload->>'billing_month')
      AND request_payload->>'time_zone' = 'Europe/Stockholm'
      AND requested_period_start BETWEEN DATE '1999-12-31' AND DATE '2200-11-30'
      AND extract(day FROM requested_period_start + 1) = 1
      AND requested_period_end = ((requested_period_start + 1) + interval '1 month')::date - 1
      AND request_payload->>'billing_month' = to_char((requested_period_start + 1)::timestamp, 'YYYY-MM')
      AND request_payload->>'requested_period_start' = to_char(
        (requested_period_start + 1)::timestamp AT TIME ZONE 'Europe/Stockholm' AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      AND request_payload->>'requested_period_end' = to_char(
        (requested_period_end + 1)::timestamp AT TIME ZONE 'Europe/Stockholm' AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) IS TRUE
    ELSE true END
  );
