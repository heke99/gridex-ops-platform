-- Ett avbrott pågår tills en senare körning lyckas. Nya fel och en
-- övergång från uteblivet kvitto till fel ändrar inte mejlets nyckel.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE gridex_scheduled_watch.jobs ADD COLUMN last_success_at timestamptz;
UPDATE gridex_scheduled_watch.jobs SET last_success_at=started_at WHERE failed_since IS NULL;

DO $receipt$
DECLARE
 body text := pg_get_functiondef('public.gridex_record_scheduled_outcome_v1(text,timestamptz,boolean)'::regprocedure);
 anchor constant text := 'SET started_at=p_started_at,';
BEGIN
 IF array_length(string_to_array(body,anchor),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'scheduled_receipt_source_changed'; END IF;
 EXECUTE replace(body,anchor,anchor||'
      last_success_at=CASE WHEN p_ok THEN p_started_at ELSE last_success_at END,');
END $receipt$;

-- Schemat i vercel.json är i UTC. För varje jämnt återkommande tid
-- anges period och första start i minuter från måndag kl. 00.00 UTC.
CREATE FUNCTION gridex_scheduled_watch.next_due_v1(path text, after_time timestamptz)
RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
DECLARE
 t timestamp := after_time AT TIME ZONE 'UTC';
 stride interval;
 offset_minutes integer;
BEGIN
 IF path='/api/cron/analytics/monthly' THEN
  RETURN (date_trunc('month',t-interval '4 hours 50 min')+interval '1 month 4 hours 50 min') AT TIME ZONE 'UTC';
 ELSIF path='/api/cron/metering/deadline' THEN
  RETURN (date_trunc('day',t)+CASE WHEN t::time<time '07:00' THEN interval '7 h'
   WHEN t::time<time '08:00' THEN interval '8 h' ELSE interval '31 h' END) AT TIME ZONE 'UTC';
 END IF;
 SELECT make_interval(mins=>period),first_minute INTO STRICT stride,offset_minutes FROM (VALUES
  ('/api/internal/inbound-mail/cron?environment=production',2,0),
  ('/api/internal/inbound-mail/cron?environment=test',5,3),
  ('/api/cron/ediel/drift-alarms?environment=production',10,6),
  ('/api/ediel/outbox/process',2,1),
  ('/api/internal/email/outbox/process',5,2),
  ('/api/internal/manual-email/outbox/process',1,0),
  ('/api/internal/manual-inbound/cron?environment=production',1,0),
  ('/api/cron/pricing/spot-prices',60,15),
  ('/api/cron/pricing/spot-settlement',1440,215),
  ('/api/cron/ediel/actor-readiness?mode=full',1440,145),
  ('/api/cron/ediel/actor-readiness?mode=gates',60,17),
  ('/api/cron/ediel/ack-deadlines',1,0),
  ('/api/cron/ediel/alarm-mail',1,0),
  ('/api/cron/ediel/crl-refresh',1,0),
  ('/api/cron/ediel/crl-source-proposals',1440,277),
  ('/api/cron/ediel/recipient-checks',5,4),
  ('/api/cron/ediel/recipient-certificate-refresh',1440,229),
  ('/api/internal/webhooks/dispatch',5,0),
  ('/api/internal/customer-operations/cron',5,1),
  ('/api/internal/system/health',1440,155),
  ('/api/internal/platform/grid-areas/import/cron',10,2),
  ('/api/cron/billing/monthly',360,20),
  ('/api/cron/billing/invoice-export-retry',15,8),
  ('/api/cron/billing/invoice-file-reconciliation',10,4),
  ('/api/cron/billing/invoice-dispatch-period',10,7),
  ('/api/cron/analytics/daily',1440,225),
  ('/api/cron/forecast/run',10080,245),
  ('/api/cron/data-quality/scan',1440,205),
  ('/api/cron/reconciliation/daily',1440,310),
  ('/api/cron/reconciliation/end-to-end',1440,330),
  ('/api/cron/gdpr/customer-data-purge',1440,100),
  ('/api/cron/gdpr/ai-retention',1440,105),
  ('/api/cron/gdpr/portal-retention',1440,110),
  ('/api/cron/maintenance/test-customer-wipe-storage',1440,200),
  ('/api/internal/tenant-provisioning/cron',10,7)
 ) config(job,period,first_minute) WHERE job=path;
 RETURN (date_bin(stride,t,timestamp '2000-01-03'+make_interval(mins=>offset_minutes))+stride) AT TIME ZONE 'UTC';
END $$;
REVOKE ALL ON FUNCTION gridex_scheduled_watch.next_due_v1(text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Samma mottagare, avsändarbolag, händelselås, kvitto och kontroll före
-- transport som för plattformens övriga driftlarm. Inget kundinnehåll.
DO $queue$
DECLARE
 target constant regprocedure := 'public.gridex_ops_alarm_mail_queue_v1()'::regprocedure;
 body text;
 ddl text;
 extra constant text := $events$
 UNION ALL
 SELECT j.event_key,CASE WHEN j.failed_since IS NULL THEN 'scheduled_missed' ELSE 'scheduled_failure' END,
   NULL::uuid,NULL::text,'production',j.due,j.due,'/admin/system-health',s.sending_company_id,s.recipient_email,true
 FROM (
  SELECT 'schedule:'||extract(epoch from coalesce(last_success_at,enabled_at))::text||':'||job AS event_key,
   failed_since,coalesce(failed_since,gridex_scheduled_watch.next_due_v1(job,coalesce(started_at,enabled_at))) AS due
  FROM gridex_scheduled_watch.jobs
 ) j LEFT JOIN public.ops_alarm_mail_settings s ON s.id
 WHERE (j.failed_since IS NOT NULL OR statement_timestamp()>=j.due+interval '5 minutes')
   AND NOT EXISTS(SELECT FROM public.ops_alarm_mails m WHERE m.event_key=j.event_key)
$events$;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,ddl FROM pg_proc WHERE oid=target AND prorettype='record'::regtype;
 IF position('gridex_answer_alarms.alarms_v1()' in body)=0 OR position('gridex_scheduled_watch' in body)>0
    OR position(body in ddl)=0 THEN RAISE EXCEPTION 'scheduled_alarm_source_changed'; END IF;
 EXECUTE replace(ddl,body,body||extra);
END $queue$;
COMMIT;
