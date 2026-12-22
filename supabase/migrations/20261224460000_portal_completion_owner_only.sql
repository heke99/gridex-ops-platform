-- H36 F013: only the portal account owner may send completions from Mina sidor.
--
-- gridex_submit_portal_completion_v1 (20261123222100) accepted every active portal
-- account for the customer, so accounts with the role 'billing' or 'viewer' could send
-- contact and metering point changes. Owner decision for F005 (withdrawal) applies the
-- same way here: changing the customer's data is the owner's right. Move-out already
-- requires a.role = 'owner' (20261202170100, 20261203010000).
--
-- This forward migration replaces only the submit command. The body is unchanged
-- except for one added check after the existing account check, before any receipt
-- is read or any row is written. A non-owner gets portal_intake_owner_required
-- (42501); company and customer checks are unchanged and still run first.
CREATE OR REPLACE FUNCTION public.gridex_submit_portal_completion_v1(
 p_company_id uuid,p_customer_id uuid,p_user_id uuid,p_session_id uuid,p_attempt_id uuid,p_site_id uuid,p_type text,p_payload jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $intake$
DECLARE attempt gridex_portal_intake.portal_attempts%rowtype; saved public.customer_portal_completions%rowtype; digest bytea; active_company_id uuid;
BEGIN
 IF p_company_id IS NULL OR p_customer_id IS NULL OR p_user_id IS NULL OR p_session_id IS NULL OR p_attempt_id IS NULL
   OR (p_payload IS NOT NULL AND (jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
       OR (p_type IN ('missing_information','metering_point_update','contact_update')) IS NOT TRUE))
   OR (p_payload IS NULL AND (p_type IS NOT NULL OR p_site_id IS NOT NULL)) THEN
  RAISE EXCEPTION 'portal_intake_invalid_command' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array('portal-intake',p_company_id,p_customer_id,p_user_id,p_attempt_id)::text,0));
 PERFORM FROM public.customers c WHERE c.id=p_customer_id AND c.company_id=p_company_id
  AND c.merged_into_customer_id IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'portal_intake_customer_forbidden' USING ERRCODE='42501'; END IF;

 PERFORM FROM auth.users u JOIN auth.sessions s ON s.user_id=u.id
 WHERE u.id=p_user_id AND s.id=p_session_id AND u.deleted_at IS NULL
  AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
  AND (s.not_after IS NULL OR s.not_after>clock_timestamp()) FOR SHARE OF u,s;
 IF NOT FOUND THEN RAISE EXCEPTION 'portal_intake_customer_forbidden' USING ERRCODE='42501'; END IF;

 -- Serialize with account revocation and customer/record retention before reading a receipt or writing.
 PERFORM FROM public.customer_portal_accounts a WHERE a.user_id=p_user_id ORDER BY a.id FOR SHARE;
 SELECT coalesce(a.company_id,c.company_id) INTO active_company_id
 FROM public.customer_portal_accounts a JOIN public.customers c ON c.id=a.customer_id
 WHERE a.user_id=p_user_id AND a.is_active AND coalesce(a.company_id,c.company_id) IS NOT NULL
 ORDER BY a.activated_at DESC NULLS LAST,a.id LIMIT 1;
 IF active_company_id IS DISTINCT FROM p_company_id OR NOT EXISTS(
  SELECT FROM public.customer_portal_accounts a
  WHERE a.user_id=p_user_id AND a.customer_id=p_customer_id AND a.is_active AND a.status='active'
   AND (a.company_id IS NULL OR a.company_id=p_company_id)
 ) THEN RAISE EXCEPTION 'portal_intake_customer_forbidden' USING ERRCODE='42501'; END IF;
 -- F013: billing and viewer accounts read; only the owner changes the customer's data.
 IF NOT EXISTS(
  SELECT FROM public.customer_portal_accounts a
  WHERE a.user_id=p_user_id AND a.customer_id=p_customer_id AND a.is_active AND a.status='active'
   AND a.role='owner' AND (a.company_id IS NULL OR a.company_id=p_company_id)
 ) THEN RAISE EXCEPTION 'portal_intake_owner_required' USING ERRCODE='42501'; END IF;
 PERFORM public.ediel_require_portal_retention_access_v1(p_company_id,p_customer_id);

 -- Time-based expiry still applies if the account or retention check had to wait.
 IF NOT EXISTS(
  SELECT FROM auth.users u JOIN auth.sessions s ON s.user_id=u.id
  WHERE u.id=p_user_id AND s.id=p_session_id
    AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
    AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
 ) THEN RAISE EXCEPTION 'portal_intake_customer_forbidden' USING ERRCODE='42501'; END IF;
 IF p_site_id IS NOT NULL THEN
  PERFORM FROM public.customer_sites s
  WHERE s.id=p_site_id AND s.company_id=p_company_id AND s.customer_id=p_customer_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal_intake_customer_forbidden' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO attempt FROM gridex_portal_intake.portal_attempts WHERE company_id=p_company_id
  AND customer_id=p_customer_id AND user_id=p_user_id AND attempt_id=p_attempt_id;
 IF p_payload IS NOT NULL THEN
  digest:=sha256(convert_to(jsonb_build_array(p_type,p_site_id,p_payload)::text,'UTF8'));
 END IF;
 IF FOUND THEN
  IF digest IS NOT NULL AND digest IS DISTINCT FROM attempt.request_hash THEN
   RAISE EXCEPTION 'portal_intake_attempt_conflict' USING ERRCODE='23505';
  END IF;
  SELECT * INTO STRICT saved FROM public.customer_portal_completions WHERE id=attempt.completion_id
   AND company_id=p_company_id AND customer_id=p_customer_id AND created_by_user_id=p_user_id FOR SHARE;
  PERFORM gridex_portal_intake.require_completion_case(saved,'customer_portal');
  RETURN jsonb_build_object('receipt',saved.completion_reference,'caseId',saved.linked_case_id,'createdAt',saved.created_at,'replayed',true);
 END IF;
 IF p_payload IS NULL THEN RETURN NULL; END IF;
 saved:=gridex_portal_intake.create_completion(p_company_id,p_customer_id,p_site_id,p_type,
   p_payload||jsonb_build_object('portal_submission_kind','general','submittedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
   NULL,p_user_id,NULL,NULL,NULL,true);
 INSERT INTO gridex_portal_intake.portal_attempts VALUES(p_company_id,p_customer_id,p_user_id,p_attempt_id,digest,saved.id);
 RETURN jsonb_build_object('receipt',saved.completion_reference,'caseId',saved.linked_case_id,'createdAt',saved.created_at,'replayed',false);
END
$intake$;
REVOKE ALL ON FUNCTION public.gridex_submit_portal_completion_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_submit_portal_completion_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb) TO service_role;
