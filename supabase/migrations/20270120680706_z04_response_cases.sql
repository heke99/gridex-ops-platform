-- Samma läsmodell på kundkortet och på Ärenden. Ett skickat Z03 med
-- passerad svarsfrist ska följas upp hos nätägaren, inte skickas om.
-- Svarsfristen blir historik först när samma byte har ett bekräftat svar.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $patch$
DECLARE
  target regprocedure := 'public.gridex_case_overview_v1(uuid,uuid,text[],jsonb,jsonb,integer,integer)'::regprocedure;
  src text;
  definition text;
  candidate text;
  overdue constant text := $src$CASE WHEN t.task_type = 'ediel_ack_overdue' AND EXISTS$src$;
  archive constant text := $src$OR t.task_type = 'ediel_ack_overdue'$src$;
  stuck constant text := $src$WHERE 'outbound_requests' = ANY(p_sources) AND v_part IS DISTINCT FROM 'arkiv'$src$;
BEGIN
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT src,definition FROM pg_proc WHERE oid=target;
  FOREACH candidate IN ARRAY ARRAY[overdue,archive,stuck] LOOP
    IF array_length(string_to_array(src,candidate),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Oväntad förlaga för %',target;
    END IF;
  END LOOP;
  candidate := replace(src,overdue,$new$CASE WHEN t.task_type = 'ediel_z04_overdue'
          AND t.status <> ALL(v_final) AND t.metadata->>'createdBy' = 'ediel_z04l_registry_monitor'
          AND EXISTS (
            SELECT FROM public.outbound_requests r
            JOIN public.supplier_switch_requests s ON s.company_id = r.company_id AND s.id = r.source_id AND s.customer_id = r.customer_id
            WHERE r.company_id = t.company_id AND r.customer_id = t.customer_id AND r.id::text = t.metadata->>'sourceId'
              AND r.source_type = 'supplier_switch_request' AND r.message_code = 'Z03'
              AND s.status IN ('accepted','completed') AND s.inbound_z04_message_id IS NOT NULL
          ) THEN 'answered'
        WHEN t.task_type = 'ediel_ack_overdue' AND EXISTS$new$);
  candidate := replace(candidate,archive,$new$OR t.task_type IN ('ediel_ack_overdue','ediel_z04_overdue')$new$);
  candidate := replace(candidate,stuck,stuck||$new$
      AND NOT (r.status = 'waiting_attention' AND r.sent_at IS NOT NULL AND r.message_code IS NOT DISTINCT FROM 'Z03' AND EXISTS (
        SELECT FROM public.customer_operation_tasks t
        WHERE t.company_id = r.company_id AND t.customer_id = r.customer_id AND t.task_type = 'ediel_z04_overdue'
          AND t.title = r.failure_reason AND t.metadata->>'createdBy' = 'ediel_z04l_registry_monitor' AND t.metadata->>'sourceId' = r.id::text
      ))$new$);
  EXECUTE replace(definition,src,candidate);
END
$patch$;
COMMIT;
