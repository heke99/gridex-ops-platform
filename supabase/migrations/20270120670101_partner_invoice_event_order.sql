-- r4456, 25.30: en faktura som ändras medan partnern väntar på "skickad" (20270120664001) gav nästa händelse direkt, så att
-- "betald" kom före "skickad". Nu kommer den nya händelsen efter den som väntar.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $change$
DECLARE
  p record; v_body text;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    -- A change made after the confirmation waits as well, so undo stops it too.
    ('public.gridex_undo_invoice_file_handoff_v1(uuid,uuid,uuid)', $a$jsonb_array_elements_text(coalesce(h.before_state->'partner_events', '[]')) x);$a$,
     $a$jsonb_array_elements_text(coalesce(h.before_state->'partner_events', '[]')) x)
  || ARRAY(SELECT d.id FROM public.customer_invoices i JOIN public.domain_events d ON d.company_id = i.company_id AND d.aggregate_type = 'invoice' AND d.aggregate_id = i.invoice_reference
   WHERE i.company_id = p_company_id AND i.id = ANY(invoices) AND d.event_type = 'invoice.updated' AND d.source = 'partner_api_resource_trigger_v2' AND d.created_at > h.confirmed_at);$a$)
  ) v(signature, old_text, new_text) LOOP
    v_body := pg_get_functiondef(p.signature::regprocedure);
    IF cardinality(string_to_array(v_body,p.old_text)) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'partner_invoice_order_predecessor_changed: %', left(p.old_text,60) USING ERRCODE='55000';
    END IF;
    EXECUTE replace(v_body,p.old_text,p.new_text);
  END LOOP;
END $change$;

-- Runs after customer_invoices_partner_api_events_v2 (triggers fire in name order), which has just written the new event.
CREATE FUNCTION gridex_invoice_file_archive.keep_partner_order_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 WITH pending AS (
  SELECT w.id, w.next_attempt_at, max(w.next_attempt_at) OVER (PARTITION BY w.webhook_subscription_id) AS last_at
  FROM public.domain_events d JOIN public.webhook_deliveries w ON w.company_id = d.company_id AND w.domain_event_id = d.id
  WHERE d.company_id = NEW.company_id AND d.aggregate_type = 'invoice' AND d.aggregate_id = NEW.invoice_reference
   AND d.event_type = 'invoice.updated' AND d.source = 'partner_api_resource_trigger_v2' AND w.status = 'queued' AND w.attempts = 0
 )
 UPDATE public.webhook_deliveries w SET next_attempt_at = p.last_at + interval '1 second', updated_at = now()
 FROM pending p WHERE w.id = p.id AND p.last_at > now() AND p.next_attempt_at <= now();
 RETURN NULL;
END $$;
CREATE TRIGGER customer_invoices_partner_api_order_v1 AFTER UPDATE OF status, due_date, paid_at, amount_inc_vat ON public.customer_invoices FOR EACH ROW
 WHEN (NEW.invoice_export_item_id IS NOT NULL AND current_setting('app.gridex_invoice_file_handoff', true) IS DISTINCT FROM 'quiet')
 EXECUTE FUNCTION gridex_invoice_file_archive.keep_partner_order_tg_v1();
REVOKE ALL ON FUNCTION gridex_invoice_file_archive.keep_partner_order_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
