BEGIN;

-- A transport status alone is not a partner receipt. The row-level result
-- writer records the same partner response on both sides of the export.
CREATE FUNCTION gridex_billing_source.case_partner_receipt_v1(p public.partner_exports)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT (p.status IN ('sent','acknowledged') AND isfinite(p.sent_at) AND p.sent_at<=now()
    AND p.failure_reason IS NULL AND (p.failed_at IS NULL OR p.failed_at<p.sent_at)
    AND p.last_partner_response_at>=p.sent_at AND p.last_partner_response_at<=now()
    AND jsonb_typeof(p.partner_response_log)='array'
    AND jsonb_typeof(p.partner_response_log->-1)='object' AND p.partner_response_log->-1<>'{}'::jsonb
    AND nullif(btrim(p.partner_response_log->-1->>'error'),'') IS NULL
    AND CASE WHEN EXISTS (SELECT FROM public.billing_export_run_items i
      WHERE i.company_id=p.company_id AND i.partner_export_id=p.id) THEN (
      SELECT count(*)=1 AND bool_and((i.customer_id=p.customer_id
        AND i.site_id IS NOT DISTINCT FROM p.site_id AND i.metering_point_id IS NOT DISTINCT FROM p.metering_point_id
        AND i.billing_underlay_id IS NOT DISTINCT FROM p.billing_underlay_id
        AND i.status IN ('ready','ready_for_retry','sent','acknowledged')
        AND i.export_status IN ('sent','acknowledged') AND i.partner_result_type='accepted'
        AND i.sent_at IS NOT NULL AND i.sent_at<=now() AND i.last_error IS NULL AND i.failed_at IS NULL
        AND i.last_partner_response_at>=i.sent_at AND i.last_partner_response_at<=now()
        AND i.partner_response_log->-1=p.partner_response_log->-1) IS TRUE)
      FROM public.billing_export_run_items i WHERE i.company_id=p.company_id AND i.partner_export_id=p.id
    ) ELSE p.status='acknowledged' AND p.acknowledged_at BETWEEN p.sent_at AND now()
      AND p.response_payload->>'status'='acknowledged' AND nullif(btrim(p.external_reference),'') IS NOT NULL
      AND p.response_payload->>'external_reference'=p.external_reference END) IS TRUE
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.case_partner_receipt_v1(public.partner_exports)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_resolve_billing_case_v1(p_company_id uuid,p_case_id uuid,p_actor_user_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='3s' AS $$
DECLARE
  c public.customer_cases;
  g public.metering_period_gaps;
  e public.partner_exports;
  starts timestamptz;
  ends timestamptz;
  reason text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE insufficient_privilege; END IF;
  PERFORM FROM public.companies WHERE id=p_company_id AND is_active AND NOT is_paused
    AND status='active' AND lifecycle_status='active' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'cases.write') IS NOT TRUE
    THEN RETURN NULL; END IF;

  SELECT * INTO c FROM public.customer_cases WHERE company_id=p_company_id AND id=p_case_id
    AND case_type='technical_blocker' AND source='batch_2c_operations'
    AND status IN ('open','action_required','awaiting_external_response')
    AND NOT billing_blocked AND NOT break_fee_flagged AND NOT cancellation_required
    AND closed_at IS NULL AND resolved_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.customers x WHERE x.company_id=p_company_id AND x.id=c.customer_id)
    OR (c.site_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_sites s WHERE s.company_id=c.company_id
      AND s.customer_id=c.customer_id AND s.id=c.site_id))
    OR (c.metering_point_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.metering_points m
      WHERE m.company_id=c.company_id AND m.customer_id=c.customer_id AND m.id=c.metering_point_id
        AND m.site_id=c.site_id AND (m.customer_site_id IS NULL OR m.customer_site_id=c.site_id)))
    THEN RETURN 'held'; END IF;

  -- Competing reconcilers acquire the source before the case. Never wait
  -- for a locked source here. Leave the case for the next scheduled pass.
  IF c.reason_category IN ('missing_meter_values','metering_period_gap') THEN
    SELECT * INTO g FROM public.metering_period_gaps WHERE company_id=c.company_id AND customer_case_id=c.id
      AND id::text=c.metadata->>'metering_period_gap_id' AND period_month=c.metadata->>'periodMonth'
      AND customer_id=c.customer_id AND site_id=c.site_id AND metering_point_id=c.metering_point_id
      AND outbound_request_id IS NOT DISTINCT FROM c.outbound_request_id
      AND status IN ('open','request_queued','waiting_for_data','resolved')
      AND period_month=to_char(period_start,'YYYY-MM') AND period_start=date_trunc('month',period_start)::date
      AND period_end=(period_start+interval '1 month')::date FOR UPDATE SKIP LOCKED;
    IF NOT FOUND OR EXISTS (SELECT FROM public.customer_cases other WHERE other.company_id=c.company_id
        AND other.id<>c.id AND other.metadata->>'metering_period_gap_id'=g.id::text)
      THEN RETURN 'held'; END IF;
    -- The period motor uses half-open UTC calendar months. The canonical
    -- meter reader excludes replaced, quarantined and wrong-direction values.
    starts:=g.period_start::timestamp AT TIME ZONE 'UTC';
    ends:=g.period_end::timestamp AT TIME ZONE 'UTC';
    IF ends>now() OR (SELECT s.final_seconds FROM public.gridex_metering_day_state_v1(
         c.company_id,c.metering_point_id,c.customer_id,starts,ends) s)
        IS DISTINCT FROM extract(epoch FROM ends-starts)
      OR (SELECT sum(extract(epoch FROM upper(v.span)-lower(v.span)))
        FROM public.gridex_metering_day_values_v1(c.company_id,c.metering_point_id,c.customer_id,starts,ends) v
        WHERE v.is_current) IS DISTINCT FROM extract(epoch FROM ends-starts)
      THEN RETURN 'held'; END IF;
    IF g.status<>'resolved' THEN
      UPDATE public.metering_period_gaps SET status='resolved',resolved_at=now(),resolved_by=p_actor_user_id,updated_at=now()
        WHERE company_id=c.company_id AND id=g.id AND customer_case_id=c.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'metering_gap_resolution_failed'; END IF;
    END IF;
    reason:='Slutliga mätvärden täcker hela perioden.';
  ELSIF c.reason_category='partner_export' AND NOT c.billing_manual_review THEN
    SELECT * INTO e FROM public.partner_exports WHERE company_id=c.company_id AND customer_case_id=c.id
      AND id::text=c.metadata->>'partner_export_id' AND customer_id=c.customer_id
      AND site_id IS NOT DISTINCT FROM c.site_id AND metering_point_id IS NOT DISTINCT FROM c.metering_point_id FOR SHARE SKIP LOCKED;
    IF NOT FOUND OR EXISTS (SELECT FROM public.customer_cases other WHERE other.company_id=c.company_id
        AND other.id<>c.id AND other.metadata->>'partner_export_id'=e.id::text)
      OR gridex_billing_source.case_partner_receipt_v1(e) IS NOT TRUE THEN RETURN 'held'; END IF;
    reason:='Partnern har bekräftat den aktuella exporten.';
  ELSE RETURN 'held';
  END IF;

  UPDATE public.customer_cases SET status='resolved',resolved_at=now(),updated_at=now(),updated_by=p_actor_user_id,
    next_action=NULL,next_action_due_at=NULL WHERE company_id=c.company_id AND id=c.id AND status=c.status;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing_case_resolution_failed'; END IF;
  INSERT INTO public.customer_case_events(company_id,customer_case_id,customer_id,event_type,event_status,message,payload,created_by)
    VALUES(c.company_id,c.id,c.customer_id,'resolved','success',reason,
      jsonb_build_object('metering_period_gap_id',g.id,'partner_export_id',e.id),p_actor_user_id);
  RETURN 'resolved';
END $$;
REVOKE ALL ON FUNCTION public.gridex_resolve_billing_case_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_resolve_billing_case_v1(uuid,uuid,uuid) TO service_role;
COMMIT;
