-- PROD-96: en avisering vars mejl slutligt misslyckats får ett eget underlag, så att handläggaren får
-- en uppgift och ett nytt mejl kan skickas på kontrollerat sätt. Åtkomsten stängs fortfarande först
-- 14 dagar efter ett mejl som bekräftats skickat.
CREATE FUNCTION public.gridex_failed_portal_access_closure_notices_v1(p_company_id uuid)
  RETURNS TABLE(customer_id uuid, communication_log_id uuid, grace_anchor_at timestamptz, retry_due boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT s.customer_id, n.communication_log_id, n.grace_anchor_at,
    -- Ändrad adress får ett nytt mejl direkt. Annars görs högst tre försök med sju dagar emellan.
    coalesce(lower(btrim(cu.email)) IS DISTINCT FROM lower(btrim(last.to_email)) AND nullif(btrim(cu.email), '') IS NOT NULL, false)
      OR (tries.n < 3 AND last.ended_at <= now() - interval '7 days')
  FROM public.gridex_portal_access_closure_status_v1(p_company_id) s
  JOIN public.customer_portal_access_closure_notices n ON n.id = s.notice_id AND n.company_id = p_company_id
  JOIN public.customers cu ON cu.id = s.customer_id AND cu.company_id = p_company_id
  JOIN LATERAL (
    SELECT o.to_email, o.status, coalesce(o.dead_letter_at, o.failed_at, o.blocked_at, o.updated_at) AS ended_at
    FROM public.tenant_email_outbox o
    WHERE o.company_id = p_company_id AND o.customer_id = s.customer_id
      AND o.communication_log_id = n.communication_log_id AND o.email_type = 'portal.access_closure_notice'
    ORDER BY o.created_at DESC, o.id DESC LIMIT 1
  ) last ON last.status IN ('failed', 'cancelled', 'blocked_tenant_state')
  CROSS JOIN LATERAL (
    SELECT count(*) AS n FROM public.tenant_email_outbox o
    WHERE o.company_id = p_company_id AND o.customer_id = s.customer_id
      AND o.email_type = 'portal.access_closure_notice' AND o.created_at >= n.grace_anchor_at
  ) tries
  WHERE s.stage = 'notice_pending_delivery'
  ORDER BY s.customer_id
$$;
REVOKE ALL ON FUNCTION public.gridex_failed_portal_access_closure_notices_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_failed_portal_access_closure_notices_v1(uuid) TO service_role;

CREATE FUNCTION public.gridex_replace_failed_portal_access_closure_notice_v1(
  p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid,
  p_failed_communication_log_id uuid, p_communication_log_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_notice public.customer_portal_access_closure_notices;
BEGIN
  IF NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                 AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'portal_retention_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('portal_access_closure:' || p_company_id::text, 0));
  SELECT n.* INTO v_notice FROM public.gridex_failed_portal_access_closure_notices_v1(p_company_id) f
  JOIN public.customer_portal_access_closure_notices n ON n.company_id = p_company_id AND n.customer_id = f.customer_id
    AND n.communication_log_id = f.communication_log_id AND n.grace_anchor_at = f.grace_anchor_at
  WHERE f.customer_id = p_customer_id AND f.communication_log_id = p_failed_communication_log_id;
  IF NOT FOUND THEN
    IF EXISTS (SELECT FROM public.customer_portal_access_closure_notices n WHERE n.company_id = p_company_id
               AND n.customer_id = p_customer_id AND n.communication_log_id = p_communication_log_id) THEN
      RETURN jsonb_build_object('duplicate', true);
    END IF;
    RAISE EXCEPTION 'portal_retention_notice_not_failed' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT FROM public.tenant_email_outbox o WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id
                 AND o.communication_log_id = p_communication_log_id AND o.email_type = 'portal.access_closure_notice'
                 AND o.status NOT IN ('failed', 'cancelled', 'blocked_tenant_state')) THEN
    RAISE EXCEPTION 'portal_retention_notice_email_not_queued' USING ERRCODE = '55000';
  END IF;
  UPDATE public.customer_portal_access_closure_notices
  SET communication_log_id = p_communication_log_id, recorded_by = p_actor_user_id
  WHERE id = v_notice.id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_portal_access_closure_notice', v_notice.id::text,
    'portal_access.closure_notice_replaced', jsonb_build_object(
      'failed_communication_log_id', v_notice.communication_log_id, 'communication_log_id', p_communication_log_id,
      'grace_anchor_at', v_notice.grace_anchor_at));
  RETURN jsonb_build_object('notice_id', v_notice.id, 'duplicate', false);
END $$;
REVOKE ALL ON FUNCTION public.gridex_replace_failed_portal_access_closure_notice_v1(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_replace_failed_portal_access_closure_notice_v1(uuid, uuid, uuid, uuid, uuid) TO service_role;
