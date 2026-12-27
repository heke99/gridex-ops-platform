BEGIN;

-- Resolve only records that already exist. Never create a draft, queue an
-- export, issue an invoice or infer a delivery from a customer and date.
CREATE FUNCTION public.gridex_resolve_billing_task_v1(p_company_id uuid,p_task_id uuid,p_actor_user_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='3s' AS $$
DECLARE
  t public.customer_operation_tasks;
  p public.customer_supply_periods;
  c public.customer_cases;
  e public.partner_exports;
  item public.billing_export_run_items;
  proof uuid;
  contract uuid;
  linked boolean:=false;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE insufficient_privilege; END IF;
  PERFORM FROM public.companies WHERE id=p_company_id AND is_active AND NOT is_paused
    AND status='active' AND lifecycle_status='active' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'masterdata.write') IS NOT TRUE
    OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.write') IS NOT TRUE
    THEN RETURN 'held'; END IF;
  SELECT * INTO t FROM public.customer_operation_tasks WHERE company_id=p_company_id AND id=p_task_id
    AND task_type IN ('billing_export_blocker','final_invoice_pending') AND customer_id IS NOT NULL
    AND status IN ('open','in_progress','blocked','action_required') AND resolved_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.customers x WHERE x.company_id=t.company_id AND x.id=t.customer_id)
    THEN RETURN 'held'; END IF;

  IF t.task_type='billing_export_blocker' THEN
    SELECT i.* INTO item FROM public.billing_export_run_items i JOIN public.billing_export_runs r
      ON r.company_id=i.company_id AND r.id=i.billing_export_run_id AND r.status<>'cancelled'
      WHERE i.company_id=t.company_id AND i.blocker_case_id=t.id AND i.customer_id=t.customer_id
        AND i.site_id IS NOT DISTINCT FROM t.site_id AND i.metering_point_id IS NOT DISTINCT FROM t.metering_point_id
        AND (i.export_run_id IS NULL OR i.export_run_id=r.id)
        AND ((t.metadata->>'source'='billing_export_blocker' AND t.metadata->>'exportRunItemId'=i.id::text
          AND t.metadata->>'exportRunId'=r.id::text)
          OR (t.metadata->>'source'='batch_2b_operations' AND t.metadata->>'billingExportRunItemId'=i.id::text
            AND t.metadata->>'automationKey'='billing-export-blocker:'||i.id::text))
        AND NOT EXISTS (SELECT FROM (VALUES ('billingExportRunItemId',i.id::text),('exportRunItemId',i.id::text),
          ('exportRunId',r.id::text),('automationKey','billing-export-blocker:'||i.id::text),
          ('billingUnderlayId',i.billing_underlay_id::text),('contractId',i.contract_id::text)) ref(key,value)
          WHERE t.metadata ? ref.key AND t.metadata->>ref.key IS DISTINCT FROM ref.value)
        AND i.blocker_reasons='[]'::jsonb AND i.readiness_status='ready'
        AND i.partner_result_type='accepted' AND i.export_status IN ('sent','acknowledged')
      FOR SHARE OF i,r;
    IF NOT FOUND OR EXISTS (SELECT FROM public.customer_operation_tasks other
      WHERE other.company_id=t.company_id AND other.id<>t.id AND other.task_type=t.task_type
        AND (other.metadata->>'exportRunItemId'=item.id::text OR other.metadata->>'billingExportRunItemId'=item.id::text
          OR other.metadata->>'automationKey'='billing-export-blocker:'||item.id::text)) THEN RETURN 'held'; END IF;
    SELECT * INTO e FROM public.partner_exports WHERE company_id=t.company_id AND id=item.partner_export_id
      AND customer_id=t.customer_id FOR SHARE;
    IF NOT FOUND OR gridex_billing_source.case_partner_receipt_v1(e) IS NOT TRUE THEN RETURN 'held'; END IF;
    proof:=item.id;
  ELSE
    IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'cases.write') IS NOT TRUE
      THEN RETURN 'held'; END IF;
    SELECT * INTO p FROM public.customer_supply_periods s WHERE s.company_id=t.company_id
      AND s.id::text=t.metadata->>'supply_period_id' AND s.customer_id=t.customer_id
      AND s.metering_point_id=t.metering_point_id AND s.status='ended' AND s.market_end_at<=now()
      AND s.source_end_message_id::text=t.metadata->>'source_end_message_id'
      AND s.market_state_version::text=t.metadata->>'market_state_version'
      AND CASE WHEN pg_input_is_valid(t.metadata->>'market_end_at','timestamptz')
        THEN (t.metadata->>'market_end_at')::timestamptz=s.market_end_at ELSE false END
      AND coalesce(s.actual_end_date,s.end_date)::text=t.metadata->>'supply_end_date'
      AND t.metadata->>'end_key'='source-end:'||s.id::text||':'||(t.metadata->>'supply_end_date')
      FOR SHARE;
    IF NOT FOUND OR gridex_received_sources.supply_end_retracted_v1(p.company_id,p.customer_id,
       p.metering_point_id,p.source_end_message_id,p.id,p.market_state_version::text,p.market_end_at::text) IS NOT FALSE
      THEN RETURN 'held'; END IF;
    contract:=coalesce(p.customer_contract_id,p.contract_id);
    IF contract IS NULL OR (p.contract_id IS NOT NULL AND p.contract_id<>contract)
      OR (t.metadata ? 'contract_id' AND t.metadata->>'contract_id' IS DISTINCT FROM contract::text)
      OR EXISTS (SELECT FROM public.customer_operation_tasks other WHERE other.company_id=t.company_id
        AND other.customer_id=t.customer_id AND other.id<>t.id AND other.task_type=t.task_type
        AND other.status IN ('open','in_progress','blocked','action_required')
        AND other.metadata->>'supply_end_date'=t.metadata->>'supply_end_date')
      THEN RETURN 'held'; END IF;
    -- The operation task carries the legal deadline. Route both queues to the
    -- single customer case that the supply-end writer has already bound.
    SELECT f.* INTO c FROM public.customer_cases f WHERE f.company_id=p.company_id AND f.customer_id=p.customer_id
      AND f.metering_point_id=p.metering_point_id AND f.customer_contract_id=contract
      AND (t.site_id IS NULL OR f.site_id=t.site_id)
      AND f.reason_category='final_metering_and_billing' AND f.source_business_process='supply_termination'
      AND f.source_ediel_message_id=p.source_end_message_id AND f.metadata->>'supply_period_id'=p.id::text
      AND f.metadata->>'source_ediel_message_id'=p.source_end_message_id::text
      AND f.status IN ('open','action_required','awaiting_external_response') AND f.resolved_at IS NULL AND f.closed_at IS NULL
      AND NOT f.billing_blocked AND NOT f.billing_manual_review AND NOT f.break_fee_flagged AND NOT f.cancellation_required
      AND ((f.source='ediel_supply_end_effect' AND EXISTS (SELECT FROM gridex_received_sources.supply_end_followups b
        WHERE b.company_id=f.company_id AND b.case_id=f.id AND b.source_message_id=p.source_end_message_id
          AND b.supply_period_id=p.id AND b.customer_id=f.customer_id AND b.metering_point_id=f.metering_point_id
          AND b.site_id IS NOT DISTINCT FROM f.site_id AND b.effect_receipt_id::text=f.metadata->>'effect_receipt_id'))
        OR (f.source='ediel_supply_end_legacy' AND EXISTS (SELECT FROM gridex_received_sources.legacy_supply_end_cases b
        WHERE b.company_id=f.company_id AND b.case_id=f.id AND b.source_message_id=p.source_end_message_id AND b.supply_period_id=p.id)))
      FOR UPDATE;
    IF NOT FOUND OR (t.metadata ? 'followupCaseId' AND t.metadata->>'followupCaseId' IS DISTINCT FROM c.id::text)
      OR EXISTS (SELECT FROM public.customer_cases f WHERE f.company_id=p.company_id AND f.customer_id=p.customer_id
        AND f.id<>c.id AND f.reason_category='final_metering_and_billing'
        AND f.metadata->>'supply_period_id'=p.id::text AND f.source_ediel_message_id=p.source_end_message_id)
      THEN RETURN 'held'; END IF;
    IF NOT t.metadata ? 'followupCaseId' THEN
      UPDATE public.customer_operation_tasks SET metadata=metadata||jsonb_build_object('followupCaseId',c.id),
        updated_at=now(),updated_by=p_actor_user_id WHERE company_id=t.company_id AND id=t.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'final_invoice_case_link_failed'; END IF;
      linked:=true;
    END IF;

    -- The exact end instant comes from the priced source period. An export
    -- handed to a test provider or a delivery with uncertain outcome cannot count.
    BEGIN
    SELECT i.id INTO STRICT proof FROM public.billing_underlays u
      JOIN public.customer_invoices i ON i.company_id=u.company_id AND i.customer_id=u.customer_id
        AND i.billing_underlay_id=u.id AND i.customer_contract_id=contract
        AND i.period_start=u.billing_period_start AND i.period_end=u.billing_period_end
      JOIN public.invoice_export_items x ON x.company_id=i.company_id AND x.customer_id=i.customer_id
        AND x.billing_underlay_id=u.id AND x.id=i.invoice_export_item_id AND x.customer_contract_id=contract
        AND x.metering_point_id=p.metering_point_id AND x.period_start=i.period_start AND x.period_end=i.period_end
      JOIN public.invoice_export_runs r ON r.company_id=x.company_id AND r.id=x.export_run_id
        AND r.environment=x.environment AND r.provider=x.provider AND r.status IN ('sent','partial_failed')
      WHERE u.company_id=p.company_id AND u.customer_id=p.customer_id AND u.supply_period_id=p.id
        AND u.metering_point_id=p.metering_point_id AND u.site_id=c.site_id
        AND u.contract_id=contract AND (u.customer_contract_id IS NULL OR u.customer_contract_id=contract)
        AND u.settlement_type='invoice' AND u.energy_direction='consumption' AND u.status IN ('validated','exported')
        AND u.readiness_status='ready' AND u.readiness_issues='[]'::jsonb
        AND u.invoice_readiness_status='invoiced' AND u.invoice_readiness_issues='[]'::jsonb
        AND u.invoice_export_run_id=r.id AND u.invoice_export_locked_at IS NOT NULL
        AND u.failure_reason IS NULL AND u.billing_block_reason IS NULL AND u.billing_blocked_by_case_id IS NULL
        AND u.missing_values_count=0 AND u.source_meter_value_count>0
        AND CASE WHEN pg_input_is_valid(u.payload->>'billing_period_end_instant','timestamptz')
          THEN (u.payload->>'billing_period_end_instant')::timestamptz=p.market_end_at ELSE false END
        AND i.status IN ('sent','paid','overdue') AND i.issued_at BETWEEN p.market_end_at AND now()
        AND (i.contract_id IS NULL OR i.contract_id=contract)
        AND (i.canonical_export_item_id IS NULL OR i.canonical_export_item_id=x.id)
        AND x.environment='production' AND x.provider='capway_aptic' AND x.status='sent' AND x.error_code IS NULL AND NOT x.provider_delivery_uncertain
        AND x.sent_at BETWEEN p.market_end_at AND now() AND x.provider_confirmed_at BETWEEN p.market_end_at AND now()
        AND nullif(btrim(x.provider_invoice_guid),'')=i.partner_invoice_reference
        AND NOT EXISTS (SELECT FROM public.invoice_provider_events ev WHERE ev.company_id=x.company_id
          AND ev.environment=x.environment AND ev.provider=x.provider AND ev.provider_invoice_guid=x.provider_invoice_guid
          AND lower(btrim(ev.event_type)) IN ('invoice.cancelled','cancelled','invoice.credited','credited'))
        AND NOT EXISTS (SELECT FROM public.customer_invoices other WHERE other.company_id=i.company_id
          AND other.customer_id=i.customer_id AND other.billing_underlay_id=u.id AND other.id<>i.id
          AND other.status NOT IN ('cancelled','void'))
      FOR SHARE OF u,i,x,r;
    EXCEPTION WHEN no_data_found OR too_many_rows THEN
      RETURN CASE WHEN linked THEN 'linked' ELSE 'held' END;
    END;
    UPDATE public.customer_cases SET status='resolved',resolved_at=now(),updated_at=now(),updated_by=p_actor_user_id,
      next_action=NULL,next_action_due_at=NULL WHERE company_id=c.company_id AND id=c.id AND status=c.status;
    IF NOT FOUND THEN RAISE EXCEPTION 'final_invoice_case_resolution_failed'; END IF;
    INSERT INTO public.customer_case_events(company_id,customer_case_id,customer_id,event_type,event_status,message,payload,created_by)
      VALUES(c.company_id,c.id,c.customer_id,'resolved','success','Fakturapartnern har bekräftat slutfakturan.',
        jsonb_build_object('invoiceId',proof,'taskId',t.id),p_actor_user_id);
  END IF;
  UPDATE public.customer_operation_tasks SET status='done',resolved_at=now(),updated_at=now(),updated_by=p_actor_user_id,
    metadata=metadata||jsonb_build_object('resolutionProofId',proof)
    WHERE company_id=t.company_id AND id=t.id AND status=t.status;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing_task_resolution_failed'; END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,actor_type,entity_type,entity_id,resource_type,resource_id,action,new_values,metadata)
    VALUES(t.company_id,p_actor_user_id,'user','customer_operation_task',t.id::text,'customer_operation_task',t.id::text,
      'billing_task_resolved',jsonb_build_object('status','done'),jsonb_build_object('sourceId',proof,'taskType',t.task_type));
  RETURN 'resolved';
END $$;
REVOKE ALL ON FUNCTION public.gridex_resolve_billing_task_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_resolve_billing_task_v1(uuid,uuid,uuid) TO service_role;
COMMIT;
