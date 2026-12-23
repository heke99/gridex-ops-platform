-- N37, follow-up to 20261231930000 (lag 2005:59 2 kap. 2, 2 a, 3 a, 4 §§).
-- 1. A staff signing link sold by a call to a consumer is refused unless the invitation mail carries
--    the whole offer as PDF attachments: a link alone is not a readable, durable confirmation.
--    gridex_queue_customer_contract_signature_command_v4 = v3 plus the attachments, stored on the
--    queued mail in the same transaction.
-- 2. A staff signing link to a customer with a withdrawal right, sold anywhere but in the company's
--    premises, is refused unless the contract's own terms, shown before the signature, have the
--    complete withdrawal information and form. The same content rule as
--    gridex_withdrawal_information_proof_v1 (20261231873000). A link sent through the website or
--    partner API (20261231990000) is always a distance sale and has the same requirement.
-- 3. An offer to a consumer after a call can not have been confirmed by sms alone.
-- Forward only. Replaces nothing; links already sent and signed contracts are not changed.
begin;
set local lock_timeout = '5s';

alter table public.customer_contract_sales_channels
  add constraint sales_channel_offer_form_not_durable check (
    sales_channel <> 'telephone_company_initiative' or customer_kind <> 'consumer'
    or offer_sent_method is distinct from 'sms') not valid;

create function public.gridex_contract_withdrawal_information_complete_v1(p_company_id uuid, p_contract_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, pg_temp as $$
  select count(distinct d.module_key) = 2
    from public.customer_contracts c
    join public.legal_bundle_versions b on b.id = c.legal_bundle_version_id and b.company_id = c.company_id
    join public.legal_bundle_version_documents d on d.legal_bundle_version_id = b.id
     and d.module_key in ('withdrawal_right', 'withdrawal_form')
    join public.legal_template_versions v on v.id = d.legal_template_version_id
    join public.withdrawal_information_approved_versions a
      on a.content_sha256 = encode(sha256(convert_to(v.title || E'\n' || v.body, 'UTF8')), 'hex') and a.module_key = d.module_key
   where c.company_id = p_company_id and c.id = p_contract_id
     and not d.tenant_customized and d.tenant_legal_override_id is null
     and cardinality(d.unresolved_variables) = 0
     -- A missing company detail leaves a hole in the contact line: not complete.
     and d.rendered_body !~ '\{\{|, ,|: ,|,\s*(\.|\n)'
$$;
comment on function public.gridex_contract_withdrawal_information_complete_v1(uuid, uuid) is
  'True when the contract''s own terms have the approved withdrawal information and form with the company''s details; the content rule of gridex_withdrawal_information_proof_v1, before the signature (20261231931000).';
revoke all on function public.gridex_contract_withdrawal_information_complete_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_contract_withdrawal_information_complete_v1(uuid, uuid) to service_role;

create function public.gridex_signature_request_offer_guard_v1()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_reg public.customer_contract_sales_channels%rowtype;
  v_kind text;
begin
  if new.channel <> 'internal' then
    -- Only a mailed signing link: the API command names its contract while it runs (20261231990000).
    if coalesce(current_setting('gridex.signature_api_contract', true), '') = '' then return new; end if;
    select public.gridex_sales_channel_customer_kind_v1(c.customer_type, c.org_number) into v_kind
      from public.customers c where c.id = new.customer_id and c.company_id = new.company_id;
    if v_kind is distinct from 'business'
       and public.gridex_contract_withdrawal_information_complete_v1(new.company_id, new.customer_contract_id) is not true then
      raise exception using errcode = '23514', message = 'sales_channel_withdrawal_information_incomplete';
    end if;
    return new;
  end if;
  select * into v_reg from public.customer_contract_sales_channels s
    where s.company_id = new.company_id and s.customer_contract_id = new.customer_contract_id order by s.seq desc limit 1;
  -- A missing registration is refused by gridex_signature_request_sales_channel_guard_v1.
  if not found or v_reg.customer_kind = 'business' or v_reg.sales_channel = 'company_premises' then return new; end if;
  if public.gridex_contract_withdrawal_information_complete_v1(new.company_id, new.customer_contract_id) is not true then
    raise exception using errcode = '23514', message = 'sales_channel_withdrawal_information_incomplete';
  end if;
  if v_reg.customer_kind = 'consumer' and v_reg.sales_channel = 'telephone_company_initiative'
     and current_setting('gridex.signature_offer_contract', true) is distinct from new.customer_contract_id::text then
    raise exception using errcode = '23514', message = 'sales_channel_offer_document_required';
  end if;
  return new;
end $$;
revoke all on function public.gridex_signature_request_offer_guard_v1() from public, anon, authenticated;
create trigger customer_contract_signature_requests_sales_offer_tg
  before insert on public.customer_contract_signature_requests
  for each row when (new.channel in ('internal', 'website', 'partner_api'))
  execute function public.gridex_signature_request_offer_guard_v1();

create function public.gridex_queue_customer_contract_signature_command_v4(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_recipient_email text,
  p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb,
  p_poa_validity jsonb, p_contract_document jsonb, p_expected_contract_updated_at timestamptz, p_offer_attachments jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_result jsonb;
  v_rows integer;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'signature_command_service_required';
  end if;
  if jsonb_typeof(p_offer_attachments) is distinct from 'array'
     or jsonb_array_length(case when jsonb_typeof(p_offer_attachments) = 'array' then p_offer_attachments else '[]' end) not between 1 and 5
     or length(p_offer_attachments::text) > 14 * 1024 * 1024
     or exists (select 1 from jsonb_array_elements(p_offer_attachments) a
       where jsonb_typeof(a) is distinct from 'object' or coalesce(a->>'filename', '') !~ '^[^/\\[:cntrl:]]{1,200}\.pdf$'
         or a->>'contentType' is distinct from 'application/pdf' or left(coalesce(a->>'content', ''), 6) <> 'JVBERi') then
    raise exception using errcode = '22023', message = 'sales_channel_offer_document_invalid';
  end if;
  perform set_config('gridex.signature_offer_contract', p_contract_id::text, true);
  v_result := public.gridex_queue_customer_contract_signature_command_v3(p_company_id, p_customer_id, p_contract_id,
    p_actor_user_id, p_recipient_email, p_channel, p_expires_in_hours, p_command_id, p_expected_request_id, p_mail,
    p_poa_validity, p_contract_document, p_expected_contract_updated_at);
  perform set_config('gridex.signature_offer_contract', '', true);
  -- Nothing was sent, or an earlier command is replayed with the attachments it was sent with.
  if v_result is null or v_result->'replayed' is not distinct from 'true'::jsonb then return v_result; end if;
  update public.tenant_email_outbox set attachments = p_offer_attachments
    where company_id = p_company_id and customer_id = p_customer_id and email_type = 'contract.signature_requested'
      and communication_log_id = (v_result->>'communication_log_id')::uuid;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception using errcode = '23514', message = 'sales_channel_offer_document_required';
  end if;
  return v_result;
end $$;
comment on function public.gridex_queue_customer_contract_signature_command_v4(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz, jsonb) is
  'gridex_queue_customer_contract_signature_command_v3 plus the whole offer as PDF attachments on the invitation mail (lag 2005:59 2 kap. 3 a §) (20261231931000).';
revoke all on function public.gridex_queue_customer_contract_signature_command_v4(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.gridex_queue_customer_contract_signature_command_v4(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz, jsonb)
  to service_role;

commit;
