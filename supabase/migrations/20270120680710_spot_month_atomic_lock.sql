-- Låsfunktionen håller redan månadens rad och skriver kvittot från UPDATE RETURNING.
-- Läs prisunderlaget på nytt i just den operationen, även om bara låsfälten ändras.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.gridex_enforce_spot_price_month_server_aggregate_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,pg_temp AS $$
DECLARE
  v_calc record;
  locking boolean := tg_op = 'UPDATE' AND new.status = 'locked';
  lock_fields constant text[] := array['status','locked_at','locked_by','lock_reason','updated_at'];
BEGIN
  IF tg_op = 'UPDATE' THEN
    -- Den separata oföränderlighetsvakten nekar varje ändring av en låst rad.
    IF old.status = 'locked' THEN RETURN new; END IF;
    IF locking THEN
      IF old.status <> 'verified' OR new.locked_at IS NULL
        OR (to_jsonb(new) - lock_fields) <> (to_jsonb(old) - lock_fields) THEN
        RAISE EXCEPTION 'market_price_incomplete' USING ERRCODE='23514';
      END IF;
      -- Efter väntan måste nästa SELECT se allt som hunnit bekräftas.
      IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'spot_lock_requires_read_committed' USING ERRCODE='40001';
      END IF;
      -- Radlås räcker inte för samtidiga INSERT. SHARE tillåter andra läsare
      -- men spärrar även nya intervall och ändrad dygnsstatus fram till COMMIT.
      LOCK TABLE public.spot_price_intervals, public.spot_price_daily_summaries IN SHARE MODE;
    ELSIF (to_jsonb(new) - lock_fields) = (to_jsonb(old) - lock_fields)
       AND (new.status,new.locked_at,new.locked_by,new.lock_reason)
         IS DISTINCT FROM (old.status,old.locked_at,old.locked_by,old.lock_reason) THEN
      RETURN new;
    END IF;
  END IF;

  SELECT * INTO STRICT v_calc
    FROM private.gridex_calculate_spot_price_month_v1(new.source,new.price_area,new.billing_month);
  IF locking AND (v_calc.status IS DISTINCT FROM 'verified'
      OR v_calc.average_sek_per_kwh IS NULL
      OR v_calc.average_sek_per_kwh IN ('Infinity'::numeric,'-Infinity'::numeric,'NaN'::numeric)) THEN
    RAISE EXCEPTION 'market_price_incomplete' USING ERRCODE='23514';
  END IF;

  new.period_start := v_calc.period_start;
  new.period_end := v_calc.period_end;
  new.average_sek_per_kwh := v_calc.average_sek_per_kwh;
  new.min_sek_per_kwh := v_calc.min_sek_per_kwh;
  new.max_sek_per_kwh := v_calc.max_sek_per_kwh;
  new.interval_count := v_calc.interval_count;
  new.expected_interval_count := v_calc.expected_interval_count;
  new.covered_duration_minutes := v_calc.covered_duration_minutes;
  new.expected_duration_minutes := v_calc.expected_duration_minutes;
  new.quality_issues := v_calc.quality_issues;
  new.provider_fetched_at := v_calc.provider_fetched_at;
  new.verified_at := v_calc.verified_at;
  new.status := CASE WHEN locking THEN 'locked' ELSE v_calc.status END;
  new.source_checksum := v_calc.source_checksum;
  new.updated_at := v_calc.updated_at;
  IF locking THEN
    new.locked_at := clock_timestamp();
    new.verified_at := new.locked_at;
    new.updated_at := new.locked_at;
  END IF;
  RETURN new;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_enforce_spot_price_month_server_aggregate_v1() FROM PUBLIC,anon,authenticated;
COMMIT;
