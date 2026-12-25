-- r4456: SV.11, SV.02, KQ7, J10
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.ediel_unresolved_items ADD COLUMN resolution_notes text;

-- Server action only. The session first checks the selected company, write
-- permission and RLS on the source. Never accept an actor from form data.
CREATE FUNCTION public.gridex_resolve_ediel_review_v1(
 p_company uuid,p_item uuid,p_message uuid,p_version timestamptz,p_actor uuid,p_note text,p_cannot_reply boolean
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $resolve$
DECLARE m public.ediel_messages%rowtype; i public.ediel_manual_review_items%rowtype;
 box public.ediel_outbox%rowtype; due timestamptz; decision text:=btrim(p_note);
BEGIN
 IF decision IS NULL OR decision!~'[^[:space:]]' OR length(decision)>1000
   OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
   OR NOT EXISTS (SELECT FROM auth.users WHERE id=p_actor AND email_confirmed_at IS NOT NULL)
 THEN RETURN false; END IF;
 IF p_company IS NULL THEN
  IF p_message IS NOT NULL THEN RETURN false; END IF;
  UPDATE public.ediel_unresolved_items SET status='resolved',resolved_at=now(),updated_at=now(),
    resolved_by=p_actor,resolution_notes=decision
  WHERE id=p_item AND company_id IS NULL AND updated_at=p_version AND status IN ('open','manual_review')
    AND issue_type='ediel_unmatched_ack' AND message_family='CONTRL'
    AND extracted_identifiers->'wrongRecipientContrl'='true'::jsonb;
  RETURN FOUND;
 END IF;
 PERFORM id FROM public.companies WHERE id=p_company AND status IN ('active','onboarding') FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO m FROM public.ediel_messages WHERE company_id=p_company AND id=p_message FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM o.id FROM public.ediel_outbox o WHERE o.company_id=p_company AND o.ediel_message_id=m.id
   ORDER BY o.id FOR SHARE;
 SELECT * INTO i FROM public.ediel_manual_review_items WHERE id=p_item AND company_id=p_company
   AND ediel_message_id=m.id AND status IN ('open','in_review') AND updated_at=p_version FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF i.issue_type='response_stopped_by_company_status' THEN
  SELECT * INTO box FROM public.ediel_outbox WHERE company_id=p_company AND ediel_message_id=m.id
    AND id::text=i.payload->>'outboxId' AND environment=m.environment AND environment=i.payload->>'environment'
    AND status='blocked_tenant_state' AND sent_at IS NULL AND attempts=0 AND send_attempt_count=0
    AND current_send_attempt_id IS NULL AND locked_by IS NULL AND locked_at IS NULL
    AND blocked_reason IS DISTINCT FROM 'customer_processing_restricted' FOR SHARE;
  IF NOT FOUND OR m.direction IS DISTINCT FROM 'outbound' OR m.message_sent_at IS NOT NULL
    OR (m.message_family IN ('CONTRL','APERAK','UTILTS_ERR') OR
        (m.message_family='UTILTS' AND upper(btrim(m.message_code))='ERR')) IS NOT TRUE
  THEN RETURN false; END IF;
  decision:='Inget nytt utskick behövs. '||decision;
 ELSIF i.issue_type='ediel_prodat_311_unanswered' AND m.direction='inbound' AND m.message_family='PRODAT' THEN
  IF p_cannot_reply IS TRUE THEN
   decision:='Svar kan inte lämnas. '||decision;
  ELSE
   IF m.message_received_at IS NULL OR nullif(m.message_code,'') IS NULL OR m.message_code='Z01'
     OR gridex_ediel_rules.param('ACK-FRIST-30MIN','enhet',m.message_received_at)#>>'{}' IS DISTINCT FROM 'minuter'
   THEN RETURN false; END IF;
   due:=m.message_received_at+make_interval(mins=>(gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',m.message_received_at)#>>'{}')::int);
   IF due IS NULL OR due<=m.message_received_at OR due>clock_timestamp() THEN RETURN false; END IF;
  END IF;
 ELSIF (i.issue_type='ediel_prodat_edition_expired' AND m.direction='outbound' AND m.message_family='PRODAT') IS NOT TRUE THEN
  RETURN false;
 END IF;
 UPDATE public.ediel_manual_review_items SET status='resolved',reviewed_by=p_actor,reviewed_at=now(),
   updated_at=now(),resolution_notes=decision WHERE company_id=p_company AND id=i.id;
 RETURN FOUND;
END $resolve$;
REVOKE ALL ON FUNCTION public.gridex_resolve_ediel_review_v1(uuid,uuid,uuid,timestamptz,uuid,text,boolean)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_resolve_ediel_review_v1(uuid,uuid,uuid,timestamptz,uuid,text,boolean) TO service_role;

-- The handler cannot take a queue lock directly. Recheck the session,
-- task permission and both protected-customer filters before taking it.
CREATE FUNCTION public.gridex_resolve_expired_prodat_task_v1(
 p_company uuid,p_task uuid,p_version timestamptz,p_note text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $resolve$
DECLARE actor uuid:=auth.uid(); m uuid;
BEGIN
 IF actor IS NULL OR p_note IS NULL OR p_note!~'[^[:space:]]' OR length(p_note)>1000
   OR public.gridex_can_read_company(p_company) IS NOT TRUE OR public.gridex_can_write_company(p_company) IS NOT TRUE
   OR (public.gridex_user_is_platform_admin() OR public.gridex_actor_has_company_permission(actor,p_company,'masterdata.write')) IS NOT TRUE
 THEN RETURN false; END IF;
 SELECT original.id INTO m FROM public.customer_operation_tasks t
 JOIN public.ediel_messages original ON original.company_id=t.company_id AND original.id::text=t.metadata->>'edielMessageId'
 WHERE t.company_id=p_company AND t.id=p_task AND t.updated_at=p_version AND t.task_type='ediel_prodat_edition_expired'
  AND original.message_family='PRODAT' AND original.direction='outbound' AND original.customer_id=t.customer_id
  AND t.customer_id NOT IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))
  AND original.customer_id NOT IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))
 FOR SHARE OF original;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM o.id FROM public.ediel_outbox o WHERE o.company_id=p_company AND o.ediel_message_id=m ORDER BY o.id FOR SHARE;
 UPDATE public.customer_operation_tasks SET status='done',updated_by=actor,updated_at=now(),resolved_at=now(),
    metadata=metadata||jsonb_build_object('resolution',btrim(p_note))
 WHERE company_id=p_company AND id=p_task AND updated_at=p_version AND task_type='ediel_prodat_edition_expired'
   AND metadata->>'edielMessageId'=m::text AND status IN ('open','blocked','in_progress','action_required');
 RETURN FOUND;
END $resolve$;
REVOKE ALL ON FUNCTION public.gridex_resolve_expired_prodat_task_v1(uuid,uuid,timestamptz,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_resolve_expired_prodat_task_v1(uuid,uuid,timestamptz,text) TO authenticated;

CREATE INDEX ediel_open_expired_review_message ON public.ediel_manual_review_items(company_id,ediel_message_id)
 WHERE issue_type='ediel_prodat_edition_expired' AND status IN ('open','in_review');
CREATE INDEX ediel_open_expired_task_message ON public.customer_operation_tasks(company_id,(metadata->>'edielMessageId'))
 WHERE task_type='ediel_prodat_edition_expired' AND status IN ('open','blocked','in_progress','action_required');

-- An actual application response, a new original for the same operation,
-- an explicit replacement or cancellation. Neither a draft reply nor a
-- different request on the same customer or meter proves completion.
CREATE FUNCTION gridex_received_sources.resolve_ediel_review_event_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $event$
DECLARE prior record; outcome text; request_id uuid;
BEGIN
 IF NEW.message_family='APERAK' THEN
  IF NEW.message_sent_at IS NULL OR NEW.status NOT IN ('sent','delivered','acknowledged','provider_accepted') THEN RETURN NULL; END IF;
  -- Accept a single, consistent link to the request across the ordinary,
  -- common-header and replay paths. Do not infer identity from customer data.
  SELECT (array_agg(candidate))[1] INTO request_id FROM (
    SELECT NEW.related_message_id AS candidate
    UNION SELECT w.related_message_id FROM gridex_ediel_outbound_owner.consumptions c
      JOIN gridex_ediel_outbound_owner.witnesses w ON w.id=c.witness_id AND w.company_id=c.company_id AND w.environment=c.environment
      WHERE c.source_message_id=NEW.id AND c.company_id=NEW.company_id AND c.environment=NEW.environment
    UNION SELECT w.source_message_id FROM gridex_ediel_common_header.negative_consumptions c
      JOIN gridex_ediel_common_header.negative_witnesses w ON w.id=c.witness_id AND w.company_id=c.company_id AND w.environment=c.environment
      WHERE c.ack_message_id=NEW.id AND c.company_id=NEW.company_id AND c.environment=NEW.environment
    UNION SELECT r.source_message_id FROM gridex_ediel_ack_replay.creation_receipts r
      WHERE r.ack_message_id=NEW.id AND r.company_id=NEW.company_id AND r.environment=NEW.environment
  ) proof WHERE candidate IS NOT NULL HAVING count(*)=1;
  IF request_id IS NULL THEN RETURN NULL; END IF;
  UPDATE public.ediel_manual_review_items i SET status='resolved',updated_at=now(),reviewed_at=now(),
    resolution_notes='Svar skickat på begäran.'
  FROM public.ediel_messages m
  WHERE m.company_id=NEW.company_id AND i.company_id=m.company_id AND i.ediel_message_id=m.id
    AND m.id=request_id AND m.direction='inbound' AND m.message_family='PRODAT'
    AND m.environment=NEW.environment AND i.status IN ('open','in_review') AND i.issue_type='ediel_prodat_311_unanswered';
  RETURN NULL;
 END IF;
 IF NEW.status='cancelled' THEN outcome:='Det gamla meddelandet är annullerat.';
 ELSIF TG_OP='INSERT' AND NEW.status IN ('draft','prepared','queued','sent') THEN outcome:='Ett nytt meddelande har skapats för samma sak.';
 ELSE RETURN NULL; END IF;
 FOR prior IN
   SELECT m.id,m.customer_id FROM public.ediel_messages m
   JOIN (
     SELECT i.ediel_message_id::text AS key FROM public.ediel_manual_review_items i
     WHERE i.company_id=NEW.company_id AND i.issue_type='ediel_prodat_edition_expired' AND i.status IN ('open','in_review')
     UNION
     SELECT t.metadata->>'edielMessageId' FROM public.customer_operation_tasks t
     WHERE t.company_id=NEW.company_id AND t.task_type='ediel_prodat_edition_expired'
       AND t.status IN ('open','blocked','in_progress','action_required')
   ) pending ON m.id=CASE WHEN pending.key ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN pending.key::uuid END
   WHERE m.company_id=NEW.company_id AND m.environment=NEW.environment AND m.direction='outbound'
     AND m.message_family='PRODAT' AND m.message_code=NEW.message_code
     AND m.customer_id IS NOT DISTINCT FROM NEW.customer_id
     AND CASE WHEN NEW.status='cancelled' THEN m.id=NEW.id
       ELSE m.id<>NEW.id AND (m.id=NEW.requeue_of_message_id OR
        (m.source_operation_id=NEW.source_operation_id AND nullif(NEW.source_operation_id,'') IS NOT NULL
         AND m.transaction_reference=NEW.transaction_reference AND m.created_at<=NEW.created_at)) END
 LOOP
  UPDATE public.ediel_manual_review_items SET status='resolved',updated_at=now(),reviewed_at=now(),resolution_notes=outcome
    WHERE company_id=NEW.company_id AND ediel_message_id=prior.id AND issue_type='ediel_prodat_edition_expired'
      AND status IN ('open','in_review');
  UPDATE public.customer_operation_tasks SET status='done',updated_at=now(),resolved_at=now(),
      metadata=metadata||jsonb_build_object('resolution',outcome)
    WHERE company_id=NEW.company_id AND customer_id=prior.customer_id AND task_type='ediel_prodat_edition_expired'
      AND metadata->>'edielMessageId'=prior.id::text AND status IN ('open','blocked','in_progress','action_required');
 END LOOP;
 RETURN NULL;
END $event$;
REVOKE ALL ON FUNCTION gridex_received_sources.resolve_ediel_review_event_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ediel_resolve_review_event AFTER INSERT OR UPDATE OF status,message_sent_at ON public.ediel_messages
 FOR EACH ROW WHEN (NEW.company_id IS NOT NULL AND NEW.direction='outbound' AND
  ((NEW.message_family='APERAK' AND NEW.message_sent_at IS NOT NULL) OR NEW.message_family='PRODAT'))
 EXECUTE FUNCTION gridex_received_sources.resolve_ediel_review_event_v1();
COMMIT;
