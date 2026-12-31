-- Deploy the clients first. Both read paths fail closed until this transaction commits.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
CREATE SCHEMA gridex_manual_mail_read;
REVOKE ALL ON SCHEMA gridex_manual_mail_read FROM PUBLIC, anon, authenticated, service_role;

-- Explicitly restrict the owner view just as the three SELECT policies do in the
-- canonical schema. Additional permissive policies cannot expand this set.
CREATE VIEW gridex_manual_mail_read.visible_v1 WITH (security_barrier=true) AS
 SELECT m.id, m.company_id, m.customer_id, m.request_id, m.customer_site_id, m.metering_point_id,
   m.grid_owner_id, m.resolution_status, m.processing_state, m.from_email, m.to_email, m.subject, m.received_at,
   m.tenant_resolution_method, m.entity_resolution_method, m.intent, m.business_process, m.provider_message_id,
   m.in_reply_to, m.confidence_score,
   public.gridex_manual_mail_has_pending_partial_v1(m) AS gridex_manual_mail_has_pending_partial_v1,
   jsonb_build_object(
     'manual_automation',jsonb_build_object(
       'state', m.extracted_payload#>'{manual_automation,state}',
       'multi_site', jsonb_build_object('reviewCount',m.extracted_payload#>'{manual_automation,multi_site,reviewCount}'),
       'continuation', jsonb_build_object('status',m.extracted_payload#>'{manual_automation,continuation,status}',
         'reviewRequired',m.extracted_payload#>'{manual_automation,continuation,reviewRequired}'),
       'documentReading', jsonb_build_object('status',m.extracted_payload#>'{manual_automation,documentReading,status}',
         'started_at',m.extracted_payload#>'{manual_automation,documentReading,started_at}'),
       'application',jsonb_build_object('applied',m.extracted_payload#>'{manual_automation,application,applied}',
         'complete',m.extracted_payload#>'{manual_automation,application,complete}',
         'responseStatus',m.extracted_payload#>'{manual_automation,application,responseStatus}'),
       'site_applications',(SELECT jsonb_object_agg(k,jsonb_build_object('application',jsonb_build_object(
          'applied',v#>'{application,applied}','complete',v#>'{application,complete}','responseStatus',v#>'{application,responseStatus}')))
         FROM jsonb_each(CASE WHEN jsonb_typeof(m.extracted_payload#>'{manual_automation,site_applications}')='object'
           THEN m.extracted_payload#>'{manual_automation,site_applications}' ELSE '{}'::jsonb END) e(k,v))),
     'ai_read_only',jsonb_build_object('status',m.extracted_payload#>'{ai_read_only,status}','started_at',m.extracted_payload#>'{ai_read_only,started_at}')
   ) AS extracted_payload
 FROM public.manual_inbound_messages m
 WHERE current_setting('role',true)='authenticated' AND auth.role()='authenticated' AND auth.uid() IS NOT NULL
   AND (SELECT public.gridex_is_current_session_allowed())
   AND ((SELECT public.gridex_user_is_platform_admin()) OR
     (m.company_id IS NOT NULL AND public.gridex_can_read_company(m.company_id)
      AND m.company_id IN (SELECT public.gridex_user_company_ids())
      AND NOT EXISTS (SELECT FROM public.manual_inbound_attachment_decisions d
        WHERE d.manual_inbound_message_id=m.id AND d.superseded_at IS NULL)))
   AND CASE WHEN m.customer_id IS NOT NULL THEN
     m.customer_id NOT IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))
   ELSE
     (m.request_id IS NULL OR m.request_id NOT IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true)))
     AND (m.customer_site_id IS NULL OR m.customer_site_id NOT IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true)))
     AND (m.metering_point_id IS NULL OR m.metering_point_id NOT IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true)))
     AND (m.request_id IS NOT NULL OR m.company_id IS NULL OR m.company_id NOT IN (SELECT gridex_protected_customers.closed_from_caller_v1()))
   END;
REVOKE ALL ON gridex_manual_mail_read.visible_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON gridex_manual_mail_read.visible_v1 TO authenticated;

CREATE VIEW public.gridex_manual_mail_review_v1 WITH (security_invoker=true,security_barrier=true) AS
 SELECT id,company_id,customer_id,request_id,customer_site_id,resolution_status,processing_state,
   from_email,to_email,subject,received_at,extracted_payload,gridex_manual_mail_has_pending_partial_v1
 FROM gridex_manual_mail_read.visible_v1 v WHERE v.id IN (SELECT m.id FROM public.manual_inbound_messages m);
REVOKE ALL ON public.gridex_manual_mail_review_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.gridex_manual_mail_review_v1 TO authenticated;

-- Diagnostics needs the original AI reading, not the attachment catalog or body.
CREATE VIEW gridex_manual_mail_read.diagnostics_v1 WITH (security_barrier=true) AS
 SELECT v.id,v.company_id,v.request_id,v.grid_owner_id,v.customer_id,v.customer_site_id,v.metering_point_id,
   v.resolution_status,v.tenant_resolution_method,v.entity_resolution_method,v.intent,v.business_process,v.processing_state,
   v.from_email,v.to_email,v.subject,v.provider_message_id,v.in_reply_to,v.confidence_score,v.received_at,
   jsonb_build_object('ai_read_only',m.extracted_payload->'ai_read_only',
    'sender_credible',m.extracted_payload->'sender_credible','sender_verification',m.extracted_payload->'sender_verification',
    'manual_automation',jsonb_build_object('sourceHash',m.extracted_payload#>'{manual_automation,sourceHash}',
     'application',m.extracted_payload#>'{manual_automation,application}',
     'site_applications',m.extracted_payload#>'{manual_automation,site_applications}')) AS extracted_payload
 FROM gridex_manual_mail_read.visible_v1 v JOIN public.manual_inbound_messages m ON m.id=v.id
 WHERE (SELECT public.gridex_user_is_platform_admin());
REVOKE ALL ON gridex_manual_mail_read.diagnostics_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON gridex_manual_mail_read.diagnostics_v1 TO authenticated;
CREATE VIEW public.gridex_manual_mail_diagnostics_v1 WITH (security_invoker=true,security_barrier=true) AS
 SELECT v.* FROM gridex_manual_mail_read.diagnostics_v1 v
 WHERE v.id IN (SELECT m.id FROM public.manual_inbound_messages m)
 ORDER BY v.received_at DESC,v.id DESC LIMIT 150;
REVOKE ALL ON public.gridex_manual_mail_diagnostics_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.gridex_manual_mail_diagnostics_v1 TO authenticated;

-- NULL company means platform review. A tenant must always identify its own company.
-- Never return encoded parts with the letter. Log access before releasing any content.
CREATE FUNCTION gridex_manual_mail_read.open_v1(p_message_id uuid, p_company_id uuid, p_part integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET row_security=on AS $$
DECLARE
 m public.manual_inbound_messages%ROWTYPE; attachment jsonb; result jsonb; allow_parts boolean;
BEGIN
 IF p_message_id IS NULL OR (p_company_id IS NULL AND (p_part IS NOT NULL OR public.gridex_user_is_platform_admin() IS NOT TRUE)) THEN RETURN NULL; END IF;
 SELECT src.* INTO m FROM public.manual_inbound_messages src JOIN gridex_manual_mail_read.visible_v1 v ON v.id=src.id
 WHERE src.id=p_message_id AND (p_company_id IS NULL OR (src.company_id=p_company_id AND public.gridex_can_read_company(p_company_id)))
 FOR SHARE OF src NOWAIT;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Any live part decision keeps the entire letter in platform review. Only
 -- gridex_read_company_mail_attachment_v1 may return an assigned part to a company.
 -- Even a platform reviewer must use the platform path (NULL company) for this letter.
 IF p_company_id IS NOT NULL AND EXISTS (SELECT FROM public.manual_inbound_attachment_decisions d
   WHERE d.manual_inbound_message_id=m.id AND d.superseded_at IS NULL) THEN RETURN NULL; END IF;
 allow_parts:=p_company_id IS NULL OR public.gridex_actor_has_company_permission(auth.uid(),p_company_id,'documents.read') IS TRUE;
 IF p_part IS NOT NULL AND (p_part NOT BETWEEN 0 AND 99999 OR NOT allow_parts) THEN RETURN NULL; END IF;
 -- Journal a protected opening under the actual company and identity, including
 -- a customer linked by request. A failed journal write aborts the opening.
 IF m.company_id IS NOT NULL AND
    ((public.gridex_protected_file_access_v1(m.company_id,auth.uid(),m.id,'document')->>'access') IN ('none','allowed')) IS NOT TRUE
 THEN RETURN NULL; END IF;
 IF p_part IS NOT NULL THEN
   attachment:=public.gridex_manual_mail_attachment_part_v1(m.attachments,p_part);
   result:=jsonb_build_object('mimePart',p_part,'filename',attachment->>'filename','sha256',attachment->>'sha256',
     'contentType',attachment->>'contentType','sizeBytes',attachment->'sizeBytes','contentBase64',attachment->>'contentBase64');
 ELSE
   result:=jsonb_build_object('id',m.id,'company_id',m.company_id,'customer_id',m.customer_id,'request_id',m.request_id,
     'customer_site_id',m.customer_site_id,'resolution_status',m.resolution_status,'processing_state',m.processing_state,
     'from_email',m.from_email,'to_email',m.to_email,'subject',m.subject,'received_at',m.received_at,
     'body_text',m.body_text,'normalized_text',CASE WHEN p_company_id IS NULL THEN m.normalized_text END,
     'attachments',CASE WHEN NOT allow_parts
       THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object(
       'mimePart',a->'mimePart','filename',a->'filename','contentType',a->'contentType','sizeBytes',a->'sizeBytes',
       'sha256',a->'sha256','capturedIssue',a->'capturedIssue','downloadable',
       jsonb_typeof(a->'contentBase64')='string' AND length(a->>'contentBase64')>0 AND jsonb_typeof(a->'mimePart')='number') ORDER BY n),'[]')
       FROM jsonb_array_elements(CASE WHEN jsonb_typeof(m.attachments)='array' THEN m.attachments ELSE '[]' END) WITH ORDINALITY parts(a,n)) END);
   IF p_company_id IS NULL THEN
     result:=result||jsonb_build_object('correlation_evidence',m.correlation_evidence,'extracted_payload',m.extracted_payload);
   END IF;
 END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,actor_type,entity_type,entity_id,action,metadata)
 VALUES(p_company_id,auth.uid(),'user','manual_inbound_message',m.id::text,
   CASE WHEN p_part IS NULL THEN 'manual_mail_read_authorized' ELSE 'manual_mail_part_read_authorized' END,
   jsonb_strip_nulls(jsonb_build_object('mimePart',p_part)));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION gridex_manual_mail_read.open_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION gridex_manual_mail_read.open_v1(uuid,uuid,integer) TO authenticated;
-- SQL-standard body binds the private function at creation time. The caller has
-- no USAGE on that schema and the outer SELECT always runs under caller RLS.
CREATE FUNCTION public.gridex_read_manual_mail_v1(p_message_id uuid, p_company_id uuid, p_part integer)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET row_security=on
RETURN (SELECT gridex_manual_mail_read.open_v1(m.id,p_company_id,p_part)
  FROM public.manual_inbound_messages m WHERE m.id=p_message_id);
REVOKE ALL ON FUNCTION public.gridex_read_manual_mail_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_read_manual_mail_v1(uuid,uuid,integer) TO authenticated;

REVOKE SELECT ON public.manual_inbound_messages FROM PUBLIC,anon,authenticated;
-- Keep references only. Their visibility still requires every existing SELECT policy.
GRANT SELECT(id,company_id) ON public.manual_inbound_messages TO authenticated;
DO $$
BEGIN
 IF has_schema_privilege('authenticated','gridex_manual_mail_read','USAGE')
    OR has_schema_privilege('anon','gridex_manual_mail_read','USAGE')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.manual_inbound_messages'::regclass)
    OR NOT has_table_privilege('service_role','public.manual_inbound_messages','SELECT')
    OR has_any_column_privilege('anon','public.manual_inbound_messages','SELECT')
    OR EXISTS (SELECT FROM pg_attribute WHERE attrelid='public.manual_inbound_messages'::regclass
      AND attnum>0 AND NOT attisdropped AND attname NOT IN ('id','company_id')
      AND has_column_privilege('authenticated',attrelid,attnum,'SELECT'))
 THEN RAISE EXCEPTION 'manual_mail_read_permissions_unexpected'; END IF;
END $$;
COMMIT;
