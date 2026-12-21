-- Follow-up to 20261219500000 (samlad åtgärdsplan 8.1, 6B "Stämmer inte"):
-- an open link on a contract whose signing had already failed (for example a
-- failed website signing) made "Stämmer inte" fail with
-- contract_not_pending_signature, and the customer saw a generic error.
--
-- Forward-only replacement of gridex_dispute_contract_signature_identity_v1
-- (20261219500000, pinned by the sha256 of its body below; the migration
-- refuses to run on any other body, including its own result). Same
-- signature, SECURITY DEFINER, search_path pg_catalog and grants (service_role
-- only). Unchanged: the token alone resolves company, contract and customer
-- and all three must agree; used/revoked/expired links are refused; a
-- repeated click on a stopped link returns the recorded task (replayed);
-- pending_signature -> signature_failed through
-- gridex_record_customer_contract_event_v1, idempotent per disputed request.
-- New: a contract already in signature_failed (same company and customer, as
-- checked above) is accepted. Every open link of the contract in the company
-- is revoked and the high-priority staff task
-- contract_signing_identity_disputed and the audit row are recorded, with no
-- status change and no new contract event (the failure is already recorded).
-- The result says contract_status signature_failed, so the signing page shows
-- "Signeringen misslyckades". Draft, signed, active, terminated, cancelled and
-- expired contracts are still refused before any write.
BEGIN;
SET LOCAL lock_timeout = '3s';

DO $pin$
DECLARE
  v_oid regprocedure := to_regprocedure('public.gridex_dispute_contract_signature_identity_v1(text,text,text,text,text)');
  v_event_oid regprocedure := to_regprocedure(
    'public.gridex_record_customer_contract_event_v1(uuid,uuid,uuid,text,timestamptz,text,jsonb,uuid,timestamptz,text)');
BEGIN
  IF v_oid IS NULL OR (
    SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_catalog.pg_proc p WHERE p.oid = v_oid AND p.prosecdef
  ) IS DISTINCT FROM '5d593e98d4855542415b7724fb0df605e154e17ddcd9fe91faf6908e5478a7a1' THEN
    RAISE EXCEPTION 'contract_identity_dispute_already_failed_exact_predecessor_required' USING ERRCODE = '55000';
  END IF;
  IF v_event_oid IS NULL OR NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid = v_event_oid AND p.prosecdef) THEN
    RAISE EXCEPTION 'contract_identity_dispute_event_command_required' USING ERRCODE = '55000';
  END IF;
END
$pin$;

CREATE OR REPLACE FUNCTION public.gridex_dispute_contract_signature_identity_v1(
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
  v_event jsonb;
  v_previous_status text;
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
    -- A repeated click on a stopped link returns the recorded dispute and
    -- changes nothing (the contract already failed in the first click).
    if v_request.metadata #>> '{identity_dispute,task_id}' is not null then
      return jsonb_build_object('replayed',true,'company_id',v_request.company_id,
        'contract_id',v_request.customer_contract_id,'signature_request_id',v_request.id,
        'task_id',(v_request.metadata #>> '{identity_dispute,task_id}')::uuid,
        'contract_status',v_contract.status);
    end if;
    raise exception using errcode='55000',message='signature_link_revoked';
  end if;
  if v_request.expires_at<=v_now then raise exception using errcode='55000',message='signature_link_expired'; end if;
  -- Draft, signed, active, terminated, cancelled or expired: refused before
  -- any write. A contract whose signing already failed (for example on the
  -- website) keeps signature_failed: its open links are stopped and staff get
  -- the same task, without a status change.
  if v_contract.status not in ('pending_signature','signature_failed') or v_contract.signed_at is not null then
    raise exception using errcode='23514',message='contract_not_pending_signature';
  end if;
  v_previous_status := v_contract.status;

  insert into public.customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,description,metadata)
  values (v_contract.company_id,v_contract.customer_id,'contract_signing_identity_disputed','open','high',
    'Signeringen misslyckades: kunden uppger att identiteten inte stämmer',
    'Kunden tryckte på "Stämmer inte" vid det maskerade personnumret på signeringssidan för avtal '
      || coalesce(v_contract.contract_number,v_contract.id::text) || '. Orsak: ' || v_reason_label
      || case when v_comment is null then '' else '. Kundens kommentar: ' || v_comment end
      || case when v_previous_status='signature_failed'
        then '. Signeringen hade redan misslyckats: avtalet har fortfarande status Signering misslyckades och alla öppna signeringslänkar är nu spärrade.'
        else '. Signeringen har misslyckats: avtalet har status Signering misslyckades och alla öppna signeringslänkar är spärrade.' end
      || ' Kontrollera kundens identitet och rätta uppgifterna, och skicka sedan en ny signeringslänk.',
    jsonb_build_object('source','online_contract_signing','contractId',v_contract.id,'signatureRequestId',v_request.id,
      'reasonCode',p_reason_code,'comment',v_comment,'ipHash',p_ip_hash,'userAgent',left(p_user_agent,1000),
      'disputedAt',v_now,'contractStatus','signature_failed','previousContractStatus',v_previous_status,
      'nextStep','verify_identity_then_send_new_signing_link'))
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

  -- pending_signature -> signature_failed through the contract event command
  -- (state-machine trigger, event history, domain event and outbox apply).
  -- An already failed contract keeps its status and its recorded failure.
  if v_previous_status='pending_signature' then
    v_event := public.gridex_record_customer_contract_event_v1(
      v_contract.company_id, v_contract.id, v_contract.customer_id, 'signature_failed', v_now,
      'Signeringen misslyckades: kunden uppgav att identiteten inte stämmer. Kontrollera identiteten och skicka en ny signeringslänk.',
      jsonb_build_object('signature_failure_code','identity_disputed','signature_failure_stage','online_contract_signing',
        'signature_request_id',v_request.id,'identity_dispute_task_id',v_task_id,'identity_dispute_reason_code',p_reason_code),
      null, null, 'contract-signing-identity-disputed:' || v_request.id::text);
    if v_event->>'contract_status' is distinct from 'signature_failed' then
      raise exception using errcode='23514',message='contract_signature_failed_transition_failed';
    end if;
  end if;

  insert into public.audit_logs(company_id,actor_user_id,actor_type,system_actor,entity_type,entity_id,action,
    old_values,new_values,metadata,request_id,correlation_id,resource_type,resource_id,previous_status,new_status)
  values (v_contract.company_id,null,'system','online_contract_signing','customer_contract',v_contract.id::text,
    'contract_signing_identity_disputed',
    jsonb_build_object('status',v_previous_status),jsonb_build_object('status','signature_failed'),
    jsonb_build_object('signature_request_id',v_request.id,'task_id',v_task_id,'reason_code',p_reason_code,
      'revoked_request_ids',to_jsonb(v_revoked),'ip_hash',p_ip_hash,
      'contract_event_id',v_event #>> '{event,id}','contract_already_signature_failed',v_previous_status='signature_failed'),
    v_request.id::text,v_request.id::text,'customer_contract_signature_request',v_request.id::text,
    v_previous_status,'signature_failed');

  return jsonb_build_object('replayed',false,'company_id',v_contract.company_id,'contract_id',v_contract.id,
    'signature_request_id',v_request.id,'task_id',v_task_id,'contract_status','signature_failed',
    'previous_contract_status',v_previous_status);
end
$_$;
REVOKE ALL ON FUNCTION public.gridex_dispute_contract_signature_identity_v1(text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_dispute_contract_signature_identity_v1(text,text,text,text,text) TO service_role;
COMMENT ON FUNCTION public.gridex_dispute_contract_signature_identity_v1(text,text,text,text,text) IS
  '"Stämmer inte" on the contract signing page: revokes the open links, records a staff task and moves a pending contract to signature_failed through gridex_record_customer_contract_event_v1; a contract already in signature_failed keeps its status (20261219531000).';

DO $result$
BEGIN
  IF (
    SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_catalog.pg_proc p
    WHERE p.oid = to_regprocedure('public.gridex_dispute_contract_signature_identity_v1(text,text,text,text,text)')
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog']
  ) IS DISTINCT FROM '7448196fb68c889ea23315482b904690a71dabb684b3dcc1c723e838a55c74c5' THEN
    RAISE EXCEPTION 'contract_identity_dispute_already_failed_result_mismatch' USING ERRCODE = '55000';
  END IF;
END
$result$;
COMMIT;
