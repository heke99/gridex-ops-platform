-- Ett nytt försök får bara gälla ett ännu oskickat, godkänt utkast.
-- Inga godkännanden, försök, leveranskvitton eller nycklar nollställs.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.gridex_resume_capway_review_v1(
  p_company_id uuid, p_actor_user_id uuid, p_item_id uuid, p_invoice_id uuid,
  p_task_id uuid, p_expected_at timestamptz, p_lease uuid
) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET lock_timeout TO '5s'
AS $fn$
DECLARE
  item public.invoice_export_items%ROWTYPE;
  invoice public.customer_invoices%ROWTYPE;
  task public.customer_operation_tasks%ROWTYPE;
  changed timestamptz;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR NOT EXISTS (SELECT FROM auth.users u JOIN public.user_profiles p ON p.id=u.id
      WHERE u.id=p_actor_user_id AND u.email_confirmed_at IS NOT NULL AND p.user_status='active')
    OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'capway_review_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM FROM public.companies c WHERE c.id=p_company_id AND c.status='active' AND c.is_active IS TRUE
    AND c.invoice_export_target_system='capway_aptic' AND c.invoice_export_enabled IS TRUE
    AND NOT coalesce(c.outbound_frozen,false)
    AND NOT coalesce(c.outbound_frozen_channels && ARRAY['invoice_export','*']::text[],false)
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'capway_review_company_changed'; END IF;
  SELECT * INTO STRICT item FROM public.invoice_export_items
    WHERE company_id=p_company_id AND id=p_item_id AND updated_at=p_expected_at FOR UPDATE;
  SELECT * INTO STRICT invoice FROM public.customer_invoices
    WHERE company_id=p_company_id AND id=p_invoice_id AND invoice_export_item_id=p_item_id AND customer_id=item.customer_id FOR UPDATE;
  SELECT * INTO STRICT task FROM public.customer_operation_tasks
    WHERE company_id=p_company_id AND id=p_task_id AND customer_id=item.customer_id
      AND task_type IN ('capway_vat_review','capway_codes_review')
      AND status IN ('open','in_progress','blocked','action_required') AND resolved_at IS NULL
      AND metadata->>'invoiceId'=p_invoice_id::text AND metadata->>'invoiceExportItemId'=p_item_id::text FOR UPDATE;
  IF NOT EXISTS (SELECT FROM public.automation_locks WHERE company_id=p_company_id
      AND lock_key='approved-invoice:'||p_company_id::text||':'||p_item_id::text
      AND lock_token=p_lease AND expires_at>clock_timestamp() FOR SHARE)
    OR NOT EXISTS (SELECT FROM public.invoice_export_runs r JOIN public.companies c ON c.id=r.company_id
      WHERE r.company_id=p_company_id AND r.id=item.export_run_id AND r.provider='capway_aptic'
        AND r.provider=item.provider AND r.environment=item.environment AND r.environment=c.billing_provider_environment)
    OR (item.status='pending' OR (item.status='needs_review' AND item.error_code=task.task_type)) IS NOT TRUE
    OR item.metadata#>>'{approval,status}' IS DISTINCT FROM 'approved'
    OR item.metadata->'approval' IS DISTINCT FROM invoice.metadata->'approval'
    OR invoice.status IS DISTINCT FROM 'draft' OR invoice.invoice_number IS NOT NULL
    OR invoice.issued_at IS NOT NULL OR invoice.paid_at IS NOT NULL OR invoice.amount_to_pay=0
    OR (invoice.partner_invoice_reference IS NOT NULL AND invoice.partner_invoice_reference<>'pending:'||p_item_id::text)
    OR item.attempt_count<>0 OR item.last_attempt_at IS NOT NULL OR item.export_file_id IS NOT NULL
    OR item.provider_delivery_uncertain IS NOT FALSE OR item.sent_at IS NOT NULL
    OR item.provider_request_id IS NOT NULL OR item.provider_confirmed_at IS NOT NULL
    OR item.provider_invoice_id IS NOT NULL OR item.provider_invoice_guid IS NOT NULL OR item.provider_invoice_number IS NOT NULL
    OR item.provider_purchase_confirmed_at IS NOT NULL OR item.response_payload<>'{}'::jsonb
    OR EXISTS (SELECT FROM public.invoice_export_attempts WHERE company_id=p_company_id AND invoice_export_item_id=p_item_id)
    OR EXISTS (SELECT FROM gridex_capway_dispatch.entries WHERE company_id=p_company_id AND item_id=p_item_id) THEN
    RAISE EXCEPTION 'capway_review_changed';
  END IF;
  UPDATE public.invoice_export_items SET status='pending',next_retry_at=NULL,error_code=NULL,error_payload='{}',
    updated_at=clock_timestamp() WHERE company_id=p_company_id AND id=p_item_id RETURNING updated_at INTO STRICT changed;
  RETURN changed;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_resume_capway_review_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_resume_capway_review_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,uuid) TO service_role;

-- Spara bara bolagets sex fakturakoder. Övriga inställningar och inloggningsuppgifter lämnas orörda.
CREATE FUNCTION public.gridex_save_capway_codes_v1(p_company_id uuid, p_actor_user_id uuid, p_connection_id uuid,
  p_environment text, p_expected_at timestamptz, p_codes jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET lock_timeout TO '5s'
AS $fn$
DECLARE
  required constant text[] := ARRAY['default_service','default_preferred_channel','default_payment_product_code'];
  optional constant text[] := ARRAY['default_payment_code','default_print_code','default_form_code'];
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR NOT EXISTS (SELECT FROM auth.users u JOIN public.user_profiles p ON p.id=u.id
      WHERE u.id=p_actor_user_id AND u.email_confirmed_at IS NOT NULL AND p.user_status='active') OR NOT (
    public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS TRUE
    OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'pricing.write') IS TRUE
  ) THEN RAISE EXCEPTION 'capway_codes_forbidden' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_codes) IS DISTINCT FROM 'object' OR NOT p_codes ?& (required || optional)
    OR EXISTS (SELECT FROM jsonb_each(p_codes) c WHERE NOT (c.key=ANY(required || optional)) OR
      ((c.key=ANY(optional) AND c.value='null'::jsonb) OR
       (jsonb_typeof(c.value)='string' AND length(btrim(p_codes->>c.key)) BETWEEN 1 AND 100
       AND p_codes->>c.key !~ '[[:cntrl:]]')) IS NOT TRUE) THEN
    RAISE EXCEPTION 'capway_codes_invalid';
  END IF;
  PERFORM FROM public.companies WHERE id=p_company_id AND status='active' AND is_active IS TRUE
    AND invoice_export_target_system='capway_aptic' AND billing_provider_environment=p_environment FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'capway_codes_company_changed'; END IF;
  UPDATE public.billing_provider_connections SET settings=settings||p_codes,updated_by=p_actor_user_id,updated_at=clock_timestamp()
    WHERE company_id=p_company_id AND id=p_connection_id AND provider='capway_aptic' AND environment=p_environment
    AND updated_at=p_expected_at AND jsonb_typeof(settings)='object';
  IF NOT FOUND THEN RAISE EXCEPTION 'capway_codes_changed'; END IF;
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_save_capway_codes_v1(uuid,uuid,uuid,text,timestamptz,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_save_capway_codes_v1(uuid,uuid,uuid,text,timestamptz,jsonb) TO service_role;
COMMIT;
