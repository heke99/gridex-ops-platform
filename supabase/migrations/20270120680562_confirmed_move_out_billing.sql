-- En administrativ utflytt är inte nätägarens besked. Bevara flyttorsaken på avtalet.
-- Först Z05 med rätt kund, avtal, mätpunkt och avslut får ligga till grund för sista månaden.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION pg_temp.move_out_patch(target regprocedure, original text, replacement text)
RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE prior text; updated text; attrs jsonb;
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=target;
  IF cardinality(string_to_array(prior,original))<>2 THEN RAISE EXCEPTION 'move_out_predecessor_changed %',target; END IF;
  updated:=replace(prior,original,replacement);
  EXECUTE replace(pg_get_functiondef(target),prior,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
  THEN RAISE EXCEPTION 'move_out_attributes_changed %',target; END IF;
END $patch$;

-- Z05 har det exklusiva datumet. Flyttanmälan har sista leveransdagen. Jämför
-- därför mot sista ögonblicket i svensk normaltid, också under sommartid.
SELECT pg_temp.move_out_patch('gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)',
  $o$contract.termination_reason='supply_end'$o$,
  $n$(contract.termination_reason='supply_end' OR (contract.termination_reason='move_out' AND EXISTS (
          SELECT FROM gridex_received_sources.supply_source_transitions t
          CROSS JOIN LATERAL jsonb_populate_recordset(NULL::public.customer_supply_periods,t.previous_states) previous
          WHERE t.company_id=period.company_id AND t.source_message_id=period.source_end_message_id AND t.source_code='Z05'
            AND (previous.company_id,previous.id,previous.customer_id,previous.metering_point_id,previous.source_message_id)
               =(period.company_id,period.id,period.customer_id,period.metering_point_id,period.source_message_id)
            AND previous.market_start_at=period.market_start_at
            AND period.market_end_at=(previous.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00'
            AND gridex_received_sources.planned_move_out_supply_window_v1(previous,contract,period.market_start_at,period.market_end_at)
        )))$n$);
SELECT pg_temp.move_out_patch('gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)',
  $o$terminal.source_objects#>>'{0,reason}'='Z22'$o$,
  $n$(terminal.source_objects#>>'{0,reason}'='Z22' AND contract.termination_reason IS DISTINCT FROM 'move_out')$n$);
SELECT pg_temp.move_out_patch('gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)',
  $o$AND (period.status='ending'
              OR (contract.ended_at$o$,
  $n$AND (period.status='ending' OR contract.termination_reason='move_out'
              OR (contract.ended_at$n$);

SELECT pg_temp.move_out_patch('gridex_received_sources.supply_period_source_basis_v1(uuid,uuid,timestamptz,timestamptz)',
  $o$OR planned_move_out OR c.status='terminated' AND c.termination_reason='supply_end'$o$,
  $n$OR planned_move_out
   OR (c.status='terminated' AND c.termination_reason='move_out' AND p.status='ended'
       AND gridex_billing_source.ordinary_ended_supply_v1(p,c,p_start,p_end))
   OR c.status='terminated' AND c.termination_reason='supply_end'$n$);

-- Före Z05 får mätvärden fortfarande tas emot och luckor eftersökas. Stoppa
-- bindning och pris för sista månaden, även när månaden har flera prisdelar.
SELECT pg_temp.move_out_patch('public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)',
  $o$OR NOT (planned_move_out OR coalesce(sp.status$o$,
  $n$OR NOT ((planned_move_out AND make_date((p_underlay->>'underlay_year')::int,(p_underlay->>'underlay_month')::int,1)<date_trunc('month',sp.end_date::timestamp))
   OR coalesce(sp.status$n$);
SELECT pg_temp.move_out_patch('gridex_billing_source.is_planned_move_out_underlay_v1(public.billing_underlays,jsonb)',
  $o$AND gridex_received_sources.planned_move_out_supply_window_v1($o$,
  $n$AND make_date(underlay.underlay_year,underlay.underlay_month,1)<date_trunc('month',period.end_date::timestamp)
          AND gridex_received_sources.planned_move_out_supply_window_v1($n$);
-- En andra väg eller ny körningsnyckel får inte skapa ett andra utkast.
-- Samma nyckel besvaras som tidigare av den inledande kvittokontrollen.
SELECT pg_temp.move_out_patch('public.gridex_create_invoice_export_graph_v1_core(jsonb,jsonb,jsonb)',
  $o$    select * into v_underlay from public.billing_underlays
    where id=nullif(v_item->>'billing_underlay_id','')::uuid and company_id=v_company_id for share;$o$,
  $n$    select * into v_underlay from public.billing_underlays
    where id=nullif(v_item->>'billing_underlay_id','')::uuid and company_id=v_company_id for update;
    if found and exists (select from public.invoice_export_items previous
       where (previous.company_id,previous.billing_underlay_id)=(v_company_id,v_underlay.id)
         and previous.status is distinct from 'cancelled') then
      raise exception using errcode='23514',message='invoice_export_underlay_already_used';
    end if;$n$);
DROP FUNCTION pg_temp.move_out_patch(regprocedure,text,text);

-- Den äldre exportvyn använder samma källprövning som ordinarie prisberäkning.
-- Läs själva underlaget i den angivna firman, aldrig en rad från anroparen.
CREATE FUNCTION gridex_billing_source.export_ended_supply_v1(p_company uuid,p_underlay uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $check$
  SELECT EXISTS (
    SELECT FROM public.billing_underlays u
    JOIN public.customer_supply_periods s ON (s.company_id,s.id)=(u.company_id,u.supply_period_id)
    WHERE u.company_id=p_company AND u.id=p_underlay AND s.status='ended'
      AND gridex_billing_source.ordinary_ended_pricing_v1(u)
  )
$check$;
REVOKE ALL ON FUNCTION gridex_billing_source.export_ended_supply_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION gridex_billing_source.export_ended_supply_v1(uuid,uuid) TO service_role;
DO $view$
DECLARE
  prior text:=pg_get_viewdef('public.billing_export_readiness_v'::regclass);
  needle constant text:=$o$(c.status = ANY (ARRAY['signed'::text, 'active'::text]))$o$;
BEGIN
  IF cardinality(string_to_array(prior,needle))<>2 THEN RAISE EXCEPTION 'export_readiness_predecessor_changed'; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.billing_export_readiness_v WITH (security_invoker=true) AS '||
    replace(prior,needle,'('||needle||' OR (c.status=''terminated'' AND gridex_billing_source.export_ended_supply_v1(b.company_id,b.id)))');
END $view$;
COMMIT;
