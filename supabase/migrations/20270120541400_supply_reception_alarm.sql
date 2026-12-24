-- r4456: NY.19, NY.35, NY.60, SV.08
-- Same alarm key as the other notice tasks. Follow the actual message for
-- the environment and link. No new clock or mail recipient is introduced.
DO $alarm$
DECLARE
 definition text:=pg_get_functiondef('public.gridex_ops_alarm_mail_queue_sources_v1()'::regprocedure);
 anchor text:='WITH alarm(event_key, kind, company_id, environment, occurred_at, due_at, link_path, responsible, critical) AS (';
BEGIN
 IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'supply_reception_alarm_source_changed'; END IF;
 EXECUTE replace(definition,anchor,anchor||$addition$
    SELECT 'task:' || t.id, t.task_type, t.company_id, m.environment, t.created_at, t.due_at,
      '/admin/messages/' || m.id, t.assigned_to, t.priority='critical'
    FROM public.customer_operation_tasks t
    JOIN public.ediel_messages m ON m.company_id=t.company_id AND m.id=CASE
      WHEN t.metadata->>'lastResortMessageId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN (t.metadata->>'lastResortMessageId')::uuid END
      AND m.direction='inbound' AND m.message_family='PRODAT' AND m.message_code='Z04'
    WHERE t.task_type='ediel_supply_reception' AND t.status IN ('open','in_progress','blocked','action_required')
      AND t.metadata->>'createdBy'='ediel_supply_reception' AND t.metadata->>'lastResortTaskKey'='notice:'||m.id
    UNION ALL
$addition$);
END
$alarm$;
