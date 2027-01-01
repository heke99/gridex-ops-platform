-- Ett dokumenterat avslag är ett separat beslut. Rör varken spärren mot
-- dubbla utkast i 680562 eller vägen för ett utkast som aldrig har skickats.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Samma låsordning, bolags-, person-, period- och rättningskontroller som
-- i 676301. Bygg två privata varianter av just de granskade kropparna.
-- Alla spärrar mot fil, leverans, reservation och positivt kvitto kvarstår.
DO $migration$
DECLARE
  writer text;
  decision text;
BEGIN
  SELECT prosrc INTO STRICT writer FROM pg_catalog.pg_proc WHERE oid =
    'gridex_billing_source.void_single_draft_v1(public.customer_invoices,public.billing_underlays,uuid,text,text,uuid,timestamptz)'::regprocedure;
  SELECT prosrc INTO STRICT decision FROM pg_catalog.pg_proc WHERE oid =
    'public.gridex_void_invoice_draft_v1(uuid,uuid,uuid,text)'::regprocedure;
  IF encode(sha256(convert_to(writer,'UTF8')),'hex') <> '55fda4f889fd185798ac72c9ea2706bd2d1beb7a2e351f06a25b455c44a82fc0'
    OR encode(sha256(convert_to(decision,'UTF8')),'hex') <> 'f108c211172bc6180568a4ff1a472532806fc69c7bb18d026cb605bc48ffaa30' THEN
    RAISE EXCEPTION 'invoice_rejection_predecessor_changed';
  END IF;

  -- Bara ett avslutat försök, med samma körning, nyckel, fel och tid som
  -- på den låsta raden. Ett tidigare osäkert försök får aldrig döljas.
  writer := replace(writer, $old$OR i.status<>'pending' OR i.attempt_count<>0 OR i.sent_at IS NOT NULL OR i.last_attempt_at IS NOT NULL$old$,
    $new$OR i.status<>'rejected' OR i.attempt_count<>1 OR i.sent_at IS NOT NULL OR i.last_attempt_at IS NULL$new$);
  writer := replace(writer, $old$OR EXISTS(SELECT FROM public.invoice_export_attempts a WHERE a.company_id=c.company_id AND a.invoice_export_item_id=i.id)$old$,
    $new$OR i.provider<>'capway_aptic' OR i.next_retry_at IS NOT NULL OR i.provider_purchase_confirmed_at IS NOT NULL
    OR i.provider_payment_reference IS NOT NULL OR i.provider_ocr IS NOT NULL OR i.provider_imp_stock_id IS NOT NULL
    OR i.provider_status IS NOT NULL OR i.purchase_status IS NOT NULL OR i.recourse_status IS NOT NULL
    OR i.response_payload<>'{}'::jsonb OR i.status_payload<>'{}'::jsonb
    OR i.reconciliation_status<>'not_checked' OR i.provider_reconciliation_status<>'pending'
    OR i.error_code IS DISTINCT FROM 'provider_rejected_payload'
    OR c.partner_invoice_reference IS DISTINCT FROM 'pending:'||i.id::text
    OR c.canonical_export_item_id IS DISTINCT FROM i.id OR c.customer_id IS DISTINCT FROM u.customer_id
    OR u.status='exported' OR u.exported_at IS NOT NULL OR u.invoice_readiness_status IN ('invoiced','credited')
    OR EXISTS(SELECT FROM gridex_capway_dispatch.direct_invoice_projection d WHERE (d.company_id,d.item_id)=(c.company_id,i.id))
    OR EXISTS(SELECT FROM public.domain_events e WHERE e.company_id=c.company_id AND e.event_type='invoice.sent'
       AND e.aggregate_type='invoice_export_item' AND e.aggregate_id=i.id::text)
    OR EXISTS(SELECT FROM public.billing_export_run_items b WHERE (b.company_id,b.billing_underlay_id)=(c.company_id,u.id)
       AND b.id<>i.id AND (b.status<>'blocked' OR b.partner_result_type='accepted' OR b.export_status IN ('queued','sent','acknowledged')
         OR b.sent_at IS NOT NULL OR b.acknowledged_at IS NOT NULL))
    OR EXISTS(SELECT FROM public.partner_exports e WHERE (e.company_id,e.billing_underlay_id)=(c.company_id,u.id) AND e.status<>'cancelled')
    OR NOT EXISTS(SELECT FROM public.invoice_export_runs r WHERE (r.company_id,r.id,r.provider,r.environment)=(c.company_id,i.export_run_id,i.provider,i.environment)
      AND r.status='failed' AND r.sent_items=0 AND r.provider_confirmed_items=0 AND r.total_items=1 AND r.lock_token IS NULL)
    OR NOT EXISTS(SELECT FROM public.billing_export_run_items b
      WHERE (b.company_id,b.id,b.billing_export_run_id,b.billing_underlay_id,b.customer_id)=(c.company_id,i.id,i.export_run_id,u.id,c.customer_id)
      AND b.partner_export_id IS NULL AND b.status='ready_for_retry' AND b.export_status='failed'
      AND b.partner_result_type='none' AND b.queued_at IS NULL AND b.retry_count=0 AND b.sent_by IS NULL
      AND b.partner_response_log='[]'::jsonb AND b.last_partner_response_at IS NULL)
    OR (i.billing_export_run_item_id IS NOT NULL AND i.billing_export_run_item_id<>i.id)
    OR (SELECT count(*) FROM public.invoice_export_attempts a WHERE (a.company_id,a.invoice_export_item_id)=(c.company_id,i.id))<>1
    OR NOT EXISTS(SELECT FROM public.invoice_export_attempts a
      WHERE (a.company_id,a.invoice_export_item_id,a.export_run_id)=(c.company_id,i.id,i.export_run_id)
      AND a.attempt_no=1 AND a.outcome='rejected' AND a.error_code=i.error_code AND a.http_status IN (400,422)
      AND a.started_at=i.last_attempt_at AND a.finished_at>=a.started_at AND a.request_hash ~ '^[0-9a-f]{64}$'
      AND a.idempotency_key=coalesce(i.provider_idempotency_key,i.idempotency_key,'invoice:'||c.company_id::text||':'||i.id::text)
      AND i.error_payload @> jsonb_build_object('http_status',a.http_status,'attempt_no',1)
      AND c.raw_payload @> jsonb_build_object('http_status',a.http_status,'error_code',a.error_code))$new$);
  writer := replace(writer,'''corrected_draft_already_sent''','''invoice_rejection_unconfirmed''');
  writer := replace(writer,'''customer_invoice.draft_voided''','''customer_invoice.rejection_voided''');
  writer := replace(writer,'''correction'',p_code','''correction'',p_code,''partnerChecked'',true');
  EXECUTE format($ddl$CREATE OR REPLACE FUNCTION gridex_billing_source.void_rejected_draft_v1(
    c public.customer_invoices,u public.billing_underlays,p_actor uuid,p_reason text,p_code text,p_task uuid,p_at timestamptz)
    RETURNS void LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS %L$ddl$,writer);

  decision := replace(decision, $old$IF c.status = 'void' THEN$old$, $new$
 IF c.invoice_export_item_id IS DISTINCT FROM p_item_id THEN
  RAISE EXCEPTION 'invoice_draft_void_not_found' USING ERRCODE='P0002';
 END IF;
 -- Exportposten är redan låst. Nya försök kräver en främmande
 -- nyckel på samma rad. Lås även det sparade försöket och speglingen.
 PERFORM FROM public.invoice_export_attempts a WHERE (a.company_id,a.invoice_export_item_id)=(p_company_id,p_item_id) FOR UPDATE;
 PERFORM FROM public.billing_export_run_items b WHERE (b.company_id,b.id)=(p_company_id,p_item_id) FOR UPDATE;
 PERFORM FROM public.invoice_export_runs r JOIN public.invoice_export_items i ON (i.company_id,i.export_run_id)=(r.company_id,r.id)
    WHERE (i.company_id,i.id)=(p_company_id,p_item_id) FOR SHARE OF r;
 IF c.status = 'void' AND NOT EXISTS(SELECT FROM public.invoice_export_items i
     WHERE (i.company_id,i.id,i.billing_underlay_id)=(p_company_id,p_item_id,u.id)
       AND i.status='cancelled' AND i.error_code='invoice_rejection_verified') THEN
  RAISE EXCEPTION 'invoice_rejection_unconfirmed' USING ERRCODE='55000';
 END IF;
 IF c.status = 'void' THEN$new$);
  decision := replace(decision, $old$c.status <> 'draft'$old$, $new$c.status <> 'failed'$new$);
  decision := replace(decision,'gridex_billing_source.void_single_draft_v1','gridex_billing_source.void_rejected_draft_v1');
  decision := replace(decision,'''invoice_draft_voided''','''invoice_rejection_verified''');
  EXECUTE format($ddl$CREATE OR REPLACE FUNCTION gridex_billing_source.void_rejected_invoice_v1(
    p_company_id uuid,p_invoice_id uuid,p_actor_user_id uuid,p_reason text,p_item_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS %L$ddl$,decision);
END
$migration$;
REVOKE ALL ON FUNCTION gridex_billing_source.void_rejected_draft_v1(public.customer_invoices,public.billing_underlays,uuid,text,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.void_rejected_invoice_v1(uuid,uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.gridex_void_rejected_invoice_v1(
  p_company_id uuid,p_invoice_id uuid,p_actor_user_id uuid,p_reason text,p_item_id uuid,p_partner_checked boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET lock_timeout TO '5s' AS $body$
BEGIN
 IF p_partner_checked IS NOT TRUE OR p_item_id IS NULL THEN
  RAISE EXCEPTION 'invoice_rejection_confirmation_required' USING ERRCODE='22023';
 END IF;
 RETURN gridex_billing_source.void_rejected_invoice_v1(p_company_id,p_invoice_id,p_actor_user_id,p_reason,p_item_id);
END
$body$;
REVOKE ALL ON FUNCTION public.gridex_void_rejected_invoice_v1(uuid,uuid,uuid,text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_void_rejected_invoice_v1(uuid,uuid,uuid,text,uuid,boolean) TO service_role;
COMMIT;
