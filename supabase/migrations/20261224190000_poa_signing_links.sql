-- Separate fullmakt signing link for a customer whose contract is already
-- signed but who has no valid fullmakt (owner decisions D4 and D7, 2026-12-19).
--
-- Staff start a link from the customer card. The customer, or for a business
-- customer that is not a sole trader the authorised representative, opens a
-- single-use token link, reads the frozen fullmakt terms and accepts. The
-- acceptance creates one signed fullmakt bound to the company, customer, site,
-- metering point and contract, valid 12 months from acceptance.
--
-- * power_of_attorney_signing_links holds only the SHA-256 of the token. The
--   table has RLS enabled, no policies and no grants to anon/authenticated:
--   only service_role (through the functions below) reads or writes it.
-- * One pending link per contract. A new link supersedes the pending one.
-- * A used, expired, revoked or superseded link is refused, and the refusal
--   is audited. Acceptance is idempotent: a repeated submit returns the same
--   fullmakt. A link can never act for another company: every staff call
--   names the company, and the token resolves only to its own company's row.
-- * The terms shown are frozen at creation (terms_sha256). Acceptance requires
--   the same hash and refuses when the holder, executor, customer or facility
--   in the registry no longer match what was shown.
-- * There is no BankID: the method is recorded as 'email_link', with the
--   signer, the signer's role, IP and user agent in the evidence.
-- * Audit events: created, superseded, sent/send_failed, opened, accepted,
--   refused, revoked, archived (audit_logs, entity power_of_attorney_signing_link).
-- Forward only; changes no existing function, table or trigger.
begin;
set local lock_timeout = '3s';

create table public.power_of_attorney_signing_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  customer_id uuid not null,
  customer_contract_id uuid not null,
  customer_site_id uuid not null,
  metering_point_id uuid,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'superseded', 'revoked')),
  signer_kind text not null check (signer_kind in ('customer', 'authorized_representative')),
  recipient_email text not null check (recipient_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(recipient_email) <= 254),
  representative jsonb,
  terms_snapshot jsonb not null,
  terms_sha256 text not null check (terms_sha256 ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  accepted_at timestamptz,
  power_of_attorney_id uuid,
  acceptance_evidence jsonb,
  superseded_at timestamptz,
  superseded_by_link_id uuid references public.power_of_attorney_signing_links(id),
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_reason text,
  delivery jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint poa_signing_links_customer_company_fk foreign key (customer_id, company_id)
    references public.customers(id, company_id),
  constraint poa_signing_links_representative_kind check (
    (signer_kind = 'customer' and representative is null)
    or (signer_kind = 'authorized_representative' and jsonb_typeof(representative) = 'object')),
  constraint poa_signing_links_accepted_shape check (
    (status = 'accepted') = (accepted_at is not null and power_of_attorney_id is not null)),
  constraint poa_signing_links_superseded_shape check ((status = 'superseded') = (superseded_at is not null)),
  constraint poa_signing_links_revoked_shape check ((status = 'revoked') = (revoked_at is not null))
);
create unique index poa_signing_links_one_pending_per_contract
  on public.power_of_attorney_signing_links (company_id, customer_contract_id) where status = 'pending';
create index poa_signing_links_company_customer_idx
  on public.power_of_attorney_signing_links (company_id, customer_id, created_at desc);
create unique index poa_signing_links_poa_uidx
  on public.power_of_attorney_signing_links (power_of_attorney_id, company_id) where power_of_attorney_id is not null;

alter table public.power_of_attorney_signing_links enable row level security;
alter table public.power_of_attorney_signing_links force row level security;
revoke all on table public.power_of_attorney_signing_links from public, anon, authenticated;
grant select, insert, update on table public.power_of_attorney_signing_links to service_role;

comment on table public.power_of_attorney_signing_links is
  'Single-use fullmakt signing links (token stored as SHA-256 only). Service role only (20261219190000).';

-- Audit row for one link transition. Internal; never granted.
create function public.gridex_poa_signing_link_audit_v1(
  p_link public.power_of_attorney_signing_links, p_action text, p_actor uuid,
  p_previous_status text, p_new_status text, p_metadata jsonb default '{}'::jsonb)
returns void language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
begin
  insert into public.audit_logs(company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_link.company_id, p_actor, case when p_actor is null then 'system' else 'user' end,
    case when p_actor is null then 'poa_signing_link' end,
    'power_of_attorney_signing_link', p_link.id::text, p_action,
    case when p_previous_status is null then null else jsonb_build_object('status', p_previous_status) end,
    case when p_new_status is null then null else jsonb_build_object('status', p_new_status) end,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'customer_id', p_link.customer_id, 'customer_contract_id', p_link.customer_contract_id,
      'customer_site_id', p_link.customer_site_id, 'signer_kind', p_link.signer_kind,
      'power_of_attorney_id', p_link.power_of_attorney_id, 'source', 'poa_signing_link'),
    gen_random_uuid()::text, 'poa-signing-link:' || p_link.id::text,
    'power_of_attorney_signing_link', p_link.id::text, p_previous_status, p_new_status);
end $$;
revoke all on function public.gridex_poa_signing_link_audit_v1(public.power_of_attorney_signing_links, text, uuid, text, text, jsonb)
  from public, anon, authenticated;

-- A signed or accepted fullmakt for this exact site that is in force now.
create function public.gridex_poa_signing_link_valid_poa_exists_v1(p_company_id uuid, p_customer_id uuid, p_site_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
  select exists (
    select 1 from public.powers_of_attorney p
    where p.company_id = p_company_id and p.customer_id = p_customer_id
      and coalesce(p.customer_site_id, p.site_id) = p_site_id
      and lower(coalesce(p.status, '')) in ('signed', 'active', 'accepted', 'completed')
      and p.revoked_at is null
      and coalesce(p.accepted_at, p.signed_at) is not null
      and (p.expires_at is null or p.expires_at > clock_timestamp())
      and coalesce(p.valid_to, p.valid_until, 'infinity'::date) >= (clock_timestamp() at time zone 'Europe/Stockholm')::date)
$$;
revoke all on function public.gridex_poa_signing_link_valid_poa_exists_v1(uuid, uuid, uuid) from public, anon, authenticated;

-- The parties the database freezes at acceptance (20261219130000), computed
-- for this link's scope, without the capture-time keys.
create function public.gridex_poa_signing_link_parties_v1(
  p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_metering_point_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_row public.powers_of_attorney%rowtype;
begin
  v_row.company_id := p_company_id;
  v_row.customer_id := p_customer_id;
  v_row.customer_site_id := p_site_id;
  v_row.site_id := p_site_id;
  v_row.metering_point_id := p_metering_point_id;
  return public.gridex_poa_acceptance_parties_v1(v_row) - array['captured_at', 'captured_by', 'accepted_at', 'validity', 'schema'];
end $$;
revoke all on function public.gridex_poa_signing_link_parties_v1(uuid, uuid, uuid, uuid) from public, anon, authenticated;

create function public.gridex_create_poa_signing_link_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_token_hash text,
  p_recipient_email text default null, p_representative jsonb default null, p_expires_in_hours integer default 168)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_company public.companies%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_customer public.customers%rowtype;
  v_bundle public.legal_bundle_versions%rowtype;
  v_doc public.legal_bundle_version_documents%rowtype;
  v_link public.power_of_attorney_signing_links%rowtype;
  v_previous public.power_of_attorney_signing_links%rowtype;
  v_site_id uuid;
  v_meter_id uuid;
  v_meter_count integer;
  v_parties jsonb;
  v_terms jsonb;
  v_hash text;
  v_doc_hash text;
  v_kind text;
  v_type text;
  v_org text;
  v_sole_trader boolean;
  v_signer_name text;
  v_signer_identity text;
  v_signer jsonb;
  v_representative jsonb;
  v_role text;
  v_role_label text;
  v_rep_name text;
  v_rep_email text;
  v_rep_pnr text;
  v_email text;
  v_link_id uuid := gen_random_uuid();
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'poa_signing_link_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_contract_id is null or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'poa_signing_link_scope_required';
  end if;
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'poa_signing_link_token_invalid';
  end if;
  select * into v_company from public.companies where id = p_company_id for share;
  if not found or not coalesce(v_company.is_active, false) or coalesce(v_company.lifecycle_status, '') <> 'active'
    or v_company.suspended_at is not null then
    raise exception using errcode = '55000', message = 'poa_signing_link_tenant_not_operational';
  end if;
  -- Locks the contract: link creation for one contract is serial, so exactly
  -- one link stays pending.
  select * into v_contract from public.customer_contracts
    where id = p_contract_id and company_id = p_company_id and customer_id = p_customer_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'poa_signing_link_contract_scope_invalid';
  end if;
  if v_contract.status not in ('signed', 'active') or v_contract.signed_at is null then
    raise exception using errcode = '23514', message = 'poa_signing_link_contract_not_signed';
  end if;
  select * into v_customer from public.customers where id = p_customer_id and company_id = p_company_id for share;
  if not found then
    raise exception using errcode = '42501', message = 'poa_signing_link_contract_scope_invalid';
  end if;
  if v_contract.customer_site_id is not null and v_contract.site_id is not null
    and v_contract.customer_site_id <> v_contract.site_id then
    raise exception using errcode = '23514', message = 'poa_signing_link_site_ambiguous';
  end if;
  v_site_id := coalesce(v_contract.customer_site_id, v_contract.site_id);
  if v_site_id is null or not exists (select 1 from public.customer_sites
      where id = v_site_id and company_id = p_company_id and customer_id = p_customer_id) then
    raise exception using errcode = '23514', message = 'poa_signing_link_site_missing';
  end if;
  if public.gridex_poa_signing_link_valid_poa_exists_v1(p_company_id, p_customer_id, v_site_id) then
    raise exception using errcode = '23514', message = 'poa_signing_link_valid_poa_exists';
  end if;
  -- The metering point is named only when the site has exactly one open one.
  select count(*), min(id::text)::uuid into v_meter_count, v_meter_id from public.metering_points
    where company_id = p_company_id and customer_id = p_customer_id
      and coalesce(customer_site_id, site_id) = v_site_id and closed_at is null;
  if v_meter_count <> 1 then v_meter_id := null; end if;

  -- The fullmakt text is the contract's own locked legal bundle document.
  select * into v_bundle from public.legal_bundle_versions
    where id = v_contract.legal_bundle_version_id and company_id = p_company_id;
  if not found or v_bundle.status <> 'published' or v_bundle.locked_at is null then
    raise exception using errcode = '23514', message = 'poa_signing_link_legal_document_missing';
  end if;
  if (select count(*) from public.legal_bundle_version_documents
      where legal_bundle_version_id = v_bundle.id and module_key = 'power_of_attorney') <> 1 then
    raise exception using errcode = '23514', message = 'poa_signing_link_legal_document_missing';
  end if;
  select * into v_doc from public.legal_bundle_version_documents
    where legal_bundle_version_id = v_bundle.id and module_key = 'power_of_attorney';
  -- Same immutable producer formats as the contract signing (V5: title+LF+body, V4: body).
  if v_bundle.rendered_snapshot->>'schema' = 'gridex_legal_bundle_v5' then
    v_doc_hash := encode(sha256(convert_to(v_doc.title || E'\n' || v_doc.rendered_body, 'UTF8')), 'hex');
  elsif v_bundle.rendered_snapshot->>'schema' = 'gridex_legal_bundle_v4' then
    v_doc_hash := encode(sha256(convert_to(v_doc.rendered_body, 'UTF8')), 'hex');
  else
    raise exception using errcode = '23514', message = 'poa_signing_link_legal_document_format_unsupported';
  end if;
  if nullif(btrim(v_doc.rendered_body), '') is null or cardinality(coalesce(v_doc.unresolved_variables, '{}')) <> 0
    or v_doc_hash is distinct from v_doc.content_sha256 then
    raise exception using errcode = '23514', message = 'poa_signing_link_legal_document_invalid';
  end if;

  v_parties := public.gridex_poa_signing_link_parties_v1(p_company_id, p_customer_id, v_site_id, v_meter_id);
  if nullif(v_parties#>>'{holder,name}', '') is null or nullif(v_parties#>>'{holder,organization_number}', '') is null then
    raise exception using errcode = '23514', message = 'poa_signing_link_holder_identity_missing';
  end if;
  if nullif(v_parties#>>'{customer,name}', '') is null or nullif(v_parties#>>'{customer,identity}', '') is null then
    raise exception using errcode = '23514', message = 'poa_signing_link_customer_identity_missing';
  end if;

  -- A consumer and a sole trader (whose organisation number is the owner's
  -- personnummer: third digit below 2) sign themselves. Any other business
  -- customer signs through an authorised representative.
  v_type := lower(coalesce(v_customer.customer_type, 'private'));
  v_org := regexp_replace(coalesce(nullif(btrim(v_customer.org_number), ''), nullif(btrim(v_customer.organization_number), ''), ''), '\D', '', 'g');
  if length(v_org) = 12 then v_org := substr(v_org, 3); end if;
  v_sole_trader := v_type <> 'private' and length(v_org) = 10 and substr(v_org, 3, 1) < '2';
  v_kind := case when v_type = 'private' or v_sole_trader then 'customer' else 'authorized_representative' end;

  if v_kind = 'customer' then
    if p_representative is not null and p_representative <> 'null'::jsonb then
      raise exception using errcode = '22023', message = 'poa_signing_link_representative_not_applicable';
    end if;
    v_signer_name := coalesce(nullif(btrim(v_customer.full_name), ''),
      nullif(btrim(concat_ws(' ', v_customer.first_name, v_customer.last_name)), ''),
      case when v_sole_trader then nullif(btrim(v_customer.company_name), '') end);
    v_signer_identity := coalesce(nullif(btrim(v_customer.personal_number), ''), nullif(btrim(v_customer.identity_number), ''),
      case when v_sole_trader then nullif(btrim(coalesce(v_customer.org_number, v_customer.organization_number)), '') end);
    if v_signer_name is null or v_signer_identity is null then
      raise exception using errcode = '22023', message = 'poa_signing_link_signer_identity_required';
    end if;
    v_email := lower(btrim(coalesce(nullif(btrim(p_recipient_email), ''), v_customer.email, '')));
    v_signer := jsonb_build_object('kind', 'customer', 'name', v_signer_name, 'identity', v_signer_identity,
      'role', case when v_sole_trader then 'sole_trader_owner' else 'customer' end,
      'role_label', case when v_sole_trader then 'Innehavare av enskild firma' else 'Kund' end, 'email', v_email);
  else
    if jsonb_typeof(p_representative) is distinct from 'object' then
      raise exception using errcode = '22023', message = 'poa_signing_link_representative_required';
    end if;
    v_rep_name := nullif(btrim(p_representative->>'name'), '');
    v_role := p_representative->>'role';
    v_role_label := case v_role
      when 'firmatecknare' then 'Firmatecknare'
      when 'behorig_foretradare' then 'Behörig företrädare'
      when 'verkstallande_direktor' then 'Verkställande direktör'
      when 'styrelseledamot' then 'Styrelseledamot'
      when 'prokurist' then 'Prokurist' end;
    v_rep_email := lower(nullif(btrim(p_representative->>'email'), ''));
    v_rep_pnr := nullif(btrim(p_representative->>'personal_number'), '');
    if v_rep_name is null or length(v_rep_name) > 200 or v_role_label is null or v_rep_email is null then
      raise exception using errcode = '22023', message = 'poa_signing_link_representative_required';
    end if;
    if v_rep_pnr is not null and v_rep_pnr !~ '^(18|19|20)[0-9]{10}$' then
      raise exception using errcode = '22023', message = 'poa_signing_link_representative_identity_invalid';
    end if;
    if nullif(btrim(p_recipient_email), '') is not null and lower(btrim(p_recipient_email)) <> v_rep_email then
      -- The link goes directly to the representative, never to another address.
      raise exception using errcode = '22023', message = 'poa_signing_link_recipient_must_be_representative';
    end if;
    v_email := v_rep_email;
    v_representative := jsonb_build_object('name', v_rep_name, 'role', v_role, 'role_label', v_role_label,
      'email', v_rep_email, 'personal_number', v_rep_pnr,
      'personal_number_masked', case when v_rep_pnr is null then null else substr(v_rep_pnr, 1, 8) || '-****' end);
    v_signer := jsonb_build_object('kind', 'authorized_representative', 'name', v_rep_name, 'identity', v_rep_pnr,
      'identity_masked', v_representative->>'personal_number_masked', 'role', v_role, 'role_label', v_role_label,
      'email', v_rep_email, 'signs_for', v_parties#>>'{customer,name}',
      'signs_for_organization_number', v_parties#>>'{customer,identity}');
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 254 then
    raise exception using errcode = '22023', message = 'poa_signing_link_recipient_invalid';
  end if;

  v_terms := jsonb_build_object(
    'schema', 'gridex_poa_signing_link_terms_v1', 'terms_version', 'ops_poa_signing_link_v1', 'link_id', v_link_id,
    'company_id', p_company_id, 'customer_id', p_customer_id, 'customer_contract_id', v_contract.id,
    'contract_number', v_contract.contract_number, 'contract_name', v_contract.contract_name,
    'customer_site_id', v_site_id, 'metering_point_id', v_meter_id,
    'holder', v_parties->'holder', 'executor', v_parties->'executor', 'customer', v_parties->'customer',
    'facility', v_parties->'facility', 'metering_point', v_parties->'metering_point',
    'customer_type', v_type, 'sole_trader', v_sole_trader,
    'signer', v_signer - 'identity' - 'email',
    'scopes', jsonb_build_array('supplier_switch', 'facility_information_lookup'),
    'purpose', 'Byte av elleverantör och inhämtning av anläggnings- och mätuppgifter från nätägare och nuvarande elleverantör.',
    'validity', jsonb_build_object('months', 12, 'starts', 'on_acceptance'),
    'signing_method', 'email_link',
    'legal_bundle_version_id', v_bundle.id,
    'legal_text', jsonb_build_object('id', v_doc.id, 'title', v_doc.title, 'version', v_doc.template_version,
      'body', v_doc.rendered_body, 'content_sha256', v_doc.content_sha256));
  v_hash := encode(sha256(convert_to(v_terms::text, 'UTF8')), 'hex');

  -- Supersede the pending link for this contract, if any.
  select * into v_previous from public.power_of_attorney_signing_links
    where company_id = p_company_id and customer_contract_id = v_contract.id and status = 'pending' for update;
  if found then
    update public.power_of_attorney_signing_links
      set status = 'superseded', superseded_at = clock_timestamp(), updated_at = now()
      where id = v_previous.id returning * into v_previous;
  end if;

  insert into public.power_of_attorney_signing_links(id, company_id, customer_id, customer_contract_id, customer_site_id,
    metering_point_id, token_hash, status, signer_kind, recipient_email, representative, terms_snapshot, terms_sha256,
    expires_at, created_by)
  values (v_link_id, p_company_id, p_customer_id, v_contract.id, v_site_id, v_meter_id, p_token_hash, 'pending', v_kind,
    v_email, v_representative, v_terms, v_hash,
    clock_timestamp() + make_interval(hours => least(greatest(coalesce(p_expires_in_hours, 168), 1), 336)), p_actor_user_id)
  returning * into v_link;

  if v_previous.id is not null then
    update public.power_of_attorney_signing_links set superseded_by_link_id = v_link.id
      where id = v_previous.id returning * into v_previous;
    perform public.gridex_poa_signing_link_audit_v1(v_previous, 'power_of_attorney_signing_link_superseded',
      p_actor_user_id, 'pending', 'superseded', jsonb_build_object('superseded_by_link_id', v_link.id));
  end if;
  perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_created', p_actor_user_id,
    null, 'pending', jsonb_build_object('expires_at', v_link.expires_at, 'terms_sha256', v_hash,
      'superseded_link_id', v_previous.id, 'signer_role', v_signer->>'role'));

  return jsonb_build_object('link_id', v_link.id, 'company_id', v_link.company_id, 'customer_id', v_link.customer_id,
    'customer_contract_id', v_link.customer_contract_id, 'customer_site_id', v_link.customer_site_id,
    'metering_point_id', v_link.metering_point_id, 'status', v_link.status, 'signer_kind', v_link.signer_kind,
    'recipient_email', v_link.recipient_email, 'expires_at', v_link.expires_at, 'terms', v_terms,
    'terms_sha256', v_hash, 'superseded_link_id', v_previous.id);
end $$;
revoke all on function public.gridex_create_poa_signing_link_v1(uuid, uuid, uuid, uuid, text, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.gridex_create_poa_signing_link_v1(uuid, uuid, uuid, uuid, text, text, jsonb, integer) to service_role;

-- Refusal code for a link that can no longer be used; null while usable.
create function public.gridex_poa_signing_link_refusal_v1(p_link public.power_of_attorney_signing_links)
returns text language sql stable
set search_path = pg_catalog, public, pg_temp as $$
  select case
    when p_link.status = 'superseded' then 'superseded'
    when p_link.status = 'revoked' then 'revoked'
    when p_link.status = 'accepted' then null
    when p_link.expires_at <= clock_timestamp() then 'expired'
    else null end
$$;
revoke all on function public.gridex_poa_signing_link_refusal_v1(public.power_of_attorney_signing_links) from public, anon, authenticated;

create function public.gridex_poa_signing_link_public_view_v1(p_link public.power_of_attorney_signing_links)
returns jsonb language sql stable
set search_path = pg_catalog, public, pg_temp as $$
  select jsonb_build_object('link_id', p_link.id, 'company_id', p_link.company_id, 'customer_id', p_link.customer_id,
    'customer_contract_id', p_link.customer_contract_id, 'status', p_link.status, 'signer_kind', p_link.signer_kind,
    'expires_at', p_link.expires_at, 'accepted_at', p_link.accepted_at, 'power_of_attorney_id', p_link.power_of_attorney_id,
    'terms', p_link.terms_snapshot, 'terms_sha256', p_link.terms_sha256)
$$;
revoke all on function public.gridex_poa_signing_link_public_view_v1(public.power_of_attorney_signing_links) from public, anon, authenticated;

-- Token page read. Records the first opening. A refused link returns ok=false
-- with its code (and is audited); an unknown token returns not_found.
create function public.gridex_open_poa_signing_link_v1(p_token_hash text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_link public.power_of_attorney_signing_links%rowtype;
  v_refusal text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'poa_signing_link_service_role_required';
  end if;
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  select * into v_link from public.power_of_attorney_signing_links where token_hash = p_token_hash for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  v_refusal := public.gridex_poa_signing_link_refusal_v1(v_link);
  if v_refusal is not null then
    perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_refused', null,
      v_link.status, v_link.status, jsonb_build_object('reason', v_refusal, 'stage', 'open'));
    return jsonb_build_object('ok', false, 'code', v_refusal, 'company_id', v_link.company_id);
  end if;
  if v_link.status = 'pending' and v_link.opened_at is null then
    update public.power_of_attorney_signing_links set opened_at = clock_timestamp(), updated_at = now()
      where id = v_link.id returning * into v_link;
    perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_opened', null,
      'pending', 'pending', '{}'::jsonb);
  end if;
  return jsonb_build_object('ok', true) || public.gridex_poa_signing_link_public_view_v1(v_link);
end $$;
revoke all on function public.gridex_open_poa_signing_link_v1(text) from public, anon, authenticated;
grant execute on function public.gridex_open_poa_signing_link_v1(text) to service_role;

create function public.gridex_accept_poa_signing_link_v1(
  p_token_hash text, p_terms_sha256 text, p_signer_ip text, p_signer_ip_hash text default null,
  p_user_agent text default null)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_link public.power_of_attorney_signing_links%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_customer public.customers%rowtype;
  v_refusal text;
  v_terms jsonb;
  v_parties jsonb;
  v_now timestamptz;
  v_valid_from date;
  v_valid_to date;
  v_poa_id uuid := gen_random_uuid();
  v_verifier text;
  v_signer_name text;
  v_signer_identity text;
  v_snapshot jsonb;
  v_evidence jsonb;
  v_scope text;
  v_scopes text[] := array['supplier_switch', 'facility_information_lookup'];
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'poa_signing_link_service_role_required';
  end if;
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  select * into v_link from public.power_of_attorney_signing_links where token_hash = p_token_hash for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  -- Idempotent: a repeated submit returns the one fullmakt the first created.
  if v_link.status = 'accepted' then
    return jsonb_build_object('ok', true, 'already_accepted', true) || public.gridex_poa_signing_link_public_view_v1(v_link);
  end if;
  v_terms := v_link.terms_snapshot;
  v_refusal := public.gridex_poa_signing_link_refusal_v1(v_link);
  if v_refusal is null and p_terms_sha256 is distinct from v_link.terms_sha256 then
    v_refusal := 'terms_mismatch';
  end if;
  if v_refusal is null then
    perform 1 from public.companies where id = v_link.company_id and coalesce(is_active, false)
      and coalesce(lifecycle_status, '') = 'active' and suspended_at is null for share;
    if not found then v_refusal := 'tenant_not_operational'; end if;
  end if;
  if v_refusal is null then
    select * into v_contract from public.customer_contracts where id = v_link.customer_contract_id
      and company_id = v_link.company_id and customer_id = v_link.customer_id for share;
    if not found or v_contract.status not in ('signed', 'active') or v_contract.signed_at is null
      or coalesce(v_contract.customer_site_id, v_contract.site_id) is distinct from v_link.customer_site_id then
      v_refusal := 'contract_not_signed';
    end if;
  end if;
  if v_refusal is null and public.gridex_poa_signing_link_valid_poa_exists_v1(v_link.company_id, v_link.customer_id, v_link.customer_site_id) then
    v_refusal := 'valid_poa_exists';
  end if;
  if v_refusal is null then
    v_parties := public.gridex_poa_signing_link_parties_v1(v_link.company_id, v_link.customer_id, v_link.customer_site_id, v_link.metering_point_id);
    if v_parties->'holder' is distinct from v_terms->'holder' or v_parties->'executor' is distinct from v_terms->'executor'
      or v_parties->'customer' is distinct from v_terms->'customer' or v_parties->'facility' is distinct from v_terms->'facility'
      or v_parties->'metering_point' is distinct from v_terms->'metering_point' then
      v_refusal := 'terms_changed';
    end if;
  end if;
  if v_refusal is null then
    if nullif(btrim(p_signer_ip), '') is null or position('/' in p_signer_ip) > 0 then
      v_refusal := 'signer_ip_required';
    else
      begin
        perform p_signer_ip::inet;
      exception when invalid_text_representation then
        v_refusal := 'signer_ip_required';
      end;
    end if;
  end if;
  if v_refusal is not null then
    perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_refused', null,
      v_link.status, v_link.status, jsonb_build_object('reason', v_refusal, 'stage', 'accept'));
    return jsonb_build_object('ok', false, 'code', v_refusal, 'company_id', v_link.company_id);
  end if;

  select * into v_customer from public.customers where id = v_link.customer_id and company_id = v_link.company_id;
  v_now := clock_timestamp();
  v_valid_from := (v_now at time zone 'Europe/Stockholm')::date;
  v_valid_to := (v_valid_from + interval '12 months')::date - 1;
  v_verifier := public.gridex_new_public_resource_reference('poa_verification');
  if v_link.signer_kind = 'customer' then
    v_signer_name := v_terms#>>'{signer,name}';
    v_signer_identity := coalesce(nullif(btrim(v_customer.personal_number), ''), nullif(btrim(v_customer.identity_number), ''),
      case when (v_terms->>'sole_trader')::boolean then nullif(btrim(coalesce(v_customer.org_number, v_customer.organization_number)), '') end);
  else
    -- The fullmakt states who signed for the company and in which role.
    v_signer_name := (v_link.representative->>'name') || ', ' || lower(v_link.representative->>'role_label');
    v_signer_identity := nullif(v_link.representative->>'personal_number', '');
  end if;

  v_snapshot := jsonb_build_object(
    'schema', 'ops_poa_signing_link_v1', 'power_of_attorney_id', v_poa_id, 'signing_link_id', v_link.id,
    'company_id', v_link.company_id, 'customer_id', v_link.customer_id, 'customer_site_id', v_link.customer_site_id,
    'metering_point_id', v_link.metering_point_id, 'customer_contract_id', v_link.customer_contract_id,
    'accepted_at', v_now, 'scopes', to_jsonb(v_scopes), 'valid_from', v_valid_from, 'valid_to', v_valid_to,
    'verification_reference', v_verifier, 'terms_sha256', v_link.terms_sha256,
    'customer', jsonb_build_object('name', v_terms#>>'{customer,name}', 'identity', v_terms#>>'{customer,identity}'),
    'signer', (v_terms->'signer') || jsonb_build_object('name', v_signer_name),
    'holder', v_terms->'holder', 'executor', v_terms->'executor', 'purpose', v_terms->>'purpose',
    'legal_bundle_version_id', v_terms->>'legal_bundle_version_id',
    'legal_bundle_version_document_id', v_terms#>>'{legal_text,id}', 'document_hash', v_terms#>>'{legal_text,content_sha256}',
    'legal_text', v_terms->'legal_text',
    'request_evidence', jsonb_build_object('ip_address', p_signer_ip, 'ip_hash', p_signer_ip_hash, 'user_agent', left(p_user_agent, 1000)));
  v_evidence := jsonb_build_object('source', 'ops_poa_signing_link', 'capture_type', 'structured_complete',
    'capture_source', 'poa_signing_link', 'signing_link_id', v_link.id, 'terms_sha256', v_link.terms_sha256,
    'accepted_at', v_now, 'verification_reference', v_verifier, 'ip_address', p_signer_ip, 'ip_address_source', 'signer_reported',
    'user_agent', left(p_user_agent, 1000), 'signing_method', 'email_link', 'bankid', false,
    'recipient_email', v_link.recipient_email, 'signer_kind', v_link.signer_kind,
    'signer_role', v_terms#>>'{signer,role}', 'signer_role_label', v_terms#>>'{signer,role_label}',
    'signer_identity_masked', v_link.representative->>'personal_number_masked',
    'legal_bundle_version_document_id', v_terms#>>'{legal_text,id}', 'legal_document_sha256', v_terms#>>'{legal_text,content_sha256}');

  insert into public.powers_of_attorney(id, company_id, customer_id, site_id, customer_site_id, metering_point_id, contract_id,
    customer_contract_id, scope, status, signed_at, accepted_at, valid_from, valid_to, valid_until, source, accepted_source, method,
    signer_name, signer_identity_number, customer_number, accepted_ip, accepted_ip_hash, accepted_user_agent,
    legal_bundle_version_document_id, fullmakt_snapshot, signed_scope_snapshot, scope_summary, evidence_payload, reference, metadata)
  values (v_poa_id, v_link.company_id, v_link.customer_id, v_link.customer_site_id, v_link.customer_site_id, v_link.metering_point_id,
    v_link.customer_contract_id, v_link.customer_contract_id, 'supplier_switch', 'signed', v_now, v_now, v_valid_from, v_valid_to,
    v_valid_to, 'ops_poa_signing_link', 'ops_poa_signing_link', 'email_link', v_signer_name, v_signer_identity,
    v_customer.customer_number, p_signer_ip, encode(sha256(convert_to(p_signer_ip, 'UTF8')), 'hex'), left(p_user_agent, 1000),
    (v_terms#>>'{legal_text,id}')::uuid, v_snapshot, to_jsonb(v_scopes), jsonb_build_object('scopes', to_jsonb(v_scopes)),
    v_evidence, v_verifier, jsonb_build_object('poa_signing_link_id', v_link.id, 'poa_signing_link_archive_pending', true));
  -- Inclusive last Swedish calendar day, as for the contract signing.
  update public.powers_of_attorney set expires_at = ((v_valid_to + 1)::timestamp at time zone 'Europe/Stockholm')
    where id = v_poa_id and company_id = v_link.company_id and customer_id = v_link.customer_id;
  foreach v_scope in array v_scopes loop
    insert into public.power_of_attorney_scopes(company_id, power_of_attorney_id, customer_id, site_id, metering_point_id,
      customer_contract_id, scope_type, status, is_active, valid_from, valid_to, metadata)
    values (v_link.company_id, v_poa_id, v_link.customer_id, v_link.customer_site_id, v_link.metering_point_id,
      v_link.customer_contract_id, v_scope, 'active', true, v_valid_from, v_valid_to,
      jsonb_build_object('source', 'ops_poa_signing_link', 'signing_link_id', v_link.id));
  end loop;

  update public.power_of_attorney_signing_links set status = 'accepted', accepted_at = v_now, power_of_attorney_id = v_poa_id,
    acceptance_evidence = jsonb_build_object('ip_hash', p_signer_ip_hash, 'user_agent', left(p_user_agent, 1000),
      'terms_sha256', p_terms_sha256), updated_at = now()
    where id = v_link.id returning * into v_link;
  perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_accepted', null,
    'pending', 'accepted', jsonb_build_object('signer_role', v_terms#>>'{signer,role}', 'signing_method', 'email_link'));

  return jsonb_build_object('ok', true, 'already_accepted', false) || public.gridex_poa_signing_link_public_view_v1(v_link);
end $$;
revoke all on function public.gridex_accept_poa_signing_link_v1(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.gridex_accept_poa_signing_link_v1(text, text, text, text, text) to service_role;

-- Staff revoke a pending link. Bound to the named company.
create function public.gridex_revoke_poa_signing_link_v1(
  p_company_id uuid, p_link_id uuid, p_actor_user_id uuid, p_reason text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_link public.power_of_attorney_signing_links%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'poa_signing_link_service_role_required';
  end if;
  if p_actor_user_id is null or length(btrim(coalesce(p_reason, ''))) not between 3 and 1000 then
    raise exception using errcode = '22023', message = 'poa_signing_link_revoke_reason_required';
  end if;
  select * into v_link from public.power_of_attorney_signing_links
    where id = p_link_id and company_id = p_company_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'poa_signing_link_scope_invalid';
  end if;
  if v_link.status <> 'pending' then
    raise exception using errcode = '55000', message = 'poa_signing_link_not_pending';
  end if;
  update public.power_of_attorney_signing_links set status = 'revoked', revoked_at = clock_timestamp(),
    revoked_by = p_actor_user_id, revoked_reason = btrim(p_reason), updated_at = now()
    where id = v_link.id returning * into v_link;
  perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_revoked', p_actor_user_id,
    'pending', 'revoked', jsonb_build_object('reason', btrim(p_reason)));
  return jsonb_build_object('link_id', v_link.id, 'status', v_link.status, 'revoked_at', v_link.revoked_at);
end $$;
revoke all on function public.gridex_revoke_poa_signing_link_v1(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.gridex_revoke_poa_signing_link_v1(uuid, uuid, uuid, text) to service_role;

-- Records the outcome of queueing the link e-mail (sent / send_failed).
create function public.gridex_record_poa_signing_link_delivery_v1(
  p_company_id uuid, p_link_id uuid, p_actor_user_id uuid, p_outcome text, p_communication_log_id text default null,
  p_error_code text default null)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_link public.power_of_attorney_signing_links%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'poa_signing_link_service_role_required';
  end if;
  if p_outcome not in ('sent', 'send_failed') then
    raise exception using errcode = '22023', message = 'poa_signing_link_delivery_outcome_invalid';
  end if;
  select * into v_link from public.power_of_attorney_signing_links
    where id = p_link_id and company_id = p_company_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'poa_signing_link_scope_invalid';
  end if;
  update public.power_of_attorney_signing_links set delivery = jsonb_build_object('outcome', p_outcome,
      'communication_log_id', p_communication_log_id, 'error_code', left(p_error_code, 200), 'recorded_at', clock_timestamp()),
    updated_at = now()
    where id = v_link.id returning * into v_link;
  perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_' || p_outcome, p_actor_user_id,
    v_link.status, v_link.status, jsonb_build_object('communication_log_id', p_communication_log_id,
      'error_code', left(p_error_code, 200), 'recipient_kind', v_link.signer_kind));
  return jsonb_build_object('link_id', v_link.id, 'outcome', p_outcome);
end $$;
revoke all on function public.gridex_record_poa_signing_link_delivery_v1(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.gridex_record_poa_signing_link_delivery_v1(uuid, uuid, uuid, text, text, text) to service_role;

-- A verified private PDF of this exact fullmakt is the only transition that
-- registers its authorization document and clears the archive hold.
create function public.gridex_complete_poa_signing_link_archive_v1(
  p_company_id uuid, p_customer_id uuid, p_poa_id uuid, p_path text, p_sha256 text, p_evidence_sha256 text, p_size_bytes bigint)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  p public.powers_of_attorney%rowtype;
  l public.power_of_attorney_signing_links%rowtype;
  d public.customer_authorization_documents%rowtype;
  a jsonb;
  v_document_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'poa_signing_link_service_role_required';
  end if;
  select * into p from public.powers_of_attorney where id = p_poa_id and company_id = p_company_id
    and customer_id = p_customer_id and source = 'ops_poa_signing_link' for update;
  if not found then
    raise exception using errcode = '42501', message = 'poa_signing_link_archive_scope_invalid';
  end if;
  select * into l from public.power_of_attorney_signing_links where power_of_attorney_id = p.id
    and company_id = p_company_id and customer_id = p_customer_id and status = 'accepted';
  if not found or p.status <> 'signed' or p.revoked_at is not null
    or p.evidence_payload->>'signing_link_id' is distinct from l.id::text
    or p.fullmakt_snapshot->>'signing_link_id' is distinct from l.id::text
    or p.accepted_at is distinct from l.accepted_at then
    raise exception using errcode = '23514', message = 'poa_signing_link_archive_binding_invalid';
  end if;
  a := p.metadata->'document_archive';
  if coalesce(p_sha256, '') !~ '^[a-f0-9]{64}$' or coalesce(p_evidence_sha256, '') !~ '^[a-f0-9]{64}$'
    or p_size_bytes is null or p_size_bytes <= 0
    or p_path is distinct from ('companies/' || p_company_id || '/customers/' || p_customer_id || '/powers-of-attorney/' || p_poa_id || '/fullmakt-' || p_sha256 || '.pdf')
    or p.document_path is distinct from p_path or a->>'path' is distinct from p_path
    or a->>'storage_bucket' is distinct from 'customer-documents' or a->>'sha256' is distinct from p_sha256
    or a->>'evidence_sha256' is distinct from p_evidence_sha256
    or not exists (select 1 from storage.objects o join storage.buckets b on b.id = o.bucket_id
      where o.bucket_id = 'customer-documents' and o.name = p_path and b.public = false) then
    raise exception using errcode = '23514', message = 'poa_signing_link_archive_pdf_invalid';
  end if;
  if p.document_id is not null then
    select * into d from public.customer_authorization_documents where id = p.document_id and company_id = p_company_id
      and customer_id = p_customer_id and power_of_attorney_id = p.id;
    if not found or d.file_path is distinct from p_path or d.file_checksum is distinct from p_sha256 then
      raise exception using errcode = '23514', message = 'poa_signing_link_archive_document_invalid';
    end if;
    return jsonb_build_object('power_of_attorney_id', p.id, 'document_id', d.id, 'sha256', p_sha256, 'replayed', true);
  end if;
  insert into public.customer_authorization_documents(company_id, customer_id, site_id, metering_point_id, power_of_attorney_id,
    customer_contract_id, document_type, status, title, file_name, mime_type, file_size_bytes, storage_bucket, file_path,
    file_checksum, upload_idempotency_key, reference, metadata)
  values (p_company_id, p_customer_id, p.customer_site_id, p.metering_point_id, p.id, p.customer_contract_id, 'power_of_attorney',
    'active', 'Signerad fullmakt (länk)', 'fullmakt-' || p.reference || '.pdf', 'application/pdf', p_size_bytes,
    'customer-documents', p_path, p_sha256, 'poa-signing-link:' || p.id, p.reference,
    jsonb_build_object('source', 'ops_poa_signing_link', 'signing_link_id', l.id, 'evidence_sha256', p_evidence_sha256))
  returning id into v_document_id;
  insert into public.authorization_scopes(company_id, customer_id, authorization_document_id, scope_type, status,
    covers_grid_owner_data, covers_current_supplier_contract, covers_metering_data, signed_scope_snapshot,
    valid_from, valid_to, evidence_note, metadata)
  values (p_company_id, p_customer_id, v_document_id, 'supplier_switch_data', 'active', true, true,
    p.signed_scope_snapshot ? 'facility_information_lookup', p.signed_scope_snapshot, p.valid_from, p.valid_to,
    'Fullmakt godkänd via e-postlänk (ingen BankID), verifierad mot länkens frysta villkor och privat PDF.',
    jsonb_build_object('source', 'ops_poa_signing_link', 'powerOfAttorneyId', p.id, 'authorizationDocumentId', v_document_id,
      'signing_link_id', l.id));
  update public.powers_of_attorney set document_id = v_document_id,
    metadata = metadata || jsonb_build_object('poa_signing_link_archive_pending', false,
      'poa_signing_link_archive_completed_at', clock_timestamp()),
    updated_at = now()
    where id = p.id and company_id = p_company_id and customer_id = p_customer_id;
  perform public.gridex_poa_signing_link_audit_v1(l, 'power_of_attorney_signing_link_archived', null, 'accepted', 'accepted',
    jsonb_build_object('document_id', v_document_id, 'sha256', p_sha256));
  return jsonb_build_object('power_of_attorney_id', p.id, 'document_id', v_document_id, 'sha256', p_sha256, 'replayed', false);
end $$;
revoke all on function public.gridex_complete_poa_signing_link_archive_v1(uuid, uuid, uuid, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.gridex_complete_poa_signing_link_archive_v1(uuid, uuid, uuid, text, text, text, bigint) to service_role;

commit;
