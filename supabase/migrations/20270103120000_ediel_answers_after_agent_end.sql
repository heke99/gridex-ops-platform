-- Kvittens på det som kom före ombudsuppdragets slut, också när det behandlas efteråt (NY.58, NY.53)
--
-- Mottagningen prövar vem adressen hör till när originalet sparas. Ett mejl som kom sista dagen men behandlades
-- efter midnatt fick därför inget bolag och ingen kvittens. Nu prövas det vid tidpunkten då mejlet kom, om
-- ombudets uppdrag för bolaget gällde då och har tagit slut sedan dess. Allt annat prövas som förut.
--
-- Tidpunkten är brevlådans egen, inte en uppgift i meddelandet. En del av en delad fil har filens tidpunkt.
-- Nya affärsmeddelanden från ombudet stoppas från slutet av source_scope, som kräver ett gällande uppdrag.
-- Det är oberoende av spärren för nya affärer och ändras inte här.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Byter exakt text i en funktion som redan finns. Stämmer inte antalet träffar avbryts migreringen.
CREATE OR REPLACE FUNCTION pg_temp.replace_in_function(p_function regprocedure, p_from text, p_to text, p_times integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE definition text:=pg_catalog.pg_get_functiondef(p_function);
BEGIN
 IF (length(definition)-length(replace(definition,p_from,'')))/length(p_from)<>p_times THEN
  RAISE EXCEPTION 'agent_end_unexpected_function:%',p_function;
 END IF;
 EXECUTE replace(definition,p_from,p_to);
END $$;

CREATE FUNCTION gridex_ediel_responses.receipt_instant_v1(m public.ediel_messages, p_now timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT coalesce((SELECT arrived.received_at FROM public.inbound_email_messages mail
   JOIN public.inbound_email_messages arrived ON arrived.id=coalesce(mail.split_parent_id,mail.id)
  WHERE m.direction='inbound' AND m.company_id IS NOT NULL AND mail.id=m.inbound_email_message_id
   AND arrived.received_at_source IS NOT NULL AND arrived.received_at<=p_now
   AND EXISTS(SELECT FROM public.tenant_counterparty_relations r
     JOIN public.platform_actor_identifiers i ON i.actor_id=r.counterparty_actor_id AND i.identifier_type='EdielId'
      AND i.identifier_value=gridex_ediel_technical_ack.envelope(m.raw_payload)#>>'{receiver,0}'
    WHERE r.company_id=m.company_id AND r.environment=m.environment AND r.relation_type='ediel_transport_agent' AND r.is_enabled
     AND r.valid_from<=arrived.received_at AND r.valid_to>arrived.received_at AND r.valid_to<=p_now)),p_now)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_responses.receipt_instant_v1(public.ediel_messages,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- observedAt är fortfarande när originalet sparades. assignmentAt finns bara när uppdraget har prövats bakåt i tiden.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.capture_source()',
 $old$DECLARE observed timestamptz:=clock_timestamp();env jsonb;$old$,
 $new$DECLARE saved timestamptz:=clock_timestamp();observed timestamptz:=saved;env jsonb;$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.capture_source()',
 $old$ env:=gridex_ediel_technical_ack.envelope(NEW.raw_payload);$old$,
 $new$ observed:=gridex_ediel_responses.receipt_instant_v1(NEW,saved);
 env:=gridex_ediel_technical_ack.envelope(NEW.raw_payload);$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.capture_source()',
 $old$'hex'),observed,NEW.message_received_at$old$,$new$'hex'),saved,NEW.message_received_at$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.capture_source()',
 $old$'observedAt',observed,'originalUNB',env,'transportActorId',aid,'transportEdielId',endpoint,'endpointFacts',facts)$old$,
 $new$'observedAt',saved,'originalUNB',env,'transportActorId',aid,'transportEdielId',endpoint,'endpointFacts',facts)
  ||CASE WHEN observed<saved THEN jsonb_build_object('assignmentAt',observed) ELSE '{}' END$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_inbound_context.capture()',
 $old$DECLARE observed timestamptz:=clock_timestamp();$old$,
 $new$DECLARE observed timestamptz:=clock_timestamp(); assigned timestamptz;$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_inbound_context.capture()',
 $old$context:=gridex_ediel_inbound_context.derive(NEW,observed);$old$,
 $new$assigned:=gridex_ediel_responses.receipt_instant_v1(NEW,observed);
  context:=gridex_ediel_inbound_context.derive(NEW,assigned)
   ||CASE WHEN assigned<observed THEN jsonb_build_object('observedAt',observed,'assignmentAt',assigned) ELSE '{}' END;$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_responses.agent_at_receipt_v1(jsonb)',
 $old$(p_evidence->>'observedAt')::timestamptz$old$,
 $new$coalesce(p_evidence->>'assignmentAt',p_evidence->>'observedAt')::timestamptz$new$,2);
DROP FUNCTION pg_temp.replace_in_function(regprocedure,text,text,integer);
