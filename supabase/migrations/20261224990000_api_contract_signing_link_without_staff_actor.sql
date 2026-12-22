-- A signing link for a contract that arrived through the website or the partner API.
--
-- The customer orders on a website or through a partner. When nothing shows that the customer saw
-- the agreement summary and pressed the binding button, the contract must not become binding: the
-- customer signs it on the ordinary signing link instead (with the company's published contract
-- template when there is one). No staff member sends that link, and naming one would be false.
--
-- gridex_queue_customer_contract_signature_command_api_v1 wraps the v3 command (20261224770000)
-- and is the only way to send without a staff member. It requires:
--   * the service role,
--   * the channel website or partner_api,
--   * an active API client of the same company,
--   * an unsigned contract of the same company and customer, created through that kind of channel.
-- The v1 command and its prepare step accept a missing actor only while the wrapper runs for that
-- exact company and contract (transaction-local setting). With an actor, the permission check is
-- the same as before. created_by stays null and the request's metadata names the API client.
--
-- The two function bodies are changed at their exact permission checks, as 20261224461000 did;
-- owner, grants, settings and comments are kept. The migration stops if a check is not found.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $patch$
declare
  v_target text;
  v_oid oid;
  v_definition text;
  v_next text;
  v_assert constant text := 'gridex_assert_contract_permission\(\s*p_actor_user_id\s*,\s*(p_company_id\s*,\s*)?''contracts\.create''\s*\)\s*;';
  -- True only while the wrapper below sends the link of exactly this contract; never true for a null id.
  v_authority constant text := 'current_setting(''gridex.signature_api_contract'',true) is distinct from p_company_id::text||'':''||p_contract_id::text';
  v_required constant text := '\mOR p_actor_user_id IS NULL\M';
begin
  foreach v_target in array array[
    'public.gridex_queue_customer_contract_signature_command_v1(uuid,uuid,uuid,uuid,text,text,double precision,uuid,uuid,jsonb)',
    'public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)'
  ] loop
    v_oid := to_regprocedure(v_target);
    if v_oid is null then
      raise exception using errcode = '55000', message = 'signature_api_authority_target_missing', detail = v_target;
    end if;
    v_definition := pg_get_functiondef(v_oid);
    if (select count(*) from regexp_matches(v_definition, '\mperform\s+public\.' || v_assert, 'gi')) <> 1 then
      raise exception using errcode = '55000', message = 'signature_api_authority_check_not_found', detail = v_target;
    end if;
    -- A null actor is refused by the unchanged check unless the wrapper holds this contract.
    v_next := regexp_replace(v_definition, '\mperform\s+(public\.' || v_assert || ')',
      'if p_actor_user_id is not null or ' || v_authority || ' or p_company_id is null or p_contract_id is null then'
        || E'\n  perform \\1\n end if;', 'i');
    if v_target like '%command_v1(%' then
      if (select count(*) from regexp_matches(v_definition, v_required, 'gi')) <> 1 then
        raise exception using errcode = '55000', message = 'signature_api_authority_check_not_found', detail = v_target;
      end if;
      v_next := regexp_replace(v_next, v_required,
        'OR (p_actor_user_id IS NULL AND ' || v_authority || ')', 'i');
    end if;
    execute v_next;
  end loop;
end $patch$;

create function public.gridex_queue_customer_contract_signature_command_api_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_api_client_id uuid, p_recipient_email text,
  p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb,
  p_poa_validity jsonb, p_contract_document jsonb, p_expected_contract_updated_at timestamptz)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_contract public.customer_contracts%rowtype;
  v_result jsonb;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'signature_command_service_required';
  end if;
  if (p_channel in ('website', 'partner_api')) is not true then
    raise exception using errcode = '22023', message = 'signature_command_invalid';
  end if;
  if not exists (select 1 from public.integration_api_clients c
      where c.id = p_api_client_id and c.company_id = p_company_id and c.status = 'active') then
    raise exception using errcode = '42501', message = 'signature_command_api_client_not_active';
  end if;
  select * into v_contract from public.customer_contracts
    where id = p_contract_id and company_id = p_company_id and customer_id = p_customer_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'signature_request_contract_not_found_for_tenant';
  end if;
  if v_contract.agreement_channel is distinct from (case p_channel when 'website' then 'external_website' else 'api' end) then
    raise exception using errcode = '42501', message = 'signature_command_api_contract_channel_mismatch';
  end if;

  perform set_config('gridex.signature_api_contract', p_company_id::text || ':' || p_contract_id::text, true);
  v_result := public.gridex_queue_customer_contract_signature_command_v3(p_company_id, p_customer_id, p_contract_id,
    null, p_recipient_email, p_channel, p_expires_in_hours, p_command_id, p_expected_request_id, p_mail, p_poa_validity,
    p_contract_document, p_expected_contract_updated_at);
  perform set_config('gridex.signature_api_contract', '', true);

  if v_result is not null and v_result->'replayed' is distinct from 'true'::jsonb then
    update public.customer_contract_signature_requests
      set metadata = metadata || jsonb_build_object('api_client_id', p_api_client_id)
      where id = (v_result#>>'{request,request_id}')::uuid and company_id = p_company_id and customer_contract_id = p_contract_id;
  end if;
  return v_result;
end $$;
comment on function public.gridex_queue_customer_contract_signature_command_api_v1(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz) is
  'Sends the signing link of a contract from the website or the partner API without a staff member; bound to an active API client of the company (20261224990000).';
revoke all on function public.gridex_queue_customer_contract_signature_command_api_v1(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.gridex_queue_customer_contract_signature_command_api_v1(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)
  to service_role;

commit;
