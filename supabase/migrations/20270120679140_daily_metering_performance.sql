-- Behåll bolag, lås, riktning, spärrade värden och alla statusövergångar.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $migration$
DECLARE
  target regprocedure := 'public.gridex_metering_day_state_v1(uuid,uuid,uuid,timestamptz,timestamptz)'::regprocedure;
  definition text := pg_get_functiondef(target);
  anchor text := '), expected AS (';
BEGIN
  -- Både täckning och slutvärden använder samma riktning för samma mätdygn.
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
      IS DISTINCT FROM 'b78bb6c1ae76c666f6957cb561104ad5138cb3d3787ecb83531ef459cec2ac0f'
     OR cardinality(string_to_array(definition,anchor))<>2 THEN
    RAISE EXCEPTION 'metering_day_state_source_changed' USING ERRCODE='55000';
  END IF;
  EXECUTE replace(definition,anchor,'), expected AS MATERIALIZED (');

  target := 'public.gridex_metering_daily_control_v1(uuid,date,date,timestamptz)'::regprocedure;
  definition := pg_get_functiondef(target);
  anchor := $old$LEFT JOIN LATERAL public.gridex_metering_day_reception_v1(
        d.company_id, d.metering_point_id, d.customer_id, d.day_start, d.day_end, true) final
        ON d.next_status = 'mottagen'$old$;
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
      IS DISTINCT FROM 'efdfd57911ea504952841de1ca1ed985124f1bf75ee4b4d276fe64828396ddc7'
     OR cardinality(string_to_array(definition,anchor))<>2 THEN
    RAISE EXCEPTION 'metering_daily_control_source_changed' USING ERRCODE='55000';
  END IF;
  -- Villkoret i enbart ON prövades efter den dyra funktionsläsningen.
  -- OFFSET 0 håller kvar det i delplanen före anropet. Alla rader tillåts.
  EXECUTE replace(definition,anchor,$new$LEFT JOIN LATERAL (
        SELECT r.* FROM public.gridex_metering_day_reception_v1(
          d.company_id, d.metering_point_id, d.customer_id, d.day_start, d.day_end, true) r
         WHERE d.next_status = 'mottagen'
         OFFSET 0
      ) final ON true$new$);
END
$migration$;
COMMIT;
