-- 6B short term (fullmakt/signering, samlad åtgärdsplan 2026-12-19 row 11v):
-- the signing page shows the masked personal number with "Stämmer inte".
-- This is the database side of that button.
--
-- gridex_dispute_contract_signature_identity_v1(token_hash, reason_code,
-- comment, ip_hash, user_agent), service_role only, called by the public
-- signing page with the link token:
--  * resolves the request, contract and customer only from the token and
--    requires the same company and customer on all three (the chain checks of
--    the finalize function); nothing from another company can be reached;
--  * refuses a used, revoked (unless it is this dispute's replay), expired or
--    no longer pending link;
--  * stops the signing: revokes every open signing link of the same contract
--    in the same company and records the dispute on the request;
--  * records a reasoned staff follow-up in the same company:
--    customer_operation_tasks 'contract_signing_identity_disputed' (high
--    priority, open) for the contract's customer, with the reason, the
--    customer's comment and the link evidence (IP HMAC, user agent);
--  * writes an audit row. A repeated click returns the same task (replayed).
-- The contract itself stays pending_signature; staff correct the identity and
-- send a new link.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION public.gridex_dispute_contract_signature_identity_v1(
  p_token_hash text, p_reason_code text, p_comment text DEFAULT NULL,
  p_ip_hash text DEFAULT NULL, p_user_agent text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
declare
  v_locator public.customer_contract_signature_requests%rowtype;
  v_request public.customer_contract_signature_requests%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_customer public.customers%rowtype;
  v_comment text := nullif(btrim(p_comment), '');
  v_reason_label text;
  v_task_id uuid;
  v_now timestamptz := clock_timestamp();
  v_revoked uuid[];
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501',message='signature_service_role_required';
  end if;
  if coalesce(p_token_hash,'') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='signature_token_invalid';
  end if;
  v_reason_label := case p_reason_code
    when 'personal_number_wrong' then 'Personnumret stämmer inte'
    when 'not_the_customer' then 'Det är inte kunden som har fått länken'
    when 'other' then 'Annat'
  end;
  if v_reason_label is null then
    raise exception using errcode='22023',message='signature_identity_dispute_reason_invalid';
  end if;
  if length(v_comment) > 1000 then
    raise exception using errcode='22023',message='signature_identity_dispute_comment_too_long';
  end if;
  if p_reason_code = 'other' and v_comment is null then
    raise exception using errcode='22023',message='signature_identity_dispute_comment_required';
  end if;

  select * into v_locator from public.customer_contract_signature_requests where token_hash=p_token_hash;
  if not found then raise exception using errcode='P0002',message='signature_link_not_found'; end if;
  perform id from public.companies where id=v_locator.company_id for share;
  select * into v_contract from public.customer_contracts
    where id=v_locator.customer_contract_id and company_id=v_locator.company_id for update;
  select * into v_request from public.customer_contract_signature_requests where token_hash=p_token_hash for update;
  if not found then raise exception using errcode='P0002',message='signature_link_not_found'; end if;
  if v_request.id is distinct from v_locator.id or v_request.company_id is distinct from v_locator.company_id
    or v_request.customer_id is distinct from v_locator.customer_id
    or v_request.customer_contract_id is distinct from v_locator.customer_contract_id then
    raise exception using errcode='40001',message='signature_request_scope_changed';
  end if;
  if v_contract.id is distinct from v_request.customer_contract_id or v_contract.company_id is distinct from v_request.company_id
    or v_contract.customer_id is distinct from v_request.customer_id then
    raise exception using errcode='23514',message='signature_exact_locked_chain_invalid';
  end if;
  select * into v_customer from public.customers
    where id=v_contract.customer_id and company_id=v_contract.company_id for share;
  if not found then raise exception using errcode='23514',message='signature_customer_scope_invalid'; end if;

  if v_request.used_at is not null then
    raise exception using errcode='55000',message='signature_link_already_used';
  end if;
  if v_request.revoked_at is not null then
    -- A repeated click on the same link returns the recorded dispute.
    if v_request.metadata #>> '{identity_dispute,task_id}' is not null then
      return jsonb_build_object('replayed',true,'company_id',v_request.company_id,
        'contract_id',v_request.customer_contract_id,'signature_request_id',v_request.id,
        'task_id',(v_request.metadata #>> '{identity_dispute,task_id}')::uuid);
    end if;
    raise exception using errcode='55000',message='signature_link_revoked';
  end if;
  if v_request.expires_at<=v_now then raise exception using errcode='55000',message='signature_link_expired'; end if;
  if v_contract.status<>'pending_signature' or v_contract.signed_at is not null then
    raise exception using errcode='23514',message='contract_not_pending_signature';
  end if;

  insert into public.customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,description,metadata)
  values (v_contract.company_id,v_contract.customer_id,'contract_signing_identity_disputed','open','high',
    'Kunden har stoppat signeringen: identiteten stämmer inte',
    'Kunden tryckte på "Stämmer inte" vid det maskerade personnumret på signeringssidan för avtal '
      || coalesce(v_contract.contract_number,v_contract.id::text) || '. Orsak: ' || v_reason_label
      || case when v_comment is null then '' else '. Kundens kommentar: ' || v_comment end
      || '. Kontrollera kundens identitet innan en ny signeringslänk skickas.',
    jsonb_build_object('source','online_contract_signing','contractId',v_contract.id,'signatureRequestId',v_request.id,
      'reasonCode',p_reason_code,'comment',v_comment,'ipHash',p_ip_hash,'userAgent',left(p_user_agent,1000),
      'disputedAt',v_now))
  returning id into v_task_id;

  -- Stop the signing: every open link of this contract in this company.
  with revoked as (
    update public.customer_contract_signature_requests set revoked_at=v_now,
      metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('identity_dispute',jsonb_build_object(
        'task_id',v_task_id,'reason_code',p_reason_code,'disputed_at',v_now,
        'disputed_request_id',v_request.id))
    where company_id=v_contract.company_id and customer_contract_id=v_contract.id
      and used_at is null and revoked_at is null
    returning id)
  select coalesce(array_agg(id order by id),'{}') into v_revoked from revoked;

  insert into public.audit_logs(company_id,actor_user_id,actor_type,system_actor,entity_type,entity_id,action,
    old_values,new_values,metadata,request_id,correlation_id,resource_type,resource_id,previous_status,new_status)
  values (v_contract.company_id,null,'system','online_contract_signing','customer_contract',v_contract.id::text,
    'contract_signing_identity_disputed',null,null,
    jsonb_build_object('signature_request_id',v_request.id,'task_id',v_task_id,'reason_code',p_reason_code,
      'revoked_request_ids',to_jsonb(v_revoked),'ip_hash',p_ip_hash),
    v_request.id::text,v_request.id::text,'customer_contract_signature_request',v_request.id::text,
    'pending_signature','pending_signature');

  return jsonb_build_object('replayed',false,'company_id',v_contract.company_id,'contract_id',v_contract.id,
    'signature_request_id',v_request.id,'task_id',v_task_id);
end
$_$;
REVOKE ALL ON FUNCTION public.gridex_dispute_contract_signature_identity_v1(text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_dispute_contract_signature_identity_v1(text,text,text,text,text) TO service_role;

COMMIT;
