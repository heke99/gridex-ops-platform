-- Räkna om sparade månader efter bytet till svensk tid. Omräkningen ligger i en egen
-- migrering så att vylåsen från 20270120679650 är släppta. Läsare väntar inte på den.
-- Inga mätvärden ändras eller tas bort. Månader före det äldsta mätvärdet rörs inte.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $rebuild$
DECLARE
  item record;
  v_from date;
  v_month date;
BEGIN
  FOR item IN
    -- Första månaden tas i UTC så att en gammal rad på fel sida om månadsskiftet också rättas.
    SELECT mv.company_id,
      date_trunc('month',min(mv.period_start) AT TIME ZONE 'UTC')::date AS first_month,
      date_trunc('month',max(mv.period_start) AT TIME ZONE 'Europe/Stockholm')::date AS last_month
    FROM public.metering_values mv
    WHERE mv.company_id IS NOT NULL AND mv.metering_point_id IS NOT NULL AND isfinite(mv.period_start)
    GROUP BY mv.company_id ORDER BY mv.company_id
  LOOP
    -- Samma låsordning som statistikens jobb: bolagets alla månader först, sedan förbrukningen.
    FOR v_month IN
      SELECT s.month::date FROM generate_series(item.first_month,item.last_month,interval '1 month') s(month)
      UNION SELECT m.month FROM public.company_monthly_metrics m WHERE m.company_id=item.company_id
      ORDER BY 1
    LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended('company_analytics:'||item.company_id::text||':'||v_month::text,0));
    END LOOP;
    v_from:=item.first_month;
    WHILE v_from<=item.last_month LOOP
      PERFORM public.gridex_rebuild_metering_monthly_consumption(item.company_id,v_from,
        least(item.last_month,(v_from+interval '11 months')::date));
      v_from:=(v_from+interval '12 months')::date;
    END LOOP;
    -- Utfallet i sparad statistik följer de nya månaderna. Antal kunder och prognoser rörs inte.
    FOR v_month IN
      SELECT m.month FROM public.company_monthly_metrics m
      WHERE m.company_id=item.company_id AND m.month BETWEEN item.first_month AND item.last_month ORDER BY m.month
    LOOP
      PERFORM public.gridex_refresh_metering_actuals_v1(item.company_id,v_month,v_month);
    END LOOP;
  END LOOP;
END $rebuild$;
COMMIT;
