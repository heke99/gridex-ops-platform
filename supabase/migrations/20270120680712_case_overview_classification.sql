-- Läs med samma anropares radregler och samma uppdelning mellan öppet
-- och arkiv. Räkna ut fliken en gång per källtyp och status. Tidigare
-- upprepades tab_v1 i urvalet, rangordningen och resultatet.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  target regprocedure := 'public.gridex_case_overview_v1(uuid,uuid,text[],jsonb,jsonb,integer,integer)'::regprocedure;
  src text;
  definition text;
  candidate text;
  look_for text;
  kinds constant text := 'gridex_case_overview.type_v1(t.task_type) AS type';
  tasks constant text := 'FROM public.customer_operation_tasks t
    WHERE ''customer_operation_tasks'' = ANY(p_sources)';
  united constant text := '), united AS (';
  origin constant text := 'gridex_case_overview.tab_v1(o.source, o.status) AS tab
    FROM (SELECT * FROM own UNION ALL SELECT * FROM stuck) o';
  ordering constant text := 'CASE WHEN v_tab = ''arkiv'' THEN 0 ELSE f.rank END DESC, f.moment DESC NULLS LAST, f.source, f.row_key';
  page_order constant text := 'SELECT f.*, row_number() OVER (ORDER BY ' || ordering || ') AS position
    FROM filtered f WHERE f.tab = v_tab
    ORDER BY position';
BEGIN
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT src,definition FROM pg_proc WHERE oid=target AND NOT prosecdef;
  FOREACH look_for IN ARRAY ARRAY[kinds,tasks,united,origin,page_order,'ORDER BY p.position'] LOOP
    IF array_length(string_to_array(src,look_for),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Oväntad förlaga för %',target;
    END IF;
  END LOOP;
  -- Tillåt PostgreSQL att återanvända klassningen av återkommande
  -- uppgiftstyper inom samma fråga (Memoize).
  candidate := replace(src,kinds,'kind.value AS type');
  candidate := replace(candidate,tasks,$new$FROM public.customer_operation_tasks t
    CROSS JOIN LATERAL (SELECT gridex_case_overview.type_v1(t.task_type) AS value OFFSET 0) kind
    WHERE 'customer_operation_tasks' = ANY(p_sources)$new$);
  candidate := replace(candidate,united,$new$), native_rows AS MATERIALIZED (
    SELECT * FROM own UNION ALL SELECT * FROM stuck
  ), tabs AS MATERIALIZED (
    SELECT d.source, d.status, gridex_case_overview.tab_v1(d.source,d.status) AS tab
    FROM (SELECT DISTINCT source,status FROM native_rows) d
  ), united AS ($new$);
  candidate := replace(candidate,origin,$new$k.tab
    FROM native_rows o JOIN tabs k ON k.source=o.source AND k.status IS NOT DISTINCT FROM o.status$new$);
  -- Begränsa innan resultatet packas. Samma ordning behövs även i JSON.
  candidate := replace(candidate,page_order,'SELECT f.* FROM filtered f WHERE f.tab = v_tab ORDER BY '||ordering);
  candidate := replace(candidate,'ORDER BY p.position','ORDER BY '||replace(ordering,'f.','p.'));
  EXECUTE replace(definition,src,candidate);
END
$patch$;
COMMIT;
