-- r4456, 25.30b: "betald" gick före "skickad" när leveransen av "skickad" hade misslyckats eller pågick. Varje leverans om en faktura
-- pekar nu ut den tidigare till samma mottagare, och utskicket håller den tills den tidigare är levererad eller har gett upp.
-- Ångra missade en ändring vars transaktion började före bekräftelsen. Den väljer nu på fakturans status i händelsen, inte på tiden.
-- Bygger på 20270120670101.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

ALTER TABLE public.webhook_deliveries ADD COLUMN waits_for uuid REFERENCES public.webhook_deliveries(id) ON DELETE SET NULL;
CREATE INDEX webhook_deliveries_waits_for_idx ON public.webhook_deliveries (waits_for) WHERE waits_for IS NOT NULL;
COMMENT ON COLUMN public.webhook_deliveries.waits_for IS 'An earlier delivery about the same invoice to the same subscription. This one is held until that one is delivered or has given up.';

-- The invoice row is locked by the change, so two changes of one invoice are linked one after the other.
CREATE OR REPLACE FUNCTION gridex_invoice_file_archive.keep_partner_order_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 UPDATE public.webhook_deliveries w SET waits_for = earlier.id, updated_at = now(),
  next_attempt_at = CASE WHEN earlier.next_attempt_at > now() AND w.next_attempt_at <= now() THEN earlier.next_attempt_at + interval '1 second' ELSE w.next_attempt_at END
 FROM public.domain_events d CROSS JOIN LATERAL (
  SELECT DISTINCT ON (x.webhook_subscription_id) x.id, x.next_attempt_at, x.webhook_subscription_id
  FROM public.domain_events e JOIN public.webhook_deliveries x ON x.company_id = e.company_id AND x.domain_event_id = e.id
  WHERE e.company_id = d.company_id AND e.aggregate_type = 'invoice' AND e.aggregate_id = d.aggregate_id AND e.id <> d.id
   AND e.event_type IN ('invoice.created', 'invoice.updated') AND e.source = 'partner_api_resource_trigger_v2'
   AND x.status IN ('queued', 'failed', 'processing', 'blocked_tenant_state')
   -- The last one in the line: nobody waits for it yet.
   AND NOT EXISTS (SELECT FROM public.webhook_deliveries f WHERE f.waits_for = x.id)
  ORDER BY x.webhook_subscription_id, x.next_attempt_at DESC, x.id
 ) earlier
 -- Exactly the event that customer_invoices_partner_api_events_v2 has just written.
 WHERE d.company_id = NEW.company_id AND d.source = 'partner_api_resource_trigger_v2' AND d.aggregate_id = NEW.invoice_reference
  AND d.idempotency_key = 'partner:invoice.updated:' || NEW.id::text || ':' || coalesce(NEW.updated_at::text, NEW.created_at::text, now()::text)
  AND w.company_id = d.company_id AND w.domain_event_id = d.id AND w.webhook_subscription_id = earlier.webhook_subscription_id
  AND w.status = 'queued' AND w.attempts = 0 AND w.waits_for IS NULL AND w.created_at = now()
  AND NOT EXISTS (SELECT FROM public.webhook_deliveries f WHERE f.waits_for = w.id);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_invoice_file_archive.keep_partner_order_tg_v1() FROM PUBLIC, anon, authenticated, service_role;

DO $change$
DECLARE
  v_name constant regprocedure := 'public.gridex_undo_invoice_file_handoff_v1(uuid,uuid,uuid)'::regprocedure;
  v_body text := pg_get_functiondef(v_name);
  v_old constant text := $a$ AND d.created_at > h.confirmed_at);$a$;
BEGIN
  IF cardinality(string_to_array(v_body,v_old)) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'partner_invoice_wait_predecessor_changed' USING ERRCODE='55000';
  END IF;
  -- Events that say what the confirmation said (sent, or paid when nothing is to be paid). One that an earlier undo stopped is left out.
  EXECUTE replace(v_body,v_old,$new$ AND d.payload->>'status' = i.status
    AND EXISTS (SELECT FROM public.webhook_deliveries w WHERE w.company_id = d.company_id AND w.domain_event_id = d.id AND w.status <> 'skipped'));$new$);
END $change$;
COMMIT;
