-- Avtalsbyte under sommartid för mätpunkter med månadsvärden.
--
-- Nätägaren registrerar mätvärden i svensk normaltid (EIFS 2025:1). Månadsvärdet för juni slutar därför den 1 juli
-- klockan 01.00 sommartid, en timme efter midnatt. Bytet delade leveransen vid midnatt, så månadsvärdet hamnade på det nya
-- avtalet och båda månaderna stoppades ("Överlappande mätintervall").
--   * Har mätpunkten månadsvärden i normaltid, eller är den gamla månaden redan fakturerad till den gränsen, delas
--     leveransen där. Annars delas den vid midnatt som förut. Värdet delas aldrig upp.
--   * Gränsen sparas som förut på båda leveransraderna och i bytesraden; prövningarna läser den därifrån.
--   * En faktura till månadens slut i normaltid räknas som fakturerad till och med månadens sista dag, inte som en dag för mycket.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION gridex_billing_source.supply_change_at_v1(p_company uuid, p_point uuid, p_effective_on date) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  WITH b AS (SELECT p_effective_on::timestamp AT TIME ZONE 'Europe/Stockholm' AS civil, p_effective_on::timestamp AT TIME ZONE 'Etc/GMT-1' AS meter),
  latest AS (
    SELECT n.period_end - n.period_start >= interval '27 days' AS monthly FROM public.normalized_metering_values n
    WHERE n.company_id = p_company AND n.metering_point_id = p_point AND n.revision_status = 'current'
    ORDER BY n.period_end DESC, n.period_start LIMIT 1),
  -- Det senaste månadsvärdet vars gräns skiljer på sommartid och normaltid.
  frame AS (
    SELECT (n.period_end AT TIME ZONE 'Europe/Stockholm')::time = '00:00' AND (n.period_end AT TIME ZONE 'Etc/GMT-1')::time <> '00:00' AS civil
    FROM public.normalized_metering_values n
    WHERE n.company_id = p_company AND n.metering_point_id = p_point AND n.revision_status = 'current' AND n.period_end - n.period_start >= interval '27 days'
      AND (n.period_end AT TIME ZONE 'Europe/Stockholm') <> (n.period_end AT TIME ZONE 'Etc/GMT-1')
    ORDER BY n.period_end DESC LIMIT 1)
  SELECT CASE
    WHEN b.civil = b.meter THEN b.civil
    WHEN EXISTS (SELECT FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings bound ON bound.underlay_id = u.id AND bound.company_id = u.company_id
      WHERE u.company_id = p_company AND u.metering_point_id = p_point AND u.status <> 'cancelled' AND (bound.source_basis->>'end')::timestamptz = b.meter) THEN b.meter
    WHEN coalesce((SELECT monthly FROM latest), false) AND NOT coalesce((SELECT frame.civil FROM frame), false) THEN b.meter
    ELSE b.civil END FROM b
$f$;
REVOKE ALL ON FUNCTION gridex_billing_source.supply_change_at_v1(uuid, uuid, date) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE
  edit text[];
  definition text;
BEGIN
  FOREACH edit SLICE 1 IN ARRAY ARRAY[
    ['gridex_billing_source.apply_supply_contract_change_v1(uuid,uuid,uuid)',
     $a$  change_at:=c.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm';$a$,
     $b$  change_at:=gridex_billing_source.supply_change_at_v1(p_company_id,p.metering_point_id,c.effective_on);$b$],
    ['gridex_billing_source.assess_supply_contract_change_v1(uuid,uuid,uuid,date,date)',
     $a$((b.source_basis->>'end')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date
          + CASE WHEN ((b.source_basis->>'end')::timestamptz AT TIME ZONE 'Europe/Stockholm')::time>'00:00' THEN 1 ELSE 0 END$a$,
     $b$((b.source_basis->>'end')::timestamptz AT TIME ZONE 'Etc/GMT-1')::date
          + CASE WHEN ((b.source_basis->>'end')::timestamptz AT TIME ZONE 'Etc/GMT-1')::time>'00:00' THEN 1 ELSE 0 END$b$],
    ['gridex_received_sources.billing_supply_basis_with_change_v1(uuid,uuid,timestamptz,timestamptz)',
     $a$h.market_end_at IS DISTINCT FROM (c.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm')$a$,
     $b$h.market_end_at IS DISTINCT FROM (c.applied_image->>'market_start_at')::timestamptz$b$],
    ['gridex_received_sources.billing_supply_basis_with_change_v1(uuid,uuid,timestamptz,timestamptz)',
     $a$(x.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm')<p_end$a$,
     $b$gridex_billing_source.supply_change_at_v1(p_company_id,x.metering_point_id,x.effective_on)<p_end$b$],
    ['gridex_billing_source.market_end_extension_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)',
     $a$AND end_at<=((gridex_billing_source.contract_last_billing_day_v1(contract)+1)::timestamp AT TIME ZONE 'Europe/Stockholm')$a$,
     $b$AND (end_at<=((gridex_billing_source.contract_last_billing_day_v1(contract)+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
      -- Avtalsbyte: månadsvärdets sista timme i normaltid hör till den avslutade delen.
      OR (period.source_process='contract_change' AND end_at<=period.market_end_at
        AND period.market_end_at=((period.end_date+1)::timestamp AT TIME ZONE 'Etc/GMT-1')))$b$],
    -- Ersättning vid ånger: den levererade delen börjar tidigast där det nya avtalet tog över.
    ['public.gridex_decide_withdrawal_settlement_v1(uuid,uuid,uuid,text,text,uuid)',
     $a$(a->>'deliveredFrom')::date::timestamp AT TIME ZONE 'Europe/Stockholm',$a$,
     $b$greatest((a->>'deliveredFrom')::date::timestamp AT TIME ZONE 'Europe/Stockholm',p.market_start_at),$b$]
  ] LOOP
    definition := pg_get_functiondef(edit[1]::regprocedure);
    IF length(definition) - length(replace(definition, edit[2], '')) <> length(edit[2]) THEN
      RAISE EXCEPTION 'contract_change_month_anchor_missing: %', edit[1] USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, edit[2], edit[3]);
  END LOOP;
END
$patch$;

COMMIT;
