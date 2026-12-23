-- Betalningar registreras på fakturan när leverantören inte rapporterar dem (Nordfin, filexport, samlingsfaktura). Tidigare kunde bara
-- leverantörshändelser göra en faktura betald, så en giltig ånger gav varken återbetalning eller uppgift för de fakturorna.
--
-- 1. customer_invoice_payments: delbetalningar, flera betalningar, rättelse med motpost. Raderna ändras aldrig.
-- 2. Det som betalas tillbaka är det kunden har betalat, även när fakturan bara är delvis betald. Avdragen kredit räknas som betald.
-- 3. Är det okänt om kunden har betalat får personalen uppgiften att kontrollera det, med lagens sista dag vid ånger.
-- 4. Det som betalas över beloppet läggs upp för återbetalning, aldrig tyst.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION pg_temp.payment_patch(p_function regprocedure, p_anchor text, p_replacement text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE definition text := pg_get_functiondef(p_function);
BEGIN
  IF length(definition) - length(replace(definition, p_anchor, '')) <> length(p_anchor) THEN
    RAISE EXCEPTION 'invoice_payment_anchor_missing:%:%', p_function, left(p_anchor, 60) USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, p_anchor, p_replacement);
END
$f$;

CREATE TABLE public.customer_invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  invoice_id uuid NOT NULL,
  paid_on date NOT NULL,
  amount_inc_vat numeric(14,2) NOT NULL CHECK (amount_inc_vat <> 0),
  reference text CHECK (btrim(reference) <> '' AND char_length(reference) <= 140),
  -- Motposten till en betalning som registrerades fel.
  reverses_id uuid REFERENCES public.customer_invoice_payments(id),
  reason text CHECK (btrim(reason) <> '' AND char_length(reason) <= 1000),
  request_key uuid NOT NULL,
  -- Fakturans status innan betalningen gjorde den betald. Motposten ställer tillbaka den.
  status_before text,
  registered_by uuid NOT NULL,
  registered_by_label text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT customer_invoice_payments_invoice_fkey FOREIGN KEY (company_id, invoice_id) REFERENCES public.customer_invoices(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT customer_invoice_payments_reverses_id_key UNIQUE (reverses_id, company_id),
  CONSTRAINT customer_invoice_payments_reversal CHECK ((reverses_id IS NULL) = (amount_inc_vat > 0) AND (reverses_id IS NULL) = (reason IS NULL)),
  CONSTRAINT customer_invoice_payments_request_uidx UNIQUE (company_id, request_key)
);
CREATE INDEX customer_invoice_payments_invoice_idx ON public.customer_invoice_payments (company_id, invoice_id);
COMMENT ON TABLE public.customer_invoice_payments IS 'Betalningar som personalen har registrerat på en faktura, när fakturaleverantören inte rapporterar dem. Rättas med en motpost, ändras aldrig.';
ALTER TABLE public.customer_invoice_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_invoice_payments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_invoice_payments TO service_role;

CREATE FUNCTION gridex_invoice_groups.invoice_payment_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  RAISE EXCEPTION 'invoice_payment_immutable' USING ERRCODE = '55000';
END
$f$;
CREATE TRIGGER customer_invoice_payments_immutable BEFORE UPDATE OR DELETE ON public.customer_invoice_payments FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.invoice_payment_immutable_v1();
CREATE TRIGGER customer_invoice_payments_no_truncate BEFORE TRUNCATE ON public.customer_invoice_payments FOR EACH STATEMENT EXECUTE FUNCTION gridex_invoice_groups.invoice_payment_immutable_v1();

ALTER TABLE public.customer_refunds ADD COLUMN paid_invoice_id uuid,
  DROP CONSTRAINT customer_refunds_source_type_check,
  ADD CONSTRAINT customer_refunds_source_type_check CHECK (source_type IN ('credit_note', 'manual_invoice_line', 'withdrawal', 'overpayment')),
  ADD CONSTRAINT customer_refunds_paid_invoice_fkey FOREIGN KEY (company_id, paid_invoice_id) REFERENCES public.customer_invoices(company_id, id),
  ADD CONSTRAINT customer_refunds_paid_invoice CHECK (paid_invoice_id IS NULL OR source_type = 'overpayment');
CREATE INDEX customer_refunds_paid_invoice_idx ON public.customer_refunds (company_id, paid_invoice_id) WHERE paid_invoice_id IS NOT NULL;
COMMENT ON COLUMN public.customer_refunds.paid_invoice_id IS 'Fakturan som kunden har betalat för mycket på.';

-- Vad som är känt om betalningen av en faktura.
-- takes_payments: personalen registrerar betalningen. claim: det kunden skulle betala efter avdragen kredit. paid: det som är betalt av claim.
-- settled: paid och den kredit som drogs av. known: leverantören eller personalen har sagt om fakturan är betald.
CREATE FUNCTION gridex_invoice_groups.invoice_payment_state_v1(p_invoice public.customer_invoices)
RETURNS TABLE (takes_payments boolean, claim numeric, registered numeric, paid numeric, settled numeric, known boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT b.takes_payments, b.claim, b.registered, p.paid,
    CASE WHEN b.owed THEN p.paid + round(coalesce(p_invoice.credit_deducted_inc_vat, 0), 2) ELSE 0 END,
    NOT b.takes_payments OR b.has_entries OR b.marked_paid OR b.claim = 0
  FROM (
    SELECT s.*, CASE WHEN s.owed THEN round(coalesce(p_invoice.amount_to_pay_inc_vat, p_invoice.amount_inc_vat), 2) ELSE 0 END AS claim,
      coalesce(e.total, 0) AS registered, e.total IS NOT NULL AS has_entries
    FROM (
      SELECT p_invoice.status IN ('issued', 'sent', 'overdue', 'paid', 'credited') AS owed,
        p_invoice.status = 'paid' OR (p_invoice.status = 'credited' AND p_invoice.paid_at IS NOT NULL) AS marked_paid,
        coalesce(x.reports, false) AS reports,
        p_invoice.status IN ('issued', 'sent', 'overdue', 'paid', 'credited', 'cancelled') AND p_invoice.invoice_number IS NOT NULL
          AND coalesce(p_invoice.amount_inc_vat, 0) > 0
          AND (p_invoice.source_system = 'invoice_group_v1'
            -- Capway rapporterar att en faktura är delvis betald, men inte beloppet.
            OR (x.environment = 'production' AND (x.provider IN ('file_export', 'nordfin') OR (x.reports AND x.provider_status = 'partially_paid')))) IS TRUE AS takes_payments
      FROM (SELECT) one LEFT JOIN LATERAL (SELECT i.environment, i.provider, i.provider_status, i.provider = 'capway_aptic' AS reports FROM public.invoice_export_items i
        WHERE (i.company_id, i.id) = (p_invoice.company_id, coalesce(p_invoice.canonical_export_item_id, p_invoice.invoice_export_item_id))) x ON true
    ) s
    LEFT JOIN LATERAL (SELECT sum(y.amount_inc_vat) AS total FROM public.customer_invoice_payments y WHERE (y.company_id, y.invoice_id) = (p_invoice.company_id, p_invoice.id)) e ON true
  ) b
  CROSS JOIN LATERAL (SELECT CASE WHEN b.marked_paid AND (b.reports OR NOT b.has_entries) THEN b.claim ELSE least(greatest(b.registered, 0), b.claim) END AS paid) p
$f$;

-- Det kunden har betalat av fakturan, med den tidigare kredit som drogs av på den. Är inget betalt får kunden tillbaka krediten när fakturan krediteras.
CREATE FUNCTION gridex_invoice_groups.invoice_settled_amount_v1(p_invoice public.customer_invoices) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT CASE WHEN s.paid > 0 OR s.claim = 0 THEN s.settled ELSE 0 END FROM gridex_invoice_groups.invoice_payment_state_v1(p_invoice) s
$f$;

-- Kreditnotans rest när avdrag och utbetalningar är räknade, oavsett om fakturan är betald.
ALTER FUNCTION gridex_invoice_groups.credit_note_left_v1(uuid, uuid) RENAME TO credit_note_open_v1;
-- Det som kan betalas ut: aldrig mer än det kunden har betalat utöver det som återstår av fakturan efter alla kreditnotor.
-- Rapporterar leverantören själv betalningar gäller resten, och personalen kontrollerar betalningen före utbetalningen.
CREATE FUNCTION gridex_invoice_groups.credit_note_left_v1(p_company uuid, p_note uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT least(gridex_invoice_groups.credit_note_open_v1(p_company, p_note), (
    SELECT greatest(s.settled - round(i.amount_inc_vat, 2)
      + (SELECT -sum(o.amount_inc_vat) FROM gridex_invoice_groups.single_credit_notes o WHERE (o.company_id, o.original_invoice_id) = (i.company_id, i.id))
      + coalesce((SELECT sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a WHERE (a.company_id, a.original_invoice_id) = (i.company_id, i.id) AND a.released_at IS NULL), 0)
      - coalesce((SELECT sum(r.amount_inc_vat) FROM public.customer_refunds r JOIN gridex_invoice_groups.single_credit_notes o ON (o.company_id, o.id) = (r.company_id, r.source_id)
          WHERE (o.company_id, o.original_invoice_id) = (i.company_id, i.id) AND r.status <> 'cancelled'), 0), 0)
    FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_invoices i ON (i.company_id, i.id) = (n.company_id, n.original_invoice_id)
    CROSS JOIN LATERAL gridex_invoice_groups.invoice_payment_state_v1(i) s
    WHERE (n.company_id, n.id) = (p_company, p_note) AND s.takes_payments))
$f$;

-- Det kunden har betalat över fakturans belopp och inte har fått tillbaka. p_cancelled: ett avbrutet belopp räknas som hanterat.
CREATE FUNCTION gridex_invoice_groups.invoice_overpaid_left_v1(p_company uuid, p_invoice uuid, p_cancelled boolean) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  -- En makulerad faktura vars betalning redan ingår i återbetalningen efter en ånger räknas inte igen.
  SELECT CASE WHEN i.status = 'cancelled' AND EXISTS (SELECT FROM public.customer_refunds r WHERE r.company_id = i.company_id AND r.status <> 'cancelled' AND i.id = ANY (r.invoice_ids)) THEN 0
    ELSE greatest(s.registered - s.claim, 0) END - coalesce((SELECT sum(r.amount_inc_vat) FROM public.customer_refunds r WHERE (r.company_id, r.paid_invoice_id) = (i.company_id, i.id)
      AND (r.status <> 'cancelled' OR (p_cancelled AND r.payment_after_cancel_at IS NULL))), 0)
  FROM public.customer_invoices i CROSS JOIN LATERAL gridex_invoice_groups.invoice_payment_state_v1(i) s WHERE (i.company_id, i.id) = (p_company, p_invoice)
$f$;

-- Ångrat avtal: det betalda beloppet i stället för hela fakturan.
SELECT pg_temp.payment_patch('gridex_billing_source.withdrawn_settled_invoices_v1(uuid,uuid)', 'gridex_billing_source.invoice_is_settled_v1(x)', 'gridex_invoice_groups.invoice_settled_amount_v1(x)>0');
SELECT pg_temp.payment_patch('gridex_billing_source.withdrawn_refund_owed_v1(uuid,uuid,uuid[],boolean,boolean)', 'sum(round(x.amount_inc_vat,2))', 'sum(gridex_invoice_groups.invoice_settled_amount_v1(x))');

-- En återbetalning kan växa i delar, i takt med att kunden betalar. Den första kan ha lagts upp vid ångern, nästa som kreditnota.
SELECT pg_temp.payment_patch(p.oid, a.anchor, a.replacement) FROM pg_proc p CROSS JOIN (VALUES
  (1, $a$'manual_invoice_line', 'withdrawal') OR$a$, $b$'manual_invoice_line', 'withdrawal', 'overpayment') OR$b$),
  (2, $a$    SELECT -n.amount_inc_vat - coalesce((SELECT -sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a
          WHERE (a.company_id, a.credit_note_id) = (n.company_id, n.id) AND a.released_at IS NULL), 0)
        - coalesce((SELECT sum(r.amount_inc_vat) FROM public.customer_refunds r WHERE (r.company_id, r.source_type, r.source_id) = (n.company_id, 'credit_note', n.id)
          AND r.status <> 'cancelled'), 0)
      INTO v_left FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (p_company, p_source_id);$a$,
     $b$    v_left := gridex_invoice_groups.credit_note_left_v1(p_company, p_source_id);$b$),
  (3, $a$AND (other.source_type, other.source_id) IS DISTINCT FROM (p_source_type, p_source_id) THEN$a$,
     $b$AND (other.source_id <> p_source_id OR (other.source_type <> p_source_type AND other.status = 'open')) THEN$b$),
  (4, $a$    IF v_left <= 0 THEN
      RAISE$a$, $b$    IF v_left <= 0 AND gridex_invoice_groups.credit_note_open_v1(p_company, p_source_id) > 0 THEN
      RAISE EXCEPTION 'customer_refund_invoice_not_paid' USING ERRCODE = '23514';
    END IF;
    IF v_left <= 0 THEN
      RAISE$b$)) a(n, anchor, replacement)
  WHERE p.pronamespace = 'gridex_invoice_groups'::regnamespace AND p.proname = 'request_customer_refund_v1' ORDER BY a.n;

-- Kreditnota på en faktura med ett ångrat avtal: det betalda ska tillbaka inom lagens tid, inte vänta på en faktura.
CREATE FUNCTION gridex_billing_source.refund_withdrawn_note_v1(p_company_id uuid, p_note_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE n gridex_invoice_groups.single_credit_notes%rowtype; w public.customer_cases%rowtype; v_customer uuid; v_left numeric; v_type text;
BEGIN
  SELECT * INTO n FROM gridex_invoice_groups.single_credit_notes x WHERE x.company_id=p_company_id AND x.id=p_note_id;
  SELECT i.customer_id INTO v_customer FROM public.customer_invoices i CROSS JOIN LATERAL gridex_invoice_groups.invoice_payment_state_v1(i) s
   WHERE i.company_id=p_company_id AND i.id=n.original_invoice_id AND (s.paid>0 OR s.claim=0 OR (s.takes_payments AND s.settled>0));
  IF v_customer IS NULL THEN RETURN; END IF;
  SELECT x.* INTO w FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id,n.original_invoice_id) k
    JOIN public.customer_cases x ON x.id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,k.contract_id)
   WHERE x.metadata->'withdrawalDecision'->>'decision'='valid' ORDER BY x.id LIMIT 1;
  IF w.id IS NULL
     OR EXISTS (SELECT FROM public.customer_withdrawal_settlements s WHERE s.company_id=p_company_id AND s.contract_id=w.customer_contract_id AND s.status='open')
     OR EXISTS (SELECT FROM gridex_invoice_groups.single_credit_allocations a WHERE a.company_id=p_company_id AND a.credit_note_id=n.id AND a.released_at IS NULL)
     OR EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=p_company_id AND f.source_id=n.id AND f.status='open') THEN RETURN; END IF;
  v_left:=gridex_invoice_groups.credit_note_left_v1(p_company_id,n.id);
  IF coalesce(v_left,0)<=0 THEN RETURN; END IF;
  v_type:=CASE WHEN EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=p_company_id AND f.source_id=n.id AND f.source_type='withdrawal' AND f.status<>'cancelled') THEN 'credit_note' ELSE 'withdrawal' END;
  PERFORM gridex_invoice_groups.request_customer_refund_v1(p_company_id,v_customer,w.customer_contract_id,v_type,n.id,v_left,
    'Kunden har ångrat avtalet och har betalat fakturan som krediterats.',(coalesce(w.withdrawal_requested_at,w.created_at) AT TIME ZONE 'Europe/Stockholm')::date+14,n.issued_by,ARRAY[n.original_invoice_id]);
END $f$;
CREATE OR REPLACE FUNCTION gridex_billing_source.refund_withdrawn_credit_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  PERFORM gridex_billing_source.refund_withdrawn_note_v1(NEW.company_id,NEW.id);
  RETURN NEW;
END $f$;

-- Uppgiften att ta reda på om kunden har betalat. En per faktura. Vid ånger med lagens sista dag, vid kredit utan dag.
CREATE UNIQUE INDEX customer_operation_tasks_invoice_payment_check_uidx ON public.customer_operation_tasks (company_id, (metadata->>'sourceId')) WHERE task_type = 'invoice_payment_check';
CREATE FUNCTION gridex_invoice_groups.open_payment_checks_v1(p_company uuid, p_customer uuid, p_actor uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_new integer;
BEGIN
  INSERT INTO public.customer_operation_tasks AS t (company_id, customer_id, task_type, status, priority, title, description, due_at, metadata, created_by, updated_by)
  SELECT p_company, p_customer, 'invoice_payment_check', 'open', 'high',
    'Kontrollera om kunden har betalat faktura ' || i.invoice_number || CASE WHEN w.due IS NOT NULL THEN ', betala tillbaka senast ' || w.due ELSE '' END,
    CASE WHEN w.due IS NOT NULL THEN 'Kunden har ångrat avtalet. Det kunden har betalat ska vara tillbaka hos kunden senast ' || w.due || '.'
      ELSE 'Fakturan är krediterad och kunden får ingen fler faktura att dra av beloppet på. Det kunden har betalat för mycket ska betalas tillbaka.' END
      || E'\n\nSystemet får inget besked om hur mycket kunden har betalat på fakturan. Kontrollera det i banken eller hos fakturaleverantören. '
      || 'Har kunden betalat: välj Registrera betalning på fakturan. Beloppet läggs då upp för återbetalning. Har kunden inte betalat: ' || CASE WHEN w.due IS NOT NULL THEN 'kreditera det på fakturan som kunden inte ska betala, och markera' ELSE 'markera' END || ' uppgiften som klar.',
    (w.due + 1)::timestamp AT TIME ZONE 'Europe/Stockholm',
    jsonb_strip_nulls(jsonb_build_object('sourceId', i.id, 'invoiceNumber', i.invoice_number, 'contractId', w.contract_id, 'last_day', w.due)), p_actor, p_actor
  FROM public.customer_invoices i CROSS JOIN LATERAL gridex_invoice_groups.invoice_payment_state_v1(i) s
  LEFT JOIN LATERAL (SELECT k.contract_id, (coalesce(c.withdrawal_requested_at, c.created_at) AT TIME ZONE 'Europe/Stockholm')::date + 14 AS due
    FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company, i.id) k JOIN public.customer_cases c ON c.id = gridex_billing_source.withdrawal_case_of_contract_v1(p_company, k.contract_id)
    LEFT JOIN public.customer_withdrawal_settlements z ON (z.company_id, z.contract_id) = (p_company, k.contract_id)
    -- Fakturan på den godkända ersättningen för elen före ångern ska kunden betala.
    WHERE c.metadata->'withdrawalDecision'->>'decision' = 'valid' AND (z.status IS DISTINCT FROM 'charge' OR i.created_at <= z.decided_at) ORDER BY 2, 1 LIMIT 1) w ON true
  WHERE (i.company_id, i.customer_id) = (p_company, p_customer) AND s.takes_payments AND NOT s.known AND i.status <> 'cancelled'
    AND (w.due IS NOT NULL OR (NOT gridex_invoice_groups.customer_has_upcoming_invoice_v1(p_company, p_customer)
      AND EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.original_invoice_id) = (p_company, i.id) AND gridex_invoice_groups.credit_note_open_v1(p_company, n.id) > 0)))
  -- En kontroll utan sista dag får den när kunden sedan ångrar avtalet. Är den redan gjord och kunden inte hade betalat är svaret känt.
  ON CONFLICT (company_id, (metadata->>'sourceId')) WHERE task_type = 'invoice_payment_check'
    DO UPDATE SET title = excluded.title, description = excluded.description, due_at = excluded.due_at, metadata = excluded.metadata, updated_at = now()
    WHERE t.due_at IS NULL AND excluded.due_at IS NOT NULL AND t.status IN ('open', 'in_progress', 'blocked');
  GET DIAGNOSTICS v_new = ROW_COUNT;
  RETURN v_new;
END
$f$;

CREATE OR REPLACE FUNCTION gridex_billing_source.refund_withdrawn_contract_v1(p_company_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_invoice_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE w public.customer_cases%rowtype; v_settlement text; v_decided timestamptz; v_due date; v_exact boolean; i record; v_actor uuid;
BEGIN
  SELECT * INTO w FROM public.customer_cases WHERE id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,p_contract_id);
  IF w.id IS NULL OR w.metadata->'withdrawalDecision'->>'decision' IS DISTINCT FROM 'valid' THEN RETURN NULL; END IF;
  SELECT s.status,s.decided_at INTO v_settlement,v_decided FROM public.customer_withdrawal_settlements s WHERE s.company_id=p_company_id AND s.contract_id=p_contract_id;
  v_actor:=coalesce(p_actor_user_id,(w.metadata->'withdrawalDecision'->>'decidedBy')::uuid);
  PERFORM gridex_invoice_groups.open_payment_checks_v1(p_company_id,w.customer_id,v_actor);
  -- Vad kunden ska betala för levererad el är inte beslutat ännu.
  IF v_settlement='open' THEN RETURN jsonb_build_object('status','awaits_settlement'); END IF;
  v_exact:=v_settlement IS NOT DISTINCT FROM 'none' OR (v_settlement IS NULL AND NOT gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id,p_contract_id));
  v_due:=(coalesce(w.withdrawal_requested_at,w.created_at) AT TIME ZONE 'Europe/Stockholm')::date+14;

  -- Samlingsfakturor och fakturor där kunden ska betala för el krediteras först; kreditnotan betalas ut.
  FOR i IN SELECT x.id,x.invoice_number,s.paid<s.claim AS part FROM public.customer_invoices x CROSS JOIN LATERAL gridex_invoice_groups.invoice_payment_state_v1(x) s
      WHERE x.company_id=p_company_id AND x.customer_id=w.customer_id AND (p_invoice_id IS NULL OR x.id=p_invoice_id)
        AND x.amount_inc_vat>0 AND (s.paid>0 OR (s.claim=0 AND s.settled>0))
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
      'Kunden har ångrat avtalet och har betalat '||CASE WHEN i.part THEN 'en del av ' ELSE '' END||'fakturan. Kreditera det som kunden inte ska betala: '||CASE WHEN v_exact THEN 'avtalets del av samlingsfakturan.' ELSE 'allt utom elen före ångern.' END
        ||' Det kunden har betalat för mycket läggs då upp för återbetalning. Pengarna ska vara tillbaka hos kunden senast '||v_due||'.',(v_due+1)::timestamp AT TIME ZONE 'Europe/Stockholm',
      jsonb_build_object('sourceId',i.id,'source','withdrawal_decision','invoiceNumber',i.invoice_number,'contractId',p_contract_id),v_actor,v_actor);
  END LOOP;
  RETURN gridex_billing_source.settle_withdrawn_refund_v1(p_company_id,p_contract_id,p_actor_user_id);
END $f$;
-- Ersatt av invoice_settled_amount_v1.
DROP FUNCTION gridex_billing_source.invoice_is_settled_v1(public.customer_invoices);

-- Allt som ska betalas ut till en kund, räknat från början. Ett nytt anrop ger inget nytt när inget har hänt.
CREATE FUNCTION gridex_invoice_groups.open_customer_refunds_v1(p_company uuid, p_customer uuid, p_actor uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  item record;
  r jsonb;
  created integer := 0;
BEGIN
  -- Ångrade avtal: ett avdrag som har frigjorts, eller en betalning som inte kom med tidigare.
  FOR item IN SELECT DISTINCT w.customer_contract_id AS contract_id FROM public.customer_cases w WHERE (w.company_id, w.customer_id) = (p_company, p_customer) AND w.case_type = 'withdrawal'
      AND w.customer_contract_id IS NOT NULL AND w.metadata->'withdrawalDecision'->>'decision' = 'valid' ORDER BY 1 LOOP
    IF gridex_billing_source.settle_withdrawn_refund_v1(p_company, item.contract_id, p_actor) IS NOT NULL THEN
      created := created + 1;
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_invoices i ON (i.company_id, i.id) = (n.company_id, n.original_invoice_id)
      WHERE n.company_id = p_company AND i.customer_id = p_customer AND gridex_invoice_groups.credit_note_left_v1(n.company_id, n.id) > 0) THEN
    FOR item IN
      SELECT b.credit_note_id, b.credit_number, b.original_invoice_number, f.id IS NOT NULL AS part, f.source_type = 'withdrawal' AS withdrawn, f.due_on,
        (SELECT x.contract_id FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company, b.original_invoice_id) x ORDER BY x.contract_id LIMIT 1) AS contract_id
      FROM public.gridex_customer_credit_balance_v2(p_company, p_customer) b
      LEFT JOIN LATERAL gridex_invoice_groups.credit_note_refund_v1(p_company, b.credit_note_id) f ON true
      WHERE b.deduction_state = 'no_upcoming_invoice' AND NOT gridex_invoice_groups.credit_note_refund_declined_v1(p_company, b.credit_note_id)
    LOOP
      -- En annan kreditnota på samma faktura kan ha tagit det som kunden har betalat.
      CONTINUE WHEN gridex_invoice_groups.credit_note_left_v1(p_company, item.credit_note_id) <= 0;
      PERFORM gridex_invoice_groups.request_customer_refund_v1(p_company, p_customer, item.contract_id, 'credit_note', item.credit_note_id, NULL,
        'Kreditnota ' || item.credit_number || ' på faktura ' || item.original_invoice_number || CASE WHEN item.part
          THEN ': en del är redan utbetald. Resten betalas också ut, eftersom kunden har betalat mer eller ett avdrag har frigjorts.'
          ELSE ' kan inte dras av: kunden har inget avtal som ger en ny faktura.' END, CASE WHEN item.withdrawn THEN item.due_on END, p_actor);
      created := created + 1;
    END LOOP;
  END IF;
  FOR item IN SELECT i.id, i.invoice_number, i.status, coalesce(i.customer_contract_id, i.contract_id) AS contract_id, gridex_invoice_groups.invoice_overpaid_left_v1(p_company, i.id, true) AS amount
      FROM public.customer_invoices i WHERE (i.company_id, i.customer_id) = (p_company, p_customer)
        AND EXISTS (SELECT FROM public.customer_invoice_payments y WHERE (y.company_id, y.invoice_id) = (i.company_id, i.id)) ORDER BY i.id LOOP
    CONTINUE WHEN item.amount <= 0;
    r := gridex_invoice_groups.request_customer_refund_v1(p_company, p_customer, item.contract_id, 'overpayment', gen_random_uuid(), item.amount,
      CASE WHEN item.status = 'cancelled' THEN 'Kunden har betalat faktura ' || item.invoice_number || ', som är makulerad.'
        ELSE 'Kunden har betalat mer än beloppet på faktura ' || item.invoice_number || '.' END, NULL, p_actor);
    UPDATE public.customer_refunds f SET paid_invoice_id = item.id WHERE f.id = (r->>'refundId')::uuid;
    created := created + 1;
  END LOOP;
  PERFORM gridex_invoice_groups.open_payment_checks_v1(p_company, p_customer, p_actor);
  RETURN created;
END
$f$;

CREATE OR REPLACE FUNCTION public.gridex_open_credit_refund_tasks_v1(p_company_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  item record;
  created integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL THEN
    RAISE EXCEPTION 'customer_refund_forbidden' USING ERRCODE = '42501';
  END IF;
  FOR item IN
    SELECT w.customer_id FROM public.customer_cases w WHERE w.company_id = p_company_id AND w.case_type = 'withdrawal' AND w.metadata->'withdrawalDecision'->>'decision' = 'valid' AND w.customer_id IS NOT NULL
    UNION SELECT i.customer_id FROM gridex_invoice_groups.single_credit_notes n JOIN public.customer_invoices i ON (i.company_id, i.id) = (n.company_id, n.original_invoice_id)
      WHERE n.company_id = p_company_id AND i.customer_id IS NOT NULL AND gridex_invoice_groups.credit_note_open_v1(n.company_id, n.id) > 0
    UNION SELECT i.customer_id FROM public.customer_invoice_payments y JOIN public.customer_invoices i ON (i.company_id, i.id) = (y.company_id, y.invoice_id)
      WHERE y.company_id = p_company_id AND i.customer_id IS NOT NULL
    ORDER BY 1
  LOOP
    created := created + gridex_invoice_groups.open_customer_refunds_v1(p_company_id, item.customer_id, NULL);
  END LOOP;
  UPDATE public.customer_operation_tasks t SET status = 'open', resolved_at = NULL, updated_at = now()
  FROM public.customer_refunds r WHERE r.company_id = p_company_id AND r.status = 'open' AND t.id = r.task_id AND t.company_id = r.company_id
    AND t.status IN ('completed', 'done', 'closed', 'resolved', 'cancelled');
  -- Ångern gäller inte längre: då finns inget att betala tillbaka.
  UPDATE public.customer_operation_tasks t SET status = 'cancelled', resolved_at = now(), updated_at = now()
    WHERE t.company_id = p_company_id AND t.task_type = 'invoice_payment_check' AND t.status IN ('open', 'in_progress', 'blocked') AND t.metadata ? 'contractId'
      AND NOT EXISTS (SELECT FROM public.customer_cases w WHERE w.id = gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id, (t.metadata->>'contractId')::uuid)
        AND w.metadata->'withdrawalDecision'->>'decision' = 'valid');
  -- Tre dagar före den sista dagen, och efter den, ligger uppgifterna överst (intern påminnelse, inget från Ediel).
  UPDATE public.customer_operation_tasks t SET priority = 'critical', updated_at = now()
    WHERE t.company_id = p_company_id AND t.task_type IN ('invoice_payment_check', 'customer_refund') AND t.status IN ('open', 'in_progress', 'blocked')
      AND t.priority <> 'critical' AND t.due_at <= now()
        + interval '4 days';
  RETURN created;
END
$f$;

-- Kundkortets kreditnotor: beloppet betalas ut först när det är känt att kunden har betalat.
SELECT pg_temp.payment_patch('public.gridex_customer_credit_balance_v2(uuid,uuid)',
$a$      WHEN x.deducted < x.note_amount AND (NOT (SELECT u.possible FROM upcoming u) OR$a$,
$b$      WHEN x.deducted < x.note_amount AND NOT (SELECT u.possible FROM upcoming u) AND x.export_status IN ('sent', 'disputed')
        AND gridex_invoice_groups.credit_note_left_v1(p_company_id, x.id) = 0 AND gridex_invoice_groups.credit_note_open_v1(p_company_id, x.id) > 0 THEN 'awaiting_payment'
      WHEN x.deducted < x.note_amount AND (NOT (SELECT u.possible FROM upcoming u) OR$b$);

-- En avbruten återbetalning av en överbetalning kan öppnas igen.
SELECT pg_temp.payment_patch('public.gridex_reopen_customer_refund_v1(uuid,uuid,uuid,uuid,text)',
$a$  ELSIF refund.source_type = 'manual_invoice_line' THEN$a$,
$b$  ELSIF refund.source_type = 'overpayment' THEN
    v_amount := gridex_invoice_groups.invoice_overpaid_left_v1(refund.company_id, refund.paid_invoice_id, false);
  ELSIF refund.source_type = 'manual_invoice_line' THEN$b$);
SELECT pg_temp.payment_patch('public.gridex_reopen_customer_refund_v1(uuid,uuid,uuid,uuid,text)',
$a$AND (r.source_id = refund.source_id OR ($a$, $b$AND (r.source_id = refund.source_id OR r.paid_invoice_id = refund.paid_invoice_id OR (r.source_type <> 'overpayment' AND refund.source_type <> 'overpayment' AND $b$);

-- Samlingsfakturan är låst efter utfärdandet. Bara den registrerade betalningen får ändra om den är betald.
CREATE FUNCTION gridex_invoice_groups.is_registered_payment_status_v1(p_old public.customer_invoices, p_new public.customer_invoices) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT (to_jsonb(p_new) - ARRAY['status', 'paid_at', 'updated_at', 'updated_by']) = (to_jsonb(p_old) - ARRAY['status', 'paid_at', 'updated_at', 'updated_by'])
    AND EXISTS (SELECT FROM public.customer_invoice_payments y WHERE (y.company_id, y.invoice_id) = (p_old.company_id, p_old.id))
    AND (p_new.paid_at IS NOT NULL) = (s.registered >= s.claim)
    AND CASE WHEN p_old.status = 'credited' THEN p_new.status = 'credited'
      WHEN s.registered >= s.claim THEN p_old.status IN ('issued', 'sent', 'overdue', 'paid') AND p_new.status = 'paid'
      ELSE p_old.status = 'paid' AND p_new.status IN ('issued', 'sent', 'overdue') END
  FROM gridex_invoice_groups.invoice_payment_state_v1(p_old) s
$f$;
SELECT pg_temp.payment_patch('gridex_invoice_groups.protect_draft()', $a$    RAISE EXCEPTION 'invoice_group_draft_requires_group_workflow'$a$,
$b$    IF TG_OP='UPDATE' AND gridex_invoice_groups.is_registered_payment_status_v1(OLD,NEW) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'invoice_group_draft_requires_group_workflow'$b$);

-- En faktura med en registrerad betalning krediteras, den makuleras inte.
CREATE FUNCTION gridex_invoice_groups.keep_paid_invoice_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  -- Leverantören äger status på de fakturor den rapporterar.
  IF (SELECT sum(y.amount_inc_vat) FROM public.customer_invoice_payments y WHERE (y.company_id, y.invoice_id) = (NEW.company_id, NEW.id)) > 0
    AND NOT EXISTS (SELECT FROM public.invoice_export_items e WHERE (e.company_id, e.id) = (NEW.company_id, coalesce(NEW.canonical_export_item_id, NEW.invoice_export_item_id)) AND e.provider = 'capway_aptic') THEN
    RAISE EXCEPTION 'invoice_payment_registered_on_cancelled_invoice' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER customer_invoices_keep_paid_v1 BEFORE UPDATE OF status ON public.customer_invoices FOR EACH ROW
  WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled') EXECUTE FUNCTION gridex_invoice_groups.keep_paid_invoice_v1();

-- Räknar om fakturans betalstatus, det som ska betalas tillbaka och uppgifterna efter en betalning eller en motpost.
CREATE FUNCTION gridex_invoice_groups.apply_invoice_payment_v1(p_payment public.customer_invoice_payments) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  i public.customer_invoices%ROWTYPE;
  s record;
  v_paid_at timestamptz;
  v_status text;
  item record;
BEGIN
  SELECT * INTO i FROM public.customer_invoices x WHERE (x.company_id, x.id) = (p_payment.company_id, p_payment.invoice_id);
  -- Ett avbrutet belopp prövas på nytt när en betalning registreras eller rättas.
  UPDATE public.customer_refunds r SET payment_after_cancel_at = clock_timestamp()
  WHERE (r.company_id, r.customer_id, r.status) = (i.company_id, i.customer_id, 'cancelled') AND r.payment_after_cancel_at IS NULL
    AND (r.paid_invoice_id = i.id OR i.id = ANY (r.invoice_ids) OR EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n
      WHERE (n.company_id, n.original_invoice_id) = (i.company_id, i.id) AND (n.id = r.source_id OR n.id = ANY (r.credit_note_ids))));

  SELECT * INTO s FROM gridex_invoice_groups.invoice_payment_state_v1(i);
  -- Leverantören äger status på de fakturor den rapporterar.
  IF i.source_system = 'invoice_group_v1' OR EXISTS (SELECT FROM public.invoice_export_items e
      WHERE (e.company_id, e.id) = (i.company_id, coalesce(i.canonical_export_item_id, i.invoice_export_item_id)) AND e.provider IN ('file_export', 'nordfin')) THEN
    IF s.registered >= s.claim AND i.status <> 'cancelled' THEN
      SELECT (max(y.paid_on)::timestamp + interval '12 hours') AT TIME ZONE 'Europe/Stockholm' INTO v_paid_at FROM public.customer_invoice_payments y
        WHERE (y.company_id, y.invoice_id) = (i.company_id, i.id) AND y.reverses_id IS NULL AND NOT EXISTS (SELECT FROM public.customer_invoice_payments m WHERE m.reverses_id = y.id);
      v_status := CASE WHEN i.status = 'credited' THEN 'credited' ELSE 'paid' END;
    ELSE
      v_status := CASE WHEN i.status = 'paid' THEN coalesce((SELECT y.status_before FROM public.customer_invoice_payments y WHERE (y.company_id, y.invoice_id) = (i.company_id, i.id)
        AND y.status_before IS NOT NULL ORDER BY y.registered_at DESC LIMIT 1), 'sent') ELSE i.status END;
    END IF;
    IF (v_status, v_paid_at) IS DISTINCT FROM (i.status, i.paid_at) THEN
      UPDATE public.customer_invoices x SET status = v_status, paid_at = v_paid_at, updated_at = now(), updated_by = p_payment.registered_by WHERE x.id = i.id AND x.company_id = i.company_id;
    END IF;
  END IF;

  FOR item IN SELECT k.contract_id FROM gridex_invoice_groups.credit_invoice_contracts_v1(i.company_id, i.id) k ORDER BY 1 LOOP
    PERFORM gridex_billing_source.refund_withdrawn_contract_v1(i.company_id, item.contract_id, p_payment.registered_by, i.id);
  END LOOP;
  FOR item IN SELECT n.id FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.original_invoice_id) = (i.company_id, i.id) ORDER BY n.issued_at, n.id LOOP
    PERFORM gridex_billing_source.refund_withdrawn_note_v1(i.company_id, item.id);
  END LOOP;
  PERFORM gridex_invoice_groups.open_customer_refunds_v1(i.company_id, i.customer_id, p_payment.registered_by);
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now(), updated_by = p_payment.registered_by
    WHERE t.company_id = i.company_id AND t.task_type = 'invoice_payment_check' AND t.metadata->>'sourceId' = i.id::text AND t.status IN ('open', 'in_progress', 'blocked');
  RETURN jsonb_build_object('paymentId', p_payment.id, 'existing', false, 'paidIncVat', least(s.registered, s.claim)::numeric(14,2)::text, 'toPayIncVat', s.claim::numeric(14,2)::text,
    'overpaidIncVat', greatest(s.registered - s.claim, 0)::numeric(14,2)::text,
    'refundIncVat', coalesce((SELECT sum(r.amount_inc_vat) FROM public.customer_refunds r WHERE (r.company_id, r.customer_id, r.status) = (i.company_id, i.customer_id, 'open') AND r.created_at >= p_payment.registered_at), 0)::numeric(14,2)::text);
END
$f$;

CREATE FUNCTION gridex_invoice_groups.require_payment_actor_v1(p_company uuid, p_actor uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company IS NULL OR p_actor IS NULL
    OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor, p_company, 'billing_adjustment.full_credit_decide'), false) THEN
    RAISE EXCEPTION 'invoice_payment_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT left(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.email), ''), p_actor::text), 320) FROM (SELECT) x LEFT JOIN public.user_profiles u ON u.id = p_actor);
END
$f$;

-- Samma lås och ordning som avdragen och återbetalningarna tar: kundens kreditnotor, sedan fakturan.
CREATE FUNCTION gridex_invoice_groups.lock_paid_invoice_v1(p_company uuid, p_invoice uuid) RETURNS public.customer_invoices
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE i public.customer_invoices%ROWTYPE;
BEGIN
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id = p_company AND n.original_invoice_id IN (
    SELECT x.id FROM public.customer_invoices x WHERE x.company_id = p_company AND x.customer_id = (SELECT y.customer_id FROM public.customer_invoices y WHERE (y.company_id, y.id) = (p_company, p_invoice)))
    ORDER BY n.id FOR UPDATE;
  SELECT * INTO i FROM public.customer_invoices x WHERE (x.company_id, x.id) = (p_company, p_invoice) FOR UPDATE;
  RETURN i;
END
$f$;

CREATE FUNCTION public.gridex_register_invoice_payment_v1(p_company_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_request_key uuid, p_paid_on date, p_amount numeric, p_reference text, p_allow_overpayment boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '5s' AS $f$
DECLARE
  v_label text := gridex_invoice_groups.require_payment_actor_v1(p_company_id, p_actor_user_id);
  v_reference text := nullif(btrim(p_reference), '');
  i public.customer_invoices%ROWTYPE;
  s record;
  payment public.customer_invoice_payments%ROWTYPE;
BEGIN
  IF p_invoice_id IS NULL OR p_request_key IS NULL OR p_paid_on IS NULL OR p_paid_on < DATE '2000-01-01' OR p_amount IS NULL OR NOT p_amount > 0 OR p_amount >= 1000000000
    OR p_amount <> round(p_amount, 2) OR char_length(v_reference) > 140 THEN
    RAISE EXCEPTION 'invoice_payment_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_paid_on > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'invoice_payment_paid_on_in_future' USING ERRCODE = '22023';
  END IF;
  i := gridex_invoice_groups.lock_paid_invoice_v1(p_company_id, p_invoice_id);
  IF i.id IS NULL OR i.customer_id IS NULL THEN
    RAISE EXCEPTION 'invoice_payment_invoice_missing' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO s FROM gridex_invoice_groups.invoice_payment_state_v1(i);
  SELECT * INTO payment FROM public.customer_invoice_payments y WHERE (y.company_id, y.request_key) = (p_company_id, p_request_key);
  IF FOUND THEN
    IF (payment.invoice_id, payment.paid_on, payment.amount_inc_vat, payment.reference) IS DISTINCT FROM (p_invoice_id, p_paid_on, p_amount, v_reference) THEN
      RAISE EXCEPTION 'invoice_payment_request_changed' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('paymentId', payment.id, 'existing', true, 'paidIncVat', least(s.registered, s.claim)::numeric(14,2)::text, 'toPayIncVat', s.claim::numeric(14,2)::text,
      'overpaidIncVat', greatest(s.registered - s.claim, 0)::numeric(14,2)::text, 'refundIncVat', '0.00');
  END IF;
  IF i.status NOT IN ('issued', 'sent', 'overdue', 'paid', 'credited', 'cancelled') OR i.invoice_number IS NULL THEN
    RAISE EXCEPTION 'invoice_payment_invoice_not_issued' USING ERRCODE = '55000';
  ELSIF NOT s.takes_payments THEN
    RAISE EXCEPTION 'invoice_payment_reported_by_provider' USING ERRCODE = '55000';
  ELSIF s.known AND s.registered = 0 AND (i.status = 'paid' OR i.paid_at IS NOT NULL) THEN
    RAISE EXCEPTION 'invoice_payment_already_paid' USING ERRCODE = '55000';
  ELSIF s.registered + p_amount > s.claim AND p_allow_overpayment IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_payment_over_amount' USING ERRCODE = '23514', DETAIL = greatest(s.claim - s.registered, 0)::numeric(14,2)::text;
  END IF;

  INSERT INTO public.customer_invoice_payments (company_id, invoice_id, paid_on, amount_inc_vat, reference, request_key, status_before, registered_by, registered_by_label)
  VALUES (p_company_id, i.id, p_paid_on, p_amount, v_reference, p_request_key, CASE WHEN i.status IN ('issued', 'sent', 'overdue') THEN i.status END, p_actor_user_id, v_label) RETURNING * INTO payment;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'user', 'customer_invoice', i.id::text, 'invoice_payment.registered', jsonb_build_object('amount_inc_vat', p_amount, 'paid_on', p_paid_on),
    jsonb_build_object('customer_id', i.customer_id, 'payment_id', payment.id, 'overpayment', s.registered + p_amount > s.claim));
  RETURN gridex_invoice_groups.apply_invoice_payment_v1(payment);
END
$f$;

CREATE FUNCTION public.gridex_reverse_invoice_payment_v1(p_company_id uuid, p_invoice_id uuid, p_payment_id uuid, p_actor_user_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '5s' AS $f$
DECLARE
  v_label text := gridex_invoice_groups.require_payment_actor_v1(p_company_id, p_actor_user_id);
  v_reason text := nullif(btrim(p_reason), '');
  i public.customer_invoices%ROWTYPE;
  s record;
  original public.customer_invoice_payments%ROWTYPE;
  payment public.customer_invoice_payments%ROWTYPE;
  v_result jsonb;
  v_paid_out boolean;
BEGIN
  IF v_reason IS NULL OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'invoice_payment_input_invalid' USING ERRCODE = '22023';
  END IF;
  i := gridex_invoice_groups.lock_paid_invoice_v1(p_company_id, p_invoice_id);
  SELECT * INTO original FROM public.customer_invoice_payments y WHERE (y.company_id, y.invoice_id, y.id) = (p_company_id, i.id, p_payment_id) AND y.reverses_id IS NULL;
  IF original.id IS NULL THEN
    RAISE EXCEPTION 'invoice_payment_missing' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO payment FROM public.customer_invoice_payments y WHERE y.reverses_id = original.id;
  IF FOUND THEN
    SELECT * INTO s FROM gridex_invoice_groups.invoice_payment_state_v1(i);
    RETURN jsonb_build_object('paymentId', payment.id, 'existing', true, 'paidIncVat', least(s.registered, s.claim)::numeric(14,2)::text, 'toPayIncVat', s.claim::numeric(14,2)::text,
      'overpaidIncVat', greatest(s.registered - s.claim, 0)::numeric(14,2)::text, 'refundIncVat', '0.00', 'alreadyRefunded', false);
  END IF;
  INSERT INTO public.customer_invoice_payments (company_id, invoice_id, paid_on, amount_inc_vat, reverses_id, reason, request_key, registered_by, registered_by_label)
  VALUES (p_company_id, i.id, original.paid_on, -original.amount_inc_vat, original.id, v_reason, gen_random_uuid(), p_actor_user_id, v_label) RETURNING * INTO payment;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'user', 'customer_invoice', i.id::text, 'invoice_payment.reversed', jsonb_build_object('amount_inc_vat', original.amount_inc_vat, 'paid_on', original.paid_on),
    jsonb_build_object('customer_id', i.customer_id, 'payment_id', original.id, 'reversal_id', payment.id, 'reason', v_reason));

  -- Återbetalningar som inte är utbetalda räknas om från början. Är pengarna redan ute får personalen en uppgift.
  WITH stopped AS (
    UPDATE public.customer_refunds r SET status = 'cancelled', decided_by = p_actor_user_id, decided_by_label = v_label, decided_at = clock_timestamp(), payment_after_cancel_at = clock_timestamp(),
      decision_note = 'Betalningen på faktura ' || i.invoice_number || ' rättades. Beloppet räknas om.'
    WHERE (r.company_id, r.customer_id, r.status) = (i.company_id, i.customer_id, 'open') AND (r.paid_invoice_id = i.id OR i.id = ANY (r.invoice_ids)
      OR EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.original_invoice_id, n.id) = (i.company_id, i.id, r.source_id)))
    RETURNING r.task_id
  ) UPDATE public.customer_operation_tasks t SET status = 'cancelled', resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id FROM stopped x WHERE t.id = x.task_id AND t.company_id = i.company_id;
  v_paid_out := EXISTS (SELECT FROM public.customer_refunds r WHERE (r.company_id, r.customer_id, r.status) = (i.company_id, i.customer_id, 'paid') AND (r.paid_invoice_id = i.id OR i.id = ANY (r.invoice_ids)
      OR EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.original_invoice_id, n.id) = (i.company_id, i.id, r.source_id))));
  IF v_paid_out THEN
    INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, metadata, created_by, updated_by)
    VALUES (i.company_id, i.customer_id, 'invoice_payment_reversed', 'open', 'high', 'Kontrollera återbetalningen: betalningen på faktura ' || i.invoice_number || ' är rättad',
      'Kunden har redan fått pengar tillbaka för fakturan. Betalningen på ' || replace(original.amount_inc_vat::text, '.', ',') || ' kr är nu borttagen med en motpost. Kontrollera om kunden har fått för mycket och vad som ska göras. Registreras rätt betalning räknas skillnaden av automatiskt.',
      jsonb_build_object('sourceId', i.id, 'invoiceNumber', i.invoice_number, 'paymentId', original.id), p_actor_user_id, p_actor_user_id);
  END IF;
  v_result := gridex_invoice_groups.apply_invoice_payment_v1(payment);
  RETURN v_result || jsonb_build_object('alreadyRefunded', v_paid_out);
END
$f$;

-- Betalningarna och beloppet som är kvar, för personalens och kundens sidor. Kunden får aldrig referensen eller vem som registrerade.
CREATE FUNCTION public.gridex_invoice_payments_v1(p_company_id uuid, p_invoice_ids uuid[])
RETURNS TABLE (invoice_id uuid, takes_payments boolean, to_pay_inc_vat numeric, registered_inc_vat numeric, paid_inc_vat numeric, known boolean, payments jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_invoice_ids IS NULL OR cardinality(p_invoice_ids) > 500 THEN
    RAISE EXCEPTION 'invoice_payment_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT i.id, s.takes_payments, s.claim, s.registered, s.paid, s.known, coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', y.id, 'paidOn', y.paid_on, 'amountIncVat', y.amount_inc_vat::text, 'reference', y.reference, 'reversesId', y.reverses_id, 'reason', y.reason,
        'registeredByLabel', y.registered_by_label, 'registeredAt', y.registered_at, 'reversed', EXISTS (SELECT FROM public.customer_invoice_payments m WHERE m.reverses_id = y.id)) ORDER BY y.registered_at, y.id)
      FROM public.customer_invoice_payments y WHERE (y.company_id, y.invoice_id) = (i.company_id, i.id)), '[]'::jsonb)
    FROM public.customer_invoices i CROSS JOIN LATERAL gridex_invoice_groups.invoice_payment_state_v1(i) s WHERE i.company_id = p_company_id AND i.id = ANY (p_invoice_ids);
END
$f$;

-- Bokföringen sparas räknat från den senaste betalningen, även en delbetalning.
SELECT pg_temp.payment_patch('public.gridex_customer_retention_until_v1(uuid)', 'max(coalesce(i.paid_at, i.issued_at, i.created_at))',
  'max(greatest(coalesce(i.paid_at, i.issued_at, i.created_at), (select max(y.registered_at) from public.customer_invoice_payments y where (y.company_id, y.invoice_id) = (i.company_id, i.id))))');
SELECT pg_temp.payment_patch('gridex_invoice_copies.kept_until_v1(uuid,uuid)', 'greatest(i.issued_at, i.paid_at, i.created_at,',
  'greatest(i.issued_at, i.paid_at, i.created_at, (SELECT max(y.registered_at) FROM public.customer_invoice_payments y WHERE (y.company_id, y.invoice_id) = (i.company_id, i.id)),');

REVOKE ALL ON FUNCTION gridex_invoice_groups.invoice_payment_immutable_v1(), gridex_invoice_groups.invoice_payment_state_v1(public.customer_invoices), gridex_invoice_groups.invoice_settled_amount_v1(public.customer_invoices),
  gridex_invoice_groups.credit_note_left_v1(uuid,uuid), gridex_invoice_groups.credit_note_open_v1(uuid,uuid), gridex_invoice_groups.invoice_overpaid_left_v1(uuid,uuid,boolean), gridex_billing_source.refund_withdrawn_note_v1(uuid,uuid),
  gridex_invoice_groups.open_payment_checks_v1(uuid,uuid,uuid), gridex_invoice_groups.open_customer_refunds_v1(uuid,uuid,uuid), gridex_invoice_groups.keep_paid_invoice_v1(),
  gridex_invoice_groups.is_registered_payment_status_v1(public.customer_invoices,public.customer_invoices), gridex_invoice_groups.apply_invoice_payment_v1(public.customer_invoice_payments),
  gridex_invoice_groups.require_payment_actor_v1(uuid,uuid), gridex_invoice_groups.lock_paid_invoice_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_register_invoice_payment_v1(uuid,uuid,uuid,uuid,date,numeric,text,boolean), public.gridex_reverse_invoice_payment_v1(uuid,uuid,uuid,uuid,text), public.gridex_invoice_payments_v1(uuid,uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_invoice_payment_v1(uuid,uuid,uuid,uuid,date,numeric,text,boolean), public.gridex_reverse_invoice_payment_v1(uuid,uuid,uuid,uuid,text), public.gridex_invoice_payments_v1(uuid,uuid[]) TO service_role;
DROP FUNCTION pg_temp.payment_patch(regprocedure, text, text);
COMMIT;
