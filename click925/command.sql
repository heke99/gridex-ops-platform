CREATE FUNCTION public.gridex_require_signature_tenant_email_readiness_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  if not exists (
    select 1
    from public.gridex_tenant_email_dispatch_readiness_v readiness
    where readiness.company_id = new.company_id
      and readiness.event_key = 'contract.confirmation_sent'
      and readiness.enabled
      and readiness.template_active
      and readiness.can_send
      and readiness.domain_status = 'verified'
      and nullif(btrim(coalesce(readiness.sender_email,'')),'') is not null
  ) then
    raise exception using
      errcode = '55000',
      message = 'online_signature_tenant_legal_email_not_ready';
  end if;
  return new;
end
$$;
CREATE FUNCTION public.gridex_prepare_signature_before_record_retention_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_token_hash text, p_recipient_email text, p_expires_at timestamp with time zone, p_actor_user_id uuid, p_channel text DEFAULT 'internal'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'private', 'extensions', 'pg_temp'
    AS $_$
declare
  v_contract public.customer_contracts%rowtype;
  v_company public.companies%rowtype;
  v_binding jsonb;
  v_snapshot_id uuid;
  v_snapshot jsonb;
  v_base_components jsonb;
  v_price_components jsonb;
  v_pricing_model text;
  v_request public.customer_contract_signature_requests%rowtype;
  v_event jsonb;
begin
  perform public.gridex_assert_contract_permission(p_actor_user_id,'contracts.create');

  if p_company_id is null or p_customer_id is null or p_contract_id is null then
    raise exception using errcode='22023',message='signature_request_company_customer_contract_required';
  end if;
  if coalesce(p_token_hash,'') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='signature_request_token_hash_invalid';
  end if;
  if nullif(btrim(coalesce(p_recipient_email,'')),'') is null or position('@' in p_recipient_email)=0 then
    raise exception using errcode='22023',message='signature_request_recipient_email_required';
  end if;
  if p_channel not in ('internal','website','partner_api','customer_portal') then
    raise exception using errcode='22023',message='signature_request_channel_invalid';
  end if;
  if p_expires_at is null or p_expires_at <= clock_timestamp() or p_expires_at > clock_timestamp()+interval '14 days' then
    raise exception using errcode='22023',message='signature_request_expiry_invalid';
  end if;

  select * into v_company from public.companies where id=p_company_id for share;
  if not found or not coalesce(v_company.is_active,false) or coalesce(v_company.lifecycle_status,'')<>'active' or v_company.suspended_at is not null then
    raise exception using errcode='55000',message='signature_request_tenant_not_operational';
  end if;

  select * into v_contract
  from public.customer_contracts
  where id=p_contract_id and company_id=p_company_id and customer_id=p_customer_id
  for update;
  if not found then
    raise exception using errcode='P0002',message='signature_request_contract_not_found_for_tenant';
  end if;
  if v_contract.status in ('signed','active','terminated','cancelled','expired') or v_contract.signed_at is not null then
    raise exception using errcode='23514',message='signature_request_contract_already_finalized';
  end if;
  if v_contract.status not in ('draft','pending_signature','signature_failed') then
    raise exception using errcode='23514',message='signature_request_contract_state_invalid';
  end if;

  if v_contract.contract_publication_version_id is null
     or v_contract.contract_product_version_id is null
     or v_contract.price_plan_version_id is null
     or v_contract.legal_bundle_version_id is null then
    if v_contract.contract_offer_id is not null then
      perform public.gridex_ensure_internal_contract_publication(p_company_id,v_contract.contract_offer_id,p_actor_user_id);
      update public.customer_contracts
      set contract_offer_id=v_contract.contract_offer_id,updated_by=p_actor_user_id,updated_at=now()
      where id=v_contract.id and company_id=p_company_id
      returning * into v_contract;
    else
      v_binding:=public.gridex_prepare_manual_contract_binding(
        p_company_id,
        jsonb_strip_nulls(jsonb_build_object(
          'name',v_contract.contract_name,
          'customer_type',(select c.customer_type from public.customers c where c.id=v_contract.customer_id and c.company_id=p_company_id),
          'contract_type',v_contract.contract_type,
          'energy_direction',v_contract.energy_direction,
          'campaign_code',v_contract.campaign_code,
          'campaign_version',v_contract.campaign_version,
          'terms_version',v_contract.terms_version,
          'binding_months',v_contract.binding_months,
          'notice_months',v_contract.notice_months,
          'valid_from',coalesce(v_contract.starts_at::date,current_date),
          'valid_to',v_contract.ends_at::date
        )),
        coalesce(v_contract.price_snapshot,'{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
          'contract_type',v_contract.contract_type,
          'energy_direction',v_contract.energy_direction,
          'price_area',v_contract.price_area_used,
          'fixed_price_ore_per_kwh',v_contract.fixed_price_ore_per_kwh,
          'spot_markup_ore_per_kwh',v_contract.spot_markup_ore_per_kwh,
          'variable_fee_ore_per_kwh',v_contract.variable_fee_ore_per_kwh,
          'monthly_fee_sek',v_contract.monthly_fee_sek,
          'invoice_fee_sek',v_contract.invoice_fee_sek,
          'green_fee_mode',v_contract.green_fee_mode,
          'green_fee_value',v_contract.green_fee_value,
          'discount_value',v_contract.discount_value,
          'discount_unit',v_contract.discount_unit,
          'start_fee_sek',v_contract.start_fee_sek,
          'admin_fee_sek',v_contract.admin_fee_sek,
          'break_fee_sek',v_contract.break_fee_sek,
          'vat_rate',v_contract.vat_rate
        )),
        p_actor_user_id
      );
      update public.customer_contracts set
        contract_offer_id=nullif(v_binding->>'contract_offer_id','')::uuid,
        contract_product_id=nullif(v_binding->>'contract_product_id','')::uuid,
        contract_product_version_id=nullif(v_binding->>'contract_product_version_id','')::uuid,
        contract_publication_version_id=nullif(v_binding->>'contract_publication_version_id','')::uuid,
        price_plan_id=nullif(v_binding->>'price_plan_id','')::uuid,
        price_plan_version_id=nullif(v_binding->>'price_plan_version_id','')::uuid,
        price_book_id=nullif(v_binding->>'price_book_id','')::uuid,
        legal_bundle_version_id=nullif(v_binding->>'legal_bundle_version_id','')::uuid,
        offer_reference=v_binding->>'offer_reference',
        commercial_snapshot=coalesce(v_binding->'commercial_snapshot','{}'::jsonb),
        legal_snapshot=coalesce(v_binding->'legal_snapshot','{}'::jsonb),
        updated_by=p_actor_user_id,updated_at=now()
      where id=v_contract.id and company_id=p_company_id
      returning * into v_contract;
    end if;
  end if;

  if v_contract.contract_publication_version_id is null
     or v_contract.contract_product_version_id is null
     or v_contract.price_plan_version_id is null
     or v_contract.legal_bundle_version_id is null then
    raise exception using errcode='23514',message='signature_request_exact_contract_chain_missing';
  end if;

  if v_contract.contract_price_snapshot_id is null then
    select coalesce(cpv.pricing_model,'spot') into v_pricing_model
    from public.contract_product_versions cpv where cpv.id=v_contract.contract_product_version_id;
    v_base_components:=coalesce(
      v_contract.price_snapshot->'base_price_components_snapshot',
      v_contract.commercial_snapshot->'base_price_components_snapshot',
      v_contract.commercial_snapshot->'base_components',
      '[]'::jsonb
    );
    v_price_components:=coalesce(
      v_contract.price_snapshot->'price_components_snapshot',
      v_contract.commercial_snapshot->'price_components_snapshot',
      v_contract.commercial_snapshot->'price_components',
      '[]'::jsonb
    );
    if jsonb_typeof(v_base_components)<>'array' then v_base_components:='[]'::jsonb; end if;
    if jsonb_typeof(v_price_components)<>'array' then v_price_components:='[]'::jsonb; end if;
    v_snapshot:=jsonb_strip_nulls(coalesce(v_contract.price_snapshot,'{}'::jsonb) || jsonb_build_object(
      'snapshot_schema','gridex_contract_pricing_v7_signed_receipt',
      'source','signature_prepare',
      'company_id',v_contract.company_id,
      'contract_id',v_contract.id,
      'contract_number',v_contract.contract_number,
      'customer_number',v_contract.customer_number,
      'contract_type',v_contract.contract_type,
      'energy_direction',v_contract.energy_direction,
      'price_area',v_contract.price_area_used,
      'fixed_price_ore_per_kwh',v_contract.fixed_price_ore_per_kwh,
      'spot_markup_ore_per_kwh',v_contract.spot_markup_ore_per_kwh,
      'variable_fee_ore_per_kwh',v_contract.variable_fee_ore_per_kwh,
      'monthly_fee_sek',v_contract.monthly_fee_sek,
      'invoice_fee_sek',v_contract.invoice_fee_sek,
      'green_fee_mode',v_contract.green_fee_mode,
      'green_fee_value',v_contract.green_fee_value,
      'discount_value',v_contract.discount_value,
      'discount_unit',v_contract.discount_unit,
      'start_fee_sek',v_contract.start_fee_sek,
      'admin_fee_sek',v_contract.admin_fee_sek,
      'break_fee_sek',v_contract.break_fee_sek,
      'vat_rate',v_contract.vat_rate,
      'binding_months',v_contract.binding_months,
      'notice_months',v_contract.notice_months,
      'starts_at',v_contract.starts_at,
      'ends_at',v_contract.ends_at,
      'offer_reference',v_contract.offer_reference,
      'contract_publication_version_id',v_contract.contract_publication_version_id,
      'contract_product_version_id',v_contract.contract_product_version_id,
      'price_plan_version_id',v_contract.price_plan_version_id,
      'legal_bundle_version_id',v_contract.legal_bundle_version_id,
      'base_price_components_snapshot',v_base_components,
      'price_components_snapshot',v_price_components
    ));
    v_snapshot:=private.gridex_normalize_fixed_area_snapshot_v1(v_snapshot);
    insert into public.contract_price_snapshots(
      company_id,contract_id,customer_id,price_plan_version_id,pricing_model,
      base_price_components_snapshot,price_components_snapshot,snapshot_json,
      valid_from,valid_to,source,contract_number,customer_number,snapshot_hash,
      snapshot_quality,snapshot_schema_version
    ) values(
      p_company_id,v_contract.id,v_contract.customer_id,v_contract.price_plan_version_id,
      coalesce(v_pricing_model,'spot'),v_snapshot->'base_price_components_snapshot',
      coalesce(v_snapshot->'price_components_snapshot','[]'::jsonb),v_snapshot,
      coalesce(v_contract.starts_at::date,current_date),v_contract.ends_at::date,
      'signature_prepare',v_contract.contract_number,v_contract.customer_number,
      encode(extensions.digest(convert_to(v_snapshot::text,'UTF8'),'sha256'),'hex'),
      'canonical','gridex_contract_pricing_v7_signed_receipt'
    ) returning id into v_snapshot_id;
    update public.customer_contracts
    set contract_price_snapshot_id=v_snapshot_id,price_snapshot=v_snapshot,updated_by=p_actor_user_id,updated_at=now()
    where id=v_contract.id and company_id=p_company_id
    returning * into v_contract;
  end if;

  if not exists(
    select 1
    from public.contract_publication_versions cpv
    join public.contract_publications cp on cp.id=cpv.contract_publication_id
    join public.tenant_contract_assignments ta on ta.id=cp.assignment_id and ta.company_id=p_company_id
    join public.contract_product_versions ctv on ctv.id=cpv.contract_product_version_id
    join public.price_plan_versions ppv on ppv.id=cpv.price_plan_version_id
    join public.legal_bundle_versions lbv on lbv.id=cpv.legal_bundle_version_id
    join public.contract_price_snapshots cps on cps.id=v_contract.contract_price_snapshot_id and cps.contract_id=v_contract.id and cps.company_id=p_company_id
    where cpv.id=v_contract.contract_publication_version_id
      and cpv.contract_product_version_id=v_contract.contract_product_version_id
      and cpv.price_plan_version_id=v_contract.price_plan_version_id
      and cpv.legal_bundle_version_id=v_contract.legal_bundle_version_id
      and cpv.status='published' and cpv.locked_at is not null
      and ctv.status='approved' and ctv.locked_at is not null
      and ppv.status in ('published','approved','active') and ppv.locked_at is not null
      and lbv.status='published' and lbv.locked_at is not null and cardinality(lbv.unresolved_variables)=0
      and nullif(cps.snapshot_hash,'') is not null
  ) then
    raise exception using errcode='23514',message='signature_request_exact_locked_chain_invalid';
  end if;
  if not exists(select 1 from public.legal_bundle_version_documents d where d.legal_bundle_version_id=v_contract.legal_bundle_version_id) then
    raise exception using errcode='23514',message='signature_request_legal_document_set_missing';
  end if;

  if v_contract.status in ('draft','signature_failed') then
    update public.customer_contracts
    set status='pending_signature',lifecycle_stage='agreement_ready',updated_by=p_actor_user_id,updated_at=now()
    where id=v_contract.id and company_id=p_company_id
    returning * into v_contract;
  end if;

  -- Wait for current pending request writers before checking wall-clock expiry.
  -- The contract lock serializes preparation; mark-sent locks these rows directly.
  perform id
  from public.customer_contract_signature_requests
  where company_id=p_company_id and customer_contract_id=p_contract_id
    and used_at is null and revoked_at is null
  order by id for update;

  -- Revalidate freshness after the company/contract/publication/snapshot locks.
  -- A failed recheck rolls back all preparation; no prior link is revoked.
  if p_expires_at is null or p_expires_at <= clock_timestamp() or p_expires_at > clock_timestamp()+interval '14 days' then
    raise exception using errcode='22023',message='signature_request_expiry_invalid';
  end if;

  update public.customer_contract_signature_requests
  set revoked_at=now()
  where company_id=p_company_id and customer_contract_id=p_contract_id
    and used_at is null and revoked_at is null;

  insert into public.customer_contract_signature_requests(
    company_id,customer_id,customer_contract_id,token_hash,recipient_email,
    channel,expires_at,created_by,metadata
  ) values(
    p_company_id,p_customer_id,p_contract_id,p_token_hash,lower(btrim(p_recipient_email)),
    p_channel,p_expires_at,p_actor_user_id,
    jsonb_build_object(
      'customer_full_name',(select coalesce(nullif(btrim(c.full_name),''),nullif(btrim(c.company_name),''),
        nullif(btrim(concat_ws(' ',c.first_name,c.last_name)),''))
        from public.customers c where c.id=p_customer_id and c.company_id=p_company_id),
      'contract_number',v_contract.contract_number,
      'offer_reference',v_contract.offer_reference,
      'contract_publication_version_id',v_contract.contract_publication_version_id,
      'price_plan_version_id',v_contract.price_plan_version_id,
      'legal_bundle_version_id',v_contract.legal_bundle_version_id,
      'contract_price_snapshot_id',v_contract.contract_price_snapshot_id
    )
  ) returning * into v_request;

  v_event:=public.gridex_record_customer_contract_event_v1(
    p_company_id,v_contract.id,v_contract.customer_id,'signature_requested',now(),
    'Online-signering begärd',
    jsonb_build_object('signature_request_id',v_request.id,'channel',p_channel,'expires_at',p_expires_at),
    p_actor_user_id,null,
    encode(extensions.digest(convert_to((v_request.id::text||':signature_requested'),'UTF8'),'sha256'),'hex')
  );

  -- INSERT foreign keys and request/event triggers can wait after the earlier check.
  -- Reject expiry after those waits; the exception rolls back all preparation.
  if p_expires_at is null or p_expires_at <= clock_timestamp() or p_expires_at > clock_timestamp()+interval '14 days' then
    raise exception using errcode='22023',message='signature_request_expiry_invalid';
  end if;

  return jsonb_build_object(
    'ok',true,
    'request_id',v_request.id,
    'company_id',p_company_id,
    'customer_id',v_contract.customer_id,
    'contract_id',v_contract.id,
    'contract_number',v_contract.contract_number,
    'contract_name',v_contract.contract_name,
    'status',v_contract.status,
    'recipient_email',v_request.recipient_email,
    'expires_at',v_request.expires_at,
    'channel',v_request.channel,
    'offer_reference',v_contract.offer_reference,
    'contract_publication_version_id',v_contract.contract_publication_version_id,
    'price_plan_version_id',v_contract.price_plan_version_id,
    'legal_bundle_version_id',v_contract.legal_bundle_version_id,
    'contract_price_snapshot_id',v_contract.contract_price_snapshot_id
  );
end
$_$;
CREATE FUNCTION public.gridex_prepare_customer_contract_signature_request_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_token_hash text, p_recipient_email text, p_expires_at timestamp with time zone, p_actor_user_id uuid, p_channel text DEFAULT 'internal'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$BEGIN
 -- Match the effective core's company-before-contract lock order.
 -- Do not reject missing/invalid inputs here: the retained helper and exact core
 -- keep their existing scope, customer, permission and expiry error precedence.
 PERFORM id FROM public.companies WHERE id=p_company_id FOR SHARE;
 PERFORM id FROM public.customer_contracts
 WHERE id=p_contract_id AND company_id=p_company_id FOR UPDATE;
 -- UPDATE is already held before helper SHARE; overlapping preparations serialize.
 PERFORM public.ediel_require_contract_records_available_v1(p_company_id,p_contract_id);
 -- Exact CEE core checks fresh expiry after these waits and again after every
 -- publication/snapshot/pending-request lock; actor and all inputs pass unchanged.
 RETURN public.gridex_prepare_signature_before_record_retention_v1(
  p_company_id,p_customer_id,p_contract_id,p_token_hash,p_recipient_email,
  p_expires_at,p_actor_user_id,p_channel
 );
END$$;
CREATE FUNCTION public.gridex_mark_customer_contract_signature_request_sent_v1(p_request_id uuid, p_company_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  update public.customer_contract_signature_requests
  set sent_at=coalesce(sent_at,now())
  where id=p_request_id and company_id=p_company_id and revoked_at is null and used_at is null;
$$;
CREATE FUNCTION public.gridex_queue_customer_contract_signature_command_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_recipient_email text, p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
 c public.customer_contracts%rowtype;
 l public.communication_logs%rowtype;
 o public.tenant_email_outbox%rowtype;
 r public.customer_contract_signature_requests%rowtype;
 scope jsonb;
 result jsonb;
 key text;
 recipient text:=lower(btrim(p_recipient_email));
 before_ids uuid[];
 signed_url text;
 link_token text;
 now_at timestamptz;
 log_id uuid:=gen_random_uuid();
 outbox_id uuid:=gen_random_uuid();
 replayed boolean:=false;
 delivery_status text;
 rule_enabled boolean;
 receipt_sender_mode text;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='signature_command_service_required';
 END IF;
 IF p_company_id IS NULL OR p_customer_id IS NULL OR p_contract_id IS NULL OR p_actor_user_id IS NULL
   OR recipient IS NULL OR recipient !~ '^[^[:space:]@]+@[^[:space:]@]+$'
   OR (p_channel IN ('internal','website','partner_api','customer_portal')) IS NOT TRUE
   OR (p_expires_in_hours BETWEEN 1 AND 336) IS NOT TRUE
   OR (p_command_id IS NULL AND p_expected_request_id IS NOT NULL) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='signature_command_invalid';
 END IF;
 -- Match the canonical company-before-contract order, then check the same authorization.
 PERFORM public.gridex_assert_contract_permission(p_actor_user_id,'contracts.create');
 PERFORM id FROM public.companies WHERE id=p_company_id FOR SHARE;
 SELECT * INTO c FROM public.customer_contracts
  WHERE id=p_contract_id AND company_id=p_company_id AND customer_id=p_customer_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='signature_request_contract_not_found_for_tenant'; END IF;
 PERFORM public.ediel_require_contract_records_available_v1(p_company_id,p_contract_id);
 scope:=jsonb_build_object('contractId',p_contract_id,'customerId',p_customer_id,'actorId',p_actor_user_id,
  'channel',p_channel,'expiresInHours',p_expires_in_hours,'priorRequestId',p_expected_request_id);
 key:='contract_signature_command:'||coalesce(p_command_id::text,'initial:'||p_contract_id::text);
 SELECT * INTO r FROM public.customer_contract_signature_requests WHERE company_id=p_company_id
  AND metadata ? 'signature_command_key' AND metadata->>'signature_command_key'=key;
 IF FOUND THEN
  IF r.customer_id IS DISTINCT FROM p_customer_id OR r.customer_contract_id IS DISTINCT FROM p_contract_id
   OR r.recipient_email IS DISTINCT FROM recipient OR r.channel IS DISTINCT FROM p_channel
   OR r.metadata->'signature_command_scope' IS DISTINCT FROM scope THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='signature_command_scope_conflict';
  END IF;
  log_id:=(r.metadata->>'signature_command_log_id')::uuid;
  outbox_id:=(r.metadata->>'signature_command_outbox_id')::uuid;
  receipt_sender_mode:=r.metadata->>'signature_command_sender_mode';
  result:=r.metadata->'signature_command_result';
  IF log_id IS NULL OR outbox_id IS NULL OR result->>'request_id' IS DISTINCT FROM r.id::text THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='signature_command_receipt_changed';
  END IF;
  SELECT * INTO o FROM public.tenant_email_outbox WHERE id=outbox_id AND company_id=p_company_id
   AND customer_id=p_customer_id AND email_type='contract.signature_requested' AND to_email=recipient
   AND (communication_log_id=log_id OR communication_log_id IS NULL);
  -- Retention may mask or remove delivery bytes and the ordinary communications log.
  delivery_status:=coalesce(o.status,'unknown');
  replayed:=true; ELSE
  SELECT array_agg(id ORDER BY id) INTO before_ids FROM public.customer_contract_signature_requests
    WHERE company_id=p_company_id AND customer_contract_id=p_contract_id AND customer_id=p_customer_id
      AND revoked_at IS NULL AND used_at IS NULL AND (p_command_id IS NOT NULL OR expires_at>clock_timestamp());
  IF coalesce(cardinality(before_ids),0)>1 OR before_ids[1] IS DISTINCT FROM p_expected_request_id THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='signature_command_stale';
  END IF;
  IF p_mail IS NULL THEN RETURN NULL; END IF;
  signed_url:=p_mail->>'signing_url';
  link_token:=substring(signed_url from '/sign/contract/([a-f0-9]{64})$');
  IF jsonb_typeof(p_mail) IS DISTINCT FROM 'object' OR link_token IS NULL OR signed_url !~ '^https?://[^[:space:]]+$'
    OR nullif(btrim(p_mail->>'from'),'') IS NULL OR nullif(btrim(p_mail->>'sender_email'),'') IS NULL
    OR nullif(btrim(p_mail->>'subject'),'') IS NULL OR nullif(btrim(p_mail->>'html'),'') IS NULL
    OR position(signed_url in p_mail->>'html')=0 OR length(p_mail->>'html')>1048576
    OR (p_mail->>'contract_name') IS DISTINCT FROM c.contract_name
    OR (p_mail->>'contract_number') IS DISTINCT FROM c.contract_number THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='signature_command_mail_invalid';
  END IF;
  IF p_mail->>'template_id'='system-default:contract.signature_requested:sv' THEN
   PERFORM id FROM public.company_email_templates WHERE company_id=p_company_id
    AND template_key='contract.signature_requested' AND language='sv' AND is_active FOR SHARE;
   IF FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='signature_command_template_changed'; END IF;
  ELSE
   PERFORM id FROM public.company_email_templates WHERE id=(p_mail->>'template_id')::uuid
    AND company_id=p_company_id AND template_key='contract.signature_requested' AND language='sv' AND is_active
    AND updated_at IS NOT DISTINCT FROM (p_mail->>'template_updated_at')::timestamptz FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='signature_command_template_changed'; END IF;
  END IF;
  SELECT enabled INTO rule_enabled FROM public.email_event_rules WHERE company_id=p_company_id
    AND event_key='contract.signature_requested' AND template_key='contract.signature_requested'
    ORDER BY updated_at DESC LIMIT 1 FOR SHARE;
  IF FOUND AND rule_enabled IS NOT TRUE THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='signature_command_rule_disabled'; END IF;
  now_at:=clock_timestamp();
  result:=public.gridex_prepare_customer_contract_signature_request_v1(p_company_id,p_customer_id,p_contract_id,
   encode(sha256(convert_to(link_token,'UTF8')),'hex'),recipient,now_at+make_interval(secs=>p_expires_in_hours*3600),p_actor_user_id,p_channel);
  IF result->'ok' IS DISTINCT FROM 'true'::jsonb OR result->>'contract_name' IS DISTINCT FROM c.contract_name
    OR result->>'contract_number' IS DISTINCT FROM c.contract_number OR result->>'recipient_email' IS DISTINCT FROM recipient THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='signature_command_prepared_binding_changed';
  END IF;
  SELECT * INTO STRICT r FROM public.customer_contract_signature_requests WHERE id=(result->>'request_id')::uuid
   AND company_id=p_company_id AND customer_id=p_customer_id AND customer_contract_id=p_contract_id AND channel=p_channel;
  INSERT INTO public.communication_logs(id,company_id,customer_id,event_key,template_key,recipient_email,sender_email,
    reply_to_email,subject,status,provider,created_by,customer_number,contract_id,metadata,sender_mode,from_name,domain_verified_at,template_version,idempotency_key)
  VALUES(log_id,p_company_id,p_customer_id,'contract.signature_requested','contract.signature_requested',recipient,
   p_mail->>'sender_email',p_mail->>'reply_to',p_mail->>'subject','queued','resend',p_actor_user_id,p_mail->>'customer_number',p_contract_id,
   jsonb_build_object('contract_id',p_contract_id,'signature_request_id',r.id,'signature_channel',p_channel,
    'signature_expires_at',r.expires_at,'contract_publication_version_id',result->'contract_publication_version_id',
    'price_plan_version_id',result->'price_plan_version_id','legal_bundle_version_id',result->'legal_bundle_version_id',
    'contract_price_snapshot_id',result->'contract_price_snapshot_id','customer_number',p_mail->>'customer_number',
    'idempotency_key',key,
    'template_snapshot',p_mail->'template_snapshot','sender_snapshot',p_mail->'sender_snapshot',
    'rendered_snapshot',jsonb_build_object('subject',p_mail->>'subject')),
   p_mail->>'sender_mode',p_mail->>'from_name',(p_mail->>'domain_verified_at')::timestamptz,p_mail->>'template_version',key)
  RETURNING * INTO l;
  INSERT INTO public.tenant_email_outbox(id,company_id,customer_id,communication_log_id,email_type,to_email,from_email,
    reply_to_email,subject,html_body,text_body,status,attempts,max_attempts,next_attempt_at,branding_snapshot,provider_idempotency_key)
  VALUES(outbox_id,p_company_id,p_customer_id,log_id,'contract.signature_requested',recipient,btrim(p_mail->>'from'),
   p_mail->>'reply_to',btrim(p_mail->>'subject'),btrim(p_mail->>'html'),p_mail->>'text','queued',0,5,now_at,
   coalesce(p_mail->'branding_snapshot','{}'::jsonb),'tenant-email:'||p_company_id::text||':'||outbox_id::text)
  RETURNING * INTO o;
  delivery_status:=o.status;
  receipt_sender_mode:=l.sender_mode;
  UPDATE public.customer_contract_signature_requests SET metadata=metadata||jsonb_build_object(
   'signature_command_key',key,'signature_command_scope',scope,'signature_command_log_id',log_id,
   'signature_command_outbox_id',outbox_id,'signature_command_sender_mode',receipt_sender_mode,'signature_command_result',result)
  WHERE id=r.id AND company_id=p_company_id AND customer_id=p_customer_id AND customer_contract_id=p_contract_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='signature_command_receipt_changed'; END IF;
  PERFORM public.gridex_mark_customer_contract_signature_request_sent_v1(r.id,p_company_id);
  IF r.expires_at<=clock_timestamp() THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='signature_request_expiry_invalid';
  END IF;
 END IF;
 RETURN jsonb_build_object('request',result,'communication_log_id',log_id,'sender_mode',receipt_sender_mode,
  'delivery_status',CASE WHEN r.revoked_at IS NOT NULL OR r.used_at IS NOT NULL OR r.expires_at<=clock_timestamp() THEN 'cancelled' ELSE delivery_status END,
  'replayed',replayed);
END;
$_$;
CREATE TRIGGER customer_contract_signature_requests_email_readiness_tg BEFORE INSERT ON public.customer_contract_signature_requests FOR EACH ROW EXECUTE FUNCTION public.gridex_require_signature_tenant_email_readiness_v1();
