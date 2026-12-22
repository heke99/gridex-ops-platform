-- Ånger av ett avtal som redan levereras: personalens registrering och ersättningen för levererad el.
-- Framåtmigrering; inga tidigare migreringar ändras.
--
-- 1. gridex_register_staff_withdrawal_v1: ånger som kommit per telefon, brev eller e-post registreras på avtalet
--    med dagen då kunden lämnade eller sände meddelandet (lag 2005:59 2 kap. 10 § fjärde stycket). Samma prövning,
--    ärende, spärr och kvitto som portalen och länken (gridex_register_customer_withdrawal_core_v1).
-- 2. customer_withdrawal_settlements: ett beslut per ångrat avtal med levererad el (2 kap. 15 § 4). Så länge inget är
--    beslutat faktureras inga nya dagar enligt avtalet. Ersättning får tas ut bara när båda bevisen finns:
--      * kundens uttryckliga begäran om leverans under ångerfristen (signing_early_start_choice_v1, sparad före
--        underskriften, för det försök som signerades),
--      * godkänd ångerinformation före underskriften (gridex_withdrawal_information_proof_v1).
--    Annars är ersättningen 0 kr. Databasen avgör; personalen godkänner och kan alltid välja 0 kr, aldrig tvärtom.
-- 3. Vid ersättning delas leveransraden dagen då kunden ångrade sig, på samma sätt som vid ett avtalsbyte
--    (20261222980000, origin 'withdrawal', samma avtal på båda sidor). Delen före ångern faktureras i den vanliga
--    motorn med avtalets pris, bara energidelen (lib/pricing/engine.ts). Dagarna från ångern faktureras aldrig
--    enligt det ångrade avtalet.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL check_function_bodies = on;

ALTER TABLE public.customer_supply_contract_changes
  DROP CONSTRAINT customer_supply_contract_changes_distinct_contracts,
  DROP CONSTRAINT customer_supply_contract_changes_month_start,
  DROP CONSTRAINT customer_supply_contract_changes_origin_check,
  ADD CONSTRAINT customer_supply_contract_changes_origin_check CHECK (origin IN ('contract_signed','staff','withdrawal')),
  ADD CONSTRAINT customer_supply_contract_changes_distinct_contracts CHECK ((origin = 'withdrawal') = (old_contract_id = new_contract_id)),
  ADD CONSTRAINT customer_supply_contract_changes_month_start CHECK (effective_on IS NULL OR origin = 'withdrawal' OR extract(day FROM effective_on) = 1);
DROP INDEX public.customer_supply_contract_changes_new_contract_uidx;
CREATE UNIQUE INDEX customer_supply_contract_changes_new_contract_uidx ON public.customer_supply_contract_changes (company_id, new_contract_id)
  WHERE status <> 'cancelled' AND origin <> 'withdrawal';

CREATE TABLE public.customer_withdrawal_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES public.customer_contracts(id) ON DELETE CASCADE,
  customer_case_id uuid REFERENCES public.customer_cases(id) ON DELETE SET NULL,
  received_on date NOT NULL,
  -- open: väntar på beslut. charge: ersättning. none: 0 kr. released: ångern gällde inte. superseded: tidigare avtalet åter.
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','charge','none','released','superseded')),
  charge_period_id uuid REFERENCES public.customer_supply_periods(id) ON DELETE SET NULL,
  basis jsonb,
  reason text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_withdrawal_settlements_contract_key UNIQUE (company_id, contract_id),
  CONSTRAINT customer_withdrawal_settlements_decided CHECK ((status = 'open') = (decided_at IS NULL)
    AND (status NOT IN ('charge','none') OR (basis IS NOT NULL AND decided_by IS NOT NULL AND reason IS NOT NULL))),
  CONSTRAINT customer_withdrawal_settlements_entitled CHECK (status <> 'charge' OR (basis->'entitled') = 'true'::jsonb)
);
CREATE INDEX customer_withdrawal_settlements_customer_idx ON public.customer_withdrawal_settlements (company_id, customer_id);
CREATE INDEX customer_withdrawal_settlements_period_idx ON public.customer_withdrawal_settlements (charge_period_id) WHERE charge_period_id IS NOT NULL;
COMMENT ON TABLE public.customer_withdrawal_settlements IS
  'Beslut om ersättning för el levererad före ånger (lag 2005:59 2 kap. 15 §). Utan beslut faktureras inga nya dagar enligt avtalet.';
ALTER TABLE public.customer_withdrawal_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_withdrawal_settlements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_withdrawal_settlements TO service_role;
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
SELECT t,'tenant','Avtalsbyte och ånger på en pågående leverans; company_id NOT NULL. Skrivs bara av security definer-funktioner.',NULL,'migration:20261222982000'
  FROM unnest(ARRAY['customer_supply_contract_changes','customer_supply_contract_change_withdrawals','customer_withdrawal_settlements']) t
ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION pg_temp.withdrawal_start_patch(p_function regprocedure, p_anchor text, p_replacement text, p_count integer) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v_def text := pg_get_functiondef(p_function); v_hits integer;
BEGIN
  v_hits := (length(v_def)-length(replace(v_def,p_anchor,'')))/length(p_anchor);
  IF v_hits <> p_count THEN
    RAISE EXCEPTION 'withdrawal_start_preimage_changed:%:% (% i stället för %)', p_function, left(p_anchor,60), v_hits, p_count USING ERRCODE='55000';
  END IF;
  EXECUTE replace(v_def,p_anchor,p_replacement);
END $f$;

DO $patch$
DECLARE
  core regprocedure := 'public.gridex_register_customer_withdrawal_core_v1(text,uuid,uuid,uuid,uuid,timestamptz,jsonb,text)';
BEGIN
  PERFORM pg_temp.withdrawal_start_patch(core,$a$case when p_channel = 'portal' then 'kundportalen' else$a$,
    $a$case when p_channel = 'portal' then 'kundportalen' when p_channel = 'staff' then 'kundtjänst' else$a$,1);
  PERFORM pg_temp.withdrawal_start_patch(core,$a$case when p_channel = 'portal' then 'customer_portal_withdrawal_v1' else$a$,
    $a$case when p_channel = 'portal' then 'customer_portal_withdrawal_v1' when p_channel = 'staff' then 'customer_staff_withdrawal_v1' else$a$,1);
  PERFORM pg_temp.withdrawal_start_patch(core,$a$p_channel not in ('portal', 'signing_page') or (v_portal and p_actor_user_id is null)$a$,
    $a$p_channel not in ('portal', 'signing_page', 'staff') or (p_channel <> 'signing_page' and p_actor_user_id is null)$a$,1);
  PERFORM pg_temp.withdrawal_start_patch(core,$a$case when v_portal then 'portal_withdrawal_received' else$a$,
    $a$case when v_portal then 'portal_withdrawal_received' when p_channel = 'staff' then 'staff_withdrawal_received' else$a$,1);
  -- Delningen vid ånger är inget avtalsbyte: ett senare ärende får inte läsa den som ett.
  PERFORM pg_temp.withdrawal_start_patch('gridex_billing_source.withdrawal_of_supply_contract_change_v1()',
    $a$AND x.status<>'cancelled' AND (x.new_contract_id=$a$,$a$AND x.status<>'cancelled' AND x.origin<>'withdrawal' AND (x.new_contract_id=$a$,1);
  -- Ett ångrat avtal binder inte kunden, oavsett hur leveransen började.
  PERFORM pg_temp.withdrawal_start_patch('gridex_billing_source.assess_supply_contract_change_v1(uuid,uuid,uuid,date,date)',
    $a$AND w.decision IS DISTINCT FROM 'withdrawal_invalid')$a$,
    $a$AND w.decision IS DISTINCT FROM 'withdrawal_invalid')
      AND NOT EXISTS (SELECT FROM public.customer_withdrawal_settlements s WHERE s.company_id=p_company_id AND s.contract_id=old_c.id AND s.status<>'released')$a$,1);
  -- Delen före ångern har samma avtal som den pågående raden, så avtalet kan vara aktivt.
  PERFORM pg_temp.withdrawal_start_patch('gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)',
    $a$contract.status='terminated' AND (contract.status_reason_code='contract_change' OR contract.termination_reason='supply_end')$a$,
    $a$(contract.status='terminated' AND (contract.status_reason_code='contract_change' OR contract.termination_reason='supply_end')
      OR contract.status IN ('active','terminated') AND EXISTS (SELECT FROM public.customer_supply_contract_changes w
        WHERE w.closed_period_id=period.id AND w.company_id=period.company_id AND w.origin='withdrawal'))$a$,1);
  -- Ersättningen beslutas innan ett nytt avtal tar över leveransraden; annars går delen före ångern inte att skilja ut.
  PERFORM pg_temp.withdrawal_start_patch('gridex_billing_source.supply_contract_change_message_v1(text,date)',$a$    WHEN 'not_due' THEN$a$,
    $a$    WHEN 'waiting_for_withdrawal' THEN 'Bytet väntar på att du beslutar vad kunden ska betala för el enligt det ångrade avtalet.'
    WHEN 'not_due' THEN$a$,1);
  PERFORM pg_temp.withdrawal_start_patch('gridex_billing_source.apply_supply_contract_change_v1(uuid,uuid,uuid)',
    $a$  change_at:=c.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm';$a$,
    $a$  IF EXISTS (SELECT FROM public.customer_withdrawal_settlements s WHERE s.company_id=p_company_id AND s.contract_id=c.old_contract_id AND s.status='open') THEN
    UPDATE public.customer_supply_contract_changes SET result_code='waiting_for_withdrawal',checked_at=now(),
      result_message=gridex_billing_source.supply_contract_change_message_v1('waiting_for_withdrawal',NULL) WHERE id=c.id RETURNING * INTO c;
    RETURN jsonb_build_object('status','planned','changeId',c.id,'effectiveOn',c.effective_on,'code','waiting_for_withdrawal','message',c.result_message);
  END IF;
  change_at:=c.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm';$a$,1);
  PERFORM pg_temp.withdrawal_start_patch('public.gridex_decide_withdrawn_supply_contract_v1(uuid,uuid,text,text,uuid)',
    $a$  IF p_decision='withdrawal_invalid' AND NOT EXISTS ($a$,
    $a$  IF p_decision IN ('restore_old','withdrawal_invalid') AND EXISTS (SELECT FROM public.customer_withdrawal_settlements s
      WHERE s.company_id=p_company_id AND s.contract_id=c.new_contract_id AND s.status IN ('charge','none')) THEN
    RETURN jsonb_build_object('status','refused','decision',w.decision,'message','Beslutet om vad kunden ska betala för levererad el är redan godkänt. Välj nytt avtal eller avsluta leveransen.'); END IF;
  IF p_decision='withdrawal_invalid' AND NOT EXISTS ($a$,1);
END $patch$;
DROP FUNCTION pg_temp.withdrawal_start_patch(regprocedure,text,text,integer);

-- ---------------------------------------------------------------------------------------------------
-- Personalens registrering
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION public.gridex_register_staff_withdrawal_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid,
  p_received_at timestamptz, p_received_channel text, p_note text, p_details jsonb, p_legal_basis text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb; v_signed_on date;
BEGIN
  IF p_received_channel IS NULL OR p_received_channel NOT IN ('phone','letter','email','other') OR length(coalesce(p_note,''))>1000
     OR p_received_at IS NULL OR p_received_at>now() THEN
    RAISE EXCEPTION 'staff_withdrawal_invalid_input' USING ERRCODE='22023'; END IF;
  SELECT (c.signed_at AT TIME ZONE 'Europe/Stockholm')::date INTO v_signed_on FROM public.customer_contracts c
   WHERE c.id=p_contract_id AND c.company_id=p_company_id AND c.customer_id=p_customer_id;
  IF (p_received_at AT TIME ZONE 'Europe/Stockholm')::date<v_signed_on THEN
    RAISE EXCEPTION 'staff_withdrawal_before_signing' USING ERRCODE='22023'; END IF;
  result:=public.gridex_register_customer_withdrawal_core_v1('staff',p_company_id,p_customer_id,p_contract_id,p_actor_user_id,p_received_at,p_details,p_legal_basis);
  IF result->'existing'='false'::jsonb THEN
    INSERT INTO public.customer_case_events(company_id,customer_case_id,customer_id,event_type,event_status,message,payload,created_by)
    VALUES(p_company_id,(result->>'caseId')::uuid,p_customer_id,'staff_withdrawal_message','info',
      'Kunden lämnade meddelandet '||CASE p_received_channel WHEN 'phone' THEN 'per telefon' WHEN 'letter' THEN 'per brev' WHEN 'email' THEN 'per e-post' ELSE 'på annat sätt' END
        ||' '||(p_received_at AT TIME ZONE 'Europe/Stockholm')::date||'.'||coalesce(' '||nullif(btrim(p_note),''),''),
      jsonb_build_object('receivedChannel',p_received_channel,'receivedOn',(p_received_at AT TIME ZONE 'Europe/Stockholm')::date),p_actor_user_id);
    UPDATE public.customer_cases SET metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('receivedChannel',p_received_channel)
     WHERE id=(result->>'caseId')::uuid AND company_id=p_company_id AND NOT (result->'caseAttached')::boolean;
  END IF;
  RETURN result;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- Ångrat avtal med levererad el: öppna beslutet och stoppa faktureringen
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION gridex_billing_source.open_withdrawal_settlement_v1(p_case public.customer_cases) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_id uuid; v_day date:=(coalesce(p_case.withdrawal_requested_at,p_case.created_at,now()) AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  IF p_case.case_type IS DISTINCT FROM 'withdrawal' OR p_case.customer_contract_id IS NULL OR p_case.status IN ('resolved','cancelled','closed')
    OR NOT EXISTS (SELECT FROM public.customer_supply_periods p WHERE p.company_id=p_case.company_id AND p.customer_id=p_case.customer_id
      AND p.contract_id=p_case.customer_contract_id AND p.status IN ('active','ending','ended') AND p.market_start_at IS NOT NULL) THEN RETURN; END IF;
  INSERT INTO public.customer_withdrawal_settlements AS s (company_id,customer_id,contract_id,customer_case_id,received_on)
  VALUES(p_case.company_id,p_case.customer_id,p_case.customer_contract_id,p_case.id,v_day)
  ON CONFLICT (company_id,contract_id) DO UPDATE SET status='open',customer_case_id=EXCLUDED.customer_case_id,received_on=EXCLUDED.received_on,
    basis=NULL,reason=NULL,decided_by=NULL,decided_at=NULL,charge_period_id=NULL,created_at=now()
    WHERE s.status='released' AND s.customer_case_id IS DISTINCT FROM EXCLUDED.customer_case_id
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN; END IF;
  PERFORM gridex_billing_source.recheck_supply_values_v1(p.company_id,p.id,p.market_start_at) FROM public.customer_supply_periods p
   WHERE p.company_id=p_case.company_id AND p.contract_id=p_case.customer_contract_id;
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata)
  SELECT p_case.company_id,p_case.customer_id,c.metering_point_id,'withdrawal_settlement','open','high','Ånger efter leveransstart: besluta om ersättning',
    'Kunden har ångrat ett avtal som levereras. Faktureringen enligt avtalet är stoppad tills du har godkänt vad kunden ska betala för el som levererats före ångern. '
    ||'Öppna avtalet på kundkortet.',now()+interval '1 day',jsonb_build_object('contract_id',c.id,'withdrawal_settlement_id',v_id,'customer_case_id',p_case.id)
  FROM public.customer_contracts c WHERE c.id=p_case.customer_contract_id AND c.company_id=p_case.company_id;
END $$;

CREATE FUNCTION gridex_billing_source.withdrawal_settlement_of_case_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN PERFORM gridex_billing_source.open_withdrawal_settlement_v1(NEW); RETURN NEW; END $$;
CREATE TRIGGER customer_cases_withdrawal_settlement_v1 AFTER INSERT OR UPDATE OF case_type, customer_contract_id ON public.customer_cases
  FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.withdrawal_settlement_of_case_v1();

-- Började leveransen trots en öppen ånger gäller samma stopp.
CREATE FUNCTION gridex_billing_source.withdrawal_settlement_of_supply_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM gridex_billing_source.open_withdrawal_settlement_v1(w) FROM public.customer_cases w
   WHERE w.company_id=NEW.company_id AND w.customer_id=NEW.customer_id AND w.customer_contract_id=NEW.contract_id AND w.case_type='withdrawal'
     AND w.status NOT IN ('resolved','cancelled','closed');
  RETURN NEW;
END $$;
CREATE TRIGGER customer_supply_periods_withdrawal_settlement_v1 AFTER INSERT OR UPDATE OF status, contract_id ON public.customer_supply_periods
  FOR EACH ROW WHEN (NEW.contract_id IS NOT NULL AND NEW.status='active') EXECUTE FUNCTION gridex_billing_source.withdrawal_settlement_of_supply_v1();

-- Valet efter ett avtalsbyte (20261222981000) avslutar också ersättningsfrågan när avtalet fortsätter eller det tidigare återförs.
CREATE FUNCTION gridex_billing_source.settle_withdrawn_contract_change_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_contract uuid; v_status text;
BEGIN
  SELECT x.new_contract_id INTO v_contract FROM public.customer_supply_contract_changes x WHERE x.id=NEW.change_id AND x.company_id=NEW.company_id;
  SELECT s.status INTO v_status FROM public.customer_withdrawal_settlements s WHERE s.company_id=NEW.company_id AND s.contract_id=v_contract FOR UPDATE;
  IF v_status IN ('charge','none') THEN RAISE EXCEPTION 'withdrawal_settlement_already_decided' USING ERRCODE='23514'; END IF;
  UPDATE public.customer_withdrawal_settlements SET status=CASE NEW.decision WHEN 'restore_old' THEN 'superseded' ELSE 'released' END,
    reason=NEW.reason,decided_by=NEW.decided_by,decided_at=NEW.decided_at WHERE company_id=NEW.company_id AND contract_id=v_contract AND status='open';
  UPDATE public.customer_operation_tasks SET status='done',resolved_at=now(),updated_at=now(),updated_by=NEW.decided_by
   WHERE company_id=NEW.company_id AND customer_id=NEW.customer_id AND task_type='withdrawal_settlement' AND status IN ('open','in_progress','blocked')
     AND metadata->>'contract_id'=v_contract::text;
  RETURN NEW;
END $$;
CREATE TRIGGER withdrawn_contract_change_settlement_v1 AFTER UPDATE OF decision ON public.customer_supply_contract_change_withdrawals
  FOR EACH ROW WHEN (NEW.decision IN ('restore_old','withdrawal_invalid')) EXECUTE FUNCTION gridex_billing_source.settle_withdrawn_contract_change_v1();

-- En redan utfärdad faktura behåller sitt underlag, så att den kan krediteras.
CREATE FUNCTION gridex_billing_source.already_invoiced_window_v1(p_company_id uuid, p_periods uuid[], p_start timestamptz, p_end timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id
    WHERE u.company_id=p_company_id AND u.supply_period_id=ANY(p_periods) AND u.invoice_export_locked_at IS NOT NULL AND u.status<>'cancelled'
      AND (b.source_basis->>'start')::timestamptz<=p_start AND p_end<=(b.source_basis->>'end')::timestamptz)
$$;

CREATE OR REPLACE FUNCTION gridex_received_sources.billing_supply_basis_v1(p_company_id uuid, p_period_id uuid, p_start timestamptz, p_end timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE root uuid; part record; s public.customer_withdrawal_settlements%rowtype; held boolean:=false;
BEGIN
  SELECT p.contract_id,p.market_start_at INTO part FROM public.customer_supply_periods p WHERE p.id=p_period_id AND p.company_id=p_company_id;
  root:=coalesce((SELECT x.supply_period_id FROM public.customer_supply_contract_changes x
    WHERE x.closed_period_id=p_period_id AND x.company_id=p_company_id AND x.status='applied'),p_period_id);
  -- Avtalet är ångrat. Bara den godkända delen före ångern faktureras, och bara om ersättning får tas ut.
  SELECT * INTO s FROM public.customer_withdrawal_settlements x
   WHERE x.company_id=p_company_id AND x.contract_id=part.contract_id AND x.status IN ('open','charge','none');
  IF FOUND AND p_end>part.market_start_at THEN
    IF s.status='charge' AND s.charge_period_id=p_period_id AND p_end<=(s.received_on::timestamp AT TIME ZONE 'Europe/Stockholm') THEN
      RETURN gridex_received_sources.billing_supply_basis_with_change_v1(p_company_id,p_period_id,p_start,p_end);
    END IF;
    held:=true;
  END IF;
  -- Ånger efter ett verkställt avtalsbyte (20261222981000).
  held:=held OR EXISTS (SELECT FROM public.customer_supply_contract_changes x
      JOIN public.customer_supply_contract_change_withdrawals w ON w.change_id=x.id AND w.company_id=x.company_id
      WHERE x.supply_period_id=root AND x.company_id=p_company_id AND x.status='applied'
        AND (w.decision IS NULL OR w.decision IN ('new_contract','end_supply'))
        AND (x.applied_image->>'market_start_at')::timestamptz<p_end
        AND NOT EXISTS (SELECT FROM public.customer_supply_contract_changes later WHERE later.supply_period_id=root AND later.company_id=p_company_id
          AND later.status='applied' AND later.origin<>'withdrawal' AND later.effective_on>x.effective_on
          AND (later.applied_image->>'market_start_at')::timestamptz<=p_start));
  IF held AND NOT gridex_billing_source.already_invoiced_window_v1(p_company_id,ARRAY[root,p_period_id],p_start,p_end) THEN RETURN NULL; END IF;
  RETURN gridex_received_sources.billing_supply_basis_with_change_v1(p_company_id,p_period_id,p_start,p_end);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- Bedömning och beslut
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION gridex_billing_source.assess_withdrawal_settlement_v1(s public.customer_withdrawal_settlements) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c public.customer_contracts%rowtype; e record; p public.customer_supply_periods%rowtype; v_proof text; v_attempt text; v_until timestamptz;
  v_from timestamptz; v_to timestamptz; v_kwh jsonb; v_total numeric; v_invoices jsonb; v_reasons text[]:='{}';
BEGIN
  SELECT * INTO c FROM public.customer_contracts WHERE id=s.contract_id AND company_id=s.company_id;
  v_until:=s.received_on::timestamp AT TIME ZONE 'Europe/Stockholm';
  -- Kundens val för det försök som signerades: det sista som sparades före underskriften.
  v_attempt:=coalesce(c.signature_snapshot->>'signature_request_id',c.metadata->>'signature_request_id');
  SELECT x.id,x.captured_at,x.evidence_snapshot->>'text_version' AS text_version,x.evidence_snapshot->'requested'='true'::jsonb AS requested INTO e
    FROM public.customer_contract_evidence x WHERE x.company_id=s.company_id AND x.customer_contract_id=s.contract_id
     AND x.evidence_type='signing_early_start_choice_v1' AND x.evidence_snapshot->>'signature_request_id'=v_attempt
     AND x.evidence_snapshot->>'contract_id'=s.contract_id::text AND x.evidence_snapshot->>'company_id'=s.company_id::text
     AND x.captured_at<=c.signed_at ORDER BY x.captured_at DESC,x.id LIMIT 1;
  v_proof:=public.gridex_withdrawal_information_proof_v1(s.company_id,ARRAY[s.contract_id])->>(s.contract_id::text);
  IF e.requested IS NOT TRUE THEN v_reasons:=v_reasons||'early_start_not_requested'::text; END IF;
  IF v_proof IS NULL THEN v_reasons:=v_reasons||'information_not_proven'::text; END IF;

  -- Den senaste leveransdelen med avtalet, till dagen då kunden ångrade sig. Ångerdagen själv räknas inte.
  SELECT * INTO p FROM public.customer_supply_periods x WHERE x.company_id=s.company_id AND x.contract_id=s.contract_id AND x.customer_id=s.customer_id
    AND x.market_start_at IS NOT NULL AND x.status IN ('active','ending','ended') AND x.market_start_at<v_until ORDER BY x.market_start_at DESC LIMIT 1;
  IF p.id IS NOT NULL THEN
    v_from:=p.market_start_at; v_to:=least(v_until,p.market_end_at);
    SELECT coalesce(sum(m.kwh),0),coalesce(jsonb_agg(jsonb_build_object('month',m.month,'kwh',m.kwh::text) ORDER BY m.month),'[]'::jsonb) INTO v_total,v_kwh
      FROM (SELECT to_char(n.period_start AT TIME ZONE 'Europe/Stockholm','YYYY-MM') AS month,sum(n.quantity_kwh) AS kwh
        FROM public.normalized_metering_values n WHERE n.company_id=s.company_id AND n.metering_point_id=p.metering_point_id AND n.supply_period_id=p.id
          AND n.revision_status='current' AND n.direction='consumption' AND n.period_start>=v_from AND n.period_end<=v_to
          AND NOT EXISTS (SELECT FROM public.billing_underlay_items i JOIN public.billing_underlays u ON u.id=i.billing_underlay_id AND u.company_id=i.company_id
            WHERE i.company_id=n.company_id AND i.source_normalized_metering_value_id=n.id AND u.status<>'cancelled' AND u.invoice_export_locked_at IS NOT NULL)
        GROUP BY 1) m;
  ELSE v_reasons:=v_reasons||'nothing_delivered'::text; END IF;
  SELECT coalesce(jsonb_agg(DISTINCT coalesce(i.invoice_number,i.id::text)),'[]'::jsonb) INTO v_invoices
    FROM public.customer_invoices i JOIN public.billing_underlays u ON u.id=i.billing_underlay_id AND u.company_id=i.company_id
   WHERE i.company_id=s.company_id AND u.contract_id=s.contract_id AND i.status IN ('issued','sent','paid','overdue');
  RETURN jsonb_build_object('entitled',cardinality(v_reasons)=0,'reasons',to_jsonb(v_reasons),'receivedOn',s.received_on,
    'earlyStartRequestedAt',CASE WHEN e.requested THEN e.captured_at END,'earlyStartEvidenceId',CASE WHEN e.requested THEN e.id END,'informationVersion',v_proof,
    'supplyPeriodId',p.id,'deliveredFrom',(v_from AT TIME ZONE 'Europe/Stockholm')::date,'deliveredTo',((v_to-interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm')::date,
    'deliveredKwh',coalesce(v_total,0)::text,'months',coalesce(v_kwh,'[]'::jsonb),'issuedInvoices',v_invoices);
END $$;

CREATE FUNCTION public.gridex_read_withdrawal_settlements_v1(p_company_id uuid, p_customer_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('contractId',s.contract_id,'status',s.status,'receivedOn',s.received_on,
      'chargePeriodId',s.charge_period_id,'reason',s.reason,'decidedAt',s.decided_at,
      'assessment',CASE WHEN s.status='open' THEN gridex_billing_source.assess_withdrawal_settlement_v1(s) ELSE s.basis END,
      'choiceRequired',s.status='open' AND EXISTS (SELECT FROM public.customer_supply_contract_changes x
        JOIN public.customer_supply_contract_change_withdrawals w ON w.change_id=x.id AND w.company_id=x.company_id AND w.decision IS NULL
        WHERE x.company_id=s.company_id AND x.new_contract_id=s.contract_id),
      'releasable',s.status='open' AND EXISTS (SELECT FROM public.customer_contracts c WHERE c.id=s.contract_id AND c.company_id=s.company_id AND c.status<>'cancelled')
        AND NOT EXISTS (SELECT FROM public.customer_supply_contract_changes x JOIN public.customer_supply_contract_change_withdrawals w ON w.change_id=x.id
          WHERE x.company_id=s.company_id AND x.new_contract_id=s.contract_id)) ORDER BY s.created_at DESC),'[]'::jsonb)
  FROM public.customer_withdrawal_settlements s WHERE s.company_id=p_company_id AND s.customer_id=p_customer_id
$$;

CREATE FUNCTION public.gridex_decide_withdrawal_settlement_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_decision text, p_reason text, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
DECLARE s public.customer_withdrawal_settlements%rowtype; a jsonb; p public.customer_supply_periods%rowtype; w record; until_at timestamptz; h_id uuid; change_id uuid;
  before_image jsonb; market jsonb; after_image jsonb; v_message text; v_refusal text;
BEGIN
  PERFORM gridex_billing_source.require_supply_contract_change_caller_v1(p_company_id);
  IF p_actor_user_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('charge','none','released') OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'withdrawal_settlement_payload_invalid' USING ERRCODE='22023'; END IF;
  SELECT * INTO s FROM public.customer_withdrawal_settlements x WHERE x.company_id=p_company_id AND x.customer_id=p_customer_id AND x.contract_id=p_contract_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_settlement_not_found' USING ERRCODE='P0002'; END IF;
  IF s.status=p_decision THEN RETURN jsonb_build_object('status','decided','decision',s.status,'existing',true,'message','Beslutet är redan sparat.'); END IF;
  IF s.status<>'open' THEN RETURN jsonb_build_object('status','refused','message','Ett annat beslut är redan sparat.'); END IF;
  SELECT x.id,cw.decision INTO w FROM public.customer_supply_contract_changes x
    JOIN public.customer_supply_contract_change_withdrawals cw ON cw.change_id=x.id AND cw.company_id=x.company_id
   WHERE x.company_id=p_company_id AND x.new_contract_id=p_contract_id;
  IF w.id IS NOT NULL AND w.decision IS NULL THEN
    RETURN jsonb_build_object('status','refused','message','Välj först vad som ska gälla för leveransen efter ångern.'); END IF;
  a:=gridex_billing_source.assess_withdrawal_settlement_v1(s);
  until_at:=s.received_on::timestamp AT TIME ZONE 'Europe/Stockholm';

  IF p_decision='released' AND (w.id IS NOT NULL OR EXISTS (SELECT FROM public.customer_contracts c WHERE c.id=p_contract_id AND c.company_id=p_company_id AND c.status='cancelled')) THEN
    RETURN jsonb_build_object('status','refused','message','Avtalet är avslutat eller ersatt och kan inte fortsätta. Besluta om ersättningen i stället.'); END IF;
  IF p_decision='charge' THEN
    IF a->'entitled' IS DISTINCT FROM 'true'::jsonb THEN
      RETURN jsonb_build_object('status','refused','message','Kunden ska inte betala för den levererade elen. Godkänn 0 kr.'); END IF;
    SELECT * INTO p FROM public.customer_supply_periods WHERE id=(a->>'supplyPeriodId')::uuid AND company_id=p_company_id FOR UPDATE;
    IF NOT EXISTS (SELECT FROM public.customer_contracts c WHERE c.id=p_contract_id AND c.company_id=p_company_id AND c.status IN ('active','terminated'))
       OR (p.source_process='contract_change' AND p.market_end_at>until_at) THEN
      RETURN jsonb_build_object('status','refused','message','Avtalet är redan makulerat eller ersatt på leveransen, så elen före ångern kan inte faktureras automatiskt.'); END IF;
    IF EXISTS (SELECT FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id
       WHERE u.company_id=p_company_id AND u.supply_period_id=p.id AND u.status<>'cancelled' AND u.invoice_export_locked_at IS NULL) THEN
      RETURN jsonb_build_object('status','refused','message','Det finns ett färdigt underlag för leveransen som inte är fakturerat. Makulera det först.'); END IF;
  END IF;

  IF p_decision='charge' THEN
    IF p.market_end_at IS NOT NULL AND p.market_end_at<=until_at THEN h_id:=p.id;
    ELSE
      h_id:=gen_random_uuid(); change_id:=gen_random_uuid();
      before_image:=gridex_billing_source.supply_change_fields_v1(p);
      market:=gridex_billing_source.supply_change_fields_v1(gridex_billing_source.market_period_image_v1(p));
      UPDATE public.customer_supply_periods SET start_date=s.received_on,actual_start_date=s.received_on,market_start_at=until_at,updated_at=now()
       WHERE id=p.id AND company_id=p_company_id RETURNING gridex_billing_source.supply_change_fields_v1(customer_supply_periods) INTO after_image;
      INSERT INTO public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,start_date,end_date,
        actual_start_date,actual_end_date,source,source_process,source_switch_request_id,status,metadata,market_start_at,market_end_at,market_state_version)
      VALUES(h_id,p.company_id,p.customer_id,p.metering_point_id,p.contract_id,p.customer_contract_id,p.start_date,s.received_on-1,
        p.actual_start_date,s.received_on-1,'contract_change','contract_change',NULL,'ended',
        jsonb_build_object('supply_contract_change_id',change_id,'continued_by_supply_period_id',p.id,'withdrawn_contract',true),p.market_start_at,until_at,p.market_state_version);
      INSERT INTO public.customer_supply_contract_changes(id,company_id,customer_id,metering_point_id,supply_period_id,closed_period_id,old_contract_id,new_contract_id,effective_on,
        status,origin,market_image,previous_image,applied_image,requested_by,applied_by,checked_at,applied_at)
      VALUES(change_id,p.company_id,p.customer_id,p.metering_point_id,p.id,h_id,p.contract_id,p.contract_id,s.received_on,
        'applied','withdrawal',market,before_image,after_image,p_actor_user_id,p_actor_user_id,now(),now());
      -- Värden i redan bundna underlag rörs inte.
      WITH moved AS (
        UPDATE public.normalized_metering_values n SET supply_period_id=h_id,updated_at=now()
         WHERE n.company_id=p_company_id AND n.metering_point_id=p.metering_point_id AND n.supply_period_id=p.id AND n.revision_status='current' AND n.period_end<=until_at
           AND NOT EXISTS (SELECT FROM public.billing_underlay_items i JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=i.billing_underlay_id AND b.company_id=i.company_id
             WHERE i.company_id=p_company_id AND i.source_normalized_metering_value_id=n.id)
         RETURNING n.source_metering_value_id)
      UPDATE public.metering_values m SET supply_period_id=h_id WHERE m.company_id=p_company_id AND m.id IN (SELECT source_metering_value_id FROM moved);
    END IF;
  END IF;

  UPDATE public.customer_withdrawal_settlements SET status=p_decision,basis=a,reason=btrim(p_reason),decided_by=p_actor_user_id,decided_at=now(),charge_period_id=h_id WHERE id=s.id;

  IF p_decision='charge' THEN
    IF gridex_received_sources.billing_supply_basis_v1(p_company_id,h_id,(a->>'deliveredFrom')::date::timestamp AT TIME ZONE 'Europe/Stockholm',
        least(until_at,p.market_end_at))->'qualified' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'supply_contract_change_supply_basis_lost' USING ERRCODE='23514'; END IF;
    PERFORM gridex_billing_source.recheck_supply_values_v1(p_company_id,h_id,p.market_start_at);
  ELSIF p_decision='released' THEN
    PERFORM gridex_billing_source.recheck_supply_values_v1(p_company_id,x.id,x.market_start_at) FROM public.customer_supply_periods x
     WHERE x.company_id=p_company_id AND x.contract_id=p_contract_id;
  END IF;

  v_message:=CASE p_decision
    WHEN 'charge' THEN 'Kunden betalar för den el som levererades till och med '||(a->>'deliveredTo')||', enligt avtalets elpris och utan andra avgifter. Beloppet kommer med i nästa fakturaförslag.'
    WHEN 'none' THEN 'Kunden betalar inget för den levererade elen. Dagarna faktureras inte.'
    ELSE 'Avtalet fortsätter att gälla och faktureringen återupptas.' END
    ||CASE WHEN p_decision<>'released' AND jsonb_array_length(a->'issuedInvoices')>0 THEN CASE p_decision
        WHEN 'charge' THEN ' Kreditera andra avgifter än elen på redan utfärdade fakturor: ' ELSE ' Kreditera redan utfärdade fakturor för avtalet: ' END||(SELECT string_agg(n,', ') FROM jsonb_array_elements_text(a->'issuedInvoices') n)||'.' ELSE '' END;
  UPDATE public.customer_operation_tasks t SET status=CASE WHEN p_decision<>'released' AND jsonb_array_length(a->'issuedInvoices')>0 THEN 'in_progress' ELSE 'done' END,
    resolved_at=CASE WHEN p_decision<>'released' AND jsonb_array_length(a->'issuedInvoices')>0 THEN NULL ELSE now() END,description=v_message,updated_by=p_actor_user_id,updated_at=now()
   WHERE t.company_id=p_company_id AND t.customer_id=p_customer_id AND t.task_type='withdrawal_settlement' AND t.status IN ('open','in_progress','blocked')
     AND t.metadata->>'contract_id'=p_contract_id::text;
  INSERT INTO public.audit_logs(company_id,actor_user_id,actor_type,entity_type,entity_id,action,old_values,new_values,metadata)
  VALUES(p_company_id,p_actor_user_id,'user','customer_contract',p_contract_id::text,'withdrawal_settlement_decided',jsonb_build_object('status','open'),
    jsonb_build_object('status',p_decision),jsonb_build_object('withdrawal_settlement_id',s.id,'customer_id',p_customer_id,'customer_case_id',s.customer_case_id,
      'assessment',a,'reason',btrim(p_reason)));
  RETURN jsonb_build_object('status','decided','decision',p_decision,'existing',false,'message',v_message);
END $$;

-- Körningen som prövar om ofakturerade mätvärden följer också beslut utan avtalsbyte.
CREATE OR REPLACE FUNCTION public.gridex_list_supply_contract_rechecks_v1(p_limit integer)
RETURNS TABLE(company_id uuid, change_id uuid, closed_period_id uuid, supply_period_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT DISTINCT ON (due.company_id,due.change_id) due.company_id,due.change_id,due.closed_period_id,due.supply_period_id FROM (
    SELECT x.company_id,x.id AS change_id,x.closed_period_id,x.supply_period_id,x.metering_point_id FROM public.customer_supply_contract_changes x
      LEFT JOIN public.customer_supply_contract_change_withdrawals w ON w.change_id=x.id
      WHERE x.status='applied' AND greatest(x.applied_at,w.created_at,w.decided_at)>now()-interval '90 days'
    UNION ALL
    SELECT s.company_id,p.id,NULL::uuid,p.id,p.metering_point_id FROM public.customer_withdrawal_settlements s
      JOIN public.customer_supply_periods p ON p.company_id=s.company_id AND p.contract_id=s.contract_id
      WHERE greatest(s.created_at,s.decided_at)>now()-interval '90 days')
      due
   WHERE EXISTS (SELECT FROM public.normalized_metering_values n WHERE n.company_id=due.company_id AND n.metering_point_id=due.metering_point_id
     AND n.supply_period_id IN (due.closed_period_id,due.supply_period_id) AND n.revision_status='current' AND n.billing_gate_status='pending_match' AND n.billing_gate_snapshot='{}'::jsonb)
   ORDER BY due.company_id,due.change_id LIMIT least(greatest(coalesce(p_limit,50),1),200)
$$;

DO $acl$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='gridex_billing_source' AND p.proname IN ('open_withdrawal_settlement_v1','withdrawal_settlement_of_case_v1','withdrawal_settlement_of_supply_v1',
        'settle_withdrawn_contract_change_v1','already_invoiced_window_v1','assess_withdrawal_settlement_v1'))
      OR (n.nspname='public' AND p.proname IN ('gridex_register_staff_withdrawal_v1','gridex_read_withdrawal_settlements_v1','gridex_decide_withdrawal_settlement_v1')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.sig);
    IF f.nspname='public' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig); END IF;
  END LOOP;
END $acl$;
COMMIT;
