-- Kundens begäran avslutar avtalet administrativt. Endast nätägarens
-- godtagna Z05/Z23 kan därefter styrka den sista leveransdagen.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Behåll befintlig behörighetskontroll och låsning. Knyt begäran till
-- den just skapade avslutshändelsen i samma transaktion. Äldre avslut,
-- arkivering, byten och andra anrop får inget sådant bevis.
DO $patch$
DECLARE
  target regprocedure := 'public.gridex_end_customer_on_request_v1(uuid,uuid,uuid,text,text,text,date,text,boolean)'::regprocedure;
  body text;
  anchor constant text := $old$ PERFORM set_config('gridex.customer_asked_to_end','',true);$old$;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid=target;
  IF cardinality(string_to_array(body,anchor))<>2 OR position('end_request' in body)>0 THEN
    RAISE EXCEPTION 'customer_end_request_predecessor_changed';
  END IF;
  EXECUTE replace(pg_get_functiondef(target),body,replace(body,anchor,anchor||$new$
 IF p_ended_by='customer' AND p_mode='terminate' THEN
   DECLARE captured uuid;
   BEGIN
     UPDATE public.customer_lifecycle_events AS e SET payload=e.payload||jsonb_build_object(
       'end_request',jsonb_build_object('by',p_ended_by,'company',p_company_id,'customer',p_customer_id,
         'day',p_move_out_date,'actor',p_actor_user_id,'event',e.id))
     WHERE e.company_id=p_company_id AND e.customer_id=p_customer_id AND e.created_by=p_actor_user_id
       AND e.event_type='terminate' AND e.event_status='completed' AND e.effective_date=p_move_out_date
       AND e.created_at=transaction_timestamp() AND e.payload->>'source'='admin_customer_card'
       AND e.payload->>'mode'='terminate' AND NOT (e.payload ? 'end_request')
     RETURNING e.id INTO STRICT captured;
   END;
 END IF;$new$));
END $patch$;

-- Kontrollera läget före Z05 mot samma kedja av händelser och mätpunkt
-- som vid planerad flytt, men kräv här ett uttryckligt kundavslut.
-- Den ordinarie prövningen före marknadsbesked är oförändrad.
CREATE FUNCTION gridex_billing_source.requested_end_before_z05_v1(period public.customer_supply_periods, contract public.customer_contracts, start_at timestamp with time zone, end_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $_$
    SELECT coalesce(
      period.status IN ('active','confirmed_by_grid_owner')
      AND period.source='ediel_qualified_source' AND period.source_process='supplier_switch_confirmation'
      AND period.source_message_id IS NOT NULL AND period.source_end_message_id IS NULL
      AND period.actual_end_date IS NULL AND isfinite(period.end_date)
      AND period.metadata->>'planned_end_source'='customer_lifecycle_close'
      AND period.metadata->>'planned_end_reason'='terminate'
      AND contract.id=coalesce(period.customer_contract_id,period.contract_id)
      AND (period.contract_id IS NULL OR period.contract_id=contract.id)
      AND (period.customer_contract_id IS NULL OR period.customer_contract_id=contract.id)
      AND contract.company_id=period.company_id AND contract.customer_id=period.customer_id
      AND contract.metering_point_id=period.metering_point_id
      AND contract.status='terminated' AND contract.termination_reason='move_out'
      AND isfinite(contract.ended_at)
      AND ((contract.ended_at AT TIME ZONE 'UTC')::date=period.end_date
        OR (contract.ended_at AT TIME ZONE 'Europe/Stockholm')::date=period.end_date)
      AND isfinite(start_at) AND isfinite(end_at) AND start_at<end_at
      AND isfinite(period.market_start_at) AND period.market_start_at<=start_at
      AND end_at<=((period.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00')
      AND (period.market_end_at IS NULL OR (isfinite(period.market_end_at) AND end_at<=period.market_end_at))
      AND EXISTS (
        SELECT FROM public.customers customer
        JOIN public.customer_lifecycle_events event
          ON event.company_id=customer.company_id AND event.customer_id=customer.id
          AND event.created_at=customer.lifecycle_closed_at AND event.created_by=customer.lifecycle_closed_by
        JOIN public.metering_points point
          ON point.company_id=customer.company_id AND point.customer_id=customer.id AND point.id=period.metering_point_id
          AND point.status='closed' AND point.end_date=period.end_date AND point.closed_at=event.created_at
        JOIN public.customer_sites site
          ON site.company_id=customer.company_id AND site.customer_id=customer.id
          AND site.id=coalesce(point.site_id,point.customer_site_id)
          AND site.id=coalesce(contract.site_id,contract.customer_site_id)
          AND (point.customer_site_id IS NULL OR point.customer_site_id=site.id)
          AND (contract.customer_site_id IS NULL OR contract.customer_site_id=site.id)
          AND site.status='closed' AND site.move_out_date=period.end_date AND site.closed_at=event.created_at
        JOIN gridex_received_sources.normal_switch_confirmations confirmation
          ON confirmation.company_id=period.company_id AND confirmation.period_id=period.id
          AND confirmation.contract_id=contract.id AND confirmation.source_message_id=period.source_message_id
          AND coalesce(confirmation.confirmed_switch->>'site_id',confirmation.confirmed_switch->>'customer_site_id')=site.id::text
        JOIN public.customer_contract_events termination
          ON termination.company_id=customer.company_id AND termination.customer_id=customer.id
          AND termination.customer_contract_id=contract.id AND termination.happened_at=event.created_at
          AND termination.actor_user_id=event.created_by AND termination.event_type='terminated'
          AND termination.metadata->>'source'='admin_customer_card'
          AND termination.metadata->>'termination_reason'='move_out'
          AND termination.metadata->>'ends_at'=period.end_date::text
        WHERE customer.company_id=period.company_id AND customer.id=period.customer_id
          AND customer.status='terminated' AND customer.moved_out_at=period.end_date
          AND event.event_type='terminate' AND event.event_status='completed' AND event.effective_date=period.end_date
          AND event.payload->>'source'='admin_customer_card'
          AND event.payload->>'mode'='terminate'
          AND event.payload->>'moveOutDate'=period.end_date::text
          AND termination.metadata->>'mode'='terminate'
          AND event.payload->'end_request'=jsonb_build_object(
            'by','customer','company',period.company_id,'customer',period.customer_id,
            'day',period.end_date,'actor',event.created_by,'event',event.id)
          AND event.created_at=CASE
            WHEN period.metadata->>'planned_end_recorded_at'
              ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?[+-][0-9]{2}:[0-9]{2}$'
              AND pg_input_is_valid(period.metadata->>'planned_end_recorded_at','timestamptz')
            THEN (period.metadata->>'planned_end_recorded_at')::timestamptz
          END
      ),false)
  $_$;
REVOKE ALL ON FUNCTION gridex_billing_source.requested_end_before_z05_v1(
  public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

-- Vidga enbart kontrollen av föregående tillstånd bakom ett redan
-- bekräftat slut. Alla kontroller av Z04, Z05, kund, avtal, mätpunkt,
-- slutdatum, nyttolast och senaste godkända bedömning ligger kvar.
DO $patch$
DECLARE
  target regprocedure := 'gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)'::regprocedure;
  body text;
  anchor constant text := 'gridex_received_sources.planned_move_out_supply_window_v1(previous,contract,period.market_start_at,period.market_end_at)';
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid=target;
  IF cardinality(string_to_array(body,anchor))<>2 OR position('requested_end_before_z05_v1' in body)>0 THEN
    RAISE EXCEPTION 'customer_end_billing_predecessor_changed';
  END IF;
  EXECUTE replace(pg_get_functiondef(target),body,replace(body,anchor,
    '('||anchor||$new$
              OR gridex_billing_source.requested_end_before_z05_v1(previous,contract,period.market_start_at,period.market_end_at))$new$));
END $patch$;
COMMIT;
