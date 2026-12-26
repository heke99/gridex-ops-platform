-- r4456 25.24, PB.07: the question what the partner has credited could stay open after it had fallen, for example when the
-- invoice was paid. Neither a decision nor "done" was then possible. It now closes by itself, and opens again if the partner
-- credits the invoice once more. The balance is never changed here.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $migration$
DECLARE target regprocedure := 'gridex_production_settings.raised_credit_task_v1(uuid,uuid)'::regprocedure;
 body text := pg_get_functiondef(target); old_text text := $a$WHERE task_type = 'production_credit_review' DO NOTHING$a$;
BEGIN
 IF cardinality(string_to_array(body, old_text)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'raised_credit_task_source_changed'; END IF;
 -- A decision made by a person is final. Only a question that closed by itself opens again.
 EXECUTE replace(body, old_text, $a$WHERE task_type = 'production_credit_review' DO UPDATE
  SET status = 'open', resolved_at = NULL, description = excluded.description, metadata = customer_operation_tasks.metadata - 'fallen', updated_at = now()
  WHERE customer_operation_tasks.status = 'cancelled' AND customer_operation_tasks.metadata ? 'fallen'$a$);
END $migration$;

CREATE FUNCTION gridex_production_settings.raised_credit_fallen_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE item uuid := CASE TG_TABLE_NAME WHEN 'invoice_export_items' THEN NEW.id ELSE (to_jsonb(NEW)->>'invoice_export_item_id')::uuid END;
BEGIN
 -- The same lock as raised_credit_tg_v1, so that opening and closing never miss each other.
 PERFORM pg_advisory_xact_lock(hashtextextended('gridex:production-raised-credit:' || item::text, 0));
 UPDATE public.customer_operation_tasks t SET status = 'cancelled', resolved_at = now(), updated_at = now(),
  description = 'Stängd automatiskt. Fakturan är inte längre krediterad både hos oss och hos fakturapartnern, så det finns inget att avgöra. Kundens saldo är oförändrat.',
  metadata = t.metadata || jsonb_build_object('fallen', jsonb_build_object('at', now(), 'invoiceStatus', i.status, 'partnerStatus', x.provider_status))
 FROM public.customer_invoices i JOIN public.invoice_export_items x ON x.company_id = i.company_id AND x.id = i.invoice_export_item_id
 WHERE i.company_id = NEW.company_id AND i.invoice_export_item_id = item AND t.company_id = i.company_id AND t.customer_id = i.customer_id
  AND t.task_type = 'production_credit_review' AND t.metadata->>'invoiceId' = i.id::text AND t.status IN ('open','in_progress','blocked','action_required')
  AND (i.status IS DISTINCT FROM 'credited' OR x.provider_status IS DISTINCT FROM 'credited');
 RETURN NULL;
END $$;
CREATE TRIGGER production_partner_credit_fallen AFTER UPDATE OF provider_status ON public.invoice_export_items FOR EACH ROW
 WHEN (OLD.provider_status = 'credited' AND NEW.provider_status IS DISTINCT FROM 'credited') EXECUTE FUNCTION gridex_production_settings.raised_credit_fallen_tg_v1();
CREATE TRIGGER production_raised_credit_fallen AFTER UPDATE OF status ON public.customer_invoices FOR EACH ROW
 WHEN (OLD.status = 'credited' AND NEW.status IS DISTINCT FROM 'credited') EXECUTE FUNCTION gridex_production_settings.raised_credit_fallen_tg_v1();
REVOKE ALL ON FUNCTION gridex_production_settings.raised_credit_fallen_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
