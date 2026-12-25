-- r4456: NY.53, NY.58, NY.68
-- A worker can observe a pause after claiming a row, or during claim itself.
-- Count, lock and release exactly the same set. Keep the existing digest
-- confirmation, company scope and lock order. Never infer a provider outcome.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- A missing decision is never evidence of a pause. A worker may have
-- observed the pause during claim or immediately before transport.
-- Previously held messages retain the existing selection outside production.
CREATE FUNCTION gridex_ediel_readiness.resume_disposition_v1(o public.ediel_outbox)
RETURNS text LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE
  m public.ediel_messages%ROWTYPE;
  decision jsonb;
  deadline jsonb;
  old_hold boolean := o.status='blocked' AND o.last_error='active_ediel_send_lock';
BEGIN
  IF o.company_id IS NULL OR o.sent_at IS NOT NULL THEN RETURN NULL; END IF;
  IF o.environment <> 'production' THEN RETURN CASE WHEN old_hold THEN 'queue' END; END IF;
  IF old_hold IS NOT TRUE AND NOT (
    o.status='blocked_tenant_state' AND o.blocked_reason IS NOT DISTINCT FROM 'ediel_production_not_live'
    AND o.company_status_snapshot IS NOT DISTINCT FROM 'active'
    AND (o.operation_decision_snapshot @> '{"allowed":false,"company_status":"active","production_status":"paused","reason_code":"ediel_production_not_live"}') IS TRUE
  ) THEN RETURN NULL; END IF;
  IF o.locked_by IS NOT NULL OR o.locked_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT x.* INTO m FROM public.ediel_messages x
   WHERE x.company_id=o.company_id AND x.environment=o.environment AND x.id=o.ediel_message_id
     AND x.direction='outbound' AND x.status IN ('draft','prepared','queued')
     AND x.message_sent_at IS NULL AND x.acknowledged_at IS NULL
     AND (x.immutable_payload_hash=o.immutable_payload_hash OR (old_hold AND o.immutable_payload_hash IS NULL));
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF EXISTS (SELECT FROM public.ediel_manual_review_items r
    WHERE r.company_id=m.company_id AND r.ediel_message_id=m.id
      AND r.issue_type='ediel_pause_late_result' AND r.status IN ('open','in_review'))
  THEN RETURN NULL; END IF;

  -- Both journals matter. A confirmed refusal is not an unknown outcome.
  IF gridex_ediel_transport.uncertain_delivery_at_v1(m.company_id,m.id) IS NOT NULL
    OR EXISTS (SELECT FROM gridex_ediel_transport.reservations r WHERE r.message_id=m.id AND r.state IN ('prepared','entered'))
    OR EXISTS (SELECT FROM gridex_outbound_dispatch.reservations r WHERE r.message_id=m.id AND r.state<>'released')
  THEN RETURN NULL; END IF;

  -- T01–T04, T18, T20. Reuse the registered business calendar, never
  -- shift the customer's date or reuse a projected sender-side reply clock.
  IF m.message_family='PRODAT' AND m.message_code IN ('Z03','Z09') THEN
    decision := public.ediel_new_business_message_decision_v1(m.company_id,m.id);
    deadline := gridex_ediel_readiness.held_message_deadline_v1(m.company_id,m.id,
      decision->>'messageCode',decision->>'variant',decision->>'outcome'='handlägg');
    IF (deadline->>'day')::date < (now() AT TIME ZONE 'Europe/Stockholm')::date
      OR (old_hold IS NOT TRUE AND deadline->>'day' IS NULL
        AND (deadline->'rules') ?| ARRAY['T01','T02','T03','T04','T18','T20'])
    THEN RETURN 'review'; END IF;
  END IF;
  RETURN 'queue';
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.resume_disposition_v1(public.ediel_outbox) FROM PUBLIC, anon, authenticated;

-- A decision may have been taken before the confirmation but recorded
-- afterwards. Either activation sees this row or the operator gets a case.
-- Only transitioning claims take the shared lock. Activation itself locks
-- only already held rows, never these in-flight claims.
CREATE FUNCTION gridex_ediel_readiness.record_late_pause_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  production_state text;
BEGIN
  PERFORM FROM public.companies c WHERE c.id=NEW.company_id FOR KEY SHARE;
  SELECT s.state INTO production_state FROM public.ediel_production_state s
    WHERE s.company_id=NEW.company_id FOR SHARE;
  IF production_state='live' THEN
    INSERT INTO public.ediel_manual_review_items AS i(company_id,ediel_message_id,issue_type,title,description,payload)
    SELECT m.company_id,m.id,'ediel_pause_late_result',
      'Pausbeslutet registrerades efter återstarten',
      'Meddelandet ingick inte i bekräftelsen. Kontrollera sändningshistoriken innan du går vidare.',
      jsonb_build_object('outboxId',NEW.id,'environment',NEW.environment)
    FROM public.ediel_messages m
    WHERE m.id=NEW.ediel_message_id AND m.company_id=NEW.company_id
      AND m.environment=NEW.environment AND m.direction='outbound'
    ON CONFLICT (ediel_message_id,issue_type) DO UPDATE
    SET status='open',updated_at=now(),title=excluded.title,description=excluded.description,
        payload=i.payload || excluded.payload
    WHERE i.company_id=excluded.company_id AND i.status IN ('resolved','ignored');
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.record_late_pause_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ediel_record_late_pause AFTER UPDATE OF status ON public.ediel_outbox
FOR EACH ROW WHEN (OLD.status IN ('sending','queued','prepared','failed')
  AND NEW.environment='production' AND NEW.status='blocked_tenant_state'
  AND NEW.blocked_reason='ediel_production_not_live'
  AND NEW.operation_decision_snapshot->>'production_status'='paused')
EXECUTE FUNCTION gridex_ediel_readiness.record_late_pause_v1();

DO $pause$
DECLARE
  item record;
  original text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.ediel_production_activation_options_v1(uuid,uuid,text)'::regprocedure,
      '96101cce8d22a582d57eccf835d06ca4f1eac3f617f6c7cb23634b253213e0b1',
      'ac0ed199192ede13504da501f8d16a62d1d26059ef440bfd08cec7e8346ac8c9',
      $old$o.status='blocked' AND o.last_error='active_ediel_send_lock'$old$,
      $new$o.status IN ('blocked','blocked_tenant_state') AND gridex_ediel_readiness.resume_disposition_v1(o)='queue'$new$),
    ('public.ediel_activate_company_production_v1(text,uuid,uuid,bigint,uuid,uuid,uuid,text,text)'::regprocedure,
      '505c1fbb0c0858420dbcd884b633f90d5be45fdba7138004f97374d7016b3148',
      '886bae564ced02ea7cf5ba36480bbba7a3aeac47d8c3f22b01b8da507c8c0669',
      $old$o.status='blocked' AND o.last_error='active_ediel_send_lock' ORDER BY o.id FOR UPDATE;$old$,
      $new$o.environment='production' AND o.status IN ('blocked','blocked_tenant_state') AND gridex_ediel_readiness.resume_disposition_v1(o) IS NOT NULL ORDER BY o.id FOR UPDATE;
  -- An elapsed or indeterminate market deadline needs a person, not a new date on an
  -- immutable original. Record the case in the same activation transaction.
  WITH review AS (
    UPDATE public.ediel_outbox o SET status='blocked',last_error='ediel_resume_deadline',
      blocked_reason='ediel_resume_deadline',blocked_at=now(),updated_at=now()
    WHERE o.company_id=p_company_id AND o.environment='production'
      AND o.status IN ('blocked','blocked_tenant_state')
      AND gridex_ediel_readiness.resume_disposition_v1(o)='review'
    RETURNING o.company_id,o.ediel_message_id,o.id
  )
  INSERT INTO public.ediel_manual_review_items AS i(company_id,ediel_message_id,issue_type,title,description,payload)
  SELECT e.company_id,e.ediel_message_id,'ediel_resume_deadline',
    'Kontrollera sista sändningsdag efter stoppet',
    'Meddelandet är kvar i utkorgen. Kontrollera datumet och rätta underlaget innan ärendet avslutas.',
    jsonb_build_object('outboxId',e.id,'environment','production')
  FROM review e
  ON CONFLICT (ediel_message_id,issue_type) DO UPDATE
    SET status='open',updated_at=now(),title=excluded.title,description=excluded.description,
        payload=i.payload || excluded.payload
    WHERE i.company_id=excluded.company_id AND i.status IN ('resolved','ignored');$new$),
    ('private.ediel_requeue_outbox_after_send_lock_release_trigger()'::regprocedure,
      '7ef3c07782b6b2eb9d81e97eb57294e5a075e069f768e9f6b34bacb7177978e5',
      'c820ddd2ad0a3fabcaca8bb1c419d87370bd28061e2db74149debf1a42a260c4',
      $old$o.status = 'blocked'
        and o.last_error = 'active_ediel_send_lock'$old$,
      $new$o.status IN ('blocked','blocked_tenant_state') AND gridex_ediel_readiness.resume_disposition_v1(o)='queue'$new$)
  ) v(routine, prior_sha, next_sha, clause, revision) LOOP
    SELECT prosrc INTO STRICT original FROM pg_proc WHERE oid=item.routine;
    IF encode(sha256(convert_to(original,'UTF8')),'hex') IS DISTINCT FROM item.prior_sha THEN
      RAISE EXCEPTION 'pause_unexpected_predecessor %',item.routine;
    END IF;
    EXECUTE replace(pg_get_functiondef(item.routine),item.clause,item.revision);
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=item.routine)
        IS DISTINCT FROM item.next_sha THEN
      RAISE EXCEPTION 'pause_unexpected_result %',item.routine;
    END IF;
  END LOOP;
END $pause$;
COMMIT;
