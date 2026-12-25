-- r4456: VD-02, J10, J11. Bara uppgiften ändras.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- För en inkommande begäran ligger utkorgsraden på svaret.
-- Lås meddelandena före utkorgen och granskningsuppgiften.
CREATE FUNCTION gridex_received_sources.lock_prodat_replies_v1(m public.ediel_messages)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $lock$
DECLARE replies uuid[];
BEGIN
 IF m.direction='inbound' AND m.message_family='PRODAT' THEN
  SELECT array_agg(r.id) INTO replies FROM (
   SELECT a.id FROM public.ediel_messages a
    WHERE a.company_id=m.company_id AND a.environment=m.environment
      AND (a.related_message_id=m.id OR a.id IN (
       SELECT c.source_message_id FROM gridex_ediel_outbound_owner.consumptions c
        JOIN gridex_ediel_outbound_owner.witnesses w ON (w.company_id,w.environment,w.id)=(c.company_id,c.environment,c.witness_id)
        WHERE c.company_id=m.company_id AND c.environment=m.environment AND w.related_message_id=m.id
       UNION SELECT c.ack_message_id FROM gridex_ediel_common_header.negative_consumptions c
        JOIN gridex_ediel_common_header.negative_witnesses w ON (w.company_id,w.environment,w.id)=(c.company_id,c.environment,c.witness_id)
        WHERE c.company_id=m.company_id AND c.environment=m.environment AND w.source_message_id=m.id
       UNION SELECT r.ack_message_id FROM gridex_ediel_ack_replay.creation_receipts r
        WHERE r.company_id=m.company_id AND r.environment=m.environment AND r.source_message_id=m.id
      ))
      AND a.direction='outbound' AND a.message_family='APERAK'
    ORDER BY a.id FOR SHARE
  ) r;
  PERFORM o.id FROM public.ediel_outbox o WHERE o.company_id=m.company_id AND o.environment=m.environment
    AND o.ediel_message_id=ANY(replies) ORDER BY o.id FOR SHARE;
 END IF;
END $lock$;

-- Kontrollera den fysiska utgåvan på svensk sändningsdag, inte när begäran kom.
-- Otydlig utgåva lämnar uppgiften öppen och påverkar inte transporten.
CREATE FUNCTION gridex_received_sources.resolve_prodat_reply_v1(a public.ediel_messages,request_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $reply$
DECLARE original public.ediel_messages%rowtype; versions jsonb; tokens jsonb; edition text;
 outcome constant text:='Svar skickat i rätt utgåva på den inkommande begäran.';
BEGIN
 IF (a.direction='outbound' AND a.message_family='APERAK' AND a.message_code='APERAK'
    AND a.message_sent_at IS NOT NULL AND a.status IN ('sent','delivered','acknowledged','provider_accepted')) IS NOT TRUE
    OR NOT (EXISTS (SELECT FROM public.ediel_manual_review_items i
      WHERE i.company_id=a.company_id AND i.ediel_message_id=request_id
       AND i.issue_type='ediel_prodat_edition_expired' AND i.status IN ('open','in_review'))
     OR EXISTS (SELECT FROM public.customer_operation_tasks t
      WHERE t.company_id=a.company_id AND t.metadata->>'edielMessageId'=request_id::text
       AND t.task_type='ediel_prodat_edition_expired' AND t.status IN ('open','blocked','in_progress','action_required')))
 THEN RETURN; END IF;
 SELECT * INTO original FROM public.ediel_messages m WHERE m.company_id=a.company_id AND m.id=request_id
  AND m.direction='inbound' AND m.message_family='PRODAT' AND m.environment=a.environment;
 IF NOT FOUND THEN RETURN; END IF;
 BEGIN
  versions:=gridex_ediel_rules.param('PRODAT-VERSION-SAND','versioner',a.message_sent_at);
  tokens:=gridex_utilts_binding.wire_tokens_v1(a.raw_payload);
  IF (jsonb_array_length(versions)=1 AND versions->>0 IS NOT NULL AND
    (SELECT count(*)=1 AND bool_and(t#>'{elements,2}'=jsonb_build_array('APERAK','D','96A','UN',versions->>0))
     FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH')) IS NOT TRUE THEN RETURN; END IF;
  IF to_regprocedure('gridex_ack_authority.prodat_original_edition_v1(text,text)') IS NOT NULL THEN
   edition:=gridex_ack_authority.prodat_original_edition_v1(a.raw_payload,'APERAK');
   IF edition IS NULL OR edition IS DISTINCT FROM gridex_ediel_source_rules.prodat_send_edition_v1(
     (a.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date) THEN RETURN; END IF;
  END IF;
 EXCEPTION WHEN no_data_found OR data_exception THEN RETURN;
 END;
 UPDATE public.ediel_manual_review_items SET status='resolved',updated_at=now(),reviewed_at=now(),resolution_notes=outcome
  WHERE company_id=a.company_id AND ediel_message_id=request_id AND issue_type='ediel_prodat_edition_expired'
    AND status IN ('open','in_review');
 UPDATE public.customer_operation_tasks SET status='done',updated_at=now(),resolved_at=now(),
    metadata=metadata||jsonb_build_object('resolution',outcome)
  WHERE company_id=a.company_id AND customer_id=original.customer_id AND task_type='ediel_prodat_edition_expired'
    AND metadata->>'edielMessageId'=request_id::text AND status IN ('open','blocked','in_progress','action_required');
END $reply$;

REVOKE ALL ON FUNCTION gridex_received_sources.lock_prodat_replies_v1(public.ediel_messages),
 gridex_received_sources.resolve_prodat_reply_v1(public.ediel_messages,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Behåll befintliga behörigheter, skyddade kundfilter, versionskontroller och
-- beviskedjan som godtar precis en samstämmig referens till originalet.
DO $upgrade$
DECLARE f regprocedure; def text; body text;
BEGIN
 f:='public.gridex_resolve_ediel_review_v1(uuid,uuid,uuid,timestamptz,uuid,text,boolean)'::regprocedure;
 SELECT prosrc,pg_get_functiondef(oid) INTO body,def FROM pg_proc WHERE oid=f;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'5dce4957386828c4793807be9142718e1df69ccd736a6060302099169e3324ca'
 THEN RAISE EXCEPTION 'manual_review_predecessor_changed'; END IF;
 def:=replace(def,$a$i.issue_type='ediel_prodat_edition_expired' AND m.direction='outbound'$a$,
    $b$i.issue_type='ediel_prodat_edition_expired' AND m.direction IN ('inbound','outbound')$b$);
 EXECUTE replace(def,' SELECT * INTO i FROM public.ediel_manual_review_items',
    $b$ PERFORM gridex_received_sources.lock_prodat_replies_v1(m);
 SELECT * INTO i FROM public.ediel_manual_review_items$b$);

 f:='public.gridex_resolve_expired_prodat_task_v1(uuid,uuid,timestamptz,text)'::regprocedure;
 SELECT prosrc,pg_get_functiondef(oid) INTO body,def FROM pg_proc WHERE oid=f;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'b364043474e51a91aa5b75af6f21efca0bf538ef54ad748019b8df10382b1a51'
 THEN RAISE EXCEPTION 'expired_prodat_task_predecessor_changed'; END IF;
 def:=replace(def,$a$original.direction='outbound'$a$,$b$original.direction IN ('inbound','outbound')$b$);
 EXECUTE replace(def,' UPDATE public.customer_operation_tasks SET',
    $b$ PERFORM gridex_received_sources.lock_prodat_replies_v1(s) FROM public.ediel_messages s WHERE s.company_id=p_company AND s.id=m;
 UPDATE public.customer_operation_tasks SET$b$);

 f:='gridex_received_sources.resolve_ediel_review_event_v1()'::regprocedure;
 SELECT prosrc,pg_get_functiondef(oid) INTO body,def FROM pg_proc WHERE oid=f;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'b44075455b5c9ee1fd2522b81e5a9995d8d6c8dce5d1f03644d6eda3426c6e86'
 THEN RAISE EXCEPTION 'ediel_review_event_predecessor_changed'; END IF;
 EXECUTE replace(def,'  IF request_id IS NULL THEN RETURN NULL; END IF;',
    $b$  IF request_id IS NULL THEN RETURN NULL; END IF;
  PERFORM gridex_received_sources.resolve_prodat_reply_v1(NEW,request_id);$b$);
END $upgrade$;
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
