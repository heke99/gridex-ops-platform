-- r4456: PM.10, NY.63
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- The contract is already terminated by the market transition. Bind its
-- billable interval to the exact accepted object and its exclusive DTM 93.
-- No rewrite of the signed contract, gate, pricing or underlay predicates.
DO $bind$
DECLARE
 target regprocedure:='gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)';
 prior text; attributes jsonb; revised text;
 needle constant text:=$was$jsonb_array_length(terminal.source_objects)=1 AND terminal.source_objects#>>'{0,reason}'='Z22'$was$;
 replacement constant text:=$now$jsonb_array_length(terminal.source_objects)=1 AND (
          terminal.source_objects#>>'{0,reason}'='Z22'
          OR (terminal.source_objects#>>'{0,reason}'='Z23'
            AND terminal.source_objects#>>'{0,point}'=confirmation.source_object->>'point'
            AND terminal.source_objects#>>'{0,identityAgency}'=confirmation.source_object->>'identityAgency'
            AND terminal.source_objects#>>'{0,customerIdentity}'=confirmation.source_object->>'customerIdentity'
            AND terminal.source_objects#>>'{0,gridArea}'=confirmation.source_object->>'gridArea'
            AND gridex_received_sources.permission_time_v1(terminal.source_objects#>>'{0,end}')=period.market_end_at
            AND gridex_received_sources.permission_date_v1(terminal.source_objects#>>'{0,end}')=period.end_date
            AND ((contract.ended_at AT TIME ZONE 'UTC')::date=period.end_date
              OR (contract.ended_at AT TIME ZONE 'Europe/Stockholm')::date=period.end_date)
            AND gridex_bilateral_prodat.recorded_supply_current_v1(period.company_id,closing.id) IS TRUE)
        )$now$;
BEGIN
 SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attributes FROM pg_proc p WHERE oid=target;
 IF cardinality(string_to_array(prior,needle))<>2 THEN RAISE EXCEPTION 'z05lk_window_predecessor_changed'; END IF;
 revised:=replace(prior,needle,replacement);
 EXECUTE replace(pg_get_functiondef(target),prior,revised);
 IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=attributes)
 THEN RAISE EXCEPTION 'z05lk_window_definition_changed'; END IF;
END $bind$;

-- A late Z05LK can shorten an already metered period. The source proof now
-- excludes those observations. Leave the immutable readings in place and
-- give the operator one review per affected source file and supply period.
CREATE OR REPLACE FUNCTION gridex_billing_source.review_z05lk_overrun_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $review$
BEGIN
 INSERT INTO public.ediel_unresolved_items
   (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
 SELECT DISTINCT p.company_id,n.source_message_id,'billing_period_missing','warning',closing.environment,
   'Kontrollera mätvärden som ligger efter leveransens bekräftade slut.',
   jsonb_build_object('meteringPointId',p.metering_point_id,'supplyPeriodId',p.id,
     'sourceEndMessageId',closing.id,'marketEndAt',p.market_end_at),'open'
 FROM jsonb_array_elements(NEW.resulting_states) state
 JOIN public.customer_supply_periods p ON p.company_id=NEW.company_id AND p.id::text=state->>'id'
   AND p.source_end_message_id=NEW.source_message_id AND p.market_state_version::text=state->>'market_state_version'
 JOIN public.ediel_messages closing ON closing.company_id=p.company_id AND closing.id=p.source_end_message_id
   AND closing.message_family='PRODAT' AND closing.direction='inbound' AND closing.message_code='Z05'
   AND closing.immutable_payload_hash=NEW.payload_hash
 JOIN public.normalized_metering_values n ON n.company_id=p.company_id AND n.customer_id=p.customer_id
   AND n.metering_point_id=p.metering_point_id AND n.supply_period_id=p.id
   AND n.revision_status='current' AND n.direction='consumption' AND n.period_end>p.market_end_at
 JOIN public.ediel_messages value_source ON value_source.company_id=n.company_id AND value_source.id=n.source_message_id
   AND value_source.environment=closing.environment AND value_source.direction='inbound'
   AND value_source.message_family='UTILTS' AND value_source.message_code='E66'
 WHERE state->>'source_end_message_id'=closing.id::text
   AND (state->>'market_end_at')::timestamptz=p.market_end_at
   AND EXISTS (SELECT FROM jsonb_array_elements(NEW.source_objects) own
     JOIN public.metering_points point ON point.id=p.metering_point_id AND point.company_id=p.company_id
      AND point.ediel_metering_point_id=own->>'point'
     WHERE own->>'reason'='Z23' AND gridex_received_sources.permission_time_v1(own->>'end')=p.market_end_at)
   AND NOT EXISTS (SELECT FROM public.ediel_unresolved_items i WHERE i.company_id=p.company_id
     AND i.source_message_id=n.source_message_id AND i.issue_type='billing_period_missing'
     AND i.extracted_identifiers->>'supplyPeriodId'=p.id::text AND i.status IN ('open','manual_review'));
 RETURN NULL;
END $review$;
REVOKE ALL ON FUNCTION gridex_billing_source.review_z05lk_overrun_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE TRIGGER billing_z05lk_overrun AFTER INSERT ON gridex_received_sources.supply_source_transitions
 FOR EACH ROW WHEN (NEW.source_code='Z05' AND NEW.source_objects @> '[{"reason":"Z23"}]'::jsonb)
 EXECUTE FUNCTION gridex_billing_source.review_z05lk_overrun_v1();
COMMIT;
