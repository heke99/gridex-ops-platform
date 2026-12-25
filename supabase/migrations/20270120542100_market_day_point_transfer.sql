-- r4456: 14.1, D-MATVARDE-PERIOD
-- Marknadstid har en exklusiv slutpunkt. Äldre perioder utan marknadstid
-- använder fortfarande sitt sista leveransdatum inklusive den dagen.
DO $transfer$
DECLARE
  target regprocedure := 'public.gridex_transfer_metering_point_customer_v1(uuid,uuid,uuid,uuid,date)'::regprocedure;
  definition text := pg_get_functiondef(target);
  old_part text;
  new_part text;
BEGIN
  FOR old_part,new_part IN VALUES
    ($old$AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'planned', 'pending')
          AND coalesce(sp.actual_end_date, sp.end_date, 'infinity'::date) >= p_effective_date$old$,
     $new$AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'planned', 'pending', 'ended')
          AND CASE WHEN sp.market_end_at IS NOT NULL AND sp.status IN ('ending','ended')
            THEN sp.market_end_at > (p_effective_date::timestamp AT TIME ZONE 'Etc/GMT-1')
              OR sp.market_end_at > statement_timestamp()
            ELSE coalesce(sp.actual_end_date, sp.end_date, 'infinity'::date) >= p_effective_date END$new$),
    ($old$AND coalesce(sp.actual_end_date, sp.end_date) < p_effective_date$old$,
     $new$AND CASE WHEN sp.market_end_at IS NOT NULL AND sp.status IN ('ending','ended')
            THEN isfinite(sp.market_end_at) AND sp.market_end_at <= (p_effective_date::timestamp AT TIME ZONE 'Etc/GMT-1')
              AND sp.market_end_at <= statement_timestamp()
            ELSE coalesce(sp.actual_end_date, sp.end_date) < p_effective_date END$new$)
  LOOP
    IF array_length(string_to_array(definition,old_part),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'metering_point_transfer_prerequisite_changed' USING ERRCODE='55000';
    END IF;
    definition := replace(definition,old_part,new_part);
  END LOOP;
  EXECUTE definition;
END
$transfer$;
