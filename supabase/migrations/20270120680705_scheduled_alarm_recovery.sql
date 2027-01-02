-- En lyckad körning kan komma före nästa larmkontroll. Behåll då bara
-- hänvisningen till avbrottet, med samma nyckel som när det pågick.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE gridex_scheduled_watch.recoveries (
 event_key text PRIMARY KEY,
 job text NOT NULL,
 due_at timestamptz NOT NULL,
 failed boolean NOT NULL
);
CREATE INDEX ON gridex_scheduled_watch.recoveries(job);
ALTER TABLE gridex_scheduled_watch.recoveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_scheduled_watch.recoveries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_scheduled_watch.recoveries FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_scheduled_watch.remember_recovery_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 due timestamptz := coalesce(OLD.failed_since,
   gridex_scheduled_watch.next_due_v1(OLD.job,coalesce(OLD.started_at,OLD.enabled_at)));
BEGIN
 IF OLD.failed_since IS NOT NULL OR statement_timestamp()>=due+interval '5 minutes' THEN
  INSERT INTO gridex_scheduled_watch.recoveries(event_key,job,due_at,failed)
  VALUES ('schedule:'||extract(epoch from coalesce(OLD.last_success_at,OLD.enabled_at))::text||':'||OLD.job,
          OLD.job,due,OLD.failed_since IS NOT NULL)
  ON CONFLICT(event_key) DO NOTHING;
 END IF;
 -- Behåll underlaget även vid mottagarbyte eller omförsök. Först när
 -- utkorgen har fått leveranskvittot behövs inte längre hänvisningen.
 DELETE FROM gridex_scheduled_watch.recoveries r
 USING public.ops_alarm_mails m,public.tenant_email_outbox o
 WHERE r.job=OLD.job AND m.event_key=r.event_key AND o.id=m.outbox_id
  AND o.email_type='ops.alarm' AND o.status='sent' AND o.sent_at IS NOT NULL;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_scheduled_watch.remember_recovery_v1() FROM PUBLIC, anon, authenticated, service_role;
-- Äldre eller upprepade kvitton gör ingen UPDATE i mottagningsfunktionen.
CREATE TRIGGER scheduled_recovery AFTER UPDATE OF started_at ON gridex_scheduled_watch.jobs
 FOR EACH ROW WHEN (NEW.started_at IS NOT NULL AND NEW.failed_since IS NULL)
 EXECUTE FUNCTION gridex_scheduled_watch.remember_recovery_v1();

DO $queue$
DECLARE
 target constant regprocedure := 'public.gridex_ops_alarm_mail_queue_v1()'::regprocedure;
 body text;
 ddl text;
 extra constant text := $events$
 UNION ALL
 SELECT r.event_key,CASE WHEN r.failed THEN 'scheduled_failure_recovered' ELSE 'scheduled_missed_recovered' END,
   NULL::uuid,NULL::text,'production',r.due_at,r.due_at,'/admin/system-health',s.sending_company_id,s.recipient_email,true
 FROM gridex_scheduled_watch.recoveries r LEFT JOIN public.ops_alarm_mail_settings s ON s.id
 WHERE NOT EXISTS(SELECT FROM public.ops_alarm_mails m WHERE m.event_key=r.event_key)
$events$;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,ddl FROM pg_proc WHERE oid=target AND prorettype='record'::regtype;
 IF position('gridex_scheduled_watch.jobs' in body)=0 OR position('gridex_scheduled_watch.recoveries' in body)>0
    OR position(body in ddl)=0 THEN RAISE EXCEPTION 'scheduled_recovery_source_changed'; END IF;
 EXECUTE replace(ddl,body,body||extra);
END $queue$;
COMMIT;
