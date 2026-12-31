-- PROD-96: en avisering vars mejl slutligt misslyckats får ett eget underlag, så att handläggaren får
-- en uppgift och ett nytt mejl kan skickas på kontrollerat sätt. Åtkomsten stängs fortfarande först
-- 14 dagar efter ett mejl som bekräftats skickat.
-- Ett mejl som studsat efter sändning räknas inte som framme. Övriga villkor är oförändrade.
CREATE OR REPLACE FUNCTION public.gridex_portal_access_closure_status_v1(p_company_id uuid) RETURNS TABLE(customer_id uuid, stage text, reason_codes text[], grace_anchor_at timestamp with time zone, grace_ends_at timestamp with time zone, notice_id uuid, notice_sent_at timestamp with time zone, closes_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  WITH rel AS (
    SELECT r.* FROM public.gridex_portal_relationship_state_v1(p_company_id) r
    WHERE EXISTS (SELECT FROM public.customer_portal_accounts a WHERE a.company_id = p_company_id AND a.customer_id = r.customer_id
                  AND a.is_active AND a.status IS DISTINCT FROM 'closed')
       OR EXISTS (SELECT FROM public.customer_portal_identities i WHERE i.company_id = p_company_id AND i.customer_id = r.customer_id
                  AND i.status IN ('active', 'pending_review'))
  ), x AS (
    SELECT r.customer_id, r.ceased, r.reason_codes, r.grace_anchor_at,
      r.grace_anchor_at + interval '90 days' AS grace_ends_at,
      n.id AS notice_id,
      (SELECT min(o.sent_at) FROM public.tenant_email_outbox o
       WHERE o.company_id = p_company_id AND o.customer_id = r.customer_id AND o.communication_log_id = n.communication_log_id
         AND o.email_type = 'portal.access_closure_notice' AND o.status = 'sent' AND o.sent_at IS NOT NULL
         AND NOT EXISTS (SELECT FROM public.communication_logs l WHERE l.company_id = p_company_id AND l.id = o.communication_log_id
           AND (l.bounced_at IS NOT NULL OR l.status = 'bounced' OR (l.status = 'failed' AND l.failed_at >= o.sent_at)))) AS notice_sent_at,
      EXISTS (SELECT FROM public.customer_portal_access_closures c JOIN public.customer_portal_access_closure_notices cn ON cn.id = c.notice_id
              WHERE c.company_id = p_company_id AND c.customer_id = r.customer_id AND c.reopened_at IS NOT NULL
                AND cn.grace_anchor_at = r.grace_anchor_at) AS reopened
    FROM rel r
    LEFT JOIN public.customer_portal_access_closure_notices n
      ON n.company_id = p_company_id AND n.customer_id = r.customer_id AND n.grace_anchor_at = r.grace_anchor_at
  )
  SELECT x.customer_id,
    CASE WHEN NOT x.ceased THEN 'not_ceased'
         WHEN x.grace_anchor_at IS NULL THEN 'not_ceased'
         WHEN x.grace_ends_at > now() THEN 'grace_period'
         WHEN x.reopened THEN 'manually_reopened'
         WHEN x.notice_id IS NULL THEN 'notice_due'
         WHEN x.notice_sent_at IS NULL THEN 'notice_pending_delivery'
         WHEN x.notice_sent_at + interval '14 days' > now() THEN 'notice_period'
         ELSE 'closable' END,
    CASE WHEN x.ceased AND x.grace_anchor_at IS NULL THEN ARRAY['grace_anchor_unresolved'] ELSE x.reason_codes END,
    x.grace_anchor_at, x.grace_ends_at, x.notice_id, x.notice_sent_at, x.notice_sent_at + interval '14 days'
  FROM x
$$;

CREATE FUNCTION public.gridex_failed_portal_access_closure_notices_v1(p_company_id uuid)
  RETURNS TABLE(customer_id uuid, communication_log_id uuid, grace_anchor_at timestamptz, retry_due boolean, attempts integer,
    pending_communication_log_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT s.customer_id, n.communication_log_id, n.grace_anchor_at,
    -- Ändrad adress får ett nytt mejl direkt. Annars görs högst tre försök med sju dagar emellan.
    coalesce(lower(btrim(cu.email)) IS DISTINCT FROM lower(btrim(last.to_email)) AND nullif(btrim(cu.email), '') IS NOT NULL, false)
      OR (tries.n - (pending.id IS NOT NULL)::integer < 3 AND last.ended_at <= now() - interval '7 days'),
    tries.n - (pending.id IS NOT NULL)::integer, pending.id
  FROM public.gridex_portal_access_closure_status_v1(p_company_id) s
  JOIN public.customer_portal_access_closure_notices n ON n.id = s.notice_id AND n.company_id = p_company_id
  JOIN public.customers cu ON cu.id = s.customer_id AND cu.company_id = p_company_id
  JOIN LATERAL (
    SELECT o.to_email,
      o.status IN ('failed', 'cancelled', 'blocked_tenant_state') OR (o.status = 'sent' AND (l.bounced_at IS NOT NULL
        OR l.status = 'bounced' OR (l.status = 'failed' AND l.failed_at >= o.sent_at))) AS undelivered,
      CASE WHEN o.status = 'sent' THEN coalesce(l.bounced_at, l.failed_at, o.sent_at)
        ELSE coalesce(o.dead_letter_at, o.failed_at, o.blocked_at, o.updated_at) END AS ended_at
    FROM public.tenant_email_outbox o
    LEFT JOIN public.communication_logs l ON l.id = o.communication_log_id AND l.company_id = p_company_id
    WHERE o.company_id = p_company_id AND o.customer_id = s.customer_id
      AND o.communication_log_id = n.communication_log_id AND o.email_type = 'portal.access_closure_notice'
    ORDER BY o.created_at DESC, o.id DESC LIMIT 1
  ) last ON last.undelivered
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS n FROM public.tenant_email_outbox o
    WHERE o.company_id = p_company_id AND o.customer_id = s.customer_id
      AND o.email_type = 'portal.access_closure_notice' AND o.created_at >= n.grace_anchor_at
  ) tries
  -- Ett nytt mejl som redan köats, men där körningen avbröts innan det kopplades till aviseringen.
  LEFT JOIN LATERAL (
    SELECT l.id FROM public.communication_logs l
    JOIN public.tenant_email_outbox o ON o.communication_log_id = l.id AND o.company_id = p_company_id
      AND o.customer_id = s.customer_id AND o.email_type = 'portal.access_closure_notice'
      AND o.status NOT IN ('failed', 'cancelled', 'blocked_tenant_state')
    WHERE l.company_id = p_company_id AND l.customer_id = s.customer_id AND l.id <> n.communication_log_id
      AND l.metadata->>'replaces_communication_log_id' = n.communication_log_id::text
    ORDER BY o.created_at DESC, o.id DESC LIMIT 1
  ) pending ON true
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
