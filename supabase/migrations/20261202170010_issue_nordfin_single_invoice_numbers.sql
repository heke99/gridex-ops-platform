-- FYND 2 / OPS-1811-11: an approved single (per-underlay) invoice never received a stored legal number, so
-- every new Nordfin file was refused with nordfin_invoice_number_required (20261124102220) and Nordfin could
-- not be used for ordinary invoices. The finding's target is a persistent number assigned before the file
-- and shared by file, customer view and receipt.
--
-- This writer assigns that number from the company's already qualified internal issuer series (the same
-- qualification as grouped issuing: explicit seller, environment, issue authority and an existing series;
-- a series is never auto-created). Without a qualified series nothing is written and the file stays refused.
-- Only approved, not yet filed Nordfin items of the caller's company are numbered; an existing number is
-- returned unchanged (idempotent replay). Every assignment is audited.
BEGIN;

CREATE FUNCTION public.gridex_issue_nordfin_invoice_numbers_v1(
  p_company_id uuid,p_environment text,p_export_item_ids uuid[],p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  company public.companies%ROWTYPE;
  item public.invoice_export_items%ROWTYPE;
  mirror public.customer_invoices%ROWTYPE;
  series text;
  number_value text;
  item_id uuid;
  issued jsonb := '[]'::jsonb;
  existing jsonb := '[]'::jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor_user_id IS NULL OR
     public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'nordfin_invoice_number_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_export_item_ids IS NULL OR
     cardinality(p_export_item_ids) NOT BETWEEN 1 AND 1000 OR array_position(p_export_item_ids,NULL) IS NOT NULL OR
     (SELECT count(DISTINCT x) FROM unnest(p_export_item_ids) x)<>cardinality(p_export_item_ids) THEN
    RAISE EXCEPTION 'nordfin_invoice_number_input_invalid' USING ERRCODE='22023';
  END IF;
  SELECT * INTO company FROM public.companies c WHERE c.id=p_company_id FOR SHARE;
  IF NOT FOUND OR company.invoice_export_target_system IS DISTINCT FROM 'nordfin' OR
     company.billing_provider_environment IS DISTINCT FROM p_environment THEN
    RAISE EXCEPTION 'invoice_file_selection_changed' USING ERRCODE='23514',DETAIL='nordfin_number_provider_scope_changed';
  END IF;

  FOR item_id IN SELECT x FROM unnest(p_export_item_ids) x ORDER BY x LOOP
    SELECT * INTO item FROM public.invoice_export_items i WHERE i.company_id=p_company_id AND i.id=item_id FOR UPDATE;
    SELECT * INTO mirror FROM public.customer_invoices i
      WHERE i.company_id=p_company_id AND i.invoice_export_item_id=item_id FOR UPDATE;
    IF item.id IS NULL OR mirror.id IS NULL OR item.provider<>'nordfin' OR item.environment<>p_environment OR
       item.status<>'pending' OR item.export_file_id IS NOT NULL OR
       item.metadata #>> '{approval,status}' IS DISTINCT FROM 'approved' OR
       mirror.metadata #>> '{approval,status}' IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'invoice_file_selection_changed' USING ERRCODE='23514',DETAIL='nordfin_number_item_not_approved';
    END IF;
    IF mirror.invoice_number IS NOT NULL THEN
      existing := existing || jsonb_build_array(jsonb_build_object('itemId',item_id,'invoiceNumber',mirror.invoice_number));
      CONTINUE;
    END IF;
    IF series IS NULL THEN
      series := gridex_invoice_groups.qualified_internal_series(p_company_id,p_environment);
      IF series IS NULL THEN
        RAISE EXCEPTION 'nordfin_invoice_number_required' USING ERRCODE='23514',DETAIL='nordfin_invoice_issuer_series_missing';
      END IF;
      PERFORM 1 FROM public.company_number_sequences s WHERE s.company_id=p_company_id AND s.sequence_key=series
        AND s.metadata #>> '{invoice_issuer,company_id}'=p_company_id::text
        AND s.metadata #>> '{invoice_issuer,environment}'=p_environment FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'nordfin_invoice_number_required' USING ERRCODE='23514',DETAIL='nordfin_invoice_issuer_series_missing';
      END IF;
    END IF;
    number_value := public.gridex_next_document_number(p_company_id,series,NULL);
    IF EXISTS(SELECT FROM public.customer_invoices i WHERE i.company_id=p_company_id AND i.invoice_number=number_value) THEN
      RAISE EXCEPTION 'invoice_group_number_collision' USING ERRCODE='23505';
    END IF;
    -- fence_number (trigger) takes the shared per-number lock and checks grouped/credit/replacement numbers.
    UPDATE public.customer_invoices SET invoice_number=number_value,updated_by=p_actor_user_id,updated_at=clock_timestamp()
      WHERE company_id=p_company_id AND id=mirror.id AND invoice_number IS NULL;
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
    VALUES(p_company_id,p_actor_user_id,'customer_invoice',mirror.id::text,'invoice_number_issued',
      jsonb_build_object('invoiceExportItemId',item_id,'invoiceNumber',number_value,'seriesKey',series,
        'provider','nordfin','environment',p_environment));
    issued := issued || jsonb_build_array(jsonb_build_object('itemId',item_id,'invoiceNumber',number_value));
  END LOOP;
  RETURN jsonb_build_object('issued',issued,'existing',existing);
END
$$;

REVOKE ALL ON FUNCTION public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid) TO service_role;

COMMIT;
