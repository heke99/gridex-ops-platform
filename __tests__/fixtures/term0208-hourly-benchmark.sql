-- r4456: F2, TERM02.08. Endast lokalt i en egen tom testdatabas med schemat före ändringen.
-- I samma anslutning körs term0208-hourly-source.sql, den här filen, migreringen
-- 20270120542000 och sedan den här filen igen. Varje mätning läser samma rader.
-- 250 värden per anrop vid månadsläsning, ett i taget under inläsning.
BEGIN;
SET LOCAL track_functions='all';
CREATE TEMP TABLE term_previous ON COMMIT DROP AS
  SELECT funcid,calls,total_time FROM pg_stat_xact_user_functions
  WHERE schemaname IN ('gridex_utilts_binding','gridex_billing_source','public');
SET LOCAL ROLE service_role;
CREATE TEMP TABLE IF NOT EXISTS term_timings (run integer, batch integer, sample integer, elapsed_ms numeric, output_hash text);
DO $bench$
DECLARE
  run_number integer := coalesce((SELECT max(run) FROM term_timings),0)+1;
  batch_size integer;
  started timestamptz;
  elapsed numeric;
  total integer;
  qualified integer;
  digest text;
BEGIN
  FOREACH batch_size IN ARRAY ARRAY[250,1] LOOP
    FOR i IN 1..3 LOOP
      started:=clock_timestamp();
      SELECT count(*), count(*) FILTER (WHERE e#>>'{billing_source_basis,qualified}'='true'
          AND e->>'company_id'=company::text AND e->>'quantity_kwh'='0'),
        encode(sha256(convert_to(jsonb_agg(e ORDER BY e->>'id')::text,'UTF8')),'hex')
      INTO total,qualified,digest
      FROM term_args
      CROSS JOIN LATERAL generate_series(1,cardinality(ids),batch_size) j
      CROSS JOIN LATERAL jsonb_array_elements(public.gridex_read_billing_source_values_compact_v1(
        company,ids[j:j+batch_size-1])) e
      WHERE party=1;
      elapsed:=round(1000*extract(epoch FROM clock_timestamp()-started),1);
      IF total<>745 OR qualified<>745 OR EXISTS(SELECT FROM term_timings WHERE output_hash<>digest)
      THEN RAISE EXCEPTION 'term0208_source_mismatch'; END IF;
      INSERT INTO term_timings VALUES(run_number,batch_size,i,elapsed,digest);
    END LOOP;
  END LOOP;
END $bench$;
RESET ROLE;
SELECT batch, array_agg(elapsed_ms ORDER BY sample) AS times_ms,
  percentile_disc(0.5) WITHIN GROUP (ORDER BY elapsed_ms) AS median_ms
FROM term_timings WHERE run=(SELECT max(run) FROM term_timings)
GROUP BY batch ORDER BY batch DESC;
SELECT funcname,f.calls-coalesce(b.calls,0) calls,round((f.total_time-coalesce(b.total_time,0))::numeric,1) AS total_ms
 FROM pg_stat_xact_user_functions f LEFT JOIN term_previous b USING(funcid)
 WHERE funcname IN ('wire_tokens_v1','observation_v1','observations_e66_quarter_v1','bases_v1',
   'gridex_read_billing_source_values_compact_v1','stored_contract_v1','stored_contract_tokens_v1')
 ORDER BY total_ms DESC;
COMMIT;
