-- Återbetalning och kredit räknas i belopp, så att kundens pengar varken försvinner eller betalas dubbelt (granskningsfynd).
--
-- 1. Ånger: det kunden får tillbaka är fakturornas hela belopp, minus den kredit på dem som redan har dragits av eller betalats ut.
--    En kreditnota från ett annat avtal som drogs av på den ångrade fakturan är kundens egna pengar och följer med tillbaka.
--    Ett avdrag på en samlingsfaktura som inte ingår i återbetalningen räknas som använt.
--    En manuell ersättning är kundens även när avtalet är ångrat, och en manuell rad från ett annat avtal påverkas inte av ångern.
-- 2. En kreditnota där resten har betalats ut: frigörs den del som dragits av (fakturan makuleras) betalas även den ut.
--    Är återbetalningen av resten fortfarande öppen betalas delen ut när den är avgjord.
-- 3. En återbetalning som personalen har avbrutit skapas inte på nytt förrän en betalning registreras på fakturan.
-- 4. En återbetalning på ett ångrat avtal låser bara kreditnotorna på de fakturor den omfattar.
-- 5. Om fler fakturor kan komma avgörs av sista fakturadagen (supply_billing_end_v1), inte av leveransens slutdag.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION pg_temp.refund_amounts_patch(p_function regprocedure, p_anchor text, p_replacement text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE definition text := pg_get_functiondef(p_function);
BEGIN
  IF length(definition) - length(replace(definition, p_anchor, '')) <> length(p_anchor) THEN
    RAISE EXCEPTION 'refund_amounts_anchor_missing:%', p_function USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, p_anchor, p_replacement);
END
$f$;

-- En avbruten återbetalning gäller tills en ny betalning registreras på någon av dess fakturor.
ALTER TABLE public.customer_refunds ADD COLUMN payment_after_cancel_at timestamptz,
  ADD CONSTRAINT customer_refunds_payment_after_cancel CHECK (payment_after_cancel_at IS NULL OR status = 'cancelled');
COMMENT ON COLUMN public.customer_refunds.payment_after_cancel_at IS 'När en betalning registrerades efter att återbetalningen avbröts. Därefter prövas beloppet på nytt.';

CREATE FUNCTION gridex_billing_source.payment_after_cancelled_refund_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  UPDATE public.customer_refunds r SET payment_after_cancel_at = clock_timestamp()
  WHERE r.company_id = NEW.company_id AND r.customer_id = NEW.customer_id AND r.status = 'cancelled' AND r.payment_after_cancel_at IS NULL
    AND (NEW.id = ANY (r.invoice_ids) OR EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n
      WHERE n.company_id = r.company_id AND n.original_invoice_id = NEW.id AND (n.id = r.source_id OR n.id = ANY (r.credit_note_ids))));
  RETURN NEW;
END
$f$;
-- Namnet sorteras före customer_invoices_refund_withdrawn_v1, som räknar återbetalningen vid ånger.
CREATE TRIGGER customer_invoices_cancelled_refund_paid_v1 AFTER UPDATE OF status, paid_at ON public.customer_invoices
  FOR EACH ROW WHEN ((NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid') OR (NEW.paid_at IS NOT NULL AND OLD.paid_at IS NULL))
  EXECUTE FUNCTION gridex_billing_source.payment_after_cancelled_refund_v1();

-- Återbetalningen gäller just den här kreditnotan: den är källan, är uppräknad, eller hela fakturan återbetalas.
-- En återbetalning vars källa är en annan kreditnota på samma faktura räknas inte.
CREATE OR REPLACE FUNCTION gridex_invoice_groups.credit_note_refund_v1(p_company uuid, p_note uuid) RETURNS public.customer_refunds
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT r.* FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_refunds r ON r.company_id = n.company_id
  WHERE (n.company_id, n.id) = (p_company, p_note) AND r.status <> 'cancelled'
    AND ((r.source_type IN ('credit_note', 'withdrawal') AND r.source_id = n.id) OR n.id = ANY (r.credit_note_ids)
      OR (n.original_invoice_id = ANY (r.invoice_ids)
        AND NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes o WHERE (o.company_id, o.id) = (r.company_id, r.source_id))))
  ORDER BY r.status = 'open' DESC, r.created_at DESC LIMIT 1
$f$;

-- Det som är kvar av kreditnotan när avdrag och utbetalningar är räknade. Omfattas hela fakturan av en återbetalning räknas
-- resten där (settle_withdrawn_refund_v1).
CREATE FUNCTION gridex_invoice_groups.credit_note_left_v1(p_company uuid, p_note uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT CASE WHEN EXISTS (SELECT FROM public.customer_refunds r WHERE r.company_id = n.company_id AND r.status <> 'cancelled' AND r.source_id <> n.id
        AND (n.id = ANY (r.credit_note_ids) OR (n.original_invoice_id = ANY (r.invoice_ids)
          AND NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes o WHERE (o.company_id, o.id) = (r.company_id, r.source_id))))) THEN 0
    ELSE greatest(-n.amount_inc_vat
      + coalesce((SELECT sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a
          WHERE (a.company_id, a.credit_note_id) = (n.company_id, n.id) AND a.released_at IS NULL), 0)
      - coalesce((SELECT sum(r.amount_inc_vat) FROM public.customer_refunds r WHERE (r.company_id, r.source_id) = (n.company_id, n.id)
          AND r.source_type IN ('credit_note', 'withdrawal') AND r.status <> 'cancelled'), 0), 0) END
  FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (p_company, p_note)
$f$;

-- Personalen har avbrutit återbetalningen av det som är kvar, och ingen betalning har registrerats sedan dess.
CREATE FUNCTION gridex_invoice_groups.credit_note_refund_declined_v1(p_company uuid, p_note uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_refunds r ON r.company_id = n.company_id
    WHERE (n.company_id, n.id) = (p_company, p_note) AND r.status = 'cancelled' AND r.payment_after_cancel_at IS NULL
      AND CASE WHEN r.source_id = n.id THEN r.amount_inc_vat >= gridex_invoice_groups.credit_note_left_v1(p_company, p_note)
          -- En del som frigjordes innan personalen avbröt ingår i beslutet, en del som frigörs senare prövas på nytt.
          OR NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations a WHERE (a.company_id, a.credit_note_id) = (n.company_id, n.id) AND a.released_at > r.decided_at)
        ELSE n.id = ANY (r.credit_note_ids) OR (n.original_invoice_id = ANY (r.invoice_ids)
          AND NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes o WHERE (o.company_id, o.id) = (r.company_id, r.source_id))) END)
$f$;

-- Kundkortet. En del som frigjorts efter utbetalningen betalas ut, den dras inte av på en faktura.
SELECT pg_temp.refund_amounts_patch('public.gridex_customer_credit_balance_v2(uuid,uuid)',
$a$.status = 'paid' THEN 'refund_paid'
      WHEN x.deducted < x.note_amount AND NOT (SELECT u.possible FROM upcoming u)
$a$, $b$.status = 'paid'
        AND gridex_invoice_groups.credit_note_left_v1(p_company_id, x.id) = 0 THEN 'refund_paid'
      WHEN x.deducted < x.note_amount AND (NOT (SELECT u.possible FROM upcoming u) OR (gridex_invoice_groups.credit_note_refund_v1(p_company_id, x.id)).id IS NOT NULL)
$b$);
SELECT pg_temp.refund_amounts_patch('public.gridex_customer_credit_balance_v2(uuid,uuid)',
$a$x.note_amount, x.deducted, (x.note_amount - x.deducted)::numeric(14,2), $a$,
$b$x.note_amount, x.deducted, (CASE WHEN x.state = 'no_upcoming_invoice' THEN gridex_invoice_groups.credit_note_left_v1(p_company_id, x.id)
      ELSE x.note_amount - x.deducted END)::numeric(14,2), $b$);

-- Det kunden har betalat enligt det ångrade avtalet och ännu inte fått tillbaka. Räknas om från början varje gång, så ett
-- nytt anrop ger inget nytt när inget har hänt. Gäller fakturor som bara avser avtalet, när kunden inte ska betala för någon el.
CREATE FUNCTION gridex_billing_source.settle_withdrawn_refund_v1(p_company_id uuid, p_contract_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE w public.customer_cases%rowtype; v_settlement text; v_due date; v_ids uuid[]; v_new uuid[]; v_owed numeric; v_source uuid; r jsonb;
BEGIN
  SELECT * INTO w FROM public.customer_cases WHERE id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,p_contract_id);
  IF w.id IS NULL OR w.metadata->'withdrawalDecision'->>'decision' IS DISTINCT FROM 'valid' THEN RETURN NULL; END IF;
  SELECT s.status INTO v_settlement FROM public.customer_withdrawal_settlements s WHERE s.company_id=p_company_id AND s.contract_id=p_contract_id;
  IF NOT (v_settlement IS NOT DISTINCT FROM 'none' OR (v_settlement IS NULL AND NOT gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id,p_contract_id))) THEN RETURN NULL; END IF;
  -- Samma lås och ordning som avdragen och återbetalningen tar.
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id=p_company_id AND n.original_invoice_id IN (
    SELECT x.id FROM public.customer_invoices x WHERE x.company_id=p_company_id AND x.customer_id=w.customer_id) ORDER BY n.id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended('withdrawn_refund:'||p_company_id||':'||p_contract_id,0));

  SELECT array_agg(x.id ORDER BY x.id) INTO v_ids FROM public.customer_invoices x WHERE x.company_id=p_company_id AND x.customer_id=w.customer_id AND x.amount_inc_vat>0
    AND gridex_billing_source.invoice_is_settled_v1(x)
    AND (SELECT array_agg(k.contract_id) FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id,x.id) k)=ARRAY[p_contract_id];
  IF v_ids IS NULL THEN RETURN NULL; END IF;

  SELECT (SELECT sum(round(x.amount_inc_vat,2)) FROM public.customer_invoices x WHERE x.id=ANY(v_ids))
    -- Kredit på fakturorna som redan har dragits av, på vilken faktura som helst (beloppen är negativa).
    +coalesce((SELECT sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a WHERE a.company_id=p_company_id AND a.original_invoice_id=ANY(v_ids) AND a.released_at IS NULL),0)
    -- Manuella rader som inte faller med avtalet: ersättning till kunden, och rader från ett annat avtal. En ersättning är negativ.
    -coalesce((SELECT sum(round(m.amount_ex_vat*(1+m.vat_rate),2)) FROM public.customer_invoices x JOIN public.invoice_export_items e ON e.company_id=x.company_id AND e.id=x.invoice_export_item_id
        JOIN gridex_invoice_groups.manual_invoice_lines m ON m.company_id=e.company_id AND m.applied_pricing_run_id=e.pricing_run_id AND m.status='applied'
        WHERE x.id=ANY(v_ids) AND (m.kind='compensation' OR m.customer_contract_id<>p_contract_id)),0)
    -- Redan återbetalt eller på väg. Ett avbrutet belopp räknas som hanterat tills en betalning registreras.
    -coalesce((SELECT sum(f.amount_inc_vat) FROM public.customer_refunds f LEFT JOIN gridex_invoice_groups.single_credit_notes n ON n.company_id=f.company_id AND n.id=f.source_id
        WHERE f.company_id=p_company_id AND f.source_type IN ('credit_note','withdrawal') AND (f.status<>'cancelled' OR f.payment_after_cancel_at IS NULL)
          AND CASE WHEN n.id IS NOT NULL THEN n.original_invoice_id=ANY(v_ids) ELSE f.invoice_ids && v_ids END),0)
    INTO v_owed;
  IF v_owed<=0 THEN RETURN NULL; END IF;

  SELECT array_agg(x.id ORDER BY x.id) INTO v_new FROM unnest(v_ids) x(id) WHERE NOT EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=p_company_id AND f.source_type='withdrawal'
    AND (f.status<>'cancelled' OR f.payment_after_cancel_at IS NULL) AND x.id=ANY(f.invoice_ids));
  -- Första återbetalningen har avtalet som källa, senare den faktura som tillkommit. Annars en egen nyckel.
  SELECT c.id INTO v_source FROM unnest(p_contract_id||coalesce(v_new,'{}')) WITH ORDINALITY c(id,n)
    WHERE NOT EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=p_company_id AND f.source_type='withdrawal' AND f.source_id=c.id) ORDER BY c.n LIMIT 1;
  v_due:=(coalesce(w.withdrawal_requested_at,w.created_at) AT TIME ZONE 'Europe/Stockholm')::date+14;
  r:=gridex_invoice_groups.request_customer_refund_v1(p_company_id,w.customer_id,p_contract_id,'withdrawal',coalesce(v_source,gen_random_uuid()),v_owed,
    'Kunden har ångrat avtalet. Det kunden har betalat ska betalas tillbaka senast '||v_due||'.',v_due,
    coalesce(p_actor_user_id,(w.metadata->'withdrawalDecision'->>'decidedBy')::uuid),coalesce(v_new,v_ids));
  RETURN r||jsonb_build_object('dueOn',v_due);
END $f$;

-- Kunden har betalat fakturan, eller så täcktes hela beloppet av tidigare kreditnotor.
CREATE FUNCTION gridex_billing_source.invoice_is_settled_v1(p_invoice public.customer_invoices) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $f$
  SELECT p_invoice.status='paid' OR (p_invoice.status='credited' AND p_invoice.paid_at IS NOT NULL)
    OR (p_invoice.amount_to_pay_inc_vat=0 AND p_invoice.status IN ('issued','sent','overdue','credited'))
$f$;

CREATE OR REPLACE FUNCTION gridex_billing_source.refund_withdrawn_contract_v1(p_company_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_invoice_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE w public.customer_cases%rowtype; v_settlement text; v_decided timestamptz; v_due date; v_exact boolean; i record; v_actor uuid;
BEGIN
  SELECT * INTO w FROM public.customer_cases WHERE id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,p_contract_id);
  IF w.id IS NULL OR w.metadata->'withdrawalDecision'->>'decision' IS DISTINCT FROM 'valid' THEN RETURN NULL; END IF;
  SELECT s.status,s.decided_at INTO v_settlement,v_decided FROM public.customer_withdrawal_settlements s WHERE s.company_id=p_company_id AND s.contract_id=p_contract_id;
  -- Vad kunden ska betala för levererad el är inte beslutat ännu.
  IF v_settlement='open' THEN RETURN jsonb_build_object('status','awaits_settlement'); END IF;
  v_exact:=v_settlement IS NOT DISTINCT FROM 'none' OR (v_settlement IS NULL AND NOT gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id,p_contract_id));
  v_actor:=coalesce(p_actor_user_id,(w.metadata->'withdrawalDecision'->>'decidedBy')::uuid);
  v_due:=(coalesce(w.withdrawal_requested_at,w.created_at) AT TIME ZONE 'Europe/Stockholm')::date+14;

  -- Samlingsfakturor och fakturor där kunden ska betala för el krediteras först; kreditnotan betalas ut.
  FOR i IN SELECT x.id,x.invoice_number FROM public.customer_invoices x WHERE x.company_id=p_company_id AND x.customer_id=w.customer_id AND (p_invoice_id IS NULL OR x.id=p_invoice_id)
        AND x.amount_inc_vat>0 AND gridex_billing_source.invoice_is_settled_v1(x)
        -- Fakturan på den godkända ersättningen för elen före ångern ska kunden betala.
        AND (v_settlement IS DISTINCT FROM 'charge' OR x.created_at<=v_decided)
        AND EXISTS (SELECT FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id,x.id) k WHERE k.contract_id=p_contract_id)
        AND NOT (v_exact AND (SELECT count(*) FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id,x.id))=1)
        AND NOT EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id=p_company_id AND n.original_invoice_id=x.id)
        AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id=p_company_id AND t.customer_id=w.customer_id AND t.task_type='invoice_correction_manual'
          AND t.status IN ('open','in_progress','blocked') AND t.metadata->>'sourceId'=x.id::text)
      ORDER BY x.id LOOP
    INSERT INTO public.customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,description,due_at,metadata,created_by,updated_by)
    VALUES(p_company_id,w.customer_id,'invoice_correction_manual','open','high','Kreditera efter ånger: faktura '||coalesce(i.invoice_number,'utan nummer'),
      'Kunden har ångrat avtalet och har betalat fakturan. Kreditera det som kunden inte ska betala: '||CASE WHEN v_exact THEN 'avtalets del av samlingsfakturan.' ELSE 'allt utom elen före ångern.' END
        ||' Beloppet läggs då upp för återbetalning. Pengarna ska vara tillbaka hos kunden senast '||v_due||'.',(v_due+1)::timestamp AT TIME ZONE 'Europe/Stockholm',
      jsonb_build_object('sourceId',i.id,'source','withdrawal_decision','invoiceNumber',i.invoice_number,'contractId',p_contract_id),v_actor,v_actor);
  END LOOP;
  RETURN gridex_billing_source.settle_withdrawn_refund_v1(p_company_id,p_contract_id,p_actor_user_id);
END $f$;

-- Dagligt per bolag: det som inte kan dras av betalas ut.
CREATE OR REPLACE FUNCTION public.gridex_open_credit_refund_tasks_v1(p_company_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  item record;
  created integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL THEN
    RAISE EXCEPTION 'customer_refund_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Ångrade avtal: ett avdrag som har frigjorts, eller en betalning som inte kom med tidigare.
  FOR item IN SELECT DISTINCT w.customer_contract_id AS contract_id FROM public.customer_cases w WHERE w.company_id = p_company_id AND w.case_type = 'withdrawal'
      AND w.customer_contract_id IS NOT NULL AND w.metadata->'withdrawalDecision'->>'decision' = 'valid' ORDER BY 1 LOOP
    IF gridex_billing_source.settle_withdrawn_refund_v1(p_company_id, item.contract_id, NULL) IS NOT NULL THEN
      created := created + 1;
    END IF;
  END LOOP;
  FOR item IN
    SELECT b.credit_note_id, b.credit_number, b.original_invoice_number, c.customer_id,
      (gridex_invoice_groups.credit_note_refund_v1(p_company_id, b.credit_note_id)).id IS NOT NULL AS released,
      (SELECT x.contract_id FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id, b.original_invoice_id) x ORDER BY x.contract_id LIMIT 1) AS contract_id
    FROM (SELECT DISTINCT i.customer_id FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_invoices i ON (i.company_id, i.id) = (n.company_id, n.original_invoice_id)
        WHERE n.company_id = p_company_id AND i.customer_id IS NOT NULL AND gridex_invoice_groups.credit_note_left_v1(n.company_id, n.id) > 0) c
    CROSS JOIN LATERAL public.gridex_customer_credit_balance_v2(p_company_id, c.customer_id) b
    WHERE b.deduction_state = 'no_upcoming_invoice' AND NOT gridex_invoice_groups.credit_note_refund_declined_v1(p_company_id, b.credit_note_id)
  LOOP
    PERFORM gridex_invoice_groups.request_customer_refund_v1(p_company_id, item.customer_id, item.contract_id, 'credit_note', item.credit_note_id, NULL,
      'Kreditnota ' || item.credit_number || ' på faktura ' || item.original_invoice_number || CASE WHEN item.released
        THEN ': en del drogs av på en faktura som har makulerats. Resten är redan utbetald, så även den delen betalas ut.'
        ELSE ' kan inte dras av: kunden har inget avtal som ger en ny faktura.' END, NULL, NULL);
    created := created + 1;
  END LOOP;
  UPDATE public.customer_operation_tasks t SET status = 'open', resolved_at = NULL, updated_at = now()
  FROM public.customer_refunds r WHERE r.company_id = p_company_id AND r.status = 'open' AND t.id = r.task_id AND t.company_id = r.company_id
    AND t.status IN ('completed', 'done', 'closed', 'resolved', 'cancelled');
  RETURN created;
END
$f$;

-- Sista dagen som faktureras. Vid utflytt är den tidigare än leveransens slut.
CREATE FUNCTION gridex_invoice_groups.last_invoiced_day_v1(p_period public.customer_supply_periods) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT coalesce((gridex_billing_source.final_invoice_billing_end_v1(p_period)->>'last_day')::date, p_period.actual_end_date, p_period.end_date)
$f$;
SELECT pg_temp.refund_amounts_patch('gridex_invoice_groups.contract_has_upcoming_invoice_v1(uuid,uuid)',
  'coalesce(p.actual_end_date, p.end_date) >= (now()', 'gridex_invoice_groups.last_invoiced_day_v1(p) >= (now()');
SELECT pg_temp.refund_amounts_patch('gridex_invoice_groups.contract_has_upcoming_invoice_v1(uuid,uuid)',
  'k.id, NULL, coalesce(p.actual_end_date, p.end_date))', 'k.id, NULL, gridex_invoice_groups.last_invoiced_day_v1(p))');
SELECT pg_temp.refund_amounts_patch('gridex_invoice_groups.manual_line_contract_finished_v1(uuid,uuid,uuid,date)',
$a$(coalesce(s.actual_end_date, s.end_date) IS NULL OR coalesce(s.actual_end_date, s.end_date) > p_today$a$,
$b$(gridex_invoice_groups.last_invoiced_day_v1(s) IS NULL OR gridex_invoice_groups.last_invoiced_day_v1(s) > p_today$b$);
SELECT pg_temp.refund_amounts_patch('gridex_invoice_groups.manual_line_contract_finished_v1(uuid,uuid,uuid,date)',
  'greatest(coalesce(s.actual_end_date, s.end_date) - 1,', 'greatest(gridex_invoice_groups.last_invoiced_day_v1(s) - 1,');

REVOKE ALL ON FUNCTION gridex_billing_source.payment_after_cancelled_refund_v1(), gridex_billing_source.settle_withdrawn_refund_v1(uuid,uuid,uuid),
  gridex_billing_source.invoice_is_settled_v1(public.customer_invoices), gridex_invoice_groups.credit_note_left_v1(uuid,uuid),
  gridex_invoice_groups.credit_note_refund_declined_v1(uuid,uuid), gridex_invoice_groups.last_invoiced_day_v1(public.customer_supply_periods)
  FROM PUBLIC, anon, authenticated, service_role;
DROP FUNCTION pg_temp.refund_amounts_patch(regprocedure, text, text);
COMMIT;
