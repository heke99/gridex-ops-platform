-- Efter 680601 ska bara den verkliga svarsuppgiften bestämma frist och länk.
-- Mottagningsuppgiften kan ändå ingå i samma larm. Ändra bara täckningen.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  target constant regprocedure := 'gridex_answer_alarms.covered_v1()'::regprocedure;
  prior constant text := '0d028dffd9e5e2967fc788f070f3a9c17f9a7de78ba7bddb14e961183abb0a95';
  wanted constant text := '8c2a189d86b5b0c8f6ed9576d1c0505cbb69f8550870fdf1e741b76e369bc72f';
  attrs jsonb;
  definition text;
  original text;
  digest text;
  answer_source text;
  replacement constant text := $body$
 with active as materialized (
  select o.* from gridex_answer_alarms.open_v1() o
  where @current@
 ), notices as materialized (
  select t.id,t.company_id,m.id message_id
  from public.customer_operation_tasks t
  join public.ediel_messages m on m.company_id=t.company_id
   and m.id=case when t.metadata->>'lastResortMessageId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                 then (t.metadata->>'lastResortMessageId')::uuid end
  where t.task_type in ('ediel_supply_reception','last_resort_notice')
   and t.status in ('open','in_progress','blocked','action_required')
   and m.environment='production' and m.direction='inbound' and m.message_family='PRODAT' and m.message_code='Z04'
   and t.due_at<=@deadline@
 ), delivered as materialized (
  -- När svarsuppgiften stängts räknas bara en faktisk leverans i samma bolag.
  select n.id,n.company_id,b.to_email
  from notices n
  join public.ops_alarm_mails x on x.company_id=n.company_id and x.event_key like 'answer:%' and split_part(x.event_key,':',2)=n.message_id::text
  join public.tenant_email_outbox b on b.company_id=x.company_id and b.id=x.outbox_id
  where b.email_type='ops.alarm' and b.status='sent' and b.sent_at is not null
   and not exists (select from active a where a.company_id=n.company_id and a.message_id=n.message_id)
 ), recipients as materialized (
  -- Läs de ordinarie mottagarna en gång, bara om en äldre leverans behöver jämföras.
  select q.company_id,q.event_key,q.recipient_email
  from public.gridex_ops_alarm_mail_queue_sources_v1() q
  where exists (select from delivered) and q.kind in ('ediel_supply_reception','last_resort_notice')
 ), covered as (
  select task_id from active where task_id is not null
  union
  select n.id from notices n join active a on a.company_id=n.company_id and a.message_id=n.message_id
  union
  -- En annan mottagare får fortfarande sitt registreringslarm.
  select d.id from delivered d
  join recipients q on q.company_id=d.company_id
   and q.event_key='task:'||d.id and lower(btrim(q.recipient_email))=lower(btrim(d.to_email))
 )
 select coalesce(array_agg('task:'||task_id),'{}') from covered
$body$;
BEGIN
  SELECT prosrc INTO STRICT answer_source FROM pg_catalog.pg_proc
    WHERE oid='gridex_answer_alarms.open_v1()'::regprocedure;
  IF encode(sha256(convert_to(answer_source,'UTF8')),'hex') IS DISTINCT FROM
     'b7ed14e0c4463554456f551e7acd46fe9eaff69f5838aafc51b3df7a803642a9' THEN
    RAISE EXCEPTION 'supply_alarm_coverage_answer_source_changed';
  END IF;
  SELECT to_jsonb(p)-'prosrc', pg_get_functiondef(p.oid), p.prosrc, encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    INTO STRICT attrs, definition, original, digest FROM pg_catalog.pg_proc p WHERE p.oid=target;
  IF digest = prior THEN
    -- Återanvänd samma tidsvillkor som i de två kontrollerade funktionerna.
    EXECUTE replace(definition,original,
      replace(replace(replacement,'@current@',btrim(split_part(original,' where ',2),E'\n ')),
              '@deadline@',split_part(split_part(answer_source,'and t.due_at<=',2),E'\n',1)));
  ELSIF digest IS DISTINCT FROM wanted THEN
    RAISE EXCEPTION 'supply_alarm_coverage_predecessor_changed';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=wanted AND to_jsonb(p)-'prosrc'=attrs) THEN
    RAISE EXCEPTION 'supply_alarm_coverage_definition_changed';
  END IF;
END
$migration$;
COMMIT;
