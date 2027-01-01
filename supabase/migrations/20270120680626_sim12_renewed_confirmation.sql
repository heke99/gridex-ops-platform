BEGIN;
SET LOCAL lock_timeout='5s';

-- SIM-12. En ny bekräftelse ersätter en avslutad period, aldrig dess spår.
-- Högst en första bekräftelse per byte och en efterföljare per återtagen period.
ALTER TABLE gridex_received_sources.normal_switch_confirmations
  ADD COLUMN previous_period_id uuid REFERENCES gridex_received_sources.normal_switch_confirmations(period_id),
  DROP CONSTRAINT normal_switch_confirmations_switch_id_key,
  ADD CONSTRAINT normal_confirmation_one_successor UNIQUE NULLS NOT DISTINCT (switch_id,previous_period_id),
  ADD CONSTRAINT normal_confirmation_one_start UNIQUE (switch_id,market_start_at);

-- Behåll befintlig låsordning, kontroll av äkta original och hela beviskedjan för Z04C.
-- Endast ett nytt datum efter ett slutfört återtag får gå vidare till den vanliga skrivaren.
DO $migration$
DECLARE
  target regprocedure := 'gridex_received_sources.normal_switch_scope_effect_read_v1(uuid,uuid,uuid,jsonb,uuid[],uuid,jsonb,integer)'::regprocedure;
  body text := pg_get_functiondef(target);
  original_date text := $s$(o->>'start'=own->>'start' OR (o->>'reason'='Z23'$s$;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target) <> '893b8d3def9f2bc29330c8a76872a3658f16dee4350591f3621a020d2bfffaea'
    THEN RAISE EXCEPTION 'sim12_unexpected_confirmation_body'; END IF;
  body := replace(body,'cancellation_receipt_ids uuid[];', 'cancellation_receipt_ids uuid[]; predecessor uuid;');
  -- Vid återtag kan datumet skilja sig även för Z22. Låsningen prövar status igen.
  body := replace(body,original_date, $s$(s.status='cancelled_before_start' OR o->>'start'=own->>'start' OR (o->>'reason'='Z23'$s$);
  body := replace(body,$s$FROM jsonb_array_elements(oldwire->'objects') o WHERE o->>'li'=own->>'li' AND o->>'customerIdentity'=own->>'customerIdentity' AND (s.status=$s$,
    $s$FROM jsonb_array_elements(oldwire->'objects') o WHERE o->>'li'=own->>'li' AND o->>'customerIdentity'=own->>'customerIdentity' AND (sw.status=$s$);
  body := replace(body,$s$IF sw.status='cancelled_before_start' THEN$s$, $s$predecessor:=NULL;
  IF sw.status='cancelled_before_start' THEN$s$);
  body := replace(body,$s$AND proof.facts#>>'{wire,start}'=own->>'start'$s$,
    $s$AND (proof.facts#>>'{wire,start}'=own->>'start'
      OR (p_objects=1 AND c.message_received_at<m.message_received_at
        AND gridex_received_sources.permission_date_v1(proof.facts#>>'{wire,start}')=sw.confirmed_start_date
        AND EXISTS(SELECT FROM jsonb_array_elements(proof.facts->'previousSwitches') old
          WHERE old->>'id'=sw.id::text AND old->>'status'='accepted' AND old->>'company_id'=m.company_id::text)))$s$);
  body := replace(body,$s$-- The caller records L's OWN$s$, $s$
   IF EXISTS(SELECT FROM gridex_received_sources.supply_object_effect_receipts r WHERE r.id=cancellation_receipt_ids[1]
      AND r.effect_text::jsonb#>>'{wire,start}'<>own->>'start') THEN
    -- EL-H04, EL-H09. Eget återtag eller ånger tillåter inte en ny start.
    IF sw.completed_at IS NULL OR sw.failed_at IS NOT NULL OR sw.failure_reason IS NOT NULL OR sw.paused_at IS NOT NULL
       OR gridex_case_confirmation.withdrawal_stops_switch_v1(sw) IS DISTINCT FROM false
       OR gridex_received_sources.permission_time_v1(own->>'start')<=m.message_received_at
       OR EXISTS(SELECT FROM public.ediel_messages z WHERE z.company_id=m.company_id AND z.environment=m.environment
           AND z.direction='outbound' AND z.message_family='PRODAT' AND z.message_code='Z03'
           AND z.id<>original.id AND z.status IS DISTINCT FROM 'cancelled'
           AND (z.switch_request_id=sw.id OR position(('RFF+LI:' || sw.rff_li_reference) in z.raw_payload)>0))
       OR EXISTS(SELECT FROM gridex_received_sources.normal_switch_confirmations n WHERE n.switch_id=sw.id
           AND n.market_start_at=gridex_received_sources.permission_time_v1(own->>'start')) THEN
      RETURN jsonb_build_object('applied',false,'reason','normal_z04_reconfirmation_blocked');
    END IF;
    SELECT p.id INTO predecessor FROM gridex_received_sources.supply_object_effect_receipts r
      JOIN public.customer_supply_periods p ON p.company_id=r.company_id AND p.id::text=r.effect_text::jsonb#>>'{plan,periodId}'
      JOIN gridex_received_sources.normal_switch_confirmations n ON n.company_id=p.company_id AND n.period_id=p.id
        AND n.source_message_id=p.source_message_id AND n.switch_id=p.source_switch_request_id
      WHERE r.id=cancellation_receipt_ids[1] AND r.company_id=m.company_id
        AND n.original_message_id=original.id AND n.original_payload_hash=original.immutable_payload_hash
        AND n.contract_id=contract.id AND n.protected_contract_hash=gridex_received_sources.production_contract_hash_v1(contract)
        AND n.source_object->>'start'=r.effect_text::jsonb#>>'{wire,start}' AND n.source_object->>'li'=own->>'li'
        AND p.status='cancelled' AND p.metadata->>'startCancellationSource'=r.source_message_id::text
        AND p.customer_id=sw.customer_id AND p.metering_point_id=point.id AND p.source_switch_request_id=sw.id
        AND p.actual_start_date IS NULL AND p.start_date=sw.confirmed_start_date
        AND r.effect_text::jsonb->'resultingStates' @> jsonb_build_array(to_jsonb(p))
        AND NOT EXISTS(SELECT FROM gridex_received_sources.normal_switch_confirmations x WHERE x.previous_period_id=p.id)
      FOR UPDATE OF p;
    IF predecessor IS NULL THEN RETURN jsonb_build_object('applied',false,'reason','normal_z04_cancelled_period_required'); END IF;
   ELSE
   -- The caller records L's OWN$s$);
  body := replace(body,$s$cancellation_receipt_ids[1])));$s$, $s$cancellation_receipt_ids[1])));
   END IF;$s$);
  body := replace(body,$s$'eventAt',event_at,'object',own));$s$, $s$'eventAt',event_at,'object',own)
    ||CASE WHEN predecessor IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('previousPeriodId',predecessor,
       'cancellationSourceMessageId',sw.inbound_z04_message_id,'cancellationEffectReceiptId',cancellation_receipt_ids[1]) END);$s$);
  body := replace(body,$s$SET status='accepted',site_id=$s$, $s$SET status='accepted',completed_at=CASE WHEN plan?'previousPeriodId' THEN NULL ELSE completed_at END,site_id=$s$);
  body := replace(body,'market_start_at,confirmed_period,confirmed_switch)', 'market_start_at,confirmed_period,confirmed_switch,previous_period_id)');
  body := replace(body,'period.market_start_at,to_jsonb(period),to_jsonb(sw));', $s$period.market_start_at,to_jsonb(period),to_jsonb(sw),(plan->>'previousPeriodId')::uuid);$s$);
  EXECUTE body;
END
$migration$;

COMMIT;
