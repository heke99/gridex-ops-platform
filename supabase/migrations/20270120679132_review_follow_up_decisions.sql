BEGIN;
SET LOCAL lock_timeout='5s';

-- The three time-sensitive decisions keep their own queue and transaction.
-- Expose neither free text nor arbitrary payload fields to the general list.
CREATE VIEW public.gridex_ediel_follow_ups_v1 WITH (security_invoker=true) AS
 SELECT i.id,i.company_id,i.updated_at,i.created_at,i.status,i.issue_type,
   coalesce(i.ediel_message_id,original.id) AS ediel_message_id,mail.id AS mail_id,
   coalesce(m.direction='inbound'
     AND (i.payload->>'inboundEmailMessageId' IS NULL OR (mail.id IS NOT NULL AND m.inbound_email_message_id=mail.id))
     AND CASE i.issue_type
     WHEN 'ediel_negative_contrl' THEN m.message_family='CONTRL'
     WHEN 'ediel_negative_aperak' THEN m.message_family='APERAK'
     ELSE m.message_family IN ('CONTRL','APERAK')
   END,false) AS receipt_matches
 FROM public.ediel_manual_review_items i
 LEFT JOIN public.inbound_email_messages mail ON mail.company_id=i.company_id AND mail.id=CASE
     WHEN i.payload->>'inboundEmailMessageId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     THEN (i.payload->>'inboundEmailMessageId')::uuid END
 -- A repeated or multipart delivery is not sufficient evidence for a decision.
 LEFT JOIN LATERAL (
   SELECT (array_agg(c.id))[1] AS id
   FROM (SELECT e.id FROM public.ediel_messages e
     WHERE i.ediel_message_id IS NULL AND e.company_id=i.company_id AND e.inbound_email_message_id=mail.id
       AND i.issue_type IN ('ediel_invalid_ack','ediel_unmatched_ack','ediel_inbound_ack_conflict')
     LIMIT 2) c HAVING count(*)=1
 ) original ON true
 LEFT JOIN public.ediel_messages m ON m.company_id=i.company_id AND m.id=coalesce(i.ediel_message_id,original.id)
 WHERE i.company_id IS NOT NULL AND i.status IN ('open','in_review')
 AND i.issue_type NOT IN ('response_stopped_by_company_status','ediel_prodat_311_unanswered','ediel_prodat_edition_expired');
REVOKE ALL ON public.gridex_ediel_follow_ups_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.gridex_ediel_follow_ups_v1 TO service_role;

-- Resolve only the review of a receipt. No message, deadline, dispatch or
-- reconciliation status can change through this decision.
CREATE FUNCTION public.gridex_finish_ediel_follow_up_v1(
 p_company uuid,p_item uuid,p_message uuid,p_version timestamptz,p_type text,p_actor uuid,p_note text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE source_mail uuid;
BEGIN
 IF p_company IS NULL OR p_message IS NULL OR p_note IS NULL OR p_note !~ '[^[:space:]]'
    OR length(p_note)>1000 OR p_type IS NULL OR p_type NOT IN
      ('ediel_negative_contrl','ediel_negative_aperak','ediel_inbound_ack_conflict','ediel_unmatched_ack','ediel_invalid_ack')
    OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
    OR NOT EXISTS (SELECT FROM auth.users WHERE id=p_actor AND email_confirmed_at IS NOT NULL)
 THEN RETURN false; END IF;
 PERFORM 1 FROM public.companies WHERE id=p_company AND status IN ('active','onboarding') FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT mail_id INTO source_mail FROM public.gridex_ediel_follow_ups_v1
 WHERE company_id=p_company AND id=p_item AND ediel_message_id=p_message AND receipt_matches;
 IF NOT FOUND THEN RETURN false; END IF;
 IF source_mail IS NOT NULL THEN
   PERFORM 1 FROM public.inbound_email_messages WHERE company_id=p_company AND id=source_mail FOR UPDATE;
   IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 PERFORM 1 FROM public.ediel_messages WHERE company_id=p_company AND id=p_message FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.ediel_manual_review_items
 SET status='resolved',reviewed_at=now(),updated_at=now(),reviewed_by=p_actor,resolution_notes=btrim(p_note)
 WHERE company_id=p_company AND id=p_item AND issue_type=p_type
   AND EXISTS (SELECT FROM public.gridex_ediel_follow_ups_v1 v WHERE v.company_id=p_company AND v.id=p_item
      AND v.ediel_message_id=p_message AND v.mail_id IS NOT DISTINCT FROM source_mail AND v.receipt_matches)
   AND status IN ('open','in_review') AND updated_at=p_version;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.gridex_finish_ediel_follow_up_v1(uuid,uuid,uuid,timestamptz,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_finish_ediel_follow_up_v1(uuid,uuid,uuid,timestamptz,text,uuid,text) TO service_role;
COMMIT;
