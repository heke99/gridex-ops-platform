-- N7: kunden ångrar det nya avtalet (lag 2005:59 2 kap. 10 a §) när avtalsbytet redan är planerat
-- eller verkställt (20261224980000). Framåtmigrering; inga tidigare migreringar ändras.
--
-- All ånger, från portalen, länken i mejlet och personalen, blir ett ärende med case_type
-- 'withdrawal'. En utlösare på ärendet hanterar avtalsbytet:
--   * bytet är inte verkställt: det avbryts och det tidigare avtalet fortsätter,
--   * bytet är verkställt: faktureringen från bytesdagen stoppas och personalen får en uppgift med ett
--     val: tidigare avtalet åter, nytt avtal, avsluta leveransen, eller att ångern inte gällde.
-- Redan utfärdade fakturor ändras inte här; de krediteras i det vanliga flödet.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

CREATE TABLE public.customer_supply_contract_change_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  change_id uuid NOT NULL REFERENCES public.customer_supply_contract_changes(id) ON DELETE CASCADE,
  customer_case_id uuid REFERENCES public.customer_cases(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL,
  decision text CHECK (decision IN ('restore_old','new_contract','end_supply','withdrawal_invalid')),
  reason text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_supply_contract_change_withdrawals_change_id_key UNIQUE (company_id, change_id),
  CONSTRAINT customer_supply_contract_change_withdrawals_decided CHECK (
    (decision IS NULL) = (decided_at IS NULL) AND (decision IS NULL OR (decided_by IS NOT NULL AND reason IS NOT NULL)))
);
CREATE INDEX customer_supply_contract_change_withdrawals_customer_idx ON public.customer_supply_contract_change_withdrawals (company_id, customer_id);
COMMENT ON TABLE public.customer_supply_contract_change_withdrawals IS
  'N7: ånger efter ett verkställt avtalsbyte. Utan slutligt beslut faktureras inga dagar från bytesdagen.';
ALTER TABLE public.customer_supply_contract_change_withdrawals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_supply_contract_change_withdrawals FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_supply_contract_change_withdrawals TO service_role;

-- Får det avslutade avtalet aktiveras igen? Bara i samma steg som beslutet, innan leveransraden är återförd.
CREATE FUNCTION gridex_billing_source.contract_restorable_after_withdrawal_v1(p_company_id uuid, p_contract_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT FROM public.customer_supply_contract_changes x
    JOIN public.customer_supply_contract_change_withdrawals w ON w.change_id=x.id AND w.company_id=x.company_id AND w.decision='restore_old'
    WHERE x.company_id=p_company_id AND x.old_contract_id=p_contract_id AND x.status='applied'
      AND x.applied_image->>'contract_id'=x.new_contract_id::text)
$$;

CREATE OR REPLACE FUNCTION gridex_billing_source.guard_supply_contract_change_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  -- Enda tillåtna ändringen av ett verkställt byte: leveransraden återförs till det tidigare avtalet.
  IF OLD.status='applied' AND to_jsonb(NEW)-'applied_image'=to_jsonb(OLD)-'applied_image'
     AND NEW.applied_image=OLD.applied_image||jsonb_build_object('contract_id',OLD.old_contract_id,'customer_contract_id',OLD.old_contract_id)
     AND gridex_billing_source.contract_restorable_after_withdrawal_v1(OLD.company_id,OLD.old_contract_id) THEN RETURN NEW; END IF;
  IF OLD.status IN ('applied','cancelled') THEN
    RAISE EXCEPTION 'supply_contract_change_final' USING ERRCODE='55000';
  END IF;
  IF (NEW.id,NEW.company_id,NEW.customer_id,NEW.metering_point_id,NEW.supply_period_id,NEW.new_contract_id,NEW.origin,NEW.created_at)
     IS DISTINCT FROM (OLD.id,OLD.company_id,OLD.customer_id,OLD.metering_point_id,OLD.supply_period_id,OLD.new_contract_id,OLD.origin,OLD.created_at) THEN
    RAISE EXCEPTION 'supply_contract_change_identity_immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION pg_temp.n7_withdrawal_patch(p_function regprocedure, p_anchor text, p_replacement text, p_count integer) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v_def text := pg_get_functiondef(p_function); v_hits integer;
BEGIN
  v_hits := (length(v_def)-length(replace(v_def,p_anchor,'')))/length(p_anchor);
  IF v_hits <> p_count THEN
    RAISE EXCEPTION 'supply_contract_change_preimage_changed:%:% (% i stället för %)', p_function, left(p_anchor,60), v_hits, p_count USING ERRCODE='55000';
  END IF;
  EXECUTE replace(v_def,p_anchor,p_replacement);
END $f$;

DO $patch$
DECLARE
  assess regprocedure := 'gridex_billing_source.assess_supply_contract_change_v1(uuid,uuid,uuid,date,date)';
  state regprocedure := 'public.gridex_enforce_customer_contract_state_v1()';
BEGIN
  -- Ångern står i ärendet; avtalsradens eget fält fylls först när avtalet avslutas.
  PERFORM pg_temp.n7_withdrawal_patch(assess,'IF new_c.withdrawal_requested_at IS NOT NULL THEN',
    $a$IF new_c.withdrawal_requested_at IS NOT NULL OR EXISTS (SELECT FROM public.customer_cases w WHERE w.company_id=p_company_id
      AND w.customer_contract_id=new_c.id AND w.case_type='withdrawal' AND w.status NOT IN ('resolved','cancelled','closed')) THEN$a$,1);
  -- Ett ångrat avtal binder inte kunden.
  -- De två delarna är giltiga först tillsammans; kroppen kontrolleras när den andra är på plats.
  PERFORM set_config('check_function_bodies','off',true);
  PERFORM pg_temp.n7_withdrawal_patch(assess,$a$    (greatest(CASE WHEN coalesce(old_c.binding_months,0)>0 THEN$a$,
    $a$    (CASE WHEN NOT EXISTS (SELECT FROM public.customer_supply_contract_changes x JOIN public.customer_supply_contract_change_withdrawals w ON w.change_id=x.id
      WHERE x.company_id=p_company_id AND x.new_contract_id=old_c.id AND x.status='applied' AND w.decision IS DISTINCT FROM 'withdrawal_invalid')
      THEN greatest(CASE WHEN coalesce(old_c.binding_months,0)>0 THEN$a$,1);
  PERFORM set_config('check_function_bodies','on',true);
  PERFORM pg_temp.n7_withdrawal_patch(assess,$a$old_c.ends_at+1),'old_contract_bound',4)$a$,$a$old_c.ends_at+1) END,'old_contract_bound',4)$a$,1);
  -- Själva bytet prövas mot leveransens underlag utan hänsyn till fakturastoppet vid ånger.
  PERFORM pg_temp.n7_withdrawal_patch('gridex_billing_source.apply_supply_contract_change_v1(uuid,uuid,uuid)',
    'gridex_received_sources.billing_supply_basis_v1(','gridex_received_sources.billing_supply_basis_with_change_v1(',3);
  -- Ett avslutat avtal kan bara bli aktivt igen genom beslutet nedan.
  PERFORM pg_temp.n7_withdrawal_patch(state,E'    when \'active\' then new.status in (\'terminated\', \'cancelled\', \'expired\')\n',
    E'    when \'active\' then new.status in (\'terminated\', \'cancelled\', \'expired\')\n'
    || E'    when \'terminated\' then new.status = \'active\' and gridex_billing_source.contract_restorable_after_withdrawal_v1(new.company_id, new.id)\n',1);
  -- Avtalet har redan varit aktivt; underlaget för den första aktiveringen är oförändrat.
  PERFORM pg_temp.n7_withdrawal_patch(state,E'  if new.status = \'active\'\n     and (',E'  if new.status = \'active\' and old.status <> \'terminated\'\n     and (',1);
  PERFORM pg_temp.n7_withdrawal_patch('public.gridex_enforce_contract_availability_and_capacity()',
    $a$tg_op='UPDATE' and old.status='signed' and new.status='active'$a$,$a$tg_op='UPDATE' and old.status in ('signed','terminated') and new.status='active'$a$,1);
  -- Den avslutade delen kan slutfaktureras även när det återförda avtalet senare upphör med leveransen.
  PERFORM pg_temp.n7_withdrawal_patch('gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)',
    $a$contract.status='terminated' AND contract.status_reason_code='contract_change'$a$,
    $a$contract.status='terminated' AND (contract.status_reason_code='contract_change' OR contract.termination_reason='supply_end')$a$,1);
END $patch$;
DROP FUNCTION pg_temp.n7_withdrawal_patch(regprocedure,text,text,integer);

ALTER FUNCTION gridex_received_sources.billing_supply_basis_v1(uuid,uuid,timestamptz,timestamptz) RENAME TO billing_supply_basis_with_change_v1;
CREATE FUNCTION gridex_received_sources.billing_supply_basis_v1(p_company_id uuid, p_period_id uuid, p_start timestamptz, p_end timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE root uuid;
BEGIN
  root:=coalesce((SELECT x.supply_period_id FROM public.customer_supply_contract_changes x
    WHERE x.closed_period_id=p_period_id AND x.company_id=p_company_id AND x.status='applied'),p_period_id);
  -- Kunden har ångrat avtalet som gäller de här dagarna: inget nytt underlag. En redan utfärdad faktura behåller sitt.
  IF EXISTS (SELECT FROM public.customer_supply_contract_changes x
      JOIN public.customer_supply_contract_change_withdrawals w ON w.change_id=x.id AND w.company_id=x.company_id
      WHERE x.supply_period_id=root AND x.company_id=p_company_id AND x.status='applied'
        AND (w.decision IS NULL OR w.decision IN ('new_contract','end_supply'))
        AND (x.applied_image->>'market_start_at')::timestamptz<p_end
        AND NOT EXISTS (SELECT FROM public.customer_supply_contract_changes later WHERE later.supply_period_id=root AND later.company_id=p_company_id
          AND later.status='applied' AND later.effective_on>x.effective_on AND (later.applied_image->>'market_start_at')::timestamptz<=p_start))
    AND NOT EXISTS (SELECT FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id
      WHERE u.company_id=p_company_id AND u.supply_period_id IN (root,p_period_id) AND u.invoice_export_locked_at IS NOT NULL AND u.status<>'cancelled'
        AND (b.source_basis->>'start')::timestamptz<=p_start AND p_end<=(b.source_basis->>'end')::timestamptz) THEN RETURN NULL; END IF;
  RETURN gridex_received_sources.billing_supply_basis_with_change_v1(p_company_id,p_period_id,p_start,p_end);
END $$;

-- Ofakturerade mätvärden från en tidpunkt prövas om (samma regel som vid bytet).
CREATE FUNCTION gridex_billing_source.recheck_supply_values_v1(p_company_id uuid, p_period_id uuid, p_from timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH reset AS (
    UPDATE public.normalized_metering_values n SET billing_status='pending_match',billing_gate_status='pending_match',
      billing_gate_reasons='[]'::jsonb,billing_gate_snapshot='{}'::jsonb,updated_at=now()
     WHERE n.company_id=p_company_id AND n.supply_period_id=p_period_id AND n.revision_status='current' AND n.period_end>p_from
       AND NOT EXISTS (SELECT FROM public.billing_underlay_items i JOIN gridex_billing_source.underlay_bindings b
         ON b.underlay_id=i.billing_underlay_id AND b.company_id=i.company_id
         JOIN public.billing_underlays u ON u.id=i.billing_underlay_id AND u.status<>'cancelled'
         WHERE i.company_id=p_company_id AND i.source_normalized_metering_value_id=n.id)
     RETURNING n.source_metering_value_id)
  UPDATE public.metering_values m SET billing_status='pending_match',billing_gate_status='pending_match',billing_gate_reasons='[]'::jsonb,billing_gate_snapshot='{}'::jsonb
   WHERE m.company_id=p_company_id AND m.id IN (SELECT source_metering_value_id FROM reset)
$$;

CREATE FUNCTION gridex_billing_source.withdrawal_of_supply_contract_change_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c public.customer_supply_contract_changes%rowtype; v_id uuid; v_message text;
BEGIN
  IF NEW.case_type IS DISTINCT FROM 'withdrawal' OR NEW.status IN ('resolved','cancelled','closed') THEN RETURN NEW; END IF;
  -- Personalen registrerar ånger efter leveransstart på kunden eller mätpunkten, utan avtal: då får personalen avgöra.
  FOR c IN SELECT * FROM public.customer_supply_contract_changes x WHERE x.company_id=NEW.company_id AND x.customer_id=NEW.customer_id
      AND x.status<>'cancelled' AND (x.new_contract_id=NEW.customer_contract_id
        OR NEW.customer_contract_id IS NULL AND (NEW.metering_point_id IS NULL OR NEW.metering_point_id=x.metering_point_id) AND (x.status<>'applied' OR x.applied_at>now()-interval '400 days'))
      ORDER BY x.id FOR UPDATE LOOP
    IF c.status<>'applied' THEN
      UPDATE public.customer_supply_contract_changes SET status=CASE WHEN NEW.customer_contract_id IS NULL THEN 'needs_review' ELSE 'cancelled' END,
        cancelled_at=CASE WHEN NEW.customer_contract_id IS NOT NULL THEN now() END,result_code='new_contract_withdrawn',checked_at=now(),
        result_message=CASE WHEN NEW.customer_contract_id IS NULL THEN 'Kunden har ångrat ett avtal. Kontrollera om det gäller det här avtalet.'
          ELSE gridex_billing_source.supply_contract_change_message_v1('new_contract_withdrawn',NULL) END WHERE id=c.id;
      INSERT INTO public.audit_logs(company_id,actor_user_id,system_actor,actor_type,entity_type,entity_id,action,metadata)
      VALUES(c.company_id,NEW.created_by,CASE WHEN NEW.created_by IS NULL THEN 'supply_contract_change' END,CASE WHEN NEW.created_by IS NULL THEN 'system' ELSE 'user' END,
        'customer_contract',c.new_contract_id::text,'supply_contract_change_withdrawn',jsonb_build_object('supply_contract_change_id',c.id,'customer_case_id',NEW.id));
      CONTINUE;
    END IF;
    INSERT INTO public.customer_supply_contract_change_withdrawals(company_id,customer_id,change_id,customer_case_id,received_at)
    VALUES(c.company_id,c.customer_id,c.id,NEW.id,coalesce(NEW.withdrawal_requested_at,NEW.created_at,now())) ON CONFLICT (company_id,change_id) DO NOTHING RETURNING id INTO v_id;
    IF v_id IS NULL THEN CONTINUE; END IF;
    PERFORM gridex_billing_source.recheck_supply_values_v1(c.company_id,p.id,(c.applied_image->>'market_start_at')::timestamptz)
      FROM public.customer_supply_periods p WHERE p.company_id=c.company_id AND p.contract_id=c.new_contract_id AND p.metering_point_id=c.metering_point_id;
    v_message:='Kunden har ångrat avtalet som gäller leveransen från och med '||c.effective_on||'. Faktureringen från den dagen är stoppad. '
      ||'Välj på kundkortet under avtalet: tidigare avtalet åter, nytt avtal, avsluta leveransen, eller att ångern inte gäller.';
    INSERT INTO public.customer_operation_tasks(company_id,customer_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata)
    VALUES(c.company_id,c.customer_id,c.metering_point_id,'supply_contract_change_withdrawal','open','high','Ånger efter avtalsbyte: välj vad som ska gälla',
      v_message,now()+interval '1 day',jsonb_build_object('contract_id',c.new_contract_id,'supply_contract_change_id',c.id,'customer_case_id',NEW.id));
    INSERT INTO public.customer_operation_events(company_id,customer_id,metering_point_id,event_code,title,message,status,severity,action_required,action_url,source,visibility,payload,idempotency_key)
    VALUES(c.company_id,c.customer_id,c.metering_point_id,'supply.contract_change_withdrawn','Ånger efter avtalsbyte',v_message,'needs_review','warning',true,
      '/admin/customers/'||c.customer_id::text||'?tab=contracts','supply_contract_change','tenant',jsonb_build_object('supply_contract_change_id',c.id,'customer_case_id',NEW.id),
      'supply-contract-change:'||c.id::text||':withdrawn') ON CONFLICT (company_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER customer_cases_supply_contract_withdrawal_v1 AFTER INSERT OR UPDATE OF case_type, customer_contract_id ON public.customer_cases
  FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.withdrawal_of_supply_contract_change_v1();

CREATE FUNCTION public.gridex_decide_withdrawn_supply_contract_v1(p_company_id uuid, p_change_id uuid, p_decision text, p_reason text, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
DECLARE c public.customer_supply_contract_changes%rowtype; w public.customer_supply_contract_change_withdrawals%rowtype; p public.customer_supply_periods%rowtype;
  old_c public.customer_contracts%rowtype; change_at timestamptz; v_refusal text; v_message text; v_key text; v_today date:=(now() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  PERFORM gridex_billing_source.require_supply_contract_change_caller_v1(p_company_id);
  IF p_actor_user_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('restore_old','new_contract','end_supply','withdrawal_invalid')
     OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'supply_contract_withdrawal_payload_invalid' USING ERRCODE='22023'; END IF;
  SELECT * INTO c FROM public.customer_supply_contract_changes WHERE id=p_change_id AND company_id=p_company_id FOR UPDATE;
  SELECT * INTO w FROM public.customer_supply_contract_change_withdrawals WHERE change_id=p_change_id AND company_id=p_company_id FOR UPDATE;
  IF c.id IS NULL OR w.id IS NULL THEN RAISE EXCEPTION 'supply_contract_withdrawal_not_found' USING ERRCODE='P0002'; END IF;
  IF w.decision=p_decision THEN RETURN jsonb_build_object('status','decided','decision',w.decision,'existing',true,'message','Beslutet är redan sparat.'); END IF;
  IF w.decision IN ('restore_old','withdrawal_invalid') THEN
    RETURN jsonb_build_object('status','refused','decision',w.decision,'message','Ett annat beslut är redan genomfört.'); END IF;
  IF p_decision='withdrawal_invalid' AND NOT EXISTS (SELECT FROM public.customer_contracts x WHERE x.id=c.new_contract_id AND x.company_id=p_company_id AND x.status='active') THEN
    RETURN jsonb_build_object('status','refused','decision',w.decision,'message','Det nya avtalet är redan avslutat och kan inte fortsätta. Välj tidigare avtalet åter, nytt avtal eller avsluta leveransen.'); END IF;
  change_at:=(c.applied_image->>'market_start_at')::timestamptz;
  v_key:='supply-contract-change:'||c.id::text||':withdrawal:'||p_decision;

  IF p_decision='restore_old' THEN
    PERFORM 1 FROM public.customer_contracts x WHERE x.company_id=p_company_id AND x.id IN (c.old_contract_id,c.new_contract_id) ORDER BY x.id FOR UPDATE;
    SELECT * INTO old_c FROM public.customer_contracts WHERE id=c.old_contract_id AND company_id=p_company_id;
    SELECT * INTO p FROM public.customer_supply_periods WHERE id=c.supply_period_id AND company_id=p_company_id FOR UPDATE;
    v_refusal:=CASE
      WHEN p.status IS DISTINCT FROM 'active' OR p.end_date IS NOT NULL OR p.market_end_at IS NOT NULL OR p.source_end_message_id IS NOT NULL
        OR gridex_billing_source.supply_change_fields_v1(p) IS DISTINCT FROM c.applied_image
        THEN 'Leveransen har ändrats eller avslutats efter bytet. Det tidigare avtalet kan inte återföras.'
      WHEN old_c.status IS DISTINCT FROM 'terminated' OR old_c.status_reason_code IS DISTINCT FROM 'contract_change'
        THEN 'Det tidigare avtalet kan inte återföras. Välj nytt avtal eller avsluta leveransen.'
      WHEN old_c.ends_at<v_today OR EXISTS (SELECT FROM public.customer_contract_events e WHERE e.company_id=p_company_id AND e.customer_contract_id=old_c.id
          AND e.event_type='termination_notice_received')
        THEN 'Det tidigare avtalet var uppsagt eller har löpt ut. Välj nytt avtal eller avsluta leveransen.'
      WHEN EXISTS (SELECT FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id
          WHERE u.company_id=p_company_id AND u.supply_period_id=p.id AND u.status<>'cancelled' AND (b.source_basis->>'end')::timestamptz>change_at
            AND NOT EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id=p_company_id AND i.billing_underlay_id=u.id AND i.status='credited'))
        THEN 'Det finns fakturor eller färdiga underlag enligt det ångrade avtalet. Kreditera eller makulera dem först.' END;
    IF v_refusal IS NOT NULL THEN RETURN jsonb_build_object('status','refused','decision',w.decision,'message',v_refusal); END IF;
  END IF;

  UPDATE public.customer_supply_contract_change_withdrawals SET decision=p_decision,reason=btrim(p_reason),decided_by=p_actor_user_id,decided_at=now() WHERE id=w.id;

  IF p_decision='restore_old' THEN
    -- Personalens registrering av ångern har redan avslutat avtalet; portalens och länkens har det inte.
    IF EXISTS (SELECT FROM public.customer_contracts x WHERE x.id=c.new_contract_id AND x.company_id=p_company_id AND x.status='active') THEN
    PERFORM public.gridex_record_customer_contract_event_v1(p_company_id,c.new_contract_id,c.customer_id,'terminated',now(),
      'Kunden ångrade avtalet. Det tidigare avtalet gäller åter från och med '||c.effective_on||'.',
      jsonb_build_object('ended_at',(c.effective_on-1)::text||'T00:00:00Z','termination_reason','other','reason_code','withdrawal','termination_notice_date',w.received_at,
        'withdrawal_requested_at',w.received_at,'termination_initiator','customer','supply_contract_change_id',c.id),p_actor_user_id,NULL,v_key||':terminated');
    END IF;
    -- Uppsägningsdagen sattes av bytet; ingen egen uppsägning finns (prövat ovan).
    PERFORM set_config('gridex.contract_event_writer','on',true);
    UPDATE public.customer_contracts SET status='active',lifecycle_stage='active',ended_at=NULL,status_reason_code=NULL,termination_reason=NULL,termination_notice_date=NULL,
      metadata=coalesce(metadata,'{}'::jsonb)-'status_reason_code',updated_by=p_actor_user_id,updated_at=now() WHERE id=c.old_contract_id AND company_id=p_company_id;
    PERFORM set_config('gridex.contract_event_writer','',true);
    UPDATE public.customer_supply_periods SET contract_id=c.old_contract_id,customer_contract_id=c.old_contract_id,updated_at=now() WHERE id=p.id AND company_id=p_company_id;
    UPDATE public.customer_supply_contract_changes SET applied_image=applied_image||jsonb_build_object('contract_id',c.old_contract_id,'customer_contract_id',c.old_contract_id) WHERE id=c.id;
    INSERT INTO public.customer_contract_events(company_id,customer_contract_id,customer_id,event_type,happened_at,note,metadata,actor_user_id)
    VALUES(p_company_id,c.old_contract_id,c.customer_id,'note',now(),'Avtalet gäller åter utan avbrott, eftersom kunden ångrade det nya avtalet.',
      jsonb_build_object('supply_contract_change_id',c.id,'idempotency_key',v_key||':restored'),p_actor_user_id);
    IF gridex_received_sources.billing_supply_basis_v1(p_company_id,p.id,change_at,change_at+interval '1 hour')->'qualified' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'supply_contract_change_supply_basis_lost' USING ERRCODE='23514'; END IF;
  END IF;
  IF p_decision IN ('restore_old','withdrawal_invalid') THEN
    PERFORM gridex_billing_source.recheck_supply_values_v1(p_company_id,x.id,change_at) FROM public.customer_supply_periods x
     WHERE x.company_id=p_company_id AND x.metering_point_id=c.metering_point_id AND x.contract_id IN (c.old_contract_id,c.new_contract_id)
       AND (x.market_end_at IS NULL OR x.market_end_at>change_at);
  END IF;

  v_message:=CASE p_decision
    WHEN 'restore_old' THEN 'Det tidigare avtalet gäller åter från och med '||c.effective_on||'.'
    WHEN 'withdrawal_invalid' THEN 'Det nya avtalet fortsätter att gälla och faktureringen återupptas.'
    WHEN 'new_contract' THEN 'Upprätta ett nytt avtal och låt kunden skriva under. Dagarna fram till dess faktureras inte automatiskt.'
    ELSE 'Avsluta leveransen i det vanliga flödet. Dagarna från bytet faktureras inte automatiskt.' END;
  UPDATE public.customer_operation_tasks t SET status=CASE WHEN p_decision IN ('restore_old','withdrawal_invalid') THEN 'done' ELSE 'in_progress' END,
    resolved_at=CASE WHEN p_decision IN ('restore_old','withdrawal_invalid') THEN now() END,description=v_message,updated_by=p_actor_user_id,updated_at=now()
   WHERE t.company_id=p_company_id AND t.customer_id=c.customer_id AND t.task_type='supply_contract_change_withdrawal' AND t.status IN ('open','in_progress','blocked')
     AND t.metadata->>'supply_contract_change_id'=c.id::text;
  INSERT INTO public.audit_logs(company_id,actor_user_id,actor_type,entity_type,entity_id,action,old_values,new_values,metadata)
  VALUES(p_company_id,p_actor_user_id,'user','customer_contract',c.new_contract_id::text,'supply_contract_withdrawal_decided',jsonb_build_object('decision',w.decision),
    jsonb_build_object('decision',p_decision),jsonb_build_object('supply_contract_change_id',c.id,'customer_id',c.customer_id,'customer_case_id',w.customer_case_id,'reason',btrim(p_reason)));
  RETURN jsonb_build_object('status','decided','decision',p_decision,'existing',false,'message',v_message);
END $$;

-- Leveransdelar med ofakturerade mätvärden som väntar på omprövning efter ett byte eller ett beslut.
CREATE FUNCTION public.gridex_list_supply_contract_rechecks_v1(p_limit integer)
RETURNS TABLE(company_id uuid, change_id uuid, closed_period_id uuid, supply_period_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT x.company_id,x.id,x.closed_period_id,x.supply_period_id FROM public.customer_supply_contract_changes x
   LEFT JOIN public.customer_supply_contract_change_withdrawals w ON w.change_id=x.id
   WHERE x.status='applied' AND greatest(x.applied_at,w.created_at,w.decided_at)>now()-interval '90 days'
     AND EXISTS (SELECT FROM public.normalized_metering_values n WHERE n.company_id=x.company_id AND n.metering_point_id=x.metering_point_id
       AND n.supply_period_id IN (x.closed_period_id,x.supply_period_id) AND n.revision_status='current' AND n.billing_gate_status='pending_match' AND n.billing_gate_snapshot='{}'::jsonb)
   ORDER BY x.applied_at LIMIT least(greatest(coalesce(p_limit,50),1),200)
$$;

DO $acl$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='gridex_billing_source' AND p.proname IN ('contract_restorable_after_withdrawal_v1','recheck_supply_values_v1','withdrawal_of_supply_contract_change_v1'))
      OR (n.nspname='gridex_received_sources' AND p.proname IN ('billing_supply_basis_v1','billing_supply_basis_with_change_v1'))
      OR (n.nspname='public' AND p.proname IN ('gridex_decide_withdrawn_supply_contract_v1','gridex_list_supply_contract_rechecks_v1')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.sig);
    IF f.nspname='public' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig); END IF;
  END LOOP;
END $acl$;
COMMIT;
