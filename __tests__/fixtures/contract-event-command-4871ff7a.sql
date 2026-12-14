CREATE FUNCTION public.gridex_record_customer_contract_event_v1(p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_event_type text, p_happened_at timestamp with time zone DEFAULT now(), p_note text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb, p_actor_user_id uuid DEFAULT NULL::uuid, p_derived_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_idempotency_key text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_contract public.customer_contracts%rowtype;
  v_event public.customer_contract_events%rowtype;
  v_previous_status text;
  v_new_status text;
  v_domain_event_id uuid;
  v_notice_receipt jsonb;
  v_idempotency_key text := coalesce(
    nullif(btrim(p_idempotency_key), ''),
    encode(digest(
      concat_ws(
        ':',
        p_company_id,
        p_customer_contract_id,
        p_event_type,
        p_happened_at,
        coalesce(p_note, '')
      ),
      'sha256'
    ), 'hex')
  );
begin
  if auth.role() <> 'service_role' then
    raise exception using
      errcode = '42501',
      message = 'customer_contract_event_service_role_required';
  end if;
  if p_company_id is null
     or p_customer_contract_id is null
     or p_customer_id is null
     or p_event_type not in (
       'created', 'signature_requested', 'signature_failed',
       'signature_retry_requested', 'signed', 'activated', 'updated',
       'termination_notice_received', 'terminated', 'cancelled', 'note'
     ) then
    raise exception using
      errcode = '22023',
      message = 'customer_contract_event_payload_invalid';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_company_id::text || ':' || p_customer_contract_id::text, 0)
  );
  select *
  into v_contract
  from public.customer_contracts contract
  where contract.id = p_customer_contract_id
    and contract.company_id = p_company_id
    and contract.customer_id = p_customer_id
  for update;
  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'customer_contract_not_found_for_tenant';
  end if;

  select *
  into v_event
  from public.customer_contract_events event
  where event.company_id = p_company_id
    and event.customer_contract_id = p_customer_contract_id
    and event.metadata->>'idempotency_key' = v_idempotency_key
  order by event.created_at
  limit 1;
  if found then
    select jsonb_build_object('noticeReceivedOn', receipt.notice_received_on, 'plannedContractEndOn', receipt.planned_contract_end_on)
      into v_notice_receipt
    from gridex_contract_notice_receipts.receipts receipt
    where receipt.event_id=v_event.id and receipt.company_id=p_company_id
      and receipt.customer_id=p_customer_id and receipt.contract_id=p_customer_contract_id;
    return jsonb_build_object(
      'event', to_jsonb(v_event),
      'contract_status', v_contract.status,
      'existing', true
    ) || case when v_notice_receipt is null then '{}'::jsonb
      else jsonb_build_object('terminationNotice',v_notice_receipt) end;
  end if;

  v_previous_status := v_contract.status;
  v_new_status := v_contract.status;

  if p_event_type = 'signature_failed' then
    if v_contract.status <> 'pending_signature' then
      raise exception using
        errcode = '23514',
        message = 'signature_failure_requires_pending_signature';
    end if;
    v_new_status := 'signature_failed';
    update public.customer_contracts contract
    set status = v_new_status,
        lifecycle_stage = 'agreement_ready',
        metadata = coalesce(contract.metadata, '{}'::jsonb)
          || coalesce(p_metadata, '{}'::jsonb)
          || jsonb_build_object(
            'signature_status', 'failed',
            'signature_failed_at', p_happened_at,
            'recoverable_by_new_signature_attempt', true
          ),
        updated_by = p_actor_user_id,
        updated_at = now()
    where contract.id = p_customer_contract_id
      and contract.company_id = p_company_id;
  elsif p_event_type = 'signature_retry_requested' then
    if v_contract.status <> 'signature_failed' then
      raise exception using
        errcode = '23514',
        message = 'signature_retry_requires_signature_failed';
    end if;
    v_new_status := 'pending_signature';
    update public.customer_contracts contract
    set status = v_new_status,
        metadata = coalesce(contract.metadata, '{}'::jsonb)
          || coalesce(p_metadata, '{}'::jsonb)
          || jsonb_build_object(
            'signature_status', 'pending',
            'signature_retry_requested_at', p_happened_at,
            'recoverable_by_new_signature_attempt', false
          ),
        updated_by = p_actor_user_id,
        updated_at = now()
    where contract.id = p_customer_contract_id
      and contract.company_id = p_company_id;
  elsif p_event_type = 'signed' then
    -- Only the canonical signature finalizer may transition a contract to
    -- signed. This event merely records that already-committed evidence.
    if v_contract.status <> 'signed'
       or v_contract.signed_at is null
       or v_contract.locked_at is null
       or nullif(v_contract.signature_snapshot_sha256, '') is null
       or v_contract.contract_publication_version_id is null
       or v_contract.contract_product_version_id is null
       or v_contract.legal_bundle_version_id is null
       or v_contract.contract_price_snapshot_id is null then
      raise exception using
        errcode = '23514',
        message = 'signed_event_requires_canonical_signature_evidence';
    end if;
  elsif p_event_type = 'activated' then
    -- Supply activation is a larger atomic graph and must use its dedicated
    -- command, which also writes the supply period and switch confirmation.
    raise exception using
      errcode = '23514',
      message = 'use_gridex_activate_customer_supply_v1';
  elsif p_event_type in ('terminated', 'cancelled') then
    v_new_status := case
      when p_event_type = 'terminated' then 'terminated'
      else 'cancelled'
    end;
    update public.customer_contracts
    set status = v_new_status,
        ended_at = coalesce(
          nullif(p_metadata->>'ended_at', '')::timestamptz,
          nullif(p_metadata->>'ends_at', '')::timestamptz,
          p_happened_at,
          ended_at
        ),
        termination_notice_date = coalesce(
          nullif(p_metadata->>'termination_notice_date', '')::timestamptz,
          termination_notice_date
        ),
        termination_reason = coalesce(
          nullif(p_metadata->>'termination_reason', ''),
          termination_reason
        ),
        withdrawal_requested_at = coalesce(
          nullif(p_metadata->>'withdrawal_requested_at', '')::timestamptz,
          withdrawal_requested_at
        ),
        rejected_reason = coalesce(
          nullif(p_metadata->>'rejected_reason', ''),
          rejected_reason
        ),
        status_reason_code = coalesce(
          nullif(p_metadata->>'reason_code', ''),
          status_reason_code,
          p_event_type
        ),
        metadata = coalesce(metadata, '{}'::jsonb)
          || jsonb_build_object(
            'status_reason_code',
            nullif(p_metadata->>'reason_code', '')
          ),
        updated_by = p_actor_user_id,
        updated_at = now()
    where id = p_customer_contract_id
      and company_id = p_company_id;
  elsif p_event_type = 'termination_notice_received' then
    update public.customer_contracts
    set termination_notice_date = (p_happened_at at time zone 'Europe/Stockholm')::date,
        ended_at = case when v_contract.status in ('terminated', 'cancelled', 'expired')
          then ended_at else coalesce(p_derived_ends_at, ended_at) end,
        updated_by = p_actor_user_id,
        updated_at = now()
    where id = p_customer_contract_id
      and company_id = p_company_id;
  end if;

  insert into public.customer_contract_events(
    company_id,
    customer_contract_id,
    customer_id,
    event_type,
    happened_at,
    note,
    metadata,
    actor_user_id
  ) values (
    p_company_id,
    p_customer_contract_id,
    p_customer_id,
    p_event_type,
    p_happened_at,
    p_note,
    coalesce(p_metadata, '{}'::jsonb)
      || jsonb_build_object('idempotency_key', v_idempotency_key),
    p_actor_user_id
  )
  returning * into v_event;

  if p_event_type='termination_notice_received' and isfinite(p_happened_at) then
    insert into gridex_contract_notice_receipts.receipts(
      event_id,company_id,customer_id,contract_id,notice_received_on,planned_contract_end_on,stored_ended_at
    )
    values (
      v_event.id,p_company_id,p_customer_id,p_customer_contract_id,
      (p_happened_at at time zone 'Europe/Stockholm')::date,
      case when v_contract.status not in ('terminated', 'cancelled', 'expired')
        and v_contract.ends_at is null and isfinite(p_derived_ends_at)
        and (p_derived_ends_at at time zone 'Europe/Stockholm')::date >= (p_happened_at at time zone 'Europe/Stockholm')::date
        then (p_derived_ends_at at time zone 'Europe/Stockholm')::date end,
      p_derived_ends_at
    )
    returning jsonb_build_object('noticeReceivedOn',notice_received_on,'plannedContractEndOn',planned_contract_end_on)
      into v_notice_receipt;
  end if;

  insert into public.domain_events(
    company_id,
    event_type,
    aggregate_type,
    aggregate_id,
    actor_user_id,
    source,
    idempotency_key,
    payload
  ) values (
    p_company_id,
    'contract.event.recorded',
    'customer_contract',
    p_customer_contract_id,
    p_actor_user_id,
    'gridex_record_customer_contract_event_v1',
    'customer-contract-event:' || v_idempotency_key,
    jsonb_build_object(
      'customer_contract_event_id', v_event.id,
      'customer_id', p_customer_id,
      'event_type', p_event_type,
      'previous_status', v_previous_status,
      'new_status', v_new_status
    )
  )
  on conflict do nothing
  returning id into v_domain_event_id;

  if v_domain_event_id is not null then
    insert into public.event_outbox(
      company_id,
      domain_event_id,
      destination_type,
      destination_key,
      payload
    ) values (
      p_company_id,
      v_domain_event_id,
      'webhook',
      'contract.event.recorded',
      jsonb_build_object(
        'domain_event_id', v_domain_event_id,
        'customer_contract_id', p_customer_contract_id,
        'event_type', p_event_type
      )
    ) on conflict do nothing;
  end if;

  return jsonb_build_object(
    'event', to_jsonb(v_event),
    'contract_status', v_new_status,
    'existing', false
  ) || case when v_notice_receipt is null then '{}'::jsonb
    else jsonb_build_object('terminationNotice',v_notice_receipt) end;
end
$$;
