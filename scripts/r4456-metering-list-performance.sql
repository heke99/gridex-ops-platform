-- r4456: NY.42. Run only on a disposable, empty local database as a local superuser.
-- Start with 20270120170000 + 20270120170001 installed. Run this file once
-- with psql -X -v baseline=1 -f scripts/r4456-metering-list-performance.sql
-- then apply 20270120170003 and rerun without -v baseline. Both runs roll back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '300s';
DO $$
BEGIN
 IF inet_client_addr() IS NOT NULL OR current_database() NOT LIKE '%perf'
    OR EXISTS (SELECT FROM public.metering_values)
 THEN RAISE EXCEPTION 'Use a local socket and an empty disposable database named *perf'; END IF;
END $$;
-- Only the isolated fixture omits the customer / point parent records.
-- All reads use the service role and the original lock function.
SET LOCAL session_replication_role = replica;
INSERT INTO public.metering_values(company_id, customer_id, metering_point_id, read_at, permission_id, value_kwh)
SELECT '00000000-0000-4000-8000-000000000001',
       lpad(point::text,32,'0')::uuid, lpad(point::text,32,'0')::uuid,
       timestamptz '2026-01-01 00:00Z' + slot * interval '15 minutes',
       CASE WHEN slot % 10 = 0 THEN '00000000-0000-4000-8000-000000000090'::uuid END, 1
FROM generate_series(1,1000) slot CROSS JOIN generate_series(1,500) point;
INSERT INTO public.metering_values(company_id,customer_id,metering_point_id,read_at,value_kwh)
VALUES ('00000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000001','2026-02-01 00:00Z',1);
SET LOCAL session_replication_role = origin;
ANALYZE public.metering_values;
SET LOCAL ROLE service_role;
\if :{?baseline}
SET LOCAL gridex.expect_index = 'off';
\else
SET LOCAL gridex.expect_index = 'on';
\endif
DO $test$
DECLARE
  item record;
  plan jsonb;
  page_matches boolean;
  query_text text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('company', '', 200, 'metering_values_company_read_at_id_idx'),
    ('customer', ' AND customer_id=''00000000-0000-0000-0000-000000000001''', 100, 'metering_values_customer_read_at_idx'),
    ('export', '', 1000, 'metering_values_company_read_at_id_idx')
  ) AS cases(label, customer_filter, page_size, expected_index)
  LOOP
    query_text := format('SELECT * FROM public.%I
      WHERE company_id=''00000000-0000-4000-8000-000000000001'' %s
      ORDER BY read_at DESC %s LIMIT %s',
      CASE WHEN current_setting('gridex.expect_index')='on' THEN 'metering_values_list_readable_v1'
           ELSE 'metering_values_readable_v1' END, item.customer_filter,
      CASE WHEN item.label='export' THEN ', id ASC' ELSE '' END,item.page_size);
    EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) ' || query_text INTO plan;
    RAISE NOTICE '% ms=%, buffers=%, scan=%, index=%, removed=%',item.label,
      plan#>>'{0,Execution Time}',plan#>>'{0,Plan,Shared Hit Blocks}',
      plan#>>'{0,Plan,Plans,0,Node Type}',plan#>>'{0,Plan,Plans,0,Index Name}',
      plan#>>'{0,Plan,Plans,0,Rows Removed by Filter}';
    -- Compare pagination with the synthetic schedule. Every tenth slot is
    -- inaccessible (permission present with no current grant), including the newest.
    EXECUTE format('SELECT count(*)=%s AND bool_and(company_id=''00000000-0000-4000-8000-000000000001''
      AND permission_id IS NULL AND read_at <= timestamptz ''2026-01-11 09:45Z''
      AND (%L <> ''customer'' OR customer_id=''00000000-0000-0000-0000-000000000001''))
      FROM (%s) page',item.page_size,item.label,query_text) INTO page_matches;
    IF page_matches IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected % page',item.label; END IF;
    IF current_setting('gridex.expect_index')='on' AND strpos(plan::text,item.expected_index)=0
    THEN RAISE EXCEPTION 'Missing ordered scan for %', item.label; END IF;
  END LOOP;
END $test$;
ROLLBACK;
