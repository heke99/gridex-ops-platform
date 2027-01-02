-- Only a bound portal account can preview or confirm its own notice. A notice
-- is not a supplier termination or an instruction to disconnect the site.
BEGIN;
CREATE FUNCTION public.gridex_portal_termination_v1(
  p_company_id uuid, p_customer_id uuid, p_api_client_id uuid, p_identity_id uuid, p_user_ref text, p_account boolean,
  p_contract_reference text, p_facility_reference text, p_action text, p_expected_end date, p_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '4s'
AS $fn$
DECLARE
  c public.customer_contracts%ROWTYPE;
  contract_id uuid;
  notice_time timestamptz;
  today date;
  start_day date;
  end_day date;
  result jsonb;
  ticket text;
  heading constant text := 'Begäran om uppsägning av elavtal';
  prefix text := 'Avtalsreferens ' || p_contract_reference || E'\nAnläggningsreferens ' || p_facility_reference || E'\n\n';
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_api_client_id IS NULL OR p_account IS NULL OR nullif(btrim(p_user_ref),'') IS NULL
     OR p_action IS NULL OR p_action NOT IN ('preview','confirm','review')
     OR (p_action='confirm') IS DISTINCT FROM (p_expected_end IS NOT NULL)
     OR nullif(btrim(p_key),'') IS NULL OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'termination_scope' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.integration_api_clients WHERE id=p_api_client_id AND company_id=p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'termination_scope' USING ERRCODE='42501'; END IF;
  SELECT id INTO contract_id FROM public.customer_contracts
    WHERE company_id=p_company_id AND customer_id=p_customer_id AND customer_contract_reference=p_contract_reference;
  IF NOT FOUND THEN RAISE EXCEPTION 'termination_scope' USING ERRCODE='42501'; END IF;
  -- Same ordering as gridex_record_customer_contract_event_v1, including on retries.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':' || contract_id::text,0));
  IF p_account THEN
    PERFORM 1 FROM public.customer_portal_accounts a
      WHERE a.id=p_identity_id AND a.company_id=p_company_id AND a.customer_id=p_customer_id
        AND a.status IN ('active','confirmed','enabled') AND a.is_active AND a.role='owner'
        AND p_user_ref IN (a.portal_user_id::text,a.user_id::text,a.external_account_id)
      FOR SHARE;
  ELSE
    PERFORM 1 FROM public.customer_portal_identities i
      WHERE i.id=p_identity_id AND i.customer_id=p_customer_id AND i.company_id=p_company_id
        AND i.status='active' AND (i.api_client_id IS NULL OR i.api_client_id=p_api_client_id)
        AND p_user_ref IN (i.customer_portal_user_id::text,i.auth_user_id::text,i.external_account_id)
      FOR SHARE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'termination_scope' USING ERRCODE='42501'; END IF;
  SELECT cc.* INTO c FROM public.customer_contracts cc
    JOIN public.customer_sites s ON s.id=coalesce(cc.customer_site_id,cc.site_id)
      AND s.company_id=cc.company_id AND s.customer_id=cc.customer_id
    JOIN public.customers k ON k.id=cc.customer_id AND k.company_id=cc.company_id
    WHERE cc.id=contract_id AND cc.company_id=p_company_id AND cc.customer_id=p_customer_id
      AND k.merged_into_customer_id IS NULL AND cc.customer_contract_reference=p_contract_reference
      AND (cc.site_id IS NULL OR cc.site_id=s.id) AND s.facility_reference=p_facility_reference
    FOR UPDATE OF cc FOR SHARE OF s,k;
  IF NOT FOUND THEN RAISE EXCEPTION 'termination_scope' USING ERRCODE='42501'; END IF;
  SELECT metadata->>'support_public_reference' INTO ticket FROM public.customer_cases
    WHERE company_id=p_company_id AND customer_id=p_customer_id AND source='tenant_support_customer_portal'
      AND metadata->>'support_case'='true' AND metadata->>'opened_by'='customer'
      AND status NOT IN ('cancelled','closed','resolved')
      AND (metadata->>'portal_termination_contract'=c.id::text OR
        (title=heading AND starts_with(description,prefix)))
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF ticket IS NULL THEN RAISE EXCEPTION 'termination_missing_case_reference'; END IF;
    RETURN jsonb_build_object('status','case','case_reference',ticket);
  END IF;
  IF c.termination_notice_date IS NOT NULL THEN
    SELECT r.planned_contract_end_on INTO end_day FROM gridex_contract_notice_receipts.receipts r
      WHERE r.company_id=p_company_id AND r.customer_id=p_customer_id AND r.contract_id=c.id
        AND r.notice_received_on=c.termination_notice_date AND r.stored_ended_at=c.ended_at
      ORDER BY r.recorded_order DESC LIMIT 1;
    IF end_day IS NOT NULL AND c.status='active' AND c.ends_at IS NULL THEN
      RETURN jsonb_build_object('status','confirmed','end_date',end_day);
    END IF;
  END IF;
  notice_time := clock_timestamp();
  today := (notice_time AT TIME ZONE 'Europe/Stockholm')::date;
  start_day := coalesce(c.actual_start_date,c.actual_start_at);
  end_day := NULL;
  IF c.status='active' AND c.energy_direction='consumption' AND c.auto_renew_enabled IS FALSE
     AND c.ends_at IS NULL AND c.ended_at IS NULL AND c.termination_reason IS NULL
     AND c.termination_notice_date IS NULL AND c.termination_notice_received_at IS NULL
     AND c.withdrawal_requested_at IS NULL AND c.signed_at<=notice_time
     AND isfinite(start_day) AND start_day<=today AND c.binding_months BETWEEN 0 AND 1200
     AND (c.actual_start_at IS NULL OR c.actual_start_at=start_day)
     AND ((c.notice_days BETWEEN 1 AND 365 AND coalesce(c.notice_months,0)=0)
       OR (c.notice_days IS NULL AND c.notice_months BETWEEN 0 AND 1200)) THEN
    end_day := greatest((start_day+make_interval(months=>c.binding_months))::date,
      (today+make_interval(months=>coalesce(c.notice_months,0),days=>coalesce(c.notice_days,0)))::date);
  END IF;
  IF p_action='confirm' THEN
    IF p_expected_end IS DISTINCT FROM end_day THEN RAISE EXCEPTION 'termination_date_changed' USING ERRCODE='40001'; END IF;
    result := public.gridex_record_customer_contract_event_v1(
      p_company_id,c.id,p_customer_id,'termination_notice_received',notice_time,
      'Kunden bekräftade uppsägningen på Mina sidor.',
      jsonb_build_object('source','customer_portal','portal_identity_id',p_identity_id,'api_client_id',p_api_client_id),
      NULL,end_day::timestamp AT TIME ZONE 'Europe/Stockholm','portal-notice:' || c.id::text);
    IF result#>>'{terminationNotice,plannedContractEndOn}' IS DISTINCT FROM end_day::text THEN
      RAISE EXCEPTION 'termination_missing_receipt';
    END IF;
    RETURN jsonb_build_object('status','confirmed','end_date',end_day);
  END IF;
  IF end_day IS NOT NULL THEN RETURN jsonb_build_object('status','available','end_date',end_day); END IF;
  IF p_action='preview' THEN RETURN jsonb_build_object('status','needs_review'); END IF;
  result := public.gridex_create_customer_support_case_v1(p_company_id,p_customer_id,p_api_client_id,p_identity_id,
    heading,prefix || 'Jag vill säga upp elavtalet ovan. Bekräfta vilket datum avtalet upphör.','contract',
    'portal-review:'||encode(sha256(convert_to(c.id::text||':'||p_api_client_id::text||':'||p_key,'UTF8')),'hex'));
  UPDATE public.customer_cases SET metadata=metadata||jsonb_build_object('portal_termination_contract',c.id)
    WHERE id=(result#>>'{case,id}')::uuid AND company_id=p_company_id AND customer_id=p_customer_id
      AND title=heading AND starts_with(description,prefix) AND metadata->>'api_client_id'=p_api_client_id::text
      AND status NOT IN ('cancelled','closed','resolved')
    RETURNING metadata->>'support_public_reference' INTO ticket;
  IF ticket IS NULL THEN RAISE EXCEPTION 'termination_missing_case_reference'; END IF;
  RETURN jsonb_build_object('status','case','case_reference',ticket);
END;
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_termination_v1(uuid,uuid,uuid,uuid,text,boolean,text,text,text,date,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_portal_termination_v1(uuid,uuid,uuid,uuid,text,boolean,text,text,text,date,text) TO service_role;
COMMIT;
