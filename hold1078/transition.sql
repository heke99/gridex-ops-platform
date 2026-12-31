DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-7dlhjrq4/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;
-- Keep an existing hold when only the other signed-contract notice needs recovery.
-- Existing queue entries, dispatch privileges and company permissions are unchanged.
begin;
do $guard$
begin
 if not exists (
    select from pg_catalog.pg_proc p where p.oid='public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)'::regprocedure
    and not p.prosecdef and p.prorettype='jsonb'::regtype
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='2703777ec773b24ced783ba6a0eedac6994bbe14fc982bf1cea7376c358373d6'
 ) then raise exception 'contract_mail_queue_source_changed'; end if;
end $guard$;
CREATE OR REPLACE FUNCTION public.gridex_queue_company_email_v1(p_company_id uuid, p_log jsonb, p_outbox jsonb, p_expected_status text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  item public.communication_logs;
  mail public.tenant_email_outbox;
  previous public.communication_logs;
  saved public.communication_logs;
BEGIN
  item := jsonb_populate_record(NULL::public.communication_logs,p_log);
  mail := jsonb_populate_record(NULL::public.tenant_email_outbox,p_outbox);
  IF p_company_id IS NULL OR item.company_id IS DISTINCT FROM p_company_id
     OR (p_outbox IS NOT NULL AND (mail.company_id IS DISTINCT FROM p_company_id
         OR mail.communication_log_id IS DISTINCT FROM item.id OR mail.customer_id IS DISTINCT FROM item.customer_id))
     OR NOT EXISTS (SELECT FROM public.companies c WHERE c.id=p_company_id)
     OR (item.customer_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id=p_company_id AND c.id=item.customer_id))
     OR (item.contract_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_contracts c WHERE c.company_id=p_company_id AND c.id=item.contract_id))
     OR (item.site_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_sites s WHERE s.company_id=p_company_id AND s.id=item.site_id))
     OR (item.metering_point_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.metering_points m WHERE m.company_id=p_company_id AND m.id=item.metering_point_id))
  THEN RAISE EXCEPTION 'company_email_scope' USING ERRCODE='42501'; END IF;

  IF item.id IS NULL OR nullif(btrim(item.idempotency_key),'') IS NULL OR nullif(btrim(item.recipient_email),'') IS NULL
     OR item.status IS NULL OR item.status NOT IN ('queued','failed','cancelled')
     OR (item.status='queued') IS DISTINCT FROM (p_outbox IS NOT NULL)
     OR (p_outbox IS NOT NULL AND (mail.status IS DISTINCT FROM 'queued' OR mail.id IS NULL
         OR mail.to_email IS DISTINCT FROM lower(btrim(item.recipient_email))
         OR mail.subject IS DISTINCT FROM btrim(item.subject)
         OR mail.email_type IS DISTINCT FROM coalesce(item.event_key,item.template_key)))
  THEN RAISE EXCEPTION 'company_email_intent' USING ERRCODE='22023'; END IF;

  -- Varje lokalt omtag får egen version, även när statusen återgår till failed.
  item.metadata := coalesce(item.metadata,'{}'::jsonb) ||
    jsonb_build_object('company_email_revision',coalesce(mail.id,gen_random_uuid()));
  IF p_expected_status IS NULL THEN
    INSERT INTO public.communication_logs(id,company_id,customer_id,site_id,metering_point_id,event_key,template_key,
      recipient_email,sender_email,reply_to_email,subject,sender_mode,from_name,domain_verified_at,template_version,
      status,provider,created_by,error_message,customer_number,external_customer_id,contract_id,metadata,idempotency_key,failed_at)
    VALUES(item.id,p_company_id,item.customer_id,item.site_id,item.metering_point_id,item.event_key,item.template_key,
      item.recipient_email,item.sender_email,item.reply_to_email,item.subject,item.sender_mode,item.from_name,item.domain_verified_at,item.template_version,
      item.status,'resend',item.created_by,item.error_message,item.customer_number,item.external_customer_id,item.contract_id,item.metadata,item.idempotency_key,item.failed_at)
    ON CONFLICT (company_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
    RETURNING * INTO saved;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSE
    SELECT * INTO previous FROM public.communication_logs l
      WHERE l.company_id=p_company_id AND l.id=item.id AND l.idempotency_key=item.idempotency_key FOR UPDATE;
    IF NOT FOUND OR previous.customer_id IS DISTINCT FROM item.customer_id
       OR previous.event_key IS DISTINCT FROM item.event_key OR previous.template_key IS DISTINCT FROM item.template_key
    THEN RAISE EXCEPTION 'company_email_scope' USING ERRCODE='42501'; END IF;
    IF previous.status IS DISTINCT FROM p_expected_status OR previous.status NOT IN ('queued','failed','cancelled','blocked','skipped')
       OR previous.metadata->>'company_email_revision' IS DISTINCT FROM p_log->>'expected_revision'
       OR previous.failed_at IS DISTINCT FROM (p_log->>'expected_failed_at')::timestamptz
       OR previous.provider_message_id IS NOT NULL OR previous.sent_at IS NOT NULL
       OR previous.delivered_at IS NOT NULL OR previous.bounced_at IS NOT NULL OR previous.complained_at IS NOT NULL
    THEN RETURN NULL; END IF;
    -- Ett manuellt omtag kan samtidigt vara på väg att reservera en äldre rad.
    PERFORM 1 FROM public.tenant_email_outbox o WHERE o.company_id=p_company_id AND o.communication_log_id=item.id
      ORDER BY o.id FOR UPDATE;
    IF EXISTS (SELECT FROM public.tenant_email_outbox o WHERE o.company_id=p_company_id AND o.communication_log_id=item.id
       AND (o.status IN ('queued','processing','delivery_uncertain','sent') OR o.provider_message_id IS NOT NULL OR o.sent_at IS NOT NULL
            -- Do not supersede a held confirmation or withdrawal notice on a partial retry.
            -- The log and all its previous deliveries are locked above. A hold is
            -- not a success or permission to send. A missing or malformed revision is ambiguous.
            OR (o.status='blocked_tenant_state'
                AND coalesce(previous.event_key,previous.template_key) IN ('contract.confirmation_sent','contract.cooling_off_sent')
                AND ((previous.metadata->>'company_email_revision' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') IS NOT TRUE
                     OR previous.metadata->>'company_email_revision'=o.id::text))))
    THEN RETURN NULL; END IF;

    UPDATE public.communication_logs l SET
      site_id=item.site_id,metering_point_id=item.metering_point_id,recipient_email=item.recipient_email,
      sender_email=item.sender_email,reply_to_email=item.reply_to_email,subject=item.subject,sender_mode=item.sender_mode,
      from_name=item.from_name,domain_verified_at=item.domain_verified_at,template_version=item.template_version,
      status=item.status,provider='resend',created_by=item.created_by,error_message=item.error_message,
      customer_number=item.customer_number,external_customer_id=item.external_customer_id,contract_id=item.contract_id,
      metadata=item.metadata,failed_at=item.failed_at
    WHERE l.company_id=p_company_id AND l.id=item.id AND l.idempotency_key=item.idempotency_key AND l.status=p_expected_status
    RETURNING * INTO saved;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  IF p_outbox IS NOT NULL THEN
    INSERT INTO public.tenant_email_outbox(id,company_id,customer_id,communication_log_id,email_type,to_email,from_email,
      reply_to_email,subject,html_body,text_body,max_attempts,next_attempt_at,branding_snapshot,attachments,provider_idempotency_key)
    VALUES(mail.id,p_company_id,item.customer_id,saved.id,mail.email_type,mail.to_email,mail.from_email,
      mail.reply_to_email,mail.subject,mail.html_body,mail.text_body,coalesce(mail.max_attempts,5),coalesce(mail.next_attempt_at,now()),
      coalesce(mail.branding_snapshot,'{}'::jsonb),coalesce(mail.attachments,'[]'::jsonb),'tenant-email:'||p_company_id||':'||mail.id);
  END IF;
  RETURN to_jsonb(saved);
END
$$;
commit;
select p.oid, p.proowner, p.prosecdef, p.proconfig, coalesce(p.proacl::text,''), encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') from pg_proc p where p.oid='public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)'::regprocedure;
