-- r4456 25.19, PB.07, PF.17: when production raised an invoice and our own credit has covered all the electricity,
-- the raise is still to be paid there. If the partner then reports that it has credited the invoice, the message does
-- not say whether it is our own credit or the whole invoice. A person decides; no money moves by guess.
-- Left to pay is also 0 when the partner has credited the whole invoice, when the raise has gone back to the balance,
-- and when a credited invoice was paid.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $migration$
DECLARE target regprocedure := 'public.gridex_invoice_credit_totals_v1(uuid,uuid[])'::regprocedure;
 body text := pg_get_functiondef(target);
 old_text text := 'CASE WHEN i.amount_inc_vat IS NULL THEN NULL';
 old_group text := 'GROUP BY i.id, i.amount_inc_vat, i.amount_to_pay;';
BEGIN
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 OR cardinality(string_to_array(body, old_group)) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'invoice_credit_totals_source_changed';
 END IF;
 EXECUTE replace(replace(body, old_text, old_text || $new$
      -- Our own credit notes set the status only when they cover all the electricity. Otherwise the partner has credited the whole invoice.
      WHEN i.status = 'credited' AND (coalesce(-sum(n.amount_inc_vat), 0) < i.amount_inc_vat OR i.paid_at IS NOT NULL
        OR EXISTS (SELECT FROM public.invoice_export_items x WHERE x.company_id = i.company_id AND x.id = i.invoice_export_item_id AND x.provider_status = 'paid')
        OR EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = i.company_id AND o.invoice_id = i.id AND o.reversed_at IS NOT NULL)) THEN 0::numeric$new$),
  old_group, 'GROUP BY i.id, i.amount_inc_vat, i.amount_to_pay, i.status, i.paid_at, i.company_id, i.invoice_export_item_id;');
END $migration$;

CREATE UNIQUE INDEX customer_operation_tasks_production_credit_uidx ON public.customer_operation_tasks (company_id, (metadata ->> 'invoiceId'))
 WHERE task_type = 'production_credit_review';

CREATE FUNCTION gridex_production_settings.raised_credit_task_v1(p_company_id uuid, p_export_item_id uuid) RETURNS void
LANGUAGE sql SET search_path TO pg_catalog AS $$
 INSERT INTO public.customer_operation_tasks(company_id, customer_id, task_type, priority, title, description, metadata)
 SELECT i.company_id, i.customer_id, 'production_credit_review', 'high', 'Avgör vad fakturapartnern har krediterat',
  'Produktionen höjde fakturan och bolaget har krediterat all el. Höjningen är därför kvar att betala. Nu meddelar fakturapartnern att fakturan är krediterad. Kontrollera hos partnern om hela fakturan är krediterad, även höjningen, och välj sedan i uppgiften.',
  jsonb_build_object('source', 'production_offset', 'invoiceId', i.id, 'raisedOre', -o.applied_ore)
  FROM public.customer_invoices i
  JOIN gridex_production_settings.invoice_offsets o ON o.company_id = i.company_id AND o.invoice_id = i.id AND o.applied_ore < 0 AND o.frozen_at IS NOT NULL AND o.reversed_at IS NULL
  JOIN public.invoice_export_items x ON x.company_id = i.company_id AND x.id = i.invoice_export_item_id AND x.provider_status = 'credited'
 WHERE i.company_id = p_company_id AND i.invoice_export_item_id = p_export_item_id AND i.status = 'credited'
 ON CONFLICT (company_id, (metadata ->> 'invoiceId')) WHERE task_type = 'production_credit_review' DO NOTHING
$$;
CREATE FUNCTION gridex_production_settings.raised_credit_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE item uuid := CASE TG_TABLE_NAME WHEN 'invoice_export_items' THEN NEW.id ELSE (to_jsonb(NEW)->>'invoice_export_item_id')::uuid END;
BEGIN
 -- Our credit note and the partner's status can be saved at the same time. The later one must see the earlier one.
 PERFORM pg_advisory_xact_lock(hashtextextended('gridex:production-raised-credit:' || item::text, 0));
 PERFORM gridex_production_settings.raised_credit_task_v1(NEW.company_id, item);
 RETURN NULL;
END $$;
-- The partner may report before or after our own credit note.
CREATE TRIGGER production_partner_credit AFTER UPDATE OF provider_status ON public.invoice_export_items FOR EACH ROW
 WHEN (NEW.provider_status = 'credited' AND OLD.provider_status IS DISTINCT FROM 'credited') EXECUTE FUNCTION gridex_production_settings.raised_credit_tg_v1();
CREATE TRIGGER production_raised_credit AFTER UPDATE OF status ON public.customer_invoices FOR EACH ROW
 WHEN (NEW.status = 'credited' AND OLD.status IS DISTINCT FROM 'credited' AND NEW.amount_to_pay > NEW.amount_inc_vat) EXECUTE FUNCTION gridex_production_settings.raised_credit_tg_v1();

-- whole: the partner credited everything, so the raise goes back to the balance once. own: it was our own credit, and the raise stays on the invoice.
CREATE FUNCTION public.ediel_decide_production_credit_v1(p_company_id uuid, p_task_id uuid, p_actor_user_id uuid, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET lock_timeout TO '5s' AS $$
DECLARE t public.customer_operation_tasks; i public.customer_invoices; why text := nullif(btrim(p_reason), ''); decided jsonb;
BEGIN
 IF p_company_id IS NULL OR p_task_id IS NULL OR p_actor_user_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('whole','own')
  OR why IS NULL OR char_length(why) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'production_credit_decision_invalid' USING ERRCODE = '22023'; END IF;
 PERFORM 1 FROM public.companies c WHERE c.id = p_company_id AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused FOR SHARE;
 IF NOT FOUND OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_underlay.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'production_credit_decision_forbidden' USING ERRCODE = '42501'; END IF;
 SELECT * INTO t FROM public.customer_operation_tasks x WHERE x.company_id = p_company_id AND x.id = p_task_id AND x.task_type = 'production_credit_review';
 IF NOT FOUND THEN RAISE EXCEPTION 'production_credit_task_not_found' USING ERRCODE = 'P0002'; END IF;
 -- Same order as every writer of the balance: customer, invoice, task.
 PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, t.customer_id);
 SELECT * INTO i FROM public.customer_invoices x WHERE x.company_id = p_company_id AND x.customer_id = t.customer_id AND x.id::text = t.metadata->>'invoiceId' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'production_credit_task_not_found' USING ERRCODE = 'P0002'; END IF;
 SELECT * INTO STRICT t FROM public.customer_operation_tasks x WHERE x.id = t.id FOR UPDATE;
 -- Staff can edit a task, so the invoice itself must be the one to decide.
 IF t.status NOT IN ('open','in_progress','blocked','action_required') OR i.status IS DISTINCT FROM 'credited'
  OR NOT EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.invoice_id = i.id AND o.applied_ore < 0 AND o.frozen_at IS NOT NULL AND o.reversed_at IS NULL)
  OR NOT EXISTS (SELECT FROM public.invoice_export_items x WHERE x.company_id = p_company_id AND x.id = i.invoice_export_item_id AND x.provider_status = 'credited') THEN
  RAISE EXCEPTION 'production_credit_already_decided' USING ERRCODE = '55000';
 END IF;
 IF p_decision = 'whole' THEN PERFORM gridex_production_settings.release_invoice_offset_v1(p_company_id, i.id, p_actor_user_id, 'Fakturapartnern krediterade hela fakturan'); END IF;
 decided := jsonb_build_object('kind', p_decision, 'reason', why, 'actorUserId', p_actor_user_id, 'decidedAt', clock_timestamp());
 UPDATE public.customer_operation_tasks x SET status = 'done', resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id, metadata = x.metadata || jsonb_build_object('decision', decided) WHERE x.id = t.id;
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
 VALUES (p_company_id, p_actor_user_id, 'customer_invoice', i.id::text, 'production_credit.' || p_decision, decided, jsonb_build_object('taskId', t.id));
 RETURN decided || jsonb_build_object('taskId', t.id, 'invoiceId', i.id);
END $$;

REVOKE ALL ON FUNCTION gridex_production_settings.raised_credit_task_v1(uuid, uuid), gridex_production_settings.raised_credit_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_decide_production_credit_v1(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_decide_production_credit_v1(uuid, uuid, uuid, text, text) TO service_role;
COMMIT;
