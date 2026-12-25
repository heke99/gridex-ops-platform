-- r4456: 16.4b, R-ALLM-X-063. Bara larmmejl.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Kvittona följer samma utkorgspost vid omförsök. Ett nytt mejl med en ny
-- idempotensnyckel får aldrig bildas när ett försök kan ha nått leverantören.
ALTER TABLE public.ops_alarm_mails ADD COLUMN provider_attempt_started_at timestamptz;

-- En makulerad, aldrig sänd samling startar ingen samlingstid. Det kan
-- finnas händelser kvar till den ursprungliga mottagaren i nästa svep.
DO $guard$
DECLARE
  f regprocedure := 'public.gridex_queue_ops_alarm_mail_v1(uuid,text,text[],text,text,text,text)'::regprocedure;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=f)
      IS DISTINCT FROM '11fe36dd1c3b656b66f1ab23e7f9334750e3f1beae8e17cfc1d92a55e69e4f9c' THEN
    RAISE EXCEPTION 'ops_alarm_queue_unexpected_predecessor';
  END IF;
  EXECUTE replace(pg_get_functiondef(f),
    $old$AND o.to_email = p_recipient AND o.created_at > now() - public.gridex_ops_alarm_gather_window_v1()$old$,
    $new$AND o.to_email = p_recipient AND o.created_at > now() - public.gridex_ops_alarm_gather_window_v1()
      AND NOT (o.status = 'cancelled' AND o.failure_reason IS NOT DISTINCT FROM 'ops_alarm_recipient_changed')$new$);
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=f)
      IS DISTINCT FROM '47fc1f4a4638216f4fc56a83563ffe6a9ff08bcd14375625437278a7d8cbcd64' THEN
    RAISE EXCEPTION 'ops_alarm_queue_unexpected_result';
  END IF;
END $guard$;

-- Kontrollera i samma transaktion som hämtningen. Kontrollera också efter
-- arbetets övriga behörighetskontroller, omedelbart före leverantörsanropet.
-- Den andra prövningen kräver samma lås och kan utföras bara en gång.
CREATE FUNCTION public.gridex_claim_ops_alarm_mail_v1(
  p_company_id uuid, p_outbox_id uuid, p_expected_status text, p_lock_token uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  mail public.tenant_email_outbox;
  events public.ops_alarm_mails[];
  transport boolean := p_expected_status='processing';
  attempted boolean;
  matches boolean;
BEGIN
  IF p_lock_token IS NULL OR p_expected_status NOT IN ('queued','failed','blocked_tenant_state','processing') THEN
    RETURN NULL;
  END IF;
  -- Samma lås och ordning som vid köbildning. Andra transaktioner kan inte
  -- se att händelserna tillfälligt återgår till den vanliga mottagarprövningen.
  PERFORM pg_advisory_xact_lock(hashtextextended('ops_alarm_mail',0));
  SELECT o.* INTO mail FROM public.tenant_email_outbox o
    WHERE o.company_id=p_company_id AND o.id=p_outbox_id AND o.email_type='ops.alarm'
      AND o.status=p_expected_status AND o.provider_message_id IS NULL
      AND o.sent_at IS NULL AND o.delivery_uncertain_at IS NULL
      AND (CASE WHEN transport THEN o.lock_token=p_lock_token AND o.locked_by='ops-alarm-claim'
                ELSE o.lock_token IS NULL AND o.locked_at IS NULL END)
    FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- En händelse utan eget bolag (t.ex. plattformens certifikat) får bara
  -- följa med om kön väljer samma avsändarbolag och samma mottagare nu.
  WITH released AS (
    DELETE FROM public.ops_alarm_mails m
      WHERE m.outbox_id=mail.id AND (m.company_id=mail.company_id OR m.company_id IS NULL)
      RETURNING m.*
  )
  SELECT array_agg(r::public.ops_alarm_mails),bool_or(r.provider_attempt_started_at IS NOT NULL)
    INTO events,attempted FROM released r;
  IF events IS NULL OR EXISTS (SELECT FROM public.ops_alarm_mails WHERE outbox_id=mail.id) THEN
    RAISE EXCEPTION 'ops_alarm_mail_event_scope' USING ERRCODE='23514';
  END IF;
  attempted := attempted OR coalesce(mail.attempts,0)>0 OR mail.failed_at IS NOT NULL;
  SELECT count(*)=cardinality(events) AND count(DISTINCT e.event_key)=cardinality(events)
    INTO matches FROM unnest(events) e
    JOIN public.gridex_ops_alarm_mail_queue_v1() q ON q.event_key=e.event_key
      AND q.company_id IS NOT DISTINCT FROM e.company_id
      AND q.outbox_company_id=mail.company_id AND q.recipient_email=mail.to_email;

  IF NOT matches AND NOT attempted THEN
    UPDATE public.tenant_email_outbox SET status='cancelled',failure_reason='ops_alarm_recipient_changed',
      locked_at=NULL,locked_by=NULL,lock_token=NULL,next_attempt_at=NULL,updated_at=clock_timestamp()
      WHERE company_id=mail.company_id AND id=mail.id;
    RETURN NULL;
  END IF;

  INSERT INTO public.ops_alarm_mails(event_key,kind,company_id,outbox_id,created_at,provider_attempt_started_at)
    SELECT e.event_key,e.kind,e.company_id,e.outbox_id,e.created_at,
      CASE WHEN matches AND transport THEN coalesce(e.provider_attempt_started_at,clock_timestamp())
        ELSE e.provider_attempt_started_at END FROM unnest(events) e;
  IF NOT matches THEN RETURN NULL; END IF;
  UPDATE public.tenant_email_outbox SET status='processing',
    locked_at=CASE WHEN transport THEN mail.locked_at ELSE clock_timestamp() END,
    locked_by=CASE WHEN transport THEN 'tenant-email-outbox' ELSE 'ops-alarm-claim' END,
    lock_token=p_lock_token,updated_at=clock_timestamp()
    WHERE company_id=mail.company_id AND id=mail.id RETURNING * INTO mail;
  RETURN to_jsonb(mail);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_claim_ops_alarm_mail_v1(uuid,uuid,text,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_claim_ops_alarm_mail_v1(uuid,uuid,text,uuid) TO service_role;
COMMIT;
