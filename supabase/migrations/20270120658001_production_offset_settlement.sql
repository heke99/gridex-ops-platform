-- PB.07 / NY.65 / PF.15 / PF.17. Plan the production offset of a draft, settle it when the invoice is approved,
-- and give the money back when the invoice is stopped. Nothing runs by itself when this file is applied.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- The issuing rules stay in one function. Only the permission check is moved out, so that the approval of the
-- electricity invoice, which has its own permission, can create the document in the same transaction.
DO $migration$
DECLARE
 body text := pg_get_functiondef('gridex_production_settings.issue_with_original_v1(uuid,uuid,uuid,uuid,boolean,text)'::regprocedure);
 name text := 'gridex_production_settings.issue_with_original_v1(';
 permission text := ' PERFORM gridex_production_settings.authorize_self_billing_document_v1(p_company_id,p_actor_user_id,p_customer_id,p_statement_id,true);';
BEGIN
 IF cardinality(string_to_array(body, name)) IS DISTINCT FROM 2 OR cardinality(string_to_array(body, permission)) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'self_billing_issue_source_changed';
 END IF;
 EXECUTE replace(replace(body, name, 'gridex_production_settings.issue_authorized_v1('), permission, '');
END $migration$;
CREATE OR REPLACE FUNCTION gridex_production_settings.issue_with_original_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_statement_id uuid, p_electronic boolean, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog SET "TimeZone" TO 'UTC' AS $$
BEGIN
 PERFORM gridex_production_settings.authorize_self_billing_document_v1(p_company_id, p_actor_user_id, p_customer_id, p_statement_id, true);
 RETURN gridex_production_settings.issue_authorized_v1(p_company_id, p_actor_user_id, p_customer_id, p_statement_id, p_electronic, p_reason);
END $$;

CREATE FUNCTION gridex_production_settings.lock_production_customer_v1(p_company_id uuid, p_customer_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 -- Same order as every writer of terms, statements and documents.
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_customer_id, 38));
END $$;

CREATE FUNCTION gridex_production_settings.production_task_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_code text, p_metadata jsonb) RETURNS void
LANGUAGE sql SET search_path TO pg_catalog AS $$
 INSERT INTO public.customer_operation_tasks(company_id, customer_id, task_type, priority, title, metadata, created_by)
 SELECT p_company_id, p_customer_id, t.kind, 'high', t.title, p_metadata || jsonb_build_object('code', p_code), p_actor_user_id
 FROM (SELECT CASE
   WHEN p_code IN ('hold_agreement','deduction_only') THEN 'production_self_billing_terms'
   WHEN p_code = 'hold_own_invoice' THEN 'production_own_invoice'
   WHEN p_code = 'payout_not_in_mandate' THEN 'production_payout_mandate'
   WHEN p_code = 'without_invoice' THEN 'production_without_invoice'
   ELSE 'production_offset_review' END AS kind,
  CASE
   WHEN p_code IN ('hold_agreement','deduction_only') THEN 'Få kundens villkor för självfakturering godkända'
   WHEN p_code = 'hold_own_invoice' THEN 'Registrera kundens egen faktura för elproduktion'
   WHEN p_code = 'payout_not_in_mandate' THEN 'Ersättningen betalas av den som har uppdraget'
   WHEN p_code = 'without_invoice' THEN 'Godkänn produktion utan elfaktura'
   ELSE 'Kontrollera ersättningen för elproduktion' END AS title) t
 WHERE NOT EXISTS (SELECT FROM public.customer_operation_tasks task WHERE task.company_id = p_company_id AND task.customer_id = p_customer_id
  AND task.task_type = t.kind AND task.status IN ('open','in_progress','blocked','action_required'))
$$;

-- The same rules as a real issue, without using a number or saving a row.
CREATE FUNCTION gridex_production_settings.preview_self_billing_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_statement_id uuid, p_electronic boolean,
 OUT documents jsonb, OUT problem text)
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE detail text;
BEGIN
 BEGIN
  documents := gridex_production_settings.issue_authorized_v1(p_company_id, p_actor_user_id, p_customer_id, p_statement_id, p_electronic, NULL)->'documents';
  RAISE EXCEPTION 'production_preview' USING ERRCODE = 'PPRE1', DETAIL = documents::text;
 EXCEPTION
  WHEN SQLSTATE 'PPRE1' THEN GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL; documents := detail::jsonb;
  WHEN raise_exception THEN
   IF SQLERRM !~ '^self_billing_[a-z_]+$' THEN RAISE; END IF;
   documents := NULL; problem := SQLERRM;
 END;
END $$;

CREATE FUNCTION gridex_production_settings.electronic_choice_v1(p_company_id uuid, p_customer_id uuid, p_statement_id uuid, p_day date) RETURNS boolean
LANGUAGE sql SET search_path TO pg_catalog AS $$
 SELECT coalesce((SELECT (d.document->>'electronic')::boolean FROM gridex_production_settings.self_billing_documents d
   WHERE d.company_id = p_company_id AND d.customer_id = p_customer_id AND d.statement_id = p_statement_id ORDER BY d.sequence_number LIMIT 1),
  (gridex_production_settings.self_billing_agreement_v1(p_company_id, p_customer_id, p_day)->>'electronicConsent')::boolean, false)
$$;

-- Every finished statement that has not been booked, and what is missing for the others.
-- A corrected month gives only the difference from what was booked before.
CREATE FUNCTION gridex_production_settings.production_parts_v1(p_company_id uuid, p_customer_id uuid, p_billing_month text, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO pg_catalog SET "TimeZone" TO 'UTC' AS $$
DECLARE
 today date := (clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
 s gridex_production_settings.compensation_statements; booked gridex_production_settings.compensation_statements;
 last_document gridex_production_settings.self_billing_documents;
 parts jsonb := '[]'; notices jsonb := '[]'; data jsonb; docs jsonb; form text; stop text; source jsonb; cancelled boolean; booked_net bigint;
BEGIN
 FOR s IN SELECT x.* FROM gridex_production_settings.compensation_statements x
  WHERE x.company_id = p_company_id AND x.customer_id = p_customer_id AND x.period_month <= p_billing_month
   AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child WHERE child.company_id = x.company_id AND child.supersedes_id = x.id)
   AND NOT EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = x.company_id AND l.statement_id = x.id AND l.kind = 'credited')
  ORDER BY x.period_month, x.supply_period_id
 LOOP
  booked := NULL; last_document := NULL; docs := '[]'; stop := NULL; form := NULL;
  SELECT b.* INTO booked FROM gridex_production_settings.credit_ledger l
   JOIN gridex_production_settings.compensation_statements b ON b.company_id = l.company_id AND b.id = l.statement_id
   WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id AND l.kind = 'credited'
    AND b.supply_period_id = s.supply_period_id AND b.period_month = s.period_month
   ORDER BY l.sequence_number DESC LIMIT 1;
  SELECT d.* INTO last_document FROM gridex_production_settings.self_billing_documents d
   JOIN gridex_production_settings.compensation_statements b ON b.company_id = d.company_id AND b.id = d.statement_id
   WHERE d.company_id = p_company_id AND d.customer_id = p_customer_id AND b.supply_period_id = s.supply_period_id AND b.period_month = s.period_month
   ORDER BY d.sequence_number DESC LIMIT 1;
  cancelled := s.basis->>'cancelled' = 'true';
  -- A delivery that never started and was never paid for has nothing to show.
  IF cancelled AND booked.id IS NULL AND last_document.id IS NULL THEN CONTINUE; END IF;
  IF cancelled THEN
   form := CASE WHEN last_document.kind IN ('invoice','adjustment') THEN 'self_billing' ELSE 'deduction_only' END;
  ELSIF NOT s.invoiceable THEN
   stop := coalesce(s.holds->0->>'code', 'production_values_invalid');
  ELSE
   form := gridex_production_settings.settlement_form_v1(p_company_id, p_customer_id, s.id, (s.basis->>'firstDay')::date);
   -- The terms must still be accepted today.
   IF form = 'self_billing' THEN form := gridex_production_settings.settlement_form_v1(p_company_id, p_customer_id, s.id, today); END IF;
   IF starts_with(form, 'hold_') THEN stop := form; END IF;
  END IF;
  IF stop IS NULL AND EXISTS (SELECT FROM (SELECT r.response FROM gridex_production_settings.self_billing_responses r
    WHERE r.company_id = p_company_id AND r.customer_id = p_customer_id AND r.document_id = last_document.id ORDER BY r.seq DESC LIMIT 1) r
    WHERE r.response = 'objected') AND last_document.statement_id = s.id THEN stop := 'objected'; END IF;
  IF stop IS NULL AND (s.basis->>'isAgent')::boolean
   AND (gridex_production_settings.current_terms_v1(p_company_id, 'production_contract', today)).mandate#>'{payout,included}' IS DISTINCT FROM 'true'::jsonb
  THEN stop := 'payout_not_in_mandate'; END IF;
  IF stop IS NULL AND form = 'self_billing' THEN
   SELECT p.documents, p.problem INTO docs, stop FROM gridex_production_settings.preview_self_billing_v1(p_company_id, p_actor_user_id, p_customer_id, s.id,
    gridex_production_settings.electronic_choice_v1(p_company_id, p_customer_id, s.id, today)) p;
  ELSIF stop IS NULL THEN
   -- The same checks as for a document: finished period, unchanged source and the yearly VAT limit.
   SELECT b INTO source FROM gridex_production_settings.compensation_inputs_v1(p_company_id, s.period_month, s.supply_period_id) b;
   IF source IS DISTINCT FROM s.basis THEN stop := 'self_billing_statement_stale';
   ELSIF NOT cancelled AND (s.basis->>'lastDay')::date >= today THEN stop := 'self_billing_statement_held';
   ELSIF NOT cancelled AND gridex_production_settings.vat_limit_exceeded_v1(p_company_id, p_customer_id, s.period_month, s.id, s.result->'lines')
    THEN stop := 'self_billing_vat_limit_exceeded'; END IF;
  END IF;
  IF stop IS NOT NULL THEN
   notices := notices || jsonb_build_array(jsonb_build_object('code', stop, 'periodMonth', s.period_month, 'statementId', s.id,
    'kwh', (SELECT trim_scale(sum((l->>'kwh')::numeric))::text FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.result->'lines') = 'array' THEN s.result->'lines' ELSE '[]' END) l)));
   CONTINUE;
  END IF;
  data := gridex_production_settings.self_billing_delta_v1(booked.result, CASE WHEN NOT cancelled THEN s.result END);
  IF booked.id IS NOT NULL AND booked.basis->>'cancelled' = 'true' THEN
   data := gridex_production_settings.self_billing_delta_v1(NULL, CASE WHEN NOT cancelled THEN s.result END);
  END IF;
  SELECT coalesce(sum(l.amount_ore), 0) INTO booked_net FROM gridex_production_settings.credit_ledger l
   JOIN gridex_production_settings.compensation_statements b ON b.company_id = l.company_id AND b.id = l.statement_id
   WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id AND b.supply_period_id = s.supply_period_id AND b.period_month = s.period_month;
  -- The lines and the ledger must give the same öre.
  IF (data->>'totalOre')::bigint - (data->>'feeOre')::bigint - (data->>'feeVatOre')::bigint + booked_net IS DISTINCT FROM
   (CASE WHEN cancelled THEN 0 ELSE ((s.result->>'amountSekIncVat')::numeric*100 - (s.result->>'feesSekIncVat')::numeric*100)::bigint END)
  THEN RAISE EXCEPTION 'production_parts_amount_invalid'; END IF;
  -- A new version with the same money and no new document changes nothing for the customer.
  IF booked.id IS NOT NULL AND (data->>'totalOre')::bigint = 0 AND (data->>'feeOre')::bigint + (data->>'feeVatOre')::bigint = 0
   AND booked.result->'lines' IS NOT DISTINCT FROM s.result->'lines' THEN CONTINUE; END IF;
  parts := parts || jsonb_build_array(data || jsonb_build_object('statementId', s.id, 'supplyPeriodId', s.supply_period_id, 'periodMonth', s.period_month,
   'form', form, 'correction', booked.id IS NOT NULL OR last_document.id IS NOT NULL AND last_document.statement_id <> s.id, 'productionOre', data->>'totalOre',
   'feeOre', ((data->>'feeOre')::bigint + (data->>'feeVatOre')::bigint)::text, 'feeNetOre', data->>'feeOre',
   'firstDay', coalesce(CASE WHEN cancelled THEN booked.basis->>'firstDay' END, s.basis->>'firstDay'),
   'lastDay', coalesce(CASE WHEN cancelled THEN booked.basis->>'lastDay' END, s.basis->>'lastDay'),
   'facilityId', (SELECT coalesce(m.ediel_metering_point_id, m.metering_point_id) FROM public.metering_points m
     WHERE m.company_id = p_company_id AND m.id = s.metering_point_id),
   -- Number and dates are set when the invoice is approved.
   'documents', (SELECT coalesce(jsonb_agg(d - ARRAY['id','number','issuedOn','objectionUntil'] ORDER BY pos), '[]') FROM jsonb_array_elements(docs) WITH ORDINALITY x(d, pos))));
 END LOOP;
 RETURN jsonb_build_object('parts', parts, 'notices', notices);
END $$;

-- Null when the customer has nothing from production. Then the invoice stays exactly as it is.
CREATE FUNCTION gridex_production_settings.build_invoice_offset_v1(p_company_id uuid, p_invoice_id uuid, p_billing_month text, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE
 invoice public.customer_invoices; settings jsonb; content jsonb; plan jsonb;
 electricity bigint; production bigint; fee bigint; carry bigint; net bigint; applied bigint;
BEGIN
 SELECT * INTO STRICT invoice FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = p_invoice_id;
 IF invoice.amount_inc_vat IS NULL OR invoice.amount_inc_vat < 0 OR mod(invoice.amount_inc_vat*100, 1) <> 0 THEN RAISE EXCEPTION 'production_offset_invoice_invalid'; END IF;
 electricity := invoice.amount_inc_vat*100;
 settings := gridex_production_settings.settlement_settings_v1(p_company_id, (clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
 content := gridex_production_settings.production_parts_v1(p_company_id, invoice.customer_id, p_billing_month, p_actor_user_id);
 SELECT coalesce(sum((x->>'productionOre')::bigint), 0), coalesce(sum((x->>'feeOre')::bigint), 0) INTO production, fee FROM jsonb_array_elements(content->'parts') x;
 -- Money in an open payout proposal is not used twice.
 carry := gridex_production_settings.credit_balance_v1(p_company_id, invoice.customer_id) - coalesce((SELECT sum(p.amount_ore)
  FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = invoice.customer_id AND p.status = 'proposed'), 0);
 IF content->'parts' = '[]' AND content->'notices' = '[]' AND carry = 0 THEN RETURN NULL; END IF;
 net := production - fee + carry;
 applied := least(net, CASE WHEN settings->>'mode' = 'pay_out' THEN 0 ELSE electricity END);
 plan := jsonb_build_object('mode', settings->>'mode', 'electricityOre', electricity, 'productionOre', production, 'feeOre', fee, 'carryInOre', carry,
  'appliedOre', applied, 'carryOutOre', net - applied, 'amountToPayOre', electricity - applied,
  'section', jsonb_build_object('heading', coalesce(settings->>'invoiceHeading', 'Produktion'), 'surplus', settings->>'surplus', 'parts', content->'parts'), 'notices', content->'notices');
 RETURN plan || jsonb_build_object('sha256', encode(sha256(convert_to((plan || jsonb_build_object('companyId', p_company_id, 'invoiceId', p_invoice_id,
  'customerId', invoice.customer_id, 'billingMonth', p_billing_month))::text, 'UTF8')), 'hex'));
END $$;

CREATE FUNCTION gridex_production_settings.save_invoice_offset_v1(p_company_id uuid, p_invoice_id uuid, p_billing_month text, p_actor_user_id uuid, p_plan jsonb) RETURNS void
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 IF p_plan IS NULL THEN
  DELETE FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.invoice_id = p_invoice_id AND o.frozen_at IS NULL;
  UPDATE public.customer_invoices i SET amount_to_pay = NULL WHERE i.company_id = p_company_id AND i.id = p_invoice_id AND i.amount_to_pay IS NOT NULL;
  RETURN;
 END IF;
 INSERT INTO gridex_production_settings.invoice_offsets(company_id, invoice_id, customer_id, billing_month, mode, electricity_ore, production_ore, fee_ore,
  carry_in_ore, applied_ore, carry_out_ore, amount_to_pay_ore, statement_ids, section, notices, sha256, planned_by)
 SELECT p_company_id, p_invoice_id, i.customer_id, p_billing_month, p_plan->>'mode', (p_plan->>'electricityOre')::bigint, (p_plan->>'productionOre')::bigint,
  (p_plan->>'feeOre')::bigint, (p_plan->>'carryInOre')::bigint, (p_plan->>'appliedOre')::bigint, (p_plan->>'carryOutOre')::bigint, (p_plan->>'amountToPayOre')::bigint,
  ARRAY(SELECT (x->>'statementId')::uuid FROM jsonb_array_elements(p_plan#>'{section,parts}') x), p_plan->'section', p_plan->'notices', p_plan->>'sha256', p_actor_user_id
 FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = p_invoice_id
 ON CONFLICT (company_id, invoice_id) DO UPDATE SET billing_month = excluded.billing_month, mode = excluded.mode, electricity_ore = excluded.electricity_ore,
  production_ore = excluded.production_ore, fee_ore = excluded.fee_ore, carry_in_ore = excluded.carry_in_ore, applied_ore = excluded.applied_ore,
  carry_out_ore = excluded.carry_out_ore, amount_to_pay_ore = excluded.amount_to_pay_ore, statement_ids = excluded.statement_ids, section = excluded.section,
  notices = excluded.notices, sha256 = excluded.sha256, planned_by = excluded.planned_by, planned_at = clock_timestamp();
 UPDATE public.customer_invoices i SET amount_to_pay = (p_plan->>'amountToPayOre')::numeric/100 WHERE i.company_id = p_company_id AND i.id = p_invoice_id;
END $$;

-- A real draft always comes before a test draft. Then the draft for the consumption point of the plant, otherwise the largest draft of the month. A grouped invoice counts as one.
CREATE FUNCTION gridex_production_settings.offset_invoice_v1(p_company_id uuid, p_customer_id uuid, p_billing_month text) RETURNS uuid
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 WITH drafts AS (
  SELECT i.id, i.amount_inc_vat, e.environment, ARRAY[u.metering_point_id] points
   FROM public.customer_invoices i JOIN public.invoice_export_items e ON e.company_id = i.company_id AND e.id = i.invoice_export_item_id
   JOIN public.invoice_export_runs r ON r.company_id = e.company_id AND r.id = e.export_run_id
   JOIN public.billing_underlays u ON u.company_id = e.company_id AND u.id = e.billing_underlay_id
   WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id AND i.status = 'draft' AND e.status = 'pending' AND e.export_file_id IS NULL
    AND r.billing_month = p_billing_month AND i.metadata#>>'{approval,status}' IS DISTINCT FROM 'approved'
  UNION ALL
  SELECT i.id, i.amount_inc_vat, g.environment, ARRAY(SELECT u.metering_point_id FROM gridex_invoice_groups.sources s
     JOIN public.billing_underlays u ON u.company_id = s.company_id AND u.id = s.billing_underlay_id WHERE s.company_id = g.company_id AND s.invoice_id = g.invoice_id)
   FROM gridex_invoice_groups.drafts g JOIN public.customer_invoices i ON i.company_id = g.company_id AND i.id = g.invoice_id
   WHERE g.company_id = p_company_id AND g.customer_id = p_customer_id AND g.billing_month = p_billing_month AND i.status = 'draft' AND i.invoice_number IS NULL
    AND NOT EXISTS (SELECT FROM gridex_invoice_groups.approvals a WHERE a.company_id = g.company_id AND a.invoice_id = g.invoice_id)
    AND NOT EXISTS (SELECT FROM gridex_invoice_groups.issue_outcomes o WHERE o.company_id = g.company_id AND o.invoice_id = g.invoice_id)
 ), own AS (
  SELECT DISTINCT m.consumption_metering_point_id point FROM gridex_production_settings.compensation_statements s
   JOIN public.metering_points m ON m.company_id = s.company_id AND m.id = s.metering_point_id
   WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id AND m.consumption_metering_point_id IS NOT NULL
 )
 SELECT d.id FROM drafts d WHERE d.amount_inc_vat >= 0
 ORDER BY d.environment = 'production' DESC, EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.invoice_id = d.id) DESC,
  EXISTS (SELECT FROM own WHERE own.point = ANY (d.points)) DESC, d.amount_inc_vat DESC, d.id LIMIT 1
$$;

-- A plan on a test draft never holds the money when there is a real draft.
CREATE FUNCTION gridex_production_settings.release_test_plan_v1(p_company_id uuid, p_customer_id uuid, p_invoice_id uuid, p_actor_user_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE test_invoice uuid;
BEGIN
 IF NOT EXISTS (SELECT FROM public.invoice_export_items e JOIN public.customer_invoices i ON i.company_id = e.company_id AND i.invoice_export_item_id = e.id
    WHERE i.company_id = p_company_id AND i.id = p_invoice_id AND e.environment = 'production')
  AND NOT EXISTS (SELECT FROM gridex_invoice_groups.drafts g WHERE g.company_id = p_company_id AND g.invoice_id = p_invoice_id AND g.environment = 'production') THEN RETURN; END IF;
 FOR test_invoice IN SELECT o.invoice_id FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id AND o.frozen_at IS NULL
  AND o.invoice_id <> p_invoice_id AND (EXISTS (SELECT FROM public.customer_invoices i JOIN public.invoice_export_items e ON e.company_id = i.company_id AND e.id = i.invoice_export_item_id
     WHERE i.company_id = o.company_id AND i.id = o.invoice_id AND e.environment = 'test')
   OR EXISTS (SELECT FROM gridex_invoice_groups.drafts g WHERE g.company_id = o.company_id AND g.invoice_id = o.invoice_id AND g.environment = 'test')) LOOP
  PERFORM FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = test_invoice FOR UPDATE;
  IF gridex_production_settings.release_invoice_offset_v1(p_company_id, test_invoice, p_actor_user_id, 'Skarp faktura finns') THEN
   UPDATE public.customer_invoices i SET amount_to_pay = NULL WHERE i.company_id = p_company_id AND i.id = test_invoice;
  END IF;
 END LOOP;
END $$;

CREATE FUNCTION gridex_production_settings.plan_customer_v1(p_company_id uuid, p_customer_id uuid, p_billing_month text, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE invoice uuid; plan jsonb; content jsonb; notice jsonb;
BEGIN
 PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, p_customer_id);
 -- Before the invoice row, in the same order as the approval. The rows saved below refer to the company.
 PERFORM FROM public.companies c WHERE c.id = p_company_id FOR KEY SHARE;
 invoice := gridex_production_settings.offset_invoice_v1(p_company_id, p_customer_id, p_billing_month);
 PERFORM gridex_production_settings.release_test_plan_v1(p_company_id, p_customer_id, invoice, p_actor_user_id);
 -- An earlier invoice is still being reviewed. Its plan holds the money until it is approved or stopped.
 IF EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id
   AND o.frozen_at IS NULL AND o.invoice_id IS DISTINCT FROM invoice) THEN
  RETURN jsonb_build_object('customerId', p_customer_id, 'invoiceId', invoice, 'status', 'waiting');
 END IF;
 IF invoice IS NULL THEN
  content := gridex_production_settings.production_parts_v1(p_company_id, p_customer_id, p_billing_month, p_actor_user_id);
  IF content->'parts' = '[]' THEN RETURN jsonb_build_object('customerId', p_customer_id, 'invoiceId', NULL, 'status', 'none'); END IF;
  PERFORM gridex_production_settings.production_task_v1(p_company_id, p_customer_id, p_actor_user_id, 'without_invoice', jsonb_build_object('billingMonth', p_billing_month));
  RETURN jsonb_build_object('customerId', p_customer_id, 'invoiceId', NULL, 'status', 'without_invoice');
 END IF;
 -- Same row order as the approval. An approval that wins makes this draft unavailable.
 PERFORM FROM gridex_invoice_groups.drafts g WHERE g.company_id = p_company_id AND g.invoice_id = invoice FOR UPDATE;
 PERFORM FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = invoice FOR UPDATE;
 IF gridex_production_settings.offset_invoice_v1(p_company_id, p_customer_id, p_billing_month) IS DISTINCT FROM invoice THEN
  RETURN jsonb_build_object('customerId', p_customer_id, 'invoiceId', invoice, 'status', 'waiting');
 END IF;
 plan := gridex_production_settings.build_invoice_offset_v1(p_company_id, invoice, p_billing_month, p_actor_user_id);
 PERFORM gridex_production_settings.save_invoice_offset_v1(p_company_id, invoice, p_billing_month, p_actor_user_id, plan);
 IF plan IS NULL THEN RETURN jsonb_build_object('customerId', p_customer_id, 'invoiceId', invoice, 'status', 'none'); END IF;
 FOR notice IN SELECT n FROM jsonb_array_elements(plan->'notices') n
  WHERE n->>'code' ~ '^(hold_(agreement|own_invoice)|self_billing_|payout_not_in_mandate|objected)'
  UNION ALL SELECT jsonb_build_object('code', 'deduction_only', 'statementId', x->'statementId') FROM jsonb_array_elements(plan#>'{section,parts}') x WHERE x->>'form' = 'deduction_only'
 LOOP
  PERFORM gridex_production_settings.production_task_v1(p_company_id, p_customer_id, p_actor_user_id, notice->>'code', jsonb_build_object('invoiceId', invoice, 'statementId', notice->'statementId'));
 END LOOP;
 RETURN jsonb_build_object('customerId', p_customer_id, 'invoiceId', invoice, 'status', CASE WHEN plan#>'{section,parts}' = '[]' AND plan->'appliedOre' = '0' THEN 'notice' ELSE 'planned' END);
END $$;

-- One call after the drafts of the month exist. Customers without production are never touched.
CREATE FUNCTION public.ediel_plan_production_offsets_v1(p_company_id uuid, p_billing_month text, p_actor_user_id uuid, p_lock_token uuid, p_customer_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE customer uuid; receipt jsonb; receipts jsonb := '[]'; invoice uuid; plan jsonb; reason text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'production_offset_forbidden' USING ERRCODE = '42501'; END IF;
 IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_billing_month IS NULL OR p_billing_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
  RAISE EXCEPTION 'production_offset_input_invalid' USING ERRCODE = '22023';
 END IF;
 IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE AND NOT EXISTS (SELECT FROM public.company_memberships m
   WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id AND m.status = 'active' AND m.is_active) THEN
  RAISE EXCEPTION 'production_offset_forbidden' USING ERRCODE = '42501';
 END IF;
 -- Only the owner of the month may plan, as for the drafts themselves.
 PERFORM FROM public.automation_locks l WHERE l.company_id = p_company_id AND l.lock_key = 'billing-monthly-prepare:'||p_company_id||':'||p_billing_month
  AND l.lock_token = p_lock_token AND l.expires_at > clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'production_offset_lease_unavailable' USING ERRCODE = '42501'; END IF;
 FOR customer IN SELECT c FROM (
   SELECT s.customer_id c FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company_id AND s.period_month <= p_billing_month
    AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child WHERE child.company_id = s.company_id AND child.supersedes_id = s.id)
    AND NOT EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = s.company_id AND l.statement_id = s.id)
   UNION SELECT l.customer_id FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id GROUP BY l.customer_id HAVING sum(l.amount_ore) <> 0
   UNION SELECT o.customer_id FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.frozen_at IS NULL AND o.billing_month = p_billing_month
  ) x WHERE p_customer_id IS NULL OR c = p_customer_id ORDER BY c
 LOOP
  BEGIN
   receipt := gridex_production_settings.plan_customer_v1(p_company_id, customer, p_billing_month, p_actor_user_id);
  EXCEPTION
   WHEN lock_not_available OR deadlock_detected OR query_canceled OR insufficient_privilege THEN RAISE;
   WHEN OTHERS THEN
    -- Never an invoice without the deduction in silence: the draft gets a stop that the approval reads.
    reason := SQLSTATE;
    invoice := gridex_production_settings.offset_invoice_v1(p_company_id, customer, p_billing_month);
    IF invoice IS NOT NULL AND NOT EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.customer_id = customer
      AND o.frozen_at IS NULL AND o.invoice_id <> invoice) THEN
     SELECT jsonb_build_object('mode', 'deduct', 'electricityOre', e.ore, 'productionOre', 0, 'feeOre', 0, 'carryInOre', 0, 'appliedOre', 0, 'carryOutOre', 0, 'amountToPayOre', e.ore,
       'section', '{"heading":"Produktion","parts":[]}'::jsonb, 'notices', '[{"code":"plan_failed"}]'::jsonb, 'sha256', encode(sha256(convert_to('plan_failed:'||invoice::text, 'UTF8')), 'hex'))
      INTO plan FROM (SELECT round(i.amount_inc_vat*100)::bigint ore FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = invoice) e;
     PERFORM gridex_production_settings.save_invoice_offset_v1(p_company_id, invoice, p_billing_month, p_actor_user_id, plan);
    END IF;
    PERFORM gridex_production_settings.production_task_v1(p_company_id, customer, p_actor_user_id, 'plan_failed', jsonb_build_object('invoiceId', invoice, 'reason', reason));
    receipt := jsonb_build_object('customerId', customer, 'invoiceId', invoice, 'status', 'failed');
  END;
  receipts := receipts || jsonb_build_array(receipt);
 END LOOP;
 RETURN receipts;
END $$;

-- Book the parts and create the documents. Used with an invoice, or for a month without one.
CREATE FUNCTION gridex_production_settings.book_production_parts_v1(p_company_id uuid, p_customer_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_parts jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE part jsonb; documents jsonb; result jsonb := '[]'; today date := (clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
 FOR part IN SELECT x FROM jsonb_array_elements(p_parts) WITH ORDINALITY v(x, pos) ORDER BY pos LOOP
  documents := '[]';
  IF part->>'form' = 'self_billing' THEN
   documents := gridex_production_settings.issue_authorized_v1(p_company_id, p_actor_user_id, p_customer_id, (part->>'statementId')::uuid,
    gridex_production_settings.electronic_choice_v1(p_company_id, p_customer_id, (part->>'statementId')::uuid, today), NULL)->'documents';
  END IF;
  INSERT INTO gridex_production_settings.credit_ledger(company_id, customer_id, kind, amount_ore, statement_id, invoice_id, created_by)
   VALUES (p_company_id, p_customer_id, 'credited', (part->>'productionOre')::bigint, (part->>'statementId')::uuid, p_invoice_id, p_actor_user_id);
  IF (part->>'feeOre')::bigint <> 0 THEN
   INSERT INTO gridex_production_settings.credit_ledger(company_id, customer_id, kind, amount_ore, statement_id, invoice_id, created_by)
    VALUES (p_company_id, p_customer_id, 'fee', -(part->>'feeOre')::bigint, (part->>'statementId')::uuid, p_invoice_id, p_actor_user_id);
  END IF;
  result := result || jsonb_build_array(part || jsonb_build_object('documents', documents));
 END LOOP;
 RETURN result;
END $$;

-- Called inside the approval. The plan is built again; any change stops the approval.
CREATE FUNCTION gridex_production_settings.settle_invoice_offset_v1(p_company_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_expected_sha256 text, p_environment text) RETURNS void
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE o gridex_production_settings.invoice_offsets; plan jsonb; parts jsonb;
BEGIN
 SELECT * INTO o FROM gridex_production_settings.invoice_offsets x WHERE x.company_id = p_company_id AND x.invoice_id = p_invoice_id;
 IF NOT FOUND THEN
  IF p_expected_sha256 IS NOT NULL THEN RAISE EXCEPTION 'production_offset_changed' USING ERRCODE = '40001'; END IF;
  RETURN;
 END IF;
 -- A plan that appeared after the approval began stops here, before any more locks are taken.
 IF o.sha256 IS DISTINCT FROM p_expected_sha256 THEN RAISE EXCEPTION 'production_offset_changed' USING ERRCODE = '40001'; END IF;
 IF o.frozen_at IS NOT NULL THEN RETURN; END IF;
 PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, o.customer_id);
 SELECT * INTO o FROM gridex_production_settings.invoice_offsets x WHERE x.company_id = p_company_id AND x.invoice_id = p_invoice_id FOR UPDATE;
 IF o.sha256 IS DISTINCT FROM p_expected_sha256 THEN RAISE EXCEPTION 'production_offset_changed' USING ERRCODE = '40001'; END IF;
 IF o.frozen_at IS NOT NULL THEN RETURN; END IF;
 IF o.notices @> '[{"code":"plan_failed"}]' THEN RAISE EXCEPTION 'production_offset_plan_failed' USING ERRCODE = '23514'; END IF;
 IF (public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, o.customer_id, 'invoice') IN ('none','allowed')) IS NOT TRUE THEN
  RAISE EXCEPTION 'production_offset_forbidden' USING ERRCODE = '42501';
 END IF;
 plan := gridex_production_settings.build_invoice_offset_v1(p_company_id, p_invoice_id, o.billing_month, p_actor_user_id);
 IF plan IS NULL OR plan->>'sha256' IS DISTINCT FROM o.sha256 THEN RAISE EXCEPTION 'production_offset_changed' USING ERRCODE = '40001'; END IF;
 -- A test invoice shows the same section, but never uses the customer's real money or numbers.
 IF p_environment = 'production' THEN
  parts := gridex_production_settings.book_production_parts_v1(p_company_id, o.customer_id, p_invoice_id, p_actor_user_id, o.section->'parts');
  IF o.applied_ore <> 0 THEN
   INSERT INTO gridex_production_settings.credit_ledger(company_id, customer_id, kind, amount_ore, invoice_id, created_by)
    VALUES (p_company_id, o.customer_id, 'applied', -o.applied_ore, p_invoice_id, p_actor_user_id);
  END IF;
 ELSE parts := o.section->'parts';
 END IF;
 UPDATE gridex_production_settings.invoice_offsets x SET section = x.section || jsonb_build_object('parts', parts), frozen_by = p_actor_user_id, frozen_at = clock_timestamp()
  WHERE x.company_id = p_company_id AND x.invoice_id = p_invoice_id;
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'production_offset', p_invoice_id::text, 'production_offset.settled',
   jsonb_build_object('sha256', o.sha256, 'appliedOre', o.applied_ore, 'environment', p_environment));
END $$;

-- Taken before the approval locks its own rows, so the order is the same as for the writers of statements and documents.
CREATE FUNCTION gridex_production_settings.lock_offset_customer_v1(p_company_id uuid, p_invoice_id uuid, p_item_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE customer uuid;
BEGIN
 SELECT o.customer_id INTO customer FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.frozen_at IS NULL
  AND o.invoice_id = coalesce(p_invoice_id, (SELECT i.id FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.invoice_export_item_id = p_item_id));
 IF FOUND THEN PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, customer); END IF;
END $$;

-- What the customer document shows. Null without production.
CREATE FUNCTION gridex_production_settings.invoice_document_section_v1(p_company_id uuid, p_invoice_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT jsonb_build_object('amountToPay', round(o.amount_to_pay_ore/100.0, 2)::text, 'production', jsonb_build_object('mode', o.mode,
  'electricityOre', o.electricity_ore::text, 'productionOre', o.production_ore::text, 'feeOre', o.fee_ore::text, 'carryInOre', o.carry_in_ore::text,
  'appliedOre', o.applied_ore::text, 'carryOutOre', o.carry_out_ore::text, 'amountToPayOre', o.amount_to_pay_ore::text, 'section', o.section, 'notices', o.notices))
 FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.invoice_id = p_invoice_id AND o.frozen_at IS NOT NULL
$$;

DO $migration$
DECLARE body text; old_text text; new_text text; target regprocedure;
BEGIN
 -- Single invoice.
 target := 'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$  -- Only a first approval can acquire new source authority. Reading a$old$;
 new_text := $new$  PERFORM gridex_production_settings.lock_offset_customer_v1(p_company_id,NULL,p_export_item_id);
$new$ || old_text;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_approval_source_changed'; END IF;
 body := replace(body, old_text, new_text);
 old_text := $old$  v_approved_at:=clock_timestamp();
$old$;
 new_text := $new$  PERFORM gridex_production_settings.settle_invoice_offset_v1(p_company_id,v_invoice.id,p_actor_user_id,
    p_expected_context->>'production_offset_sha256',v_item.environment);
$new$ || old_text;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_approval_source_changed'; END IF;
 EXECUTE replace(body, old_text, new_text);

 -- The test center has its own approval. A test invoice is frozen but never booked.
 target := 'public.gridex_approve_invoice_test_item_v1(uuid,uuid,jsonb)'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$  v_audit_id := gen_random_uuid();$old$;
 new_text := $new$  PERFORM gridex_production_settings.settle_invoice_offset_v1(p_company_id,v_invoice.id,v_actor,
    p_approval->>'production_offset_sha256',v_item.environment);
$new$ || old_text;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_test_approval_source_changed'; END IF;
 EXECUTE replace(body, old_text, new_text);

 -- Grouped invoice. The review hash already covers the offset, see below.
 target := 'public.gridex_approve_consolidated_invoice_draft_v1(uuid,uuid,uuid,text)'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$ SELECT * INTO grouped FROM gridex_invoice_groups.drafts g$old$;
 new_text := $new$ PERFORM gridex_production_settings.lock_offset_customer_v1(p_company_id,p_invoice_id,NULL);
$new$ || old_text;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_group_approval_source_changed'; END IF;
 body := replace(body, old_text, new_text);
 old_text := $old$ INSERT INTO gridex_invoice_groups.approvals(company_id,invoice_id,review_hash,approved_by)$old$;
 new_text := $new$ PERFORM gridex_production_settings.settle_invoice_offset_v1(p_company_id,p_invoice_id,p_actor_user_id,
   (SELECT o.sha256 FROM gridex_production_settings.invoice_offsets o WHERE o.company_id=p_company_id AND o.invoice_id=p_invoice_id),grouped.environment);
$new$ || old_text;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_group_approval_source_changed'; END IF;
 EXECUTE replace(body, old_text, new_text);

 -- Unchanged for every grouped invoice without production.
 target := 'gridex_invoice_groups.review_hash(uuid,uuid,text,text,text,jsonb,jsonb)'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$'snapshot',p_snapshot,'selectedSources',p_intent)::text$old$;
 new_text := $new$'snapshot',p_snapshot,'selectedSources',p_intent) || coalesce((SELECT jsonb_build_object('productionOffset',o.sha256)
   FROM gridex_production_settings.invoice_offsets o WHERE o.company_id=p_company AND o.invoice_id=p_invoice),'{}'::jsonb))::text$new$;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 OR cardinality(string_to_array(body, 'digest(jsonb_build_object(')) IS DISTINCT FROM 2
  OR cardinality(string_to_array(body, ' IMMUTABLE')) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_group_review_hash_source_changed'; END IF;
 EXECUTE replace(replace(replace(body, old_text, new_text), 'digest(jsonb_build_object(', 'digest((jsonb_build_object('), ' IMMUTABLE', ' STABLE');

 -- A grouped draft may get its amount to pay. The amount itself is checked against the offset row.
 target := 'gridex_invoice_groups.protect_draft()'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$    RAISE EXCEPTION 'invoice_group_draft_requires_group_workflow' USING ERRCODE='55000';$old$;
 new_text := $new$    IF TG_OP='UPDATE' AND OLD.status='draft' AND OLD.invoice_number IS NULL
      AND (to_jsonb(NEW)-'amount_to_pay')=(to_jsonb(OLD)-'amount_to_pay') THEN RETURN NEW; END IF;
$new$ || old_text;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_group_draft_guard_source_changed'; END IF;
 EXECUTE replace(body, old_text, new_text);

 -- The document of a grouped invoice carries the section and the amount to pay. Other documents get the same bytes as before.
 target := 'gridex_invoice_groups.freeze_customer_document()'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$'amountIncVat',NEW.amount_inc_vat::text,'sites',sites)::text,'UTF8');$old$;
 new_text := $new$'amountIncVat',NEW.amount_inc_vat::text,'sites',sites) || coalesce(
     gridex_production_settings.invoice_document_section_v1(NEW.company_id,NEW.id),'{}'::jsonb))::text,'UTF8');$new$;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 OR cardinality(string_to_array(body, 'convert_to(jsonb_build_object(')) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'invoice_group_document_source_changed';
 END IF;
 EXECUTE replace(replace(body, old_text, new_text), 'convert_to(jsonb_build_object(', 'convert_to((jsonb_build_object(');

 -- The reviewer sees the amount to pay before approving. Null without production.
 FOREACH target IN ARRAY ARRAY['public.gridex_list_consolidated_invoice_reviews_v1(uuid,text,uuid,uuid)','public.gridex_read_consolidated_invoice_review_v1(uuid,uuid)']::regprocedure[] LOOP
  body := pg_get_functiondef(target);
  old_text := $old$'totalAmount',i.amount_inc_vat,$old$;
  IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_group_review_source_changed'; END IF;
  body := replace(body, old_text, old_text || $new$'amountToPay',i.amount_to_pay,$new$);
  EXECUTE body;
 END LOOP;

 -- The neutral month file: a separate amount to pay, only for an invoice with production.
 target := 'public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb)'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$'quantityKwh',item.total_kwh::text,'currency',item.currency)));$old$;
 new_text := $new$'quantityKwh',item.total_kwh::text,'currency',item.currency)
        || coalesce(gridex_production_settings.invoice_document_section_v1(p_company_id,item.invoice_id),'{}'::jsonb)));$new$;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_mixed_file_source_changed'; END IF;
 EXECUTE replace(body, old_text, new_text);

 -- A file without the deduction can never be saved for an invoice that has one.
 target := (SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'gridex_invoice_file_archive'::regnamespace AND p.proname = 'create_file');
 body := pg_get_functiondef(target);
 old_text := $old$  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP$old$;
 new_text := $new$  IF EXISTS (SELECT FROM jsonb_array_elements(p_rows) x JOIN public.customer_invoices m ON m.company_id=p_company_id
      AND m.invoice_export_item_id=(x->>'invoice_export_item_id')::uuid
      WHERE (x#>>'{production,amount_to_pay}')::numeric IS DISTINCT FROM m.amount_to_pay
       OR (m.amount_to_pay=0 AND c.invoice_export_target_system='nordfin')) THEN
    RAISE EXCEPTION 'invoice_file_selection_changed' USING ERRCODE='23514',DETAIL='invoice_file_production_offset_changed';
  END IF;

$new$ || old_text;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_file_source_changed'; END IF;
 body := replace(body, old_text, new_text);
 old_text := $old$SET due_date = (r->>'due_date')::date$old$;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_file_source_changed'; END IF;
 EXECUTE replace(body, old_text, $new$SET due_date = CASE WHEN amount_to_pay = 0 THEN NULL ELSE (r->>'due_date')::date END$new$);

 -- Nothing to pay is never sent to a partner that collects or buys invoices.
 target := 'public.gridex_reserve_capway_dispatch_entry_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,text,timestamptz,text,text,text,text,text)'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$  IF item.customer_id IS NULL OR item.customer_contract_id IS NULL$old$;
 new_text := $new$  IF invoice.amount_to_pay = 0 THEN RAISE EXCEPTION 'production_zero_invoice_not_for_partner' USING ERRCODE='23514'; END IF;
$new$ || old_text;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'capway_dispatch_source_changed'; END IF;
 EXECUTE replace(body, old_text, new_text);
 target := 'public.gridex_preview_invoice_file_selection_v2(uuid,text,text,text)'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$   AND run.billing_month=p_billing_month AND run.provider=p_provider AND run.environment=p_environment$old$;
 new_text := old_text || $new$
   AND (p_provider<>'nordfin' OR NOT EXISTS (SELECT FROM public.customer_invoices v WHERE v.company_id=i.company_id
     AND v.invoice_export_item_id=i.id AND v.amount_to_pay=0))$new$;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_file_selection_source_changed'; END IF;
 EXECUTE replace(body, old_text, new_text);

 -- Left to pay after a credit note is counted from what the customer was asked to pay.
 target := 'public.gridex_invoice_credit_totals_v1(uuid,uuid[])'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$greatest(round(i.amount_inc_vat + coalesce(sum(n.amount_inc_vat), 0), 2), 0)$old$;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 OR cardinality(string_to_array(body, 'GROUP BY i.id, i.amount_inc_vat;')) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'invoice_credit_totals_source_changed';
 END IF;
 EXECUTE replace(replace(body, old_text, 'greatest(round(coalesce(i.amount_to_pay, i.amount_inc_vat) + coalesce(sum(n.amount_inc_vat), 0), 2), 0)'),
  'GROUP BY i.id, i.amount_inc_vat;', 'GROUP BY i.id, i.amount_inc_vat, i.amount_to_pay;');
 target := (SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'gridex_invoice_groups'::regnamespace AND p.proname = 'single_credit_receipt_v1');
 body := pg_get_functiondef(target);
 FOR old_text, new_text IN VALUES ('(SELECT round(i.amount_inc_vat + coalesce(', '(SELECT round(CASE WHEN i.amount_to_pay IS NULL THEN i.amount_inc_vat + coalesce('),
  ('= (p_note.company_id, p_note.original_invoice_id)), 0), 2)::text
      FROM', '= (p_note.company_id, p_note.original_invoice_id)), 0)
      ELSE greatest(i.amount_to_pay + coalesce((SELECT sum(n.amount_inc_vat) FROM gridex_invoice_groups.single_credit_notes n
        WHERE (n.company_id, n.original_invoice_id) = (p_note.company_id, p_note.original_invoice_id)), 0), 0) END, 2)::text
      FROM') LOOP
  IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_credit_receipt_source_changed'; END IF;
  body := replace(body, old_text, new_text);
 END LOOP;
 EXECUTE body;
END $migration$;

-- PB.07. A stopped or credited invoice gives the used money back to the balance, whoever reports it. The document stays and is never issued again.
CREATE FUNCTION gridex_production_settings.release_invoice_offset_v1(p_company_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_reason text) RETURNS boolean
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE o gridex_production_settings.invoice_offsets; applied bigint;
BEGIN
 SELECT * INTO o FROM gridex_production_settings.invoice_offsets x WHERE x.company_id = p_company_id AND x.invoice_id = p_invoice_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF o.frozen_at IS NULL THEN
  DELETE FROM gridex_production_settings.invoice_offsets x WHERE x.company_id = p_company_id AND x.invoice_id = p_invoice_id;
  RETURN true;
 END IF;
 IF o.reversed_at IS NULL THEN
  -- What a credit note has already given back is not given back again.
  SELECT -coalesce(sum(l.amount_ore), 0) INTO applied FROM gridex_production_settings.credit_ledger l
   WHERE l.company_id = p_company_id AND l.invoice_id = p_invoice_id AND l.kind IN ('applied','correction');
  IF applied <> 0 THEN
   INSERT INTO gridex_production_settings.credit_ledger(company_id, customer_id, kind, amount_ore, invoice_id, reason, created_by)
    VALUES (p_company_id, o.customer_id, 'reversed', applied, p_invoice_id, p_reason, coalesce(p_actor_user_id, o.frozen_by));
  END IF;
  UPDATE gridex_production_settings.invoice_offsets x SET reversed_by = coalesce(p_actor_user_id, o.frozen_by), reversed_at = clock_timestamp(), reversal_reason = p_reason
   WHERE x.company_id = p_company_id AND x.invoice_id = p_invoice_id;
 END IF;
 RETURN false;
END $$;
CREATE FUNCTION gridex_production_settings.stopped_invoice_offset_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 -- Our own credit notes cover only the electricity. An amount that production added to the invoice is then still to be paid there, so it must not also be put on the balance.
 IF NEW.status = 'credited' AND EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = NEW.company_id AND o.invoice_id = NEW.id AND o.applied_ore < 0)
  AND (SELECT -sum(n.amount_inc_vat) FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id = NEW.company_id AND n.original_invoice_id = NEW.id) >= NEW.amount_inc_vat THEN RETURN NEW; END IF;
 IF gridex_production_settings.release_invoice_offset_v1(NEW.company_id, NEW.id, NEW.updated_by,
  CASE NEW.status WHEN 'credited' THEN 'Fakturan krediterades' ELSE 'Fakturan stoppades' END) THEN NEW.amount_to_pay := NULL; END IF;
 RETURN NEW;
END $$;
-- Runs before production_amount_to_pay_update, which checks the result.
CREATE TRIGGER production_aa_stopped_invoice BEFORE UPDATE OF status ON public.customer_invoices FOR EACH ROW
 WHEN (OLD.amount_to_pay IS NOT NULL AND NEW.status IN ('void','cancelled','credited') AND OLD.status NOT IN ('void','cancelled','credited'))
 EXECUTE FUNCTION gridex_production_settings.stopped_invoice_offset_v1();
-- The partner refused the invoice, or it could not be sent. The deduction stays used while the invoice is valid, and a person must act at once.
CREATE FUNCTION gridex_production_settings.refused_invoice_offset_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 INSERT INTO public.customer_operation_tasks(company_id, customer_id, task_type, priority, title, metadata, created_by)
 SELECT NEW.company_id, NEW.customer_id, 'production_invoice_refused', 'urgent', 'Fakturan med avdrag för elproduktion har inte tagits emot av fakturapartnern',
  jsonb_build_object('code', 'invoice_refused', 'invoiceId', NEW.id), NEW.updated_by
 WHERE NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = NEW.company_id AND t.customer_id = NEW.customer_id AND t.task_type = 'production_invoice_refused'
  AND t.metadata->>'invoiceId' = NEW.id::text AND t.status IN ('open','in_progress','blocked','action_required'));
 RETURN NULL;
END $$;
CREATE TRIGGER production_refused_invoice AFTER UPDATE OF status ON public.customer_invoices FOR EACH ROW
 WHEN (NEW.amount_to_pay IS NOT NULL AND NEW.status = 'failed' AND OLD.status IS DISTINCT FROM 'failed') EXECUTE FUNCTION gridex_production_settings.refused_invoice_offset_v1();
CREATE FUNCTION gridex_production_settings.stopped_group_offset_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF gridex_production_settings.release_invoice_offset_v1(NEW.company_id, NEW.invoice_id, NEW.actor_user_id, 'Fakturan stoppades') THEN
  UPDATE public.customer_invoices i SET amount_to_pay = NULL WHERE i.company_id = NEW.company_id AND i.id = NEW.invoice_id;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER production_stopped_group AFTER INSERT ON gridex_invoice_groups.issue_outcomes FOR EACH ROW
 WHEN (NEW.outcome = 'cancelled') EXECUTE FUNCTION gridex_production_settings.stopped_group_offset_v1();

-- A credit note is for the electricity. It first lowers what is left to pay; the part that production had paid goes back to the balance, never to the bank.
CREATE FUNCTION gridex_production_settings.credited_invoice_offset_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE o gridex_production_settings.invoice_offsets; back bigint; earlier bigint;
BEGIN
 SELECT * INTO o FROM gridex_production_settings.invoice_offsets x WHERE x.company_id = NEW.company_id AND x.invoice_id = NEW.original_invoice_id AND x.reversed_at IS NULL;
 IF NOT FOUND OR o.applied_ore <= 0 OR NOT EXISTS (SELECT FROM gridex_production_settings.credit_ledger l
   WHERE l.company_id = NEW.company_id AND l.invoice_id = NEW.original_invoice_id AND l.kind = 'applied') THEN RETURN NULL; END IF;
 SELECT least(o.applied_ore, greatest(0, (-sum(n.amount_inc_vat)*100)::bigint - o.amount_to_pay_ore)) INTO back FROM gridex_invoice_groups.single_credit_notes n
  WHERE n.company_id = NEW.company_id AND n.original_invoice_id = NEW.original_invoice_id;
 SELECT coalesce(sum(l.amount_ore), 0) INTO earlier FROM gridex_production_settings.credit_ledger l
  WHERE l.company_id = NEW.company_id AND l.invoice_id = NEW.original_invoice_id AND l.kind = 'correction';
 IF back > earlier THEN
  INSERT INTO gridex_production_settings.credit_ledger(company_id, customer_id, kind, amount_ore, invoice_id, reason, created_by)
   VALUES (NEW.company_id, o.customer_id, 'correction', back - earlier, NEW.original_invoice_id, 'Kreditfaktura '||NEW.credit_number, NEW.issued_by);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER production_credited_invoice AFTER INSERT ON gridex_invoice_groups.single_credit_notes FOR EACH ROW
 EXECUTE FUNCTION gridex_production_settings.credited_invoice_offset_v1();

-- An invoice with nothing to pay. It is a full invoice with its own number, already settled, and the company delivers it itself.
CREATE TABLE gridex_production_settings.settled_invoices (
 company_id uuid NOT NULL REFERENCES public.companies(id),
 invoice_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 invoice_number text NOT NULL CHECK (btrim(invoice_number) <> ''),
 environment text NOT NULL CHECK (environment IN ('test','production')),
 issued_on date NOT NULL,
 delivery_method text CHECK (delivery_method IN ('email','paper')),
 delivery_status text NOT NULL DEFAULT 'waiting' CHECK (delivery_status IN ('waiting','queued','task','test')),
 delivery_reference text CHECK (btrim(delivery_reference) <> ''),
 last_tried_at timestamptz,
 failed_tries integer NOT NULL DEFAULT 0 CHECK (failed_tries >= 0),
 settled_by uuid NOT NULL,
 settled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (company_id, invoice_id),
 FOREIGN KEY (company_id, invoice_id) REFERENCES gridex_production_settings.invoice_offsets(company_id, invoice_id),
 FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id)
);
CREATE INDEX settled_invoices_waiting_idx ON gridex_production_settings.settled_invoices (company_id) WHERE delivery_status = 'waiting';
ALTER TABLE gridex_production_settings.settled_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.settled_invoices FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.settled_invoices FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
 ('gridex_production_settings.settled_invoices', 'tenant', 'Invoices with nothing to pay after production, and how the company delivers them.', NULL, 'migration:20270120658001')
ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION public.ediel_settle_zero_invoice_v1(p_company_id uuid, p_export_item_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 item public.invoice_export_items; invoice public.customer_invoices; done gridex_production_settings.settled_invoices;
 series text; number_value text; clock timestamptz := clock_timestamp(); today date := (clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_underlay.export') IS NOT TRUE THEN
  RAISE EXCEPTION 'production_offset_forbidden' USING ERRCODE = '42501';
 END IF;
 PERFORM FROM public.companies c WHERE c.id = p_company_id FOR SHARE;
 SELECT * INTO item FROM public.invoice_export_items i WHERE i.company_id = p_company_id AND i.id = p_export_item_id FOR UPDATE;
 SELECT * INTO invoice FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.invoice_export_item_id = p_export_item_id FOR UPDATE;
 SELECT * INTO done FROM gridex_production_settings.settled_invoices s WHERE s.company_id = p_company_id AND s.invoice_id = invoice.id;
 IF FOUND THEN RETURN to_jsonb(done) || '{"existing":true}'; END IF;
 IF item.id IS NULL OR invoice.id IS NULL OR invoice.amount_to_pay IS DISTINCT FROM 0 OR invoice.status <> 'draft' OR item.export_file_id IS NOT NULL
  OR item.status NOT IN ('pending','failed','failed_retryable') OR item.provider_invoice_guid IS NOT NULL OR item.provider_invoice_id IS NOT NULL
  OR item.metadata#>>'{approval,status}' IS DISTINCT FROM 'approved' OR invoice.metadata#>>'{approval,status}' IS DISTINCT FROM 'approved'
  OR NOT EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.invoice_id = invoice.id
   AND o.frozen_at IS NOT NULL AND o.reversed_at IS NULL AND o.amount_to_pay_ore = 0) THEN
  RAISE EXCEPTION 'production_zero_invoice_not_ready' USING ERRCODE = '23514';
 END IF;
 number_value := invoice.invoice_number;
 IF number_value IS NULL THEN
  -- The partner never sees this invoice, so the number comes from the company's own series.
  series := gridex_invoice_groups.qualified_internal_series(p_company_id, item.environment);
  PERFORM FROM public.company_number_sequences s WHERE s.company_id = p_company_id AND s.sequence_key = series
   AND s.metadata#>>'{invoice_issuer,company_id}' = p_company_id::text AND s.metadata#>>'{invoice_issuer,environment}' = item.environment FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'production_zero_invoice_series_missing' USING ERRCODE = '23514'; END IF;
  number_value := public.gridex_next_document_number(p_company_id, series, NULL);
  IF EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.invoice_number = number_value) THEN
   RAISE EXCEPTION 'invoice_group_number_collision' USING ERRCODE = '23505';
  END IF;
 END IF;
 -- No due date: there is nothing to pay.
 UPDATE public.customer_invoices i SET invoice_number = number_value, status = 'paid', issued_at = clock, paid_at = clock, due_date = NULL,
  updated_by = p_actor_user_id, updated_at = clock WHERE i.company_id = p_company_id AND i.id = invoice.id;
 UPDATE public.invoice_export_items i SET status = 'sent', provider_status = 'settled_by_production', sent_at = clock, next_retry_at = NULL,
  error_code = NULL, updated_at = clock WHERE i.company_id = p_company_id AND i.id = item.id;
 INSERT INTO gridex_production_settings.settled_invoices(company_id, invoice_id, customer_id, invoice_number, environment, issued_on, delivery_status, settled_by)
  VALUES (p_company_id, invoice.id, invoice.customer_id, number_value, item.environment, today, CASE item.environment WHEN 'test' THEN 'test' ELSE 'waiting' END, p_actor_user_id)
  RETURNING * INTO done;
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_invoice', invoice.id::text, 'production_offset.zero_invoice_settled',
   jsonb_build_object('invoiceExportItemId', item.id, 'invoiceNumber', number_value));
 RETURN to_jsonb(done) || '{"existing":false}';
END $$;

-- One invoice, or those that still wait. The scheduler reads every company in turn, and a row that failed goes last in its own company.
CREATE FUNCTION public.ediel_settled_invoice_deliveries_v1(p_company_id uuid, p_invoice_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'production_offset_forbidden' USING ERRCODE = '42501'; END IF;
 IF p_invoice_id IS NOT NULL AND p_company_id IS NULL THEN RAISE EXCEPTION 'production_offset_input_invalid' USING ERRCODE = '22023'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(row_value ORDER BY settled_at, invoice_id), '[]') FROM (
  SELECT s.settled_at, s.invoice_id, to_jsonb(s) || jsonb_build_object('invoice_export_item_id', i.invoice_export_item_id) row_value
  FROM gridex_production_settings.settled_invoices s JOIN public.customer_invoices i ON i.company_id = s.company_id AND i.id = s.invoice_id
  WHERE (p_company_id IS NULL OR s.company_id = p_company_id)
   AND CASE WHEN p_invoice_id IS NULL THEN s.delivery_status = 'waiting' ELSE s.invoice_id = p_invoice_id END
  ORDER BY row_number() OVER (PARTITION BY s.company_id ORDER BY s.last_tried_at NULLS FIRST, s.settled_at, s.invoice_id), s.last_tried_at NULLS FIRST, s.settled_at, s.invoice_id LIMIT 200) found);
END $$;

-- Saved after the message is in the company's own queue, or together with a case when a person must deliver the invoice.
CREATE FUNCTION public.ediel_save_settled_invoice_delivery_v1(p_company_id uuid, p_invoice_id uuid, p_method text, p_status text, p_reference text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE done gridex_production_settings.settled_invoices;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'production_offset_forbidden' USING ERRCODE = '42501'; END IF;
 IF p_status IS NULL OR p_status NOT IN ('waiting','queued','task') OR (p_status = 'queued' AND (p_method IS DISTINCT FROM 'email' OR nullif(btrim(p_reference), '') IS NULL)) THEN
  RAISE EXCEPTION 'production_offset_input_invalid' USING ERRCODE = '22023';
 END IF;
 -- A try that did not finish. The reference counts it; without one the company only has to wait. A person takes over after five.
 IF p_status = 'waiting' THEN
  UPDATE gridex_production_settings.settled_invoices s SET last_tried_at = clock_timestamp(), failed_tries = s.failed_tries + (nullif(btrim(p_reference), '') IS NOT NULL)::integer
   WHERE s.company_id = p_company_id AND s.invoice_id = p_invoice_id AND s.delivery_status = 'waiting' RETURNING * INTO done;
  IF NOT FOUND OR done.failed_tries < 5 THEN RETURN; END IF;
  p_status := 'task';
 END IF;
 UPDATE gridex_production_settings.settled_invoices s SET delivery_method = p_method, delivery_status = p_status, delivery_reference = nullif(btrim(p_reference), '')
  WHERE s.company_id = p_company_id AND s.invoice_id = p_invoice_id AND s.delivery_status = 'waiting' RETURNING * INTO done;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_status = 'task' THEN
  INSERT INTO public.customer_operation_tasks(company_id, customer_id, task_type, priority, title, metadata, created_by)
   VALUES (p_company_id, done.customer_id, 'production_zero_invoice_delivery', 'high', 'Leverera faktura '||done.invoice_number||' till kunden. Det finns inget att betala.',
    jsonb_build_object('invoiceId', p_invoice_id, 'invoiceNumber', done.invoice_number, 'reason', nullif(btrim(p_reference), ''), 'method', p_method), done.settled_by);
 END IF;
END $$;

DO $migration$
DECLARE body text; old_text text; new_text text; target regprocedure;
BEGIN
 -- A settled invoice never gets a partner receipt, and must not keep the month open.
 target := 'gridex_invoice_dispatch_period.has_verified_attempt(uuid,uuid,text)'::regprocedure;
 body := pg_get_functiondef(target);
 old_text := $old$  SELECT EXISTS (
    SELECT FROM public.invoice_export_items i$old$;
 new_text := $new$  SELECT EXISTS (
    SELECT FROM gridex_production_settings.settled_invoices done
    JOIN public.customer_invoices c ON c.company_id = done.company_id AND c.id = done.invoice_id AND c.status = 'paid' AND c.amount_to_pay = 0
    JOIN public.invoice_export_items i ON i.company_id = c.company_id AND i.id = c.invoice_export_item_id AND i.status = 'sent'
    JOIN public.invoice_export_runs r ON r.company_id = i.company_id AND r.id = i.export_run_id
    WHERE done.company_id = p_company AND i.billing_underlay_id = p_underlay AND r.billing_month = p_month
      AND r.environment = 'production' AND i.environment = r.environment AND done.environment = r.environment
  ) OR EXISTS (
    SELECT FROM public.invoice_export_items i$new$;
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_dispatch_period_source_changed'; END IF;
 EXECUTE replace(body, old_text, new_text);
END $migration$;

-- Months without an electricity invoice: the company sees the list and approves; the amount is kept for the next invoice.
CREATE FUNCTION public.ediel_production_without_invoice_v1(p_company_id uuid, p_actor_user_id uuid, p_billing_month text, p_customer_id uuid DEFAULT NULL, p_approve_sha256 text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE customer uuid; content jsonb; digest text; result jsonb := '[]'; approve boolean := p_approve_sha256 IS NOT NULL;
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.read') IS NOT TRUE
  OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, CASE WHEN approve THEN 'billing_underlay.export' ELSE 'billing_underlay.read' END) IS NOT TRUE THEN
  RAISE EXCEPTION 'production_offset_forbidden' USING ERRCODE = '42501';
 END IF;
 IF p_billing_month IS NULL OR p_billing_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR (approve AND p_customer_id IS NULL) THEN
  RAISE EXCEPTION 'production_offset_input_invalid' USING ERRCODE = '22023';
 END IF;
 FOR customer IN SELECT DISTINCT s.customer_id FROM gridex_production_settings.compensation_statements s
  WHERE s.company_id = p_company_id AND s.period_month <= p_billing_month AND (p_customer_id IS NULL OR s.customer_id = p_customer_id)
   AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child WHERE child.company_id = s.company_id AND child.supersedes_id = s.id)
   AND NOT EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = s.company_id AND l.statement_id = s.id)
   AND public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, s.customer_id, 'invoice') IN ('none','allowed') ORDER BY 1
 LOOP
  PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, customer);
  -- An invoice under review waits for its own approval.
  CONTINUE WHEN EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.customer_id = customer AND o.frozen_at IS NULL)
   OR gridex_production_settings.offset_invoice_v1(p_company_id, customer, p_billing_month) IS NOT NULL;
  content := gridex_production_settings.production_parts_v1(p_company_id, customer, p_billing_month, p_actor_user_id);
  CONTINUE WHEN content->'parts' = '[]';
  digest := encode(sha256(convert_to((content || jsonb_build_object('companyId', p_company_id, 'customerId', customer, 'billingMonth', p_billing_month))::text, 'UTF8')), 'hex');
  IF approve THEN
   IF digest IS DISTINCT FROM p_approve_sha256 THEN RAISE EXCEPTION 'production_offset_changed' USING ERRCODE = '40001'; END IF;
   content := content || jsonb_build_object('parts', gridex_production_settings.book_production_parts_v1(p_company_id, customer, NULL, p_actor_user_id, content->'parts'));
   INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
    VALUES (p_company_id, p_actor_user_id, 'production_offset', customer::text, 'production_offset.settled_without_invoice', jsonb_build_object('sha256', digest, 'billingMonth', p_billing_month));
   UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = clock_timestamp(), updated_at = clock_timestamp(), updated_by = p_actor_user_id
    WHERE t.company_id = p_company_id AND t.customer_id = customer AND t.task_type = 'production_without_invoice' AND t.status IN ('open','in_progress','blocked','action_required');
  END IF;
  result := result || jsonb_build_array(content || jsonb_build_object('companyId', p_company_id, 'customerId', customer, 'billingMonth', p_billing_month, 'sha256', digest,
   'approved', approve, 'balanceOre', gridex_production_settings.credit_balance_v1(p_company_id, customer)::text));
 END LOOP;
 IF approve AND result = '[]' THEN RAISE EXCEPTION 'production_offset_changed' USING ERRCODE = '40001'; END IF;
 RETURN result;
END $$;

-- F5, PB.07, PF.17. A month of any age is calculated again when its source has changed, also when the billing period is locked.
-- Only the production statement gets a new version. No electricity invoice is created or changed.
-- A source that cannot be read counts as changed. The calculation of that period then leaves its own case and does not stop the others.
CREATE FUNCTION gridex_production_settings.production_source_changed_v1(p_company_id uuid, p_period_month text, p_supply_period_id uuid, p_basis jsonb) RETURNS boolean
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 RETURN NOT EXISTS (SELECT FROM gridex_production_settings.compensation_inputs_v1(p_company_id, p_period_month, p_supply_period_id) b WHERE b = p_basis);
EXCEPTION WHEN OTHERS THEN RETURN true;
END $$;
CREATE FUNCTION public.ediel_stale_production_periods_v1(p_company_id uuid, p_run_month text, p_actor_user_id uuid, p_run_id uuid, p_lock_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 PERFORM gridex_production_settings.authorize_compensation_v1(p_company_id, p_run_month, p_actor_user_id, p_run_id, p_lock_token);
 RETURN (SELECT coalesce(jsonb_agg(DISTINCT m ORDER BY m), '[]') FROM (
  SELECT s.period_month m FROM gridex_production_settings.compensation_statements s
   JOIN public.customer_supply_periods p ON p.company_id = s.company_id AND p.id = s.supply_period_id
   WHERE s.company_id = p_company_id AND s.period_month < p_run_month
    AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child WHERE child.company_id = s.company_id AND child.supersedes_id = s.id)
    AND ((NOT s.invoiceable AND s.basis->>'cancelled' IS DISTINCT FROM 'true') OR p.updated_at > s.created_at
     OR EXISTS (SELECT FROM public.normalized_metering_values n WHERE n.company_id = s.company_id AND n.supply_period_id = s.supply_period_id AND n.direction = 'production'
      AND greatest(n.created_at, n.updated_at) > s.created_at
      AND n.period_start >= ((s.basis->>'firstDay')::date)::timestamp AT TIME ZONE 'Europe/Stockholm' - interval '1 day'
      AND n.period_start < ((s.basis->>'lastDay')::date + 2)::timestamp AT TIME ZONE 'Europe/Stockholm')
     OR EXISTS (SELECT FROM gridex_production_settings.customer_vat_statuses v WHERE v.company_id = s.company_id AND v.customer_id = s.customer_id AND v.created_at > s.created_at))
    -- The same source gives the same result. These two stops also depend on other statements.
    AND (s.holds @> '[{"code":"vat_limit_exceeded"}]' OR s.holds @> '[{"code":"legacy_underlay_exists"}]'
     OR gridex_production_settings.production_source_changed_v1(s.company_id, s.period_month, s.supply_period_id, s.basis))
  UNION
  -- Values that arrived after the month had been run.
  SELECT to_char(n.period_start AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM') FROM public.normalized_metering_values n
   JOIN public.customer_supply_periods p ON p.company_id = n.company_id AND p.id = n.supply_period_id
   WHERE n.company_id = p_company_id AND n.direction = 'production' AND n.revision_status = 'current' AND n.billing_status = 'billable'
    AND n.period_start < (p_run_month||'-01')::date::timestamp AT TIME ZONE 'Europe/Stockholm'
    AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements s WHERE s.company_id = n.company_id AND s.supply_period_id = n.supply_period_id
     AND s.period_month = to_char(n.period_start AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM'))
 ) x);
END $$;

-- The owner of a month may also recalculate earlier months. The lease that is checked is still its own.
CREATE FUNCTION gridex_production_settings.compensation_lease_month_v1(p_company_id uuid, p_period_month text, p_run_id uuid, p_lock_token uuid) RETURNS text
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT coalesce((SELECT r.period_month FROM public.billing_automation_runs r WHERE r.company_id = p_company_id AND r.id = p_run_id AND r.lock_token = p_lock_token
  AND r.status = 'running' AND r.period_month > p_period_month), p_period_month)
$$;
DO $migration$
DECLARE body text; part text; expected integer;
BEGIN
 body := pg_get_functiondef('gridex_production_settings.authorize_compensation_v1(uuid,text,uuid,uuid,uuid)'::regprocedure);
 IF cardinality(string_to_array(body, $x$'billing-monthly-prepare:'||p_company_id||':'||p_period_month$x$)) IS DISTINCT FROM 3
  OR cardinality(string_to_array(body, 'r.period_month=p_period_month')) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'production_authorization_source_changed'; END IF;
 body := replace(body, $x$'billing-monthly-prepare:'||p_company_id||':'||p_period_month$x$,
  $x$'billing-monthly-prepare:'||p_company_id||':'||gridex_production_settings.compensation_lease_month_v1(p_company_id,p_period_month,p_run_id,p_lock_token)$x$);
 EXECUTE replace(body, 'r.period_month=p_period_month', 'r.period_month=gridex_production_settings.compensation_lease_month_v1(p_company_id,p_period_month,p_run_id,p_lock_token)');
 body := pg_get_functiondef('public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid)'::regprocedure);
 FOR part, expected IN VALUES ('INTO renewed USING p_company_id,p_period_month,p_lock_token,p_run_id', 2), ($x$'billing-monthly-prepare:'||p_company_id||':'||p_period_month$x$, 2) LOOP
  IF cardinality(string_to_array(body, part)) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'production_compensation_source_changed'; END IF;
  body := replace(body, part, replace(part, 'p_period_month', 'gridex_production_settings.compensation_lease_month_v1(p_company_id,p_period_month,p_run_id,p_lock_token)'));
 END LOOP;
 EXECUTE body;
END $migration$;

DO $grants$
DECLARE routine regprocedure;
BEGIN
 FOR routine IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'gridex_production_settings'
  AND p.proname IN ('issue_authorized_v1','issue_with_original_v1','lock_production_customer_v1','production_task_v1','preview_self_billing_v1','electronic_choice_v1','production_parts_v1',
   'build_invoice_offset_v1','save_invoice_offset_v1','offset_invoice_v1','release_test_plan_v1','plan_customer_v1','book_production_parts_v1','settle_invoice_offset_v1','lock_offset_customer_v1','invoice_document_section_v1',
   'release_invoice_offset_v1','stopped_invoice_offset_v1','refused_invoice_offset_v1','stopped_group_offset_v1','credited_invoice_offset_v1','compensation_lease_month_v1','production_source_changed_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', routine);
 END LOOP;
END $grants$;
REVOKE ALL ON FUNCTION public.ediel_plan_production_offsets_v1(uuid, text, uuid, uuid, uuid), public.ediel_production_without_invoice_v1(uuid, uuid, text, uuid, text),
 public.ediel_stale_production_periods_v1(uuid, text, uuid, uuid, uuid),
 public.ediel_settle_zero_invoice_v1(uuid, uuid, uuid), public.ediel_settled_invoice_deliveries_v1(uuid, uuid), public.ediel_save_settled_invoice_delivery_v1(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_plan_production_offsets_v1(uuid, text, uuid, uuid, uuid), public.ediel_production_without_invoice_v1(uuid, uuid, text, uuid, text),
 public.ediel_stale_production_periods_v1(uuid, text, uuid, uuid, uuid),
 public.ediel_settle_zero_invoice_v1(uuid, uuid, uuid), public.ediel_settled_invoice_deliveries_v1(uuid, uuid), public.ediel_save_settled_invoice_delivery_v1(uuid, uuid, text, text, text) TO service_role;
COMMIT;
