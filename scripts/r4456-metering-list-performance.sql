-- r4456: NY.42. Disposable local PostgreSQL only. Install 2.18 and both
-- 2.17c migrations, then psql -X -f scripts/r4456-metering-list-performance.sql.
-- The old and new views read identical rows in one transaction. Times cover
-- SQL execution only, including materialization of the full ordered export
-- into a temporary table. No client transfer or CSV encoding is measured.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '300s';
DO $$
BEGIN
 IF inet_client_addr() IS NOT NULL OR current_database() NOT LIKE '%perf'
    OR EXISTS (SELECT FROM public.metering_values)
 THEN RAISE EXCEPTION 'Use a local socket and an empty disposable database named *perf'; END IF;
END $$;

-- Fixture only. Seed synthetic links and grants without transport or intake.
SET LOCAL session_replication_role = replica;
INSERT INTO gridex_correction_process.epochs(table_name) SELECT DISTINCT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
  WHERE t.tgname='e035_process_after_write' ON CONFLICT DO NOTHING;
INSERT INTO gridex_ediel_retention.process_class_catalog VALUES ('correction_process_fact_body','facts','fixture') ON CONFLICT DO NOTHING;
CREATE FUNCTION pg_temp.key(n int) RETURNS uuid IMMUTABLE LANGUAGE sql AS
$$ SELECT lpad(n::text,32,'0')::uuid $$;
CREATE TEMP TABLE subjects AS
SELECT n, pg_temp.key(CASE WHEN n<=500 THEN 1 WHEN n<=502 THEN 2 ELSE 3 END) company,
  pg_temp.key(1000+n) customer, pg_temp.key(2000+n) point, pg_temp.key(3000+n) permission,
  pg_temp.key(4000+n) site, pg_temp.key(5000+n) assignment, pg_temp.key(6000+n) link,
  pg_temp.key(7000+n) access_id, pg_temp.key(8000+n) msg, pg_temp.key(9000+n) series,
  (n<=100 OR n>500) restricted, (n BETWEEN 51 AND 100 OR n IN (501,504)) locked,
  ('735999'||lpad(n::text,12,'0')) facility
FROM generate_series(1,504) n;
INSERT INTO public.companies(id,name,status)
SELECT pg_temp.key(i),'Fixture '||i,'active' FROM generate_series(1,4) i;
INSERT INTO public.customers(id,company_id,customer_number)
SELECT customer,company,'C'||n FROM subjects;
INSERT INTO public.metering_points(id,company_id,customer_id,metering_point_id,site_id,customer_site_id)
SELECT point,company,customer,facility,customer,customer FROM subjects;
INSERT INTO public.metering_permissions(id,company_id,customer_id,status,data_erase_at)
SELECT permission,company,customer,'active',now()+interval '60 days' FROM subjects WHERE restricted;
INSERT INTO public.metering_permission_sites(id,company_id,metering_permission_id,customer_id,facility_id,status,start_at,end_at,metadata)
SELECT site,company,permission,customer,facility,'approved','2025-01-01',now()+interval '30 days',
  '{"mode":"S17","product":"8716867000030"}' FROM subjects WHERE restricted;
INSERT INTO public.ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,
  dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,valid_from,status,scope_basis_version)
SELECT assignment,company,pg_temp.key(4),gen_random_uuid(),gen_random_uuid(),customer,gen_random_uuid(),'test','V','analys',
  ARRAY[facility],ARRAY['8716867000030'],ARRAY['quantity'],'2025-01-01','2025-01-01','active',1 FROM subjects WHERE restricted;
INSERT INTO public.ediel_assignment_permission_links(id,company_id,assignment_id,permission_id)
SELECT link,company,assignment,permission FROM subjects WHERE restricted;
INSERT INTO public.ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,
  product_ids,fields,purpose,data_start,valid_from,status)
SELECT access_id,company,pg_temp.key(4),assignment,link,ARRAY[facility],ARRAY['8716867000030'],ARRAY['quantity'],'analys',
  '2025-01-01','2025-01-01','active' FROM subjects WHERE restricted;
INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
SELECT msg,company,'test','inbound','UTILTS','E66','23-DGI-E66-T','received' FROM subjects WHERE restricted;
INSERT INTO public.meter_reading_series(id,company_id,source_ediel_message_id,external_metering_point_id,dedupe_key,
  source_transaction_reference,product_id,period_start,period_end)
SELECT series,company,msg,facility,'S'||n,'T','8716867000030','2026-01-01','2026-01-12' FROM subjects WHERE restricted;
INSERT INTO gridex_ediel_ack_replay.metering_permission_series_scopes
  (company_id,source_message_id,transaction_id,permission_id,permission_site_id,facility_id,series_id,grant_id)
SELECT company,msg,'T',permission,site,facility,series,access_id FROM subjects WHERE restricted;
INSERT INTO gridex_ediel_ack_replay.metering_permission_limits
  (company_id,permission_id,permission_site_id,facility_id,lifetime_end_at,history_delivered)
SELECT company,permission,site,facility,now()+interval '30 days',false FROM subjects WHERE restricted;
INSERT INTO gridex_ediel_ack_replay.metering_permission_data_locks
  (company_id,permission_id,permission_site_id,facility_id,reason,locked_from)
SELECT company,permission,site,facility,'consent_revoked',now()-interval '1 day' FROM subjects WHERE locked;

-- The large company has 500 x 1,000 values. The same active grant covers
-- every slot of each restricted point, including points with an open lock.
INSERT INTO public.metering_values(company_id,customer_id,metering_point_id,read_at,permission_id,source_message_id,value_kwh)
SELECT company,customer,point,timestamptz '2026-01-01 00:00Z' + slot * interval '15 minutes',
       CASE WHEN restricted THEN permission END, CASE WHEN restricted THEN msg END, 1
FROM generate_series(1,1000) slot CROSS JOIN subjects;
WITH sources AS (
  INSERT INTO public.metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,
    source_transaction_reference)
  SELECT company_id,id,gen_random_uuid(),source_message_id,'T' FROM public.metering_values WHERE permission_id IS NOT NULL
  RETURNING *
)
INSERT INTO gridex_ediel_ack_replay.metering_value_permission_links
  (company_id,source_id,metering_value_id,normalized_metering_value_id,permission_id,permission_site_id,facility_id,series_id,grant_id)
SELECT company,id,metering_value_id,normalized_metering_value_id,permission,site,facility,series,access_id
FROM sources JOIN subjects ON company_id=company AND source_ediel_message_id=msg;
SET LOCAL session_replication_role = origin;
ANALYZE public.metering_values;
ANALYZE public.metering_value_sources;
ANALYZE public.ediel_messages;
ANALYZE public.ediel_data_access_grants;
ANALYZE public.ediel_service_assignments;
ANALYZE gridex_ediel_ack_replay.metering_permission_limits;
ANALYZE gridex_ediel_ack_replay.metering_permission_data_locks;
ANALYZE gridex_ediel_ack_replay.metering_value_permission_links;
GRANT SELECT ON subjects TO service_role;
SET LOCAL ROLE service_role;
CREATE TEMP TABLE result_ids(variant text, company_id uuid, id uuid);
DO $benchmark$
DECLARE
  item record;
  variant text;
  relation text;
  plan jsonb;
  query_text text;
  large_company uuid := '00000000-0000-0000-0000-000000000001';
BEGIN
  FOREACH variant IN ARRAY ARRAY['before','after'] LOOP
    relation := CASE WHEN variant='before' THEN 'metering_values_readable_v1' ELSE 'metering_values_list_readable_v1' END;
    FOR item IN SELECT * FROM (VALUES
      ('company', '', ' LIMIT 200', 200),
      ('customer', ' AND customer_id=''00000000-0000-0000-0000-000000001001''', ' LIMIT 100', 100),
      ('export_page', '', ', id ASC LIMIT 1000', 1000),
      ('full_export', '', ', id ASC', 450000)
    ) AS cases(label, customer_filter, suffix, expected_rows)
    LOOP
      query_text := format('SELECT * FROM public.%I WHERE company_id=%L %s ORDER BY read_at DESC%s',
        relation,large_company,item.customer_filter,item.suffix);
      IF item.label='full_export' THEN
        query_text := 'CREATE TEMP TABLE exported AS '||query_text;
      END IF;
      EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) ' || query_text INTO plan;
      IF (plan#>>'{0,Plan,Actual Rows}')::numeric IS DISTINCT FROM item.expected_rows::numeric
      THEN RAISE EXCEPTION 'Unexpected % row count',item.label; END IF;
      RAISE NOTICE '% % ms=%, rows=%, shared_hits=%, scan=%',variant,item.label,
        plan#>>'{0,Execution Time}',plan#>>'{0,Plan,Actual Rows}',plan#>>'{0,Plan,Shared Hit Blocks}',
        plan#>>'{0,Plan,Node Type}';
      IF item.label='full_export' THEN
        INSERT INTO result_ids SELECT variant,company_id,id FROM exported;
        IF variant='before' THEN
          CREATE TEMP TABLE reference_order AS
            SELECT row_number() OVER (ORDER BY read_at DESC,id ASC) position_no,read_at,id FROM exported;
          CREATE UNIQUE INDEX ON reference_order(position_no);
        END IF;
        DROP TABLE exported;
      END IF;
    END LOOP;
    EXECUTE format('INSERT INTO result_ids SELECT %L,company_id,id FROM public.%I
       WHERE company_id IN (''00000000-0000-0000-0000-000000000002'',''00000000-0000-0000-0000-000000000003'')',variant,relation);
  END LOOP;
END $benchmark$;

-- Compare the actual sorted page query with the original protected view.
-- The two middle cursors split a timestamp shared by 450 readable points.
DO $pages$
DECLARE
  boundary integer;
  last_row record;
  expected uuid[];
  actual uuid[];
  query_text text;
  plan jsonb;
  page_query constant text := 'SELECT * FROM public.metering_values_list_readable_v1
    WHERE company_id=''00000000-0000-0000-0000-000000000001''';
  page_order constant text := ' ORDER BY read_at DESC,id ASC LIMIT 1000';
BEGIN
  EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) ' || page_query || page_order || ' OFFSET 449000' INTO plan;
  RAISE NOTICE 'last page with OFFSET ms=%, shared_hits=%',plan#>>'{0,Execution Time}',plan#>>'{0,Plan,Shared Hit Blocks}';
  FOREACH boundary IN ARRAY ARRAY[0,1000,449000,450000] LOOP
    query_text := page_query;
    IF boundary > 0 THEN
      SELECT read_at,id INTO STRICT last_row FROM reference_order WHERE position_no=boundary;
      IF boundary<450000 AND NOT EXISTS (
        SELECT FROM reference_order WHERE position_no=boundary+1
          AND read_at=last_row.read_at AND id>last_row.id
      ) THEN RAISE EXCEPTION 'Missing timestamp tie across page boundary %',boundary; END IF;
      query_text := query_text || format(
        ' AND read_at<=%1$L AND (read_at<%1$L OR (read_at=%1$L AND id>%2$L))',
        last_row.read_at,last_row.id);
    END IF;
    query_text := query_text || page_order;
    EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) ' || query_text INTO plan;
    RAISE NOTICE 'cursor after % rows ms=%, rows=%, shared_hits=%, scan=%',boundary,
      plan#>>'{0,Execution Time}',plan#>>'{0,Plan,Actual Rows}',plan#>>'{0,Plan,Shared Hit Blocks}',
      plan#>>'{0,Plan,Plans,0,Node Type}';
    expected := ARRAY(SELECT id FROM reference_order
      WHERE position_no>boundary AND position_no<=boundary+1000 ORDER BY position_no);
    EXECUTE 'SELECT ARRAY(SELECT id FROM (' || query_text || ') page)' INTO actual;
    IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Page differs after % rows',boundary; END IF;
  END LOOP;
END $pages$;

-- Compare actual multisets of visible and hidden rows, including duplicates.
CREATE TEMP TABLE hidden_ids AS
SELECT variant,m.company_id,m.id FROM public.metering_values m CROSS JOIN (VALUES('before'),('after')) v(variant)
EXCEPT ALL SELECT variant,company_id,id FROM result_ids;
DO $compare$
DECLARE
  batch text;
BEGIN
  FOREACH batch IN ARRAY ARRAY['before','after'] LOOP
    IF (SELECT count(*) FROM result_ids WHERE variant=batch) <> 452000
       OR (SELECT count(*) FROM hidden_ids WHERE variant=batch) <> 52000
    THEN RAISE EXCEPTION 'Unexpected visible or locked count'; END IF;
    IF EXISTS (
      (SELECT company_id,id FROM result_ids WHERE variant=batch
       EXCEPT ALL SELECT company_id,id FROM result_ids WHERE variant<>batch)
      UNION ALL
      (SELECT company_id,id FROM hidden_ids WHERE variant=batch
       EXCEPT ALL SELECT company_id,id FROM hidden_ids WHERE variant<>batch)
    ) THEN RAISE EXCEPTION 'Changed visibility'; END IF;
  END LOOP;
  IF EXISTS (
    (SELECT company_id,id FROM hidden_ids WHERE variant='after'
     EXCEPT ALL SELECT m.company_id,m.id FROM public.metering_values m JOIN subjects s
       ON m.company_id=s.company AND m.metering_point_id=s.point WHERE s.locked)
    UNION ALL
    (SELECT m.company_id,m.id FROM public.metering_values m JOIN subjects s
       ON m.company_id=s.company AND m.metering_point_id=s.point WHERE s.locked
     EXCEPT ALL SELECT company_id,id FROM hidden_ids WHERE variant='after')
  ) THEN RAISE EXCEPTION 'Rows do not match seeded site locks'; END IF;
END $compare$;
SELECT variant, count(*) visible, count(DISTINCT company_id) companies FROM result_ids GROUP BY variant;
SELECT variant, count(*) hidden, count(DISTINCT company_id) companies FROM hidden_ids GROUP BY variant;
ROLLBACK;
