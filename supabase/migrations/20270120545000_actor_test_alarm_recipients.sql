-- r4456: 16.4, NY.68, R5.18. Bara aktörstestärendets ansvariga omprövas.
-- Larmets nyckel, frister, kvitto och andra larmtypers mottagarval är oförändrade.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Behåll en behörig handläggare. Samma prövning av bolagsmedlemskap,
-- behörighet och kundskydd som när ärendet öppnades gäller även senare.
CREATE FUNCTION gridex_ediel_readiness.current_actor_test_handler_v1(
  p_company_id uuid, p_customer_id uuid, p_assigned_to uuid
) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN p_assigned_to IS NOT NULL AND public.gridex_company_handler_eligible_v1(
      p_assigned_to,p_company_id,'communication.write',p_customer_id)
    THEN p_assigned_to
    ELSE gridex_ediel_readiness.actor_test_responsible_v1(p_company_id,p_customer_id)
  END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.current_actor_test_handler_v1(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Svepet prövar nu ansvarig i alla tre slags ärenden, med samma tids- och
-- radgräns. Bara hållna meddelanden får sin sändningsstatus omprövad här.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.refresh_held_message_case_v1(p_company_id uuid, p_task_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  t public.customer_operation_tasks;
  v_message uuid;
  m record;
  c jsonb;
  v_closed text;
  v_responsible uuid;
  v_text text;
  v_metadata jsonb;
BEGIN
  SELECT x.* INTO t FROM public.customer_operation_tasks x
    WHERE x.id=p_task_id AND x.company_id=p_company_id AND x.task_type='ediel_actor_test_watch'
      AND x.metadata->>'kind' IN ('held_message','sender_rejected','retest_deadline')
      AND x.status NOT IN ('done','completed','cancelled') FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN false; END IF;
  v_responsible := gridex_ediel_readiness.current_actor_test_handler_v1(t.company_id,t.customer_id,t.assigned_to);
  v_metadata := t.metadata || jsonb_build_object('responsible', CASE
    WHEN v_responsible IS NULL THEN 'not_registered'
    WHEN t.assigned_to IS DISTINCT FROM v_responsible THEN 'operations_contact'
    ELSE t.metadata->>'responsible' END);

  IF t.metadata->>'kind'='held_message' THEN
    v_message := (t.metadata->>'edielMessageId')::uuid;
    SELECT x.id,x.message_sent_at,x.status INTO m FROM public.ediel_messages x
      WHERE x.id=v_message AND x.company_id=t.company_id;
    v_closed := CASE WHEN m.id IS NULL THEN 'message_removed' WHEN m.message_sent_at IS NOT NULL THEN 'sent'
      WHEN m.status='cancelled' THEN 'cancelled'
      WHEN (SELECT bool_and(o.status IN ('sent','superseded')) FROM public.ediel_outbox o
        WHERE o.ediel_message_id=v_message AND o.company_id=t.company_id) THEN 'superseded' END;
    IF v_closed IS NOT NULL THEN
      UPDATE public.customer_operation_tasks SET status='done',resolved_at=now(),updated_at=now(),
        metadata=metadata||jsonb_build_object('closedBecause',v_closed)
        WHERE id=t.id AND company_id=t.company_id;
      RETURN true;
    END IF;
    c := gridex_ediel_readiness.held_message_case_v1(t.company_id,v_message,t.metadata->>'directRefusal',true);
    IF c IS NOT NULL THEN
      v_text := c->>'text';
      v_metadata := v_metadata||jsonb_build_object('released',NOT (c->>'held')::boolean,
        'reasonCode',c->'reasonCode','retestUntil',c->'retestUntil');
    END IF;
  END IF;
  IF v_text IS NULL THEN
    IF v_responsible IS NOT DISTINCT FROM t.assigned_to THEN RETURN false; END IF;
    -- Ersätt bara den genererade sista raden om bevakning.
    v_text := regexp_replace(t.description,E'\nBevakas av[^\n]*$','');
  END IF;
  v_text := gridex_ediel_readiness.actor_test_text_v1(v_text,v_responsible);
  UPDATE public.customer_operation_tasks SET description=v_text,metadata=v_metadata,assigned_to=v_responsible,updated_at=now()
    WHERE id=t.id AND company_id=t.company_id
      AND (description,metadata,assigned_to) IS DISTINCT FROM (v_text,v_metadata,v_responsible);
  RETURN false;
END
$$;

-- Kön läses även mellan två svep. Kontrollera ansvarig på nytt vid läsning,
-- och använd driftens larmadress om det saknas en behörig handläggare.
-- Utan larmadress ligger händelsen kvar i kön som tidigare.
DO $migration$
DECLARE
  patch record;
  body text;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    ('public.ediel_actor_test_watch_sweep_v1(integer)'::regprocedure,
     $old$AND x.metadata ->> 'kind' = 'held_message' AND x.status NOT IN ('done','completed','cancelled')$old$,
     $new$AND x.metadata ->> 'kind' IN ('held_message','sender_rejected','retest_deadline') AND x.status NOT IN ('done','completed','cancelled')$new$),
    ('public.gridex_actor_test_alarms_v1(timestamptz)'::regprocedure,
     $old$END, t.assigned_to, s.critical$old$,
     $new$END,
       gridex_ediel_readiness.current_actor_test_handler_v1(t.company_id,t.customer_id,
         CASE WHEN public.gridex_ops_alarm_staff_email_v1(t.assigned_to,t.company_id) IS NOT NULL THEN t.assigned_to END),
       s.critical$new$),
    ('public.gridex_ops_alarm_mail_queue_base_v1()'::regprocedure,
     $old$public.gridex_ops_alarm_staff_email_v1(public.gridex_company_operations_contact_user_v1(a.company_id, a.environment), a.company_id), s.recipient_email$old$,
     $new$s.recipient_email$new$)
  ) AS p(fn,prior,updated) LOOP
    body := pg_get_functiondef(patch.fn);
    IF cardinality(string_to_array(body,patch.prior))<>2 THEN
      RAISE EXCEPTION 'actor_test_recipient_unexpected_predecessor %',patch.fn;
    END IF;
    EXECUTE replace(body,patch.prior,patch.updated);
  END LOOP;
END $migration$;
COMMIT;
