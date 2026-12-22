-- Plan 20261219 avtalsmallar, step B: the writer of the three company settings the contract
-- templates print (20261219741000): companies.contract_withdrawal_info_url (bolag.angerratt_webb),
-- companies.contract_district_court (bolag.tingsratt) and companies.contract_payment_method
-- (avtal.betalningssatt).
--
-- * Callable by service_role only. The actor must be an active owner of the company, with the
--   same rule as the contract templates (gridex_contract_document_template_require_owner_v1,
--   20261219730000; owner decision 1, 2026-12-20). The company must be active or onboarding.
-- * Updates only these three columns of the one company row. A null or blank value clears the
--   setting. Every other value is checked with the conditions of the column constraints and
--   refused with a named error before the update.
-- * A change writes one audit_logs row with the old and new values of the three settings; an
--   unchanged save writes nothing.
-- * Does not change the company settings editor RPC (gridex_update_company_and_rebuild_legal_profile,
--   pinned by the audit19 cleanup) or tenant_legal_profiles.
-- Forward only; adds one function and changes no existing table, function or trigger.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.gridex_update_company_contract_document_settings_v1(
  p_company_id uuid, p_actor_user_id uuid, p_withdrawal_info_url text, p_district_court text, p_payment_method text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  -- A null, empty or blank value clears the setting.
  v_url text := case when p_withdrawal_info_url is null or p_withdrawal_info_url !~ '[^[:space:]]' then null else p_withdrawal_info_url end;
  v_court text := case when p_district_court is null or p_district_court !~ '[^[:space:]]' then null else p_district_court end;
  v_payment text := case when p_payment_method is null or p_payment_method !~ '[^[:space:]]' then null else p_payment_method end;
  v_old jsonb;
  v_new jsonb;
  v_changed text[];
begin
  perform public.gridex_contract_document_template_require_owner_v1(p_company_id, p_actor_user_id);

  -- The same conditions as companies_contract_*_check (20261219741000).
  if v_url is not null and not (
    char_length(v_url) between 12 and 500
    and v_url ~ '^https://[^[:space:][:cntrl:]/?#]+\.[^[:space:][:cntrl:]/?#.]+([/?#][^[:space:][:cntrl:]]*)?$') then
    raise exception using errcode = '22023', message = 'company_contract_document_settings_withdrawal_url_invalid';
  end if;
  if v_court is not null and not (
    char_length(v_court) between 12 and 120
    and v_court = btrim(v_court)
    and v_court !~ '[[:cntrl:]]'
    and v_court ~ '^[^[:space:]].* tingsrätt$') then
    raise exception using errcode = '22023', message = 'company_contract_document_settings_district_court_invalid';
  end if;
  if v_payment is not null and not (
    char_length(v_payment) between 2 and 120
    and v_payment = btrim(v_payment)
    and v_payment !~ '[[:cntrl:]]') then
    raise exception using errcode = '22023', message = 'company_contract_document_settings_payment_method_invalid';
  end if;

  select jsonb_build_object('contract_withdrawal_info_url', c.contract_withdrawal_info_url,
      'contract_district_court', c.contract_district_court, 'contract_payment_method', c.contract_payment_method)
    into v_old
    from public.companies c where c.id = p_company_id for update;
  if v_old is null then
    raise exception using errcode = 'P0002', message = 'company_contract_document_settings_company_not_found';
  end if;
  v_new := jsonb_build_object('contract_withdrawal_info_url', v_url, 'contract_district_court', v_court,
    'contract_payment_method', v_payment);
  select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
    from jsonb_each(v_new) n where n.value is distinct from v_old -> n.key;

  if cardinality(v_changed) > 0 then
    update public.companies
      set contract_withdrawal_info_url = v_url, contract_district_court = v_court, contract_payment_method = v_payment
      where id = p_company_id;
    insert into public.audit_logs(company_id, actor_user_id, actor_type, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id)
    values (p_company_id, p_actor_user_id, 'user', 'company', p_company_id::text, 'company.contract_document_settings_updated',
      v_old, v_new, jsonb_build_object('source', 'contract_document_settings', 'changed_fields', to_jsonb(v_changed)),
      gen_random_uuid()::text, 'company-contract-document-settings:' || p_company_id::text, 'company', p_company_id::text);
  end if;

  return v_new || jsonb_build_object('company_id', p_company_id, 'unchanged', cardinality(v_changed) = 0,
    'changed_fields', to_jsonb(v_changed));
end $$;
revoke all on function public.gridex_update_company_contract_document_settings_v1(uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.gridex_update_company_contract_document_settings_v1(uuid, uuid, text, text, text)
  to service_role;

commit;
