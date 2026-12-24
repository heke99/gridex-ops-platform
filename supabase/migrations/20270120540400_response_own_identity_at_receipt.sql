-- NY.53, NY.58. Endast original med en betrodd ankomsttid.
-- Själva identitetsprövningen görs av de ordinarie kontrollerna för samma tidpunkt.
BEGIN;
SET LOCAL check_function_bodies = on;
CREATE OR REPLACE FUNCTION gridex_ediel_responses.receipt_instant_v1(m public.ediel_messages, p_now timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT coalesce((SELECT arrived.received_at FROM public.inbound_email_messages mail
   JOIN public.inbound_email_messages arrived ON arrived.id=coalesce(mail.split_parent_id,mail.id)
  WHERE m.direction='inbound' AND m.company_id IS NOT NULL AND mail.id=m.inbound_email_message_id
   AND arrived.received_at_source IS NOT NULL AND arrived.received_at<=p_now
   AND (EXISTS(SELECT FROM public.tenant_counterparty_relations r
     JOIN public.platform_actor_identifiers i ON i.actor_id=r.counterparty_actor_id AND i.identifier_type='EdielId'
      AND i.identifier_value=gridex_ediel_technical_ack.envelope(m.raw_payload)#>>'{receiver,0}'
    WHERE r.company_id=m.company_id AND r.environment=m.environment AND r.relation_type='ediel_transport_agent' AND r.is_enabled
     AND r.valid_from<=arrived.received_at AND r.valid_to>arrived.received_at AND r.valid_to<=p_now)
   OR EXISTS(SELECT FROM public.tenant_actor_identifiers i
     JOIN public.tenant_actor_roles r ON r.company_id=i.company_id AND r.environment=i.environment AND r.actor_id=i.actor_id
     JOIN public.tenant_ediel_profiles p ON p.company_id=i.company_id AND p.environment=i.environment AND p.market='electricity' AND p.is_enabled
    WHERE i.company_id=m.company_id AND i.environment=m.environment AND i.identifier_type='EdielId'
     AND i.valid_from<=arrived.received_at AND (i.valid_to IS NULL OR i.valid_to>arrived.received_at)
     AND r.valid_from<=arrived.received_at AND (r.valid_to IS NULL OR r.valid_to>arrived.received_at)
     AND p.valid_from<=arrived.received_at AND (p.valid_to IS NULL OR p.valid_to>arrived.received_at)
     AND least(i.valid_to,r.valid_to,p.valid_to)<=p_now))),p_now)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_responses.receipt_instant_v1(public.ediel_messages,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Do not change the current-role check used by business processing. Only
-- the response reader can use the time of the original for its own identity.
DO $patch$
DECLARE
 writer regprocedure;
 role_fn regprocedure := 'gridex_ediel_ack_replay.require_current_source_role_v2(uuid,text,uuid)'::regprocedure;
 reader regprocedure := 'gridex_ediel_duplicate_responses.read_business_original_v1(uuid,text,uuid,uuid,text,uuid,text)'::regprocedure;
 definition text;
 marker text := 'ctx:=gridex_ediel_inbound_context.require_v1(c,source_id);';
 call_site text := 'context:=gridex_ediel_ack_replay.require_current_source_role_v2(c,env,source.id);';
BEGIN
 definition:=pg_get_functiondef(role_fn);
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'response_source_role_changed'; END IF;
 EXECUTE replace(replace(definition,'gridex_ediel_ack_replay.require_current_source_role_v2(',
   'gridex_ediel_responses.require_response_source_role_v1('),marker,
   marker||' observed:=gridex_ediel_responses.receipt_instant_v1(s,observed);');
 definition:=pg_get_functiondef(reader);
 IF strpos(definition,call_site)=0 THEN RAISE EXCEPTION 'response_source_reader_changed'; END IF;
 EXECUTE replace(definition,call_site,
   'IF family=''APERAK'' THEN
      context:=gridex_ediel_responses.require_response_source_role_v1(c,env,source.id);
      observed:=gridex_ediel_responses.receipt_instant_v1(source,observed);
    ELSE '||call_site||' END IF;');
 FOREACH writer IN ARRAY ARRAY[
   'gridex_ediel_ack_replay.create_scope_v2(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)'::regprocedure,
   'gridex_ediel_ack_replay.create_v1(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)'::regprocedure
 ] LOOP
   definition:=pg_get_functiondef(writer);
   marker:='ctx:=gridex_ediel_ack_replay.require_current_source_role_v2(c,env,s.id);';
   IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'response_source_writer_changed'; END IF;
   EXECUTE replace(definition,marker,
     'IF family=''APERAK'' THEN ctx:=gridex_ediel_responses.require_response_source_role_v1(c,env,s.id);
      ELSE '||marker||' END IF;');
 END LOOP;
END
$patch$;
REVOKE ALL ON FUNCTION gridex_ediel_responses.require_response_source_role_v1(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Return the time only alongside a protected, qualified original. The
-- caller cannot provide a timestamp or substitute a different message.
CREATE OR REPLACE FUNCTION gridex_ediel_source_rules.read_source_v1(p_company_id uuid, p_message_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE source public.ediel_messages%rowtype; evidence jsonb; observed timestamptz; at_receipt timestamptz;
BEGIN
 SELECT * INTO source FROM public.ediel_messages WHERE id=p_message_id AND company_id=p_company_id AND direction='inbound' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_ack_actual_original_unavailable'; END IF;
 evidence:=gridex_ediel_source_rules.require_v1(p_company_id,source.id);
 observed:=clock_timestamp();
 at_receipt:=gridex_ediel_responses.receipt_instant_v1(source,observed);
 RETURN jsonb_build_object('version',1,'sourceMessage',to_jsonb(source),'sourceRulePackEvidence',evidence)
   || CASE WHEN at_receipt<observed THEN jsonb_build_object('responseIdentityAt',at_receipt) ELSE '{}'::jsonb END;
END $$;
COMMIT;
