-- r4456: NY.12, Z03L-SANDFONSTER. The server computes the first open day.
BEGIN;
SET LOCAL check_function_bodies = on;
CREATE FUNCTION public.gridex_retry_switch_start_v1(
 p_company uuid,p_customer uuid,p_site uuid,p_point uuid,p_contract uuid,p_request uuid,
 p_previous date,p_new date,p_first date,p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 s public.supplier_switch_requests;
 c public.customer_contracts;
 release_date boolean;
BEGIN
 IF p_previous IS NULL OR p_new IS NULL OR p_first IS NULL OR p_previous>=p_first OR p_new<p_first THEN RETURN false; END IF;
 -- The switch is locked before the contract, like every other path that takes both.
 SELECT * INTO s FROM public.supplier_switch_requests WHERE company_id=p_company AND customer_id=p_customer
   AND site_id=p_site AND (customer_site_id IS NULL OR customer_site_id=p_site) AND metering_point_id=p_point
   AND id=p_request AND coalesce(contract_id,customer_contract_id)=p_contract
   AND (customer_contract_id IS NULL OR customer_contract_id=p_contract)
   AND request_type='switch' AND coalesce(prodat_variant,'L')='L' AND coalesce(z03_variant,'L')='L'
   AND status IN ('queued','draft','manual_followup_required') AND requested_start_date=p_previous
   AND outbound_z03_message_id IS NULL AND submitted_at IS NULL AND completed_at IS NULL AND confirmed_start_date IS NULL FOR UPDATE;
 IF NOT FOUND OR EXISTS (SELECT FROM public.ediel_messages WHERE company_id=p_company AND switch_request_id=p_request
   AND direction='outbound' AND message_code='Z03') THEN RETURN false; END IF;
 SELECT * INTO c FROM public.customer_contracts WHERE company_id=p_company AND customer_id=p_customer
   AND id=p_contract AND status='signed' AND coalesce(customer_site_id,site_id)=p_site
   AND (site_id IS NULL OR site_id=p_site) AND (metering_point_id IS NULL OR metering_point_id=p_point) FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_confirmed_by IS NULL THEN
   IF c.requested_start_mode IS DISTINCT FROM 'earliest_possible' OR p_new<>p_first
      OR c.requested_start_date>p_first OR c.calculated_earliest_start_date>p_first THEN RETURN false; END IF;
 ELSE
   IF c.requested_start_mode IS DISTINCT FROM 'specific_date'
     OR (c.requested_start_date IS DISTINCT FROM p_previous AND c.requested_start_date IS DISTINCT FROM p_new)
     OR public.gridex_actor_has_company_permission(p_confirmed_by,p_company,'switching.write') IS NOT TRUE
     OR public.gridex_actor_has_company_permission(p_confirmed_by,p_company,'contracts.write') IS NOT TRUE
     THEN RETURN false; END IF;
   UPDATE public.customer_contracts SET requested_start_date=p_new,updated_at=now()
    WHERE company_id=p_company AND id=p_contract;
 END IF;
 -- Release only this specific pause. Otherwise the scheduler interprets
 -- the old date pause as a negative acknowledgement. Keep manual status
 -- until the ordinary readiness path has checked every other condition.
 release_date:=s.lifecycle_block_source='supplier_switch_send_window_expired' AND s.lifecycle_block_id IS NULL;
 UPDATE public.supplier_switch_requests SET requested_start_date=p_new,updated_at=now(),
    lifecycle_blocked=CASE WHEN release_date THEN false ELSE lifecycle_blocked END,
    lifecycle_block_source=CASE WHEN NOT coalesce(release_date,false) THEN lifecycle_block_source END,
    paused_at=CASE WHEN NOT coalesce(release_date,false) THEN paused_at END,
    paused_by=CASE WHEN NOT coalesce(release_date,false) THEN paused_by END,
    pause_reason=CASE WHEN NOT coalesce(release_date,false) THEN pause_reason END,
    metadata=coalesce(metadata,'{}')||jsonb_build_object('requested_start_date',p_new,'start_revised_from',p_previous)
  WHERE company_id=p_company AND id=p_request;
 INSERT INTO public.supplier_switch_events(company_id,switch_request_id,event_type,created_by,message,payload)
 VALUES(p_company,p_request,'switch_start_revised',p_confirmed_by,
    (CASE WHEN p_confirmed_by IS NULL THEN 'Snarast möjligt har räknats om' ELSE 'Kunden har bekräftat nytt startdatum' END)
    ||' från '||p_previous||' till '||p_new||'.',
    jsonb_build_object('previous',p_previous,'date',p_new,'contract_id',p_contract,'mode',c.requested_start_mode));
 UPDATE public.customer_operation_tasks SET status='done',resolved_at=now(),updated_at=now(),updated_by=p_confirmed_by
 WHERE company_id=p_company AND customer_id=p_customer AND site_id=p_site AND task_type='customer_data_review'
   AND metadata->>'reason'='supplier_switch_send_window_expired' AND metadata->>'supplier_switch_request_id'=p_request::text
   AND status NOT IN ('cancelled','done','completed');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gridex_retry_switch_start_v1 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_retry_switch_start_v1 TO service_role;
COMMIT;
