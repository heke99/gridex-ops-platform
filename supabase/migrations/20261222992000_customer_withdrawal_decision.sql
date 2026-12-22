-- Personalens beslut om en ånger: "Ångern gäller" eller "Ångern gäller inte" (lag 2005:59 2 kap. 10, 12, 14 och 15 §§).
-- Framåtmigrering; inga tidigare migreringar ändras.
--
-- 1. gridex_decide_customer_withdrawal_v1: ett beslut per ångerärende, med skäl. Ärendet, uppgiften
--    customer_withdrawal_followup och den öppna ångern stängs i samma transaktion. Ett ändrat beslut loggas.
--      * gäller, el levereras inte: bytet stoppas (gridex_transition_supplier_switch_v1), avtalet avslutas med
--        customer_withdrawal, färdiga fakturaunderlag spärras och fullmakten återkallas.
--      * gäller, el levereras: fullmakten återkallas och en uppgift att avsluta leveransen skapas. Ersättningen beslutas
--        för sig (customer_withdrawal_settlements); avtalet får inte makuleras innan, för då kan elen inte faktureras.
--      * gäller inte: spärren hävs och avtalet fortsätter. Nekas när avtalet redan är avslutat.
-- 2. Beslut som redan finns för levererade avtal (ersättningen, avtalet efter ett avtalsbyte) stänger ärendet på samma sätt.
-- 3. Uppgiften customer_withdrawal_followup kan inte bli klar eller avbruten utan beslut.
-- 4. Betalda fakturor på avtalet ger en återbetalning senast 14 dagar efter ångern (2 kap. 14 §), genom den gemensamma
--    gridex_invoice_groups.request_customer_refund_v1 (20261222995100). Kan beloppet inte räknas ut från betalningarna
--    (samlingsfaktura eller el som kunden ska betala) krediteras fakturan först, och kreditnotan betalas ut.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id uuid, p_contract_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
  SELECT EXISTS (SELECT FROM public.customer_supply_periods p WHERE p.company_id=p_company_id AND p.contract_id=p_contract_id
      AND p.market_start_at IS NOT NULL AND p.status IN ('active','ending','ended'))
    OR EXISTS (SELECT FROM public.customer_contracts c WHERE c.company_id=p_company_id AND c.id=p_contract_id
      AND (c.actual_start_at IS NOT NULL OR c.actual_start_date IS NOT NULL))
$f$;

-- Det ärende som gäller: det öppna, annars det senast beslutade.
CREATE FUNCTION gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id uuid, p_contract_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
  SELECT w.id FROM public.customer_cases w WHERE w.company_id=p_company_id AND w.customer_contract_id=p_contract_id AND w.case_type='withdrawal'
     AND (w.status NOT IN ('resolved','cancelled','closed') OR w.metadata ? 'withdrawalDecision')
   ORDER BY (w.status NOT IN ('resolved','cancelled','closed')) DESC, w.created_at DESC, w.id LIMIT 1
$f$;

-- Sparar beslutet på ärendet och stänger ärende, uppgift och öppen ånger. Falskt när beslutet redan är sparat.
CREATE FUNCTION gridex_billing_source.close_customer_withdrawal_v1(p_company_id uuid, p_contract_id uuid, p_decision text, p_reason text, p_actor_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE w public.customer_cases%rowtype; prior jsonb; decision jsonb; v_valid boolean:=p_decision='valid'; v_supplied boolean; v_ended boolean;
BEGIN
  SELECT * INTO w FROM public.customer_cases WHERE id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,p_contract_id) FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  prior:=w.metadata->'withdrawalDecision';
  IF prior->>'decision'=p_decision AND w.status IN ('resolved','cancelled','closed') THEN RETURN false; END IF;
  decision:=jsonb_build_object('id',gen_random_uuid(),'decision',p_decision,'reason',btrim(p_reason),'decidedAt',now(),'decidedBy',p_actor_user_id);
  v_supplied:=gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id,p_contract_id);
  SELECT c.status='cancelled' INTO v_ended FROM public.customer_contracts c WHERE c.id=p_contract_id AND c.company_id=p_company_id;

  -- Utlösaren customer_cases_withdrawal_revokes_poa återkallar fullmakten när ångern gäller.
  UPDATE public.customer_cases SET status='resolved',resolved_at=now(),withdrawal_possible=v_valid,billing_manual_review=false,
    billing_blocked=CASE WHEN v_valid THEN billing_blocked ELSE false END,
    next_action=CASE WHEN v_valid AND v_supplied AND NOT v_ended THEN 'Avsluta leveransen enligt uppgiften på kunden.' END,
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('withdrawalDecision',decision,'pendingStaffDecision',false)
      ||CASE WHEN v_valid THEN jsonb_build_object('informationReviewRequired',false) ELSE '{}'::jsonb END,
    updated_by=p_actor_user_id,updated_at=now() WHERE id=w.id;
  UPDATE public.customer_operation_tasks SET status='done',resolved_at=now(),updated_by=p_actor_user_id,updated_at=now()
   WHERE company_id=p_company_id AND customer_id=w.customer_id AND task_type='customer_withdrawal_followup' AND status IN ('open','in_progress','blocked')
     AND metadata->>'contractId'=p_contract_id::text;

  -- Ångern av ett avtal som levereras står kvar tills avtalet är avslutat: kunden får samma kvitto vid ett nytt försök.
  IF v_valid AND v_supplied AND NOT v_ended THEN
    IF NOT EXISTS (SELECT FROM public.customer_legal_records r WHERE r.company_id=p_company_id AND r.contract_id=p_contract_id AND r.kind='withdrawal_request' AND r.closed_at IS NULL) THEN
      UPDATE public.customer_legal_records SET closed_at=NULL WHERE id=(SELECT r.id FROM public.customer_legal_records r
        WHERE r.company_id=p_company_id AND r.contract_id=p_contract_id AND r.kind='withdrawal_request' ORDER BY r.created_at DESC,r.id LIMIT 1);
    END IF;
    IF NOT EXISTS (SELECT FROM public.customer_contracts c WHERE c.id=p_contract_id AND c.company_id=p_company_id AND c.status IN ('terminated','expired'))
      AND NOT EXISTS (SELECT FROM public.customer_supply_contract_changes x JOIN public.customer_supply_contract_change_withdrawals cw ON cw.change_id=x.id AND cw.company_id=x.company_id
        WHERE x.company_id=p_company_id AND x.new_contract_id=p_contract_id)
      AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id=p_company_id AND t.customer_id=w.customer_id AND t.task_type='withdrawal_supply_end'
        AND t.metadata->>'contractId'=p_contract_id::text AND t.status<>'cancelled') THEN
      INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata,created_by,updated_by)
      VALUES(p_company_id,w.customer_id,CASE WHEN w.metering_point_id IS NULL THEN w.site_id END,w.metering_point_id,'withdrawal_supply_end','open','high','Avsluta leveransen efter ånger',
        'Kunden har ångrat avtalet och ångern gäller. Avsluta leveransen i det vanliga flödet, eller upprätta ett nytt avtal om kunden vill fortsätta.',now()+interval '1 day',
        jsonb_build_object('contractId',p_contract_id,'customerCaseId',w.id,'source','withdrawal_decision'),p_actor_user_id,p_actor_user_id);
    END IF;
  ELSE
    UPDATE public.customer_legal_records SET closed_at=now() WHERE company_id=p_company_id AND contract_id=p_contract_id AND kind='withdrawal_request' AND closed_at IS NULL;
    UPDATE public.customer_operation_tasks SET status='cancelled',resolved_at=now(),updated_by=p_actor_user_id,updated_at=now()
     WHERE company_id=p_company_id AND customer_id=w.customer_id AND task_type='withdrawal_supply_end' AND status IN ('open','in_progress','blocked') AND metadata->>'contractId'=p_contract_id::text;
  END IF;

  INSERT INTO public.customer_case_events(company_id,customer_case_id,customer_id,event_type,event_status,message,payload,created_by)
  VALUES(p_company_id,w.id,w.customer_id,CASE WHEN prior IS NULL THEN 'withdrawal_decided' ELSE 'withdrawal_decision_changed' END,'success',
    CASE WHEN prior IS NULL THEN '' ELSE 'Beslutet ändrades. ' END||CASE WHEN v_valid THEN 'Ångern gäller.' ELSE 'Ångern gäller inte.' END||' Skäl: '||btrim(p_reason),
    jsonb_build_object('decision',decision,'previousDecision',prior),p_actor_user_id);
  INSERT INTO public.audit_logs(company_id,actor_user_id,actor_type,system_actor,entity_type,entity_id,action,old_values,new_values,metadata)
  VALUES(p_company_id,p_actor_user_id,CASE WHEN p_actor_user_id IS NULL THEN 'system' ELSE 'user' END,CASE WHEN p_actor_user_id IS NULL THEN 'withdrawal_decision' END,
    'customer_case',w.id::text,CASE WHEN prior IS NULL THEN 'customer_withdrawal_decided' ELSE 'customer_withdrawal_decision_changed' END,
    jsonb_build_object('status',w.status,'withdrawalDecision',prior),jsonb_build_object('status','resolved','withdrawalDecision',decision),
    jsonb_build_object('customer_id',w.customer_id,'contract_id',p_contract_id,'reason',btrim(p_reason)));
  RETURN true;
END $f$;

-- Återbetalning av det kunden har betalat enligt avtalet. Anropas efter beslutet och när en faktura betalas senare.
CREATE FUNCTION gridex_billing_source.refund_withdrawn_contract_v1(p_company_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_invoice_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE w public.customer_cases%rowtype; v_settlement text; v_decided timestamptz; v_due date; v_exact boolean; i record; v_ids uuid[]:='{}'; v_paid numeric:=0; v_used numeric; v_source uuid; v_actor uuid; r jsonb;
BEGIN
  SELECT * INTO w FROM public.customer_cases WHERE id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,p_contract_id);
  IF w.id IS NULL OR w.metadata->'withdrawalDecision'->>'decision' IS DISTINCT FROM 'valid' THEN RETURN NULL; END IF;
  SELECT s.status,s.decided_at INTO v_settlement,v_decided FROM public.customer_withdrawal_settlements s WHERE s.company_id=p_company_id AND s.contract_id=p_contract_id;
  -- Vad kunden ska betala för levererad el är inte beslutat ännu.
  IF v_settlement='open' THEN RETURN jsonb_build_object('status','awaits_settlement'); END IF;
  v_exact:=v_settlement IS NOT DISTINCT FROM 'none' OR (v_settlement IS NULL AND NOT gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id,p_contract_id));
  v_actor:=coalesce(p_actor_user_id,(w.metadata->'withdrawalDecision'->>'decidedBy')::uuid);
  v_due:=(coalesce(w.withdrawal_requested_at,w.created_at) AT TIME ZONE 'Europe/Stockholm')::date+14;

  -- Samma lås och ordning som avdragen och återbetalningen tar.
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id=p_company_id AND n.original_invoice_id IN (
    SELECT x.id FROM public.customer_invoices x WHERE x.company_id=p_company_id AND x.customer_id=w.customer_id) ORDER BY n.id FOR UPDATE;

  FOR i IN SELECT x.id,x.invoice_number,round(coalesce(x.amount_to_pay_inc_vat,x.amount_inc_vat),2) AS paid,(SELECT count(*) FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id,x.id))=1 AS sole
      FROM public.customer_invoices x WHERE x.company_id=p_company_id AND x.customer_id=w.customer_id AND (p_invoice_id IS NULL OR x.id=p_invoice_id) AND (x.status='paid' OR (x.status='credited' AND x.paid_at IS NOT NULL))
        AND coalesce(x.amount_to_pay_inc_vat,x.amount_inc_vat)>0
        -- Fakturan på den godkända ersättningen för elen före ångern ska kunden betala.
        AND (v_settlement IS DISTINCT FROM 'charge' OR x.created_at<=v_decided)
        AND EXISTS (SELECT FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id,x.id) k WHERE k.contract_id=p_contract_id)
        AND NOT EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=p_company_id AND f.source_type='withdrawal' AND f.status<>'cancelled' AND x.id=ANY(f.invoice_ids))
      ORDER BY x.id LOOP
    IF v_exact AND i.sole THEN v_ids:=v_ids||i.id; v_paid:=v_paid+i.paid;
    ELSIF EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id=p_company_id AND n.original_invoice_id=i.id) THEN CONTINUE;
    ELSIF NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id=p_company_id AND t.customer_id=w.customer_id AND t.task_type='invoice_correction_manual'
        AND t.status IN ('open','in_progress','blocked') AND t.metadata->>'sourceId'=i.id::text) THEN
      INSERT INTO public.customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,description,due_at,metadata,created_by,updated_by)
      VALUES(p_company_id,w.customer_id,'invoice_correction_manual','open','high','Kreditera efter ånger: faktura '||coalesce(i.invoice_number,'utan nummer'),
        'Kunden har ångrat avtalet och har betalat fakturan. Kreditera det som kunden inte ska betala: '||CASE WHEN v_exact THEN 'avtalets del av samlingsfakturan.' ELSE 'allt utom elen före ångern.' END
          ||' Beloppet läggs då upp för återbetalning. Pengarna ska vara tillbaka hos kunden senast '||v_due||'.',(v_due+1)::timestamp AT TIME ZONE 'Europe/Stockholm',
        jsonb_build_object('sourceId',i.id,'source','withdrawal_decision','invoiceNumber',i.invoice_number,'contractId',p_contract_id),v_actor,v_actor);
    END IF;
  END LOOP;
  IF cardinality(v_ids)=0 THEN RETURN NULL; END IF;

  -- Kredit som redan dragits av på ett annat avtals faktura, eller betalas ut för sig, har kunden redan fått.
  SELECT coalesce(-sum(a.amount_inc_vat),0) INTO v_used FROM gridex_invoice_groups.single_credit_allocations a
   WHERE a.company_id=p_company_id AND a.original_invoice_id=ANY(v_ids) AND a.released_at IS NULL
     AND NOT EXISTS (SELECT FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id,a.target_invoice_id) k WHERE k.contract_id=p_contract_id);
  SELECT v_used+coalesce(sum(f.amount_inc_vat),0) INTO v_used FROM public.customer_refunds f JOIN gridex_invoice_groups.single_credit_notes n ON n.id=f.source_id AND n.company_id=f.company_id
   WHERE f.company_id=p_company_id AND f.source_type='credit_note' AND f.status<>'cancelled' AND n.original_invoice_id=ANY(v_ids);
  IF v_paid-v_used<=0 THEN RETURN NULL; END IF;
  -- Återbetalningen omfattar fakturorna och därmed alla deras kreditnotor. En återbetalning per avtal; en faktura som betalas senare får en egen.
  v_source:=CASE WHEN EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=p_company_id AND f.source_type='withdrawal' AND f.source_id=p_contract_id) THEN v_ids[1] ELSE p_contract_id END;
  r:=gridex_invoice_groups.request_customer_refund_v1(p_company_id,w.customer_id,p_contract_id,'withdrawal',v_source,v_paid-v_used,
    'Kunden har ångrat avtalet. Det kunden har betalat ska betalas tillbaka senast '||v_due||'.',v_due,v_actor,v_ids);
  RETURN r||jsonb_build_object('dueOn',v_due);
END $f$;

CREATE FUNCTION public.gridex_decide_customer_withdrawal_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_decision text, p_reason text, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $f$
DECLARE w public.customer_cases%rowtype; c public.customer_contracts%rowtype; s public.customer_withdrawal_settlements%rowtype; q public.supplier_switch_requests%rowtype;
  v_change uuid; v_choice text; r jsonb; v_supplied boolean; v_prior text; v_next text; v_switches integer:=0; v_refund jsonb; v_message text;
BEGIN
  PERFORM gridex_billing_source.require_supply_contract_change_caller_v1(p_company_id);
  IF p_actor_user_id IS NULL OR p_customer_id IS NULL OR p_contract_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('valid','invalid')
     OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'customer_withdrawal_decision_invalid' USING ERRCODE='22023'; END IF;
  PERFORM FROM public.customers WHERE id=p_customer_id AND company_id=p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer_withdrawal_not_found' USING ERRCODE='P0002'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_contract_id::text,0));
  SELECT * INTO c FROM public.customer_contracts WHERE id=p_contract_id AND company_id=p_company_id AND customer_id=p_customer_id FOR UPDATE;
  SELECT * INTO w FROM public.customer_cases WHERE id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,p_contract_id) AND customer_id=p_customer_id FOR UPDATE;
  IF c.id IS NULL OR w.id IS NULL THEN RAISE EXCEPTION 'customer_withdrawal_not_found' USING ERRCODE='P0002'; END IF;
  v_prior:=w.metadata->'withdrawalDecision'->>'decision';
  IF v_prior=p_decision AND w.status IN ('resolved','cancelled','closed') THEN
    RETURN jsonb_build_object('status','decided','decision',p_decision,'existing',true,'caseId',w.id,'decisionId',w.metadata->'withdrawalDecision'->>'id','message','Beslutet är redan sparat.'); END IF;
  SELECT * INTO s FROM public.customer_withdrawal_settlements x WHERE x.company_id=p_company_id AND x.contract_id=p_contract_id FOR UPDATE;
  SELECT x.id,cw.decision INTO v_change,v_choice FROM public.customer_supply_contract_changes x JOIN public.customer_supply_contract_change_withdrawals cw ON cw.change_id=x.id AND cw.company_id=x.company_id
   WHERE x.company_id=p_company_id AND x.new_contract_id=p_contract_id;
  v_supplied:=gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id,p_contract_id);

  IF p_decision='invalid' THEN
    IF c.status='cancelled' THEN
      RETURN jsonb_build_object('status','refused','message','Avtalet är redan avslutat och kan inte fortsätta. Upprätta ett nytt avtal om kunden vill ha kvar elen hos er.'); END IF;
    IF s.status IN ('charge','none') THEN
      RETURN jsonb_build_object('status','refused','message','Beslutet om vad kunden ska betala för levererad el är redan godkänt. Ångern gäller därför.'); END IF;
    r:=CASE WHEN v_change IS NOT NULL AND v_choice IS DISTINCT FROM 'withdrawal_invalid'
        THEN public.gridex_decide_withdrawn_supply_contract_v1(p_company_id,v_change,'withdrawal_invalid',p_reason,p_actor_user_id)
      WHEN s.status='open' THEN public.gridex_decide_withdrawal_settlement_v1(p_company_id,p_customer_id,p_contract_id,'released',p_reason,p_actor_user_id) END;
    IF r->>'status'='refused' THEN RETURN jsonb_build_object('status','refused','message',r->>'message'); END IF;
  ELSE
    IF v_choice='withdrawal_invalid' THEN
      RETURN jsonb_build_object('status','refused','message','Det är redan beslutat att det nya avtalet fortsätter efter avtalsbytet. Avsluta avtalet i det vanliga flödet.'); END IF;
    IF v_supplied AND c.status<>'cancelled' THEN
      -- Elen har börjat levereras: frågan om ersättning öppnas, även när ett tidigare nej ändras.
      IF s.id IS NULL OR s.status='released' THEN
        UPDATE public.customer_withdrawal_settlements SET customer_case_id=NULL WHERE id=s.id;
        w.status:='action_required';
        PERFORM gridex_billing_source.open_withdrawal_settlement_v1(w);
      END IF;
    ELSE
      -- Samma väg som övriga stopp av ett byte (lib/operations/switchLifecycleBlocks.ts), men bara det ångrade avtalets.
      FOR q IN SELECT * FROM public.supplier_switch_requests x WHERE x.company_id=p_company_id AND x.customer_id=p_customer_id
          AND x.status IN ('draft','queued','submitted','accepted','manual_followup_required')
          AND (p_contract_id IN (x.contract_id,x.customer_contract_id) OR (x.contract_id IS NULL AND x.customer_contract_id IS NULL AND x.metering_point_id=c.metering_point_id))
          ORDER BY x.id LOOP
        v_next:=CASE WHEN q.status IN ('draft','queued') THEN 'cancelled_before_start' ELSE 'cancellation_requested' END;
        PERFORM public.gridex_transition_supplier_switch_v1(p_company_id,q.id,jsonb_build_object('status',v_next,'failure_reason','Kunden har ångrat avtalet.','pause_reason','Kunden har ångrat avtalet.',
            'paused_at',now(),'paused_by',p_actor_user_id,'lifecycle_blocked',true,'lifecycle_block_source','customer_case','lifecycle_block_id',w.id,'updated_by',p_actor_user_id)
            ||CASE WHEN v_next='cancelled_before_start' THEN jsonb_build_object('failed_at',now()) ELSE '{}'::jsonb END,
          jsonb_build_object('event_type','lifecycle_blocked','event_status',v_next,'message',CASE WHEN v_next='cancellation_requested'
            THEN 'Leverantörsbytet är pausat och behöver annullering mot nätägare.' ELSE 'Leverantörsbytet är stoppat innan fortsatt handläggning.' END,
            'payload',jsonb_build_object('customerCaseId',w.id,'contractId',p_contract_id),'created_by',p_actor_user_id));
        v_switches:=v_switches+1;
      END LOOP;
      -- Ett avtal som redan har avslutats eller löpt ut avslutas inte en gång till.
      IF c.status NOT IN ('cancelled','terminated','expired') THEN
        PERFORM public.gridex_register_customer_lifecycle_decision_v1(p_company_id,p_customer_id,p_actor_user_id,'withdrawal','contract',p_contract_id,
          coalesce(w.withdrawal_requested_at,w.created_at),'Kunden har ångrat avtalet. '||btrim(p_reason));
      END IF;
      -- Samma spärr som kundkortets registrering av ånger (gridex_register_contract_withdrawal_case_v1).
      UPDATE public.billing_underlays u SET readiness_status='blocked',billing_blocked_by_case_id=w.id,failure_reason='Kunden har ångrat avtalet.',updated_by=p_actor_user_id,updated_at=now()
       WHERE u.company_id=p_company_id AND u.customer_id=p_customer_id AND coalesce(u.customer_contract_id,u.contract_id)=p_contract_id
         AND (u.contract_id IS NULL OR u.customer_contract_id IS NULL OR u.contract_id=u.customer_contract_id)
         AND u.status='validated' AND u.readiness_status='ready' AND u.invoice_export_run_id IS NULL AND u.invoice_export_locked_at IS NULL;
    END IF;
  END IF;

  PERFORM gridex_billing_source.close_customer_withdrawal_v1(p_company_id,p_contract_id,p_decision,p_reason,p_actor_user_id);
  IF p_decision='valid' THEN v_refund:=gridex_billing_source.refund_withdrawn_contract_v1(p_company_id,p_contract_id,p_actor_user_id); END IF;
  SELECT * INTO w FROM public.customer_cases WHERE id=w.id;
  v_message:=CASE WHEN p_decision='invalid' THEN 'Ångern gäller inte. '||CASE WHEN c.status IN ('signed','active') THEN 'Avtalet fortsätter att gälla och spärren är hävd.' ELSE 'Spärren är hävd.' END
        ||CASE WHEN EXISTS (SELECT FROM public.powers_of_attorney p WHERE p.company_id=p_company_id AND p.customer_id=p_customer_id AND p_contract_id IN (p.contract_id,p.customer_contract_id) AND p.revoked_at IS NOT NULL)
          AND NOT v_supplied THEN ' Fullmakten är återkallad. Kunden behöver lämna en ny innan bytet kan fortsätta.' ELSE '' END
      WHEN v_supplied AND c.status<>'cancelled' THEN 'Ångern gäller och fullmakten är återkallad. Besluta om ersättningen för levererad el och avsluta leveransen enligt uppgifterna på kunden.'
      ELSE 'Ångern gäller. Avtalet är avslutat och fullmakten är återkallad.'||CASE WHEN v_switches>0 THEN ' Leverantörsbytet är stoppat. Är det redan skickat till nätägaren ska det annulleras.' ELSE '' END END
    ||CASE WHEN v_refund ? 'refundId' THEN ' Kunden har betalat. En uppgift att betala tillbaka '||replace((v_refund->>'amountIncVat')::numeric(14,2)::text,'.',',')||' kr senast '||(v_refund->>'dueOn')||' är skapad.' ELSE '' END;
  RETURN jsonb_build_object('status','decided','decision',p_decision,'existing',false,'changed',v_prior IS NOT NULL,'caseId',w.id,'decisionId',w.metadata->'withdrawalDecision'->>'id','message',v_message);
END $f$;

-- Beslut om ersättningen, eller om avtalet efter ett avtalsbyte, avgör också ångern.
CREATE FUNCTION gridex_billing_source.withdrawal_decided_by_settlement_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  PERFORM gridex_billing_source.close_customer_withdrawal_v1(NEW.company_id,NEW.contract_id,CASE WHEN NEW.status='released' THEN 'invalid' ELSE 'valid' END,
    coalesce(NEW.reason,'Beslut om det levererade avtalet.'),NEW.decided_by);
  IF NEW.status<>'released' THEN PERFORM gridex_billing_source.refund_withdrawn_contract_v1(NEW.company_id,NEW.contract_id,NEW.decided_by); END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER customer_withdrawal_settlements_decide_withdrawal_v1 AFTER UPDATE OF status ON public.customer_withdrawal_settlements
  FOR EACH ROW WHEN (OLD.status='open' AND NEW.status<>'open') EXECUTE FUNCTION gridex_billing_source.withdrawal_decided_by_settlement_v1();

-- En faktura som betalas efter ångern ska också tillbaka.
CREATE FUNCTION gridex_billing_source.refund_withdrawn_invoice_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  PERFORM gridex_billing_source.refund_withdrawn_contract_v1(NEW.company_id,k.contract_id,NULL,NEW.id) FROM gridex_invoice_groups.credit_invoice_contracts_v1(NEW.company_id,NEW.id) k
   WHERE EXISTS (SELECT FROM public.customer_cases w WHERE w.company_id=NEW.company_id AND w.customer_contract_id=k.contract_id AND w.case_type='withdrawal' AND w.metadata ? 'withdrawalDecision');
  RETURN NEW;
END $f$;
CREATE TRIGGER customer_invoices_refund_withdrawn_v1 AFTER INSERT OR UPDATE OF status ON public.customer_invoices
  FOR EACH ROW WHEN (NEW.status='paid') EXECUTE FUNCTION gridex_billing_source.refund_withdrawn_invoice_v1();

-- En kreditnota på en betald faktura för ett ångrat avtal betalas ut, när beloppet inte redan återbetalas.
CREATE FUNCTION gridex_billing_source.refund_withdrawn_credit_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE i public.customer_invoices%rowtype; w public.customer_cases%rowtype; v_contract uuid;
BEGIN
  SELECT * INTO i FROM public.customer_invoices x WHERE x.id=NEW.original_invoice_id AND x.company_id=NEW.company_id;
  IF i.id IS NULL OR (i.status<>'paid' AND i.paid_at IS NULL) THEN RETURN NEW; END IF;
  SELECT x.* INTO w FROM gridex_invoice_groups.credit_invoice_contracts_v1(NEW.company_id,i.id) k
    JOIN public.customer_cases x ON x.id=gridex_billing_source.withdrawal_case_of_contract_v1(NEW.company_id,k.contract_id)
   WHERE x.metadata->'withdrawalDecision'->>'decision'='valid' ORDER BY x.id LIMIT 1;
  v_contract:=w.customer_contract_id;
  IF v_contract IS NULL
     OR EXISTS (SELECT FROM public.customer_withdrawal_settlements s WHERE s.company_id=NEW.company_id AND s.contract_id=v_contract AND s.status='open')
     OR EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations a WHERE a.company_id=NEW.company_id AND a.credit_note_id=NEW.id AND a.released_at IS NULL)
     -- Redan återbetald: noten själv, eller hela fakturan. En återbetalning för en annan kreditnota på samma faktura räknas inte.
     OR EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=NEW.company_id AND f.status<>'cancelled' AND (f.source_id=NEW.id OR NEW.id=ANY(f.credit_note_ids)
       OR (i.id=ANY(f.invoice_ids) AND NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id=f.company_id AND n.id=f.source_id)))) THEN RETURN NEW; END IF;
  PERFORM gridex_invoice_groups.request_customer_refund_v1(NEW.company_id,i.customer_id,v_contract,'withdrawal',NEW.id,-NEW.amount_inc_vat,
    'Kunden har ångrat avtalet och har betalat fakturan som krediterats.',(coalesce(w.withdrawal_requested_at,w.created_at) AT TIME ZONE 'Europe/Stockholm')::date+14,NEW.issued_by,ARRAY[i.id]);
  RETURN NEW;
END $f$;
CREATE CONSTRAINT TRIGGER single_credit_notes_refund_withdrawn_v1 AFTER INSERT ON gridex_invoice_groups.single_credit_notes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.refund_withdrawn_credit_v1();

-- Uppgiften är spärren för nya byten. Den blir klar bara genom beslutet.
CREATE FUNCTION public.gridex_guard_withdrawal_followup_task_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE v_contract uuid;
BEGIN
  IF NOT pg_input_is_valid(coalesce(OLD.metadata->>'contractId',''),'uuid') THEN RETURN NEW; END IF;
  v_contract:=(OLD.metadata->>'contractId')::uuid;
  IF NEW.metadata->>'contractId' IS DISTINCT FROM OLD.metadata->>'contractId' OR NEW.task_type IS DISTINCT FROM OLD.task_type THEN
    RAISE EXCEPTION 'withdrawal_followup_requires_decision' USING ERRCODE='23514'; END IF;
  IF NEW.status IN ('open','in_progress','blocked')
     -- gridex_close_customer_lifecycle_v1 avbryter alla uppgifter när kunden avslutas eller flyttar. Ärendet är kvar för beslut.
     OR (NEW.status='cancelled' AND EXISTS (SELECT FROM public.customers k WHERE k.id=OLD.customer_id AND k.company_id=OLD.company_id AND k.status IN ('archived','moved','terminated')))
     OR EXISTS (SELECT FROM public.customer_contracts c WHERE c.id=v_contract AND c.company_id=OLD.company_id AND c.status='cancelled' AND c.termination_reason='customer_withdrawal')
     OR NOT EXISTS (SELECT FROM public.customer_cases w WHERE w.company_id=OLD.company_id AND w.customer_contract_id=v_contract AND w.case_type='withdrawal'
       AND w.status NOT IN ('resolved','cancelled','closed')) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'withdrawal_followup_requires_decision' USING ERRCODE='23514',
    HINT='Besluta på avtalet på kundkortet om ångern gäller eller inte.';
END $f$;
CREATE TRIGGER customer_operation_tasks_withdrawal_decision_v1 BEFORE UPDATE OF status,metadata,task_type ON public.customer_operation_tasks
  FOR EACH ROW WHEN (OLD.task_type='customer_withdrawal_followup' AND OLD.status IN ('open','in_progress','blocked')) EXECUTE FUNCTION public.gridex_guard_withdrawal_followup_task_v1();

-- Ett ångerärende som väntar på personalens beslut stängs inte på annat sätt.
CREATE FUNCTION public.gridex_guard_withdrawal_case_closure_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $f$
BEGIN
  RAISE EXCEPTION 'withdrawal_case_requires_decision' USING ERRCODE='23514', HINT='Besluta på avtalet på kundkortet om ångern gäller eller inte.';
END $f$;
CREATE TRIGGER customer_cases_withdrawal_decision_v1 BEFORE UPDATE OF status,metadata ON public.customer_cases
  FOR EACH ROW WHEN (OLD.case_type='withdrawal' AND OLD.metadata->>'pendingStaffDecision'='true' AND NOT NEW.metadata ? 'withdrawalDecision'
    AND (NEW.status IN ('resolved','cancelled','closed') OR NEW.metadata->>'pendingStaffDecision' IS DISTINCT FROM 'true')) EXECUTE FUNCTION public.gridex_guard_withdrawal_case_closure_v1();

DO $grants$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig,n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='gridex_billing_source' AND p.proname IN ('withdrawn_contract_supplied_v1','withdrawal_case_of_contract_v1','close_customer_withdrawal_v1','refund_withdrawn_contract_v1',
        'withdrawal_decided_by_settlement_v1','refund_withdrawn_invoice_v1','refund_withdrawn_credit_v1'))
      OR (n.nspname='public' AND p.proname IN ('gridex_decide_customer_withdrawal_v1','gridex_guard_withdrawal_followup_task_v1','gridex_guard_withdrawal_case_closure_v1')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.sig);
  END LOOP;
END $grants$;
GRANT EXECUTE ON FUNCTION public.gridex_decide_customer_withdrawal_v1(uuid,uuid,uuid,text,text,uuid) TO service_role;
COMMENT ON FUNCTION public.gridex_decide_customer_withdrawal_v1(uuid,uuid,uuid,text,text,uuid) IS
  'Personalens beslut om en ånger gäller. Stänger ärende och uppgift, stoppar byte, avslutar avtal och lägger upp återbetalning.';
COMMIT;
