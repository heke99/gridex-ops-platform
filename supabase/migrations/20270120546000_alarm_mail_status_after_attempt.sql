-- r4456: R-ALLM-X-063, 16.4c
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $guard$
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
      WHERE oid='public.gridex_ops_alarm_mail_status_v1()'::regprocedure)
      IS DISTINCT FROM 'aad4bc61fbf0cf40a71602e05b72d843f74dc2fd573bee205f043e4fbf570073' THEN
    RAISE EXCEPTION 'ops_alarm_mail_status_unexpected_predecessor';
  END IF;
END $guard$;

-- Ett misslyckat försök kan ligga kvar i kön även efter ett mottagarbyte.
-- Räkna mejlet en gång oavsett hur många larm det omfattar. Ett nytt
-- köat mejl utan tidigare försök ingår inte. Läsningen omprövar inget.
CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_status_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'recipientEmail', (SELECT s.recipient_email FROM public.ops_alarm_mail_settings s),
    'sendingCompanyId', (SELECT s.sending_company_id FROM public.ops_alarm_mail_settings s),
    'withoutRecipient', (SELECT count(*) FROM public.gridex_ops_alarm_mail_queue_v1() q WHERE q.recipient_email IS NULL OR q.outbox_company_id IS NULL),
    'notDelivered', count(*),
    'queuedAfterAttempt', count(*) FILTER (WHERE o.status='queued'))
  FROM public.tenant_email_outbox o
  WHERE o.email_type='ops.alarm' AND o.created_at > now() - interval '7 days'
    AND (o.status IN ('failed','blocked_tenant_state','delivery_uncertain')
      OR (o.status='queued' AND (o.attempts > 0 OR o.failed_at IS NOT NULL)))
$$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_mail_status_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ops_alarm_mail_status_v1() TO service_role;
COMMIT;
