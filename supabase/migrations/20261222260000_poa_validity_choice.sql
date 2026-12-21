-- Staff choose how long a fullmakt is valid when they send it (owner decision
-- 2026-12-19). Forward only; replaces no applied migration.
--
-- When staff send a contract for online signing with a fullmakt, or a separate
-- fullmakt signing link, they choose:
--   * start: the signing day (default) or a Europe/Stockholm date that is not
--     in the past on the day it is sent;
--   * end:   a number of months, 1-36 (default 12), or a last day after the
--     start and at most 36 months after it.
-- The choice is frozen with the send and decides valid_from/valid_to when the
-- customer signs:
--   valid_from = the chosen start, but never before the signing day;
--   valid_to   = the chosen last day, or the day before the same date N months
--                after the start (signing day when no start was chosen), the
--                rule both signing functions already used (2027-01-15 + 12
--                months -> 2028-01-14).
-- A signing after the frozen last day is refused (nothing is created). Without
-- a choice the result is unchanged: signing day and 12 months. The default
-- rule of 20261219180000 still only fills a fullmakt that has no end date.
--
-- Fullmakt signing link (20261219190000):
--   * gridex_create_poa_signing_link_v2 freezes the choice in terms.validity
--     (covered by terms_sha256, which acceptance must present) and always gives
--     the link 7 days. The v1 entry point (1-336 hours, no choice) is closed
--     to service_role.
--   * gridex_accept_poa_signing_link_v1 (same signature, redefined) resolves
--     the validity from the frozen terms; a passed last day is an audited
--     refusal 'validity_elapsed'. Links frozen before this migration
--     ({months: 12, starts: on_acceptance}) keep 12 months from acceptance.
-- Online contract signing:
--   * customer_contract_signature_requests.poa_validity_choice holds the
--     choice. It is set only when the request is inserted (by
--     gridex_queue_customer_contract_signature_command_v2 through a
--     transaction-local setting) and can never change afterwards.
--   * gridex_finalize_customer_contract_signature_v2 (same signature,
--     redefined) resolves valid_from/valid_to from it and records the choice in
--     the fullmakt snapshot, which the signature snapshot hash covers.
-- The fullmakt PDF and its evidence fingerprint already print and bind the
-- snapshot's valid_from/valid_to.
-- "A valid fullmakt already exists" for the signing link
-- (gridex_poa_signing_link_contract_poa_exists_v1) means a fullmakt that the
-- supplier switch of this contract can use, by the Z03 gate's rule. A
-- customer-wide or facility-bound fullmakt without the contract link gives
-- facility information but not the switch, so it never stops a new link.
begin;
set local lock_timeout = '3s';

-- Validates a choice and returns its frozen form. p_today is the Stockholm
-- day it is sent; null skips the checks that depend on the day (used to read a
-- stored choice). Errors: poa_validity_invalid, _start_in_past,
-- _months_invalid, _end_before_start, _too_long.
create function public.gridex_poa_validity_choice_v1(p_input jsonb, p_today date)
returns jsonb language plpgsql immutable
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_input jsonb := case when p_input is null or jsonb_typeof(p_input) = 'null' then '{}'::jsonb else p_input end;
  v_starts text;
  v_ends text;
  v_raw text;
  v_start date;
  v_end date;
  v_months integer;
  v_base date;
begin
  if jsonb_typeof(v_input) <> 'object' then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  end if;
  v_starts := coalesce(nullif(btrim(v_input->>'starts'), ''), 'on_signing');
  v_ends := coalesce(nullif(btrim(v_input->>'ends'), ''), 'months');
  if v_starts not in ('on_signing', 'fixed_date') or v_ends not in ('months', 'end_date')
     or (v_input ? 'schema' and v_input->>'schema' is distinct from 'gridex_poa_validity_choice_v1') then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  end if;
  if v_starts = 'fixed_date' then
    v_raw := btrim(v_input->>'start_date');
    if coalesce(v_raw, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception using errcode = '22023', message = 'poa_validity_invalid';
    end if;
    begin
      v_start := v_raw::date;
    exception when others then
      raise exception using errcode = '22023', message = 'poa_validity_invalid';
    end;
    if p_today is not null and v_start < p_today then
      raise exception using errcode = '22023', message = 'poa_validity_start_in_past';
    end if;
  end if;
  v_base := coalesce(v_start, p_today);
  if v_ends = 'months' then
    if v_input->'months' is null or jsonb_typeof(v_input->'months') = 'null' then
      v_months := 12;
    elsif jsonb_typeof(v_input->'months') = 'number' and (v_input->>'months') ~ '^[0-9]{1,2}$' then
      v_months := (v_input->>'months')::integer;
    else
      raise exception using errcode = '22023', message = 'poa_validity_months_invalid';
    end if;
    if v_months not between 1 and 36 then
      raise exception using errcode = '22023', message = 'poa_validity_months_invalid';
    end if;
  else
    v_raw := btrim(v_input->>'end_date');
    if coalesce(v_raw, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception using errcode = '22023', message = 'poa_validity_invalid';
    end if;
    begin
      v_end := v_raw::date;
    exception when others then
      raise exception using errcode = '22023', message = 'poa_validity_invalid';
    end;
    if v_base is not null and v_end <= v_base then
      raise exception using errcode = '22023', message = 'poa_validity_end_before_start';
    end if;
    if v_base is not null and v_end > (v_base + interval '36 months')::date - 1 then
      raise exception using errcode = '22023', message = 'poa_validity_too_long';
    end if;
  end if;
  return jsonb_build_object('schema', 'gridex_poa_validity_choice_v1', 'starts', v_starts,
    'start_date', to_char(v_start, 'YYYY-MM-DD'), 'ends', v_ends, 'months', v_months, 'end_date', to_char(v_end, 'YYYY-MM-DD'));
end $$;
comment on function public.gridex_poa_validity_choice_v1(jsonb, date) is
  'Validates a staff choice of fullmakt validity (start: signing day or a date not before p_today; end: 1-36 months or a last day within 36 months) and returns its frozen form (20261219260000).';
revoke all on function public.gridex_poa_validity_choice_v1(jsonb, date) from public, anon, authenticated;

-- valid_from/valid_to for a fullmakt signed on p_signed_on (Stockholm date)
-- under a frozen choice. Null, and a link frozen before this migration, mean
-- the signing day and 12 months. Raises poa_validity_elapsed (23514) when the
-- frozen last day is before the signing day.
create function public.gridex_poa_validity_resolve_v1(p_choice jsonb, p_signed_on date)
returns jsonb language plpgsql immutable
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_choice jsonb;
  v_base date;
  v_from date;
  v_to date;
begin
  if p_signed_on is null then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  end if;
  if p_choice is null or jsonb_typeof(p_choice) = 'null' then
    v_choice := public.gridex_poa_validity_choice_v1(null, null);
  elsif jsonb_typeof(p_choice) = 'object' and not p_choice ? 'schema' and p_choice->>'starts' = 'on_acceptance' then
    v_choice := public.gridex_poa_validity_choice_v1(jsonb_build_object('months', p_choice->'months'), null);
  else
    v_choice := public.gridex_poa_validity_choice_v1(p_choice, null);
    if v_choice is distinct from p_choice then
      raise exception using errcode = '22023', message = 'poa_validity_invalid';
    end if;
  end if;
  v_base := coalesce((v_choice->>'start_date')::date, p_signed_on);
  v_from := greatest(v_base, p_signed_on);
  v_to := case when v_choice->>'ends' = 'end_date' then (v_choice->>'end_date')::date
    else (v_base + make_interval(months => (v_choice->>'months')::integer))::date - 1 end;
  if v_to < v_from then
    raise exception using errcode = '23514', message = 'poa_validity_elapsed';
  end if;
  return jsonb_build_object('valid_from', to_char(v_from, 'YYYY-MM-DD'), 'valid_to', to_char(v_to, 'YYYY-MM-DD'), 'choice', v_choice);
end $$;
comment on function public.gridex_poa_validity_resolve_v1(jsonb, date) is
  'valid_from (chosen start, never before signing) and valid_to (chosen last day or start + N months - 1 day) of a fullmakt signed on p_signed_on under a frozen choice (20261219260000).';
revoke all on function public.gridex_poa_validity_resolve_v1(jsonb, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- "A valid fullmakt already exists" for the signing link (creation and
-- acceptance): the contract already has a fullmakt its supplier switch can use.
-- The row is chosen exactly as in the Z03 send gate
-- (gridex_supplier_switch_power_of_attorney_v1, 20261208550000): company,
-- customer, contract link, the contract's facility, scope supplier_switch and
-- metering point; the newest such row governs. It must be signed, not revoked
-- and not ended. Unlike the gate, a first valid day that lies ahead counts: the
-- customer has already signed, and a second link would only repeat it.
-- Without this rule a customer with a customer-wide fullmakt was stuck: the
-- switch refused the fullmakt and the link was refused because of it.
-- gridex_poa_signing_link_valid_poa_exists_v1 (20261222190000) is only used by
-- the closed v1 creation. Same rule as contractSwitchPoa (TypeScript).
create function public.gridex_poa_signing_link_contract_poa_exists_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
  with contract as (
    select c.id, c.company_id, c.customer_id, c.metering_point_id, coalesce(c.customer_site_id, c.site_id) as exact_site
    from public.customer_contracts c
    where c.company_id = p_company_id and c.customer_id = p_customer_id and c.id = p_contract_id
      and (c.customer_site_id is null or c.site_id is null or c.customer_site_id = c.site_id)
  ), governing as (
    select p.status, p.accepted_at, p.signed_at, p.revoked_at, p.valid_to, p.valid_until, p.expires_at
    from contract c
    join public.powers_of_attorney p on p.company_id = c.company_id and p.customer_id = c.customer_id
      and (p.contract_id = c.id or p.customer_contract_id = c.id)
      and (p.contract_id is null or p.customer_contract_id is null or p.contract_id = p.customer_contract_id)
      and coalesce(p.customer_site_id, p.site_id) = c.exact_site
      and (p.site_id is null or p.customer_site_id is null or p.site_id = p.customer_site_id)
      and p.scope = 'supplier_switch'
      and jsonb_typeof(p.signed_scope_snapshot) = 'array'
      and (jsonb_array_length(p.signed_scope_snapshot) = 0 or p.signed_scope_snapshot ? 'supplier_switch')
      and (p.metering_point_id is null or (
        (c.metering_point_id is null or p.metering_point_id = c.metering_point_id)
        and exists (select 1 from public.metering_points m
          where m.id = p.metering_point_id and m.company_id = c.company_id and m.customer_id = c.customer_id
            and (m.site_id = c.exact_site or m.customer_site_id = c.exact_site))))
    order by p.created_at desc, p.id desc
    limit 1
  )
  select exists (
    select 1 from governing g
    where g.status = 'signed' and g.revoked_at is null
      and coalesce(g.accepted_at, g.signed_at) <= clock_timestamp()
      and least(coalesce(g.valid_to, 'infinity'::date), coalesce(g.valid_until, 'infinity'::date))
        >= (clock_timestamp() at time zone 'Europe/Stockholm')::date
      and (g.expires_at is null or g.expires_at > clock_timestamp()))
$$;
revoke all on function public.gridex_poa_signing_link_contract_poa_exists_v1(uuid, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Fullmakt signing link: v2 creation (choice frozen in the terms, 7-day link).
-- Body copied from gridex_create_poa_signing_link_v1 (20261219190000); only
-- the validity, terms schema and expiry differ.

create function public.gridex_create_poa_signing_link_v2(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_token_hash text,
  p_recipient_email text default null, p_representative jsonb default null, p_validity jsonb default null)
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
  v_validity jsonb;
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
  -- Validated against the Stockholm day the link is sent (a start is never in the past).
  v_validity := public.gridex_poa_validity_choice_v1(p_validity, (clock_timestamp() at time zone 'Europe/Stockholm')::date);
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
  if public.gridex_poa_signing_link_contract_poa_exists_v1(p_company_id, p_customer_id, p_contract_id) then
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
    'schema', 'gridex_poa_signing_link_terms_v2', 'terms_version', 'ops_poa_signing_link_v2', 'link_id', v_link_id,
    'company_id', p_company_id, 'customer_id', p_customer_id, 'customer_contract_id', v_contract.id,
    'contract_number', v_contract.contract_number, 'contract_name', v_contract.contract_name,
    'customer_site_id', v_site_id, 'metering_point_id', v_meter_id,
    'holder', v_parties->'holder', 'executor', v_parties->'executor', 'customer', v_parties->'customer',
    'facility', v_parties->'facility', 'metering_point', v_parties->'metering_point',
    'customer_type', v_type, 'sole_trader', v_sole_trader,
    'signer', v_signer - 'identity' - 'email',
    'scopes', jsonb_build_array('supplier_switch', 'facility_information_lookup'),
    'purpose', 'Byte av elleverantör och inhämtning av anläggnings- och mätuppgifter från nätägare och nuvarande elleverantör.',
    'validity', v_validity,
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
    clock_timestamp() + interval '7 days', p_actor_user_id)
  returning * into v_link;

  if v_previous.id is not null then
    update public.power_of_attorney_signing_links set superseded_by_link_id = v_link.id
      where id = v_previous.id returning * into v_previous;
    perform public.gridex_poa_signing_link_audit_v1(v_previous, 'power_of_attorney_signing_link_superseded',
      p_actor_user_id, 'pending', 'superseded', jsonb_build_object('superseded_by_link_id', v_link.id));
  end if;
  perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_created', p_actor_user_id,
    null, 'pending', jsonb_build_object('expires_at', v_link.expires_at, 'terms_sha256', v_hash, 'validity', v_validity,
      'superseded_link_id', v_previous.id, 'signer_role', v_signer->>'role'));

  return jsonb_build_object('link_id', v_link.id, 'company_id', v_link.company_id, 'customer_id', v_link.customer_id,
    'customer_contract_id', v_link.customer_contract_id, 'customer_site_id', v_link.customer_site_id,
    'metering_point_id', v_link.metering_point_id, 'status', v_link.status, 'signer_kind', v_link.signer_kind,
    'recipient_email', v_link.recipient_email, 'expires_at', v_link.expires_at, 'terms', v_terms,
    'terms_sha256', v_hash, 'superseded_link_id', v_previous.id);
end $$;
revoke all on function public.gridex_create_poa_signing_link_v2(uuid, uuid, uuid, uuid, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_create_poa_signing_link_v2(uuid, uuid, uuid, uuid, text, text, jsonb, jsonb) to service_role;
-- The v1 entry point (no validity choice, 1-336 hour link) is closed.
revoke execute on function public.gridex_create_poa_signing_link_v1(uuid, uuid, uuid, uuid, text, text, jsonb, integer) from service_role;

create or replace function public.gridex_accept_poa_signing_link_v1(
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
  v_validity jsonb;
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
  if v_refusal is null and public.gridex_poa_signing_link_contract_poa_exists_v1(v_link.company_id, v_link.customer_id, v_link.customer_contract_id) then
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
  if v_refusal is null then
    -- The frozen validity choice decides valid_from/valid_to. A chosen last day
    -- that has passed refuses the acceptance; nothing is created.
    v_now := clock_timestamp();
    begin
      v_validity := public.gridex_poa_validity_resolve_v1(v_terms->'validity', (v_now at time zone 'Europe/Stockholm')::date);
    exception when sqlstate '22023' or sqlstate '23514' then
      v_refusal := case when sqlerrm = 'poa_validity_elapsed' then 'validity_elapsed' else 'terms_mismatch' end;
    end;
  end if;
  if v_refusal is not null then
    perform public.gridex_poa_signing_link_audit_v1(v_link, 'power_of_attorney_signing_link_refused', null,
      v_link.status, v_link.status, jsonb_build_object('reason', v_refusal, 'stage', 'accept'));
    return jsonb_build_object('ok', false, 'code', v_refusal, 'company_id', v_link.company_id);
  end if;

  select * into v_customer from public.customers where id = v_link.customer_id and company_id = v_link.company_id;
  v_valid_from := (v_validity->>'valid_from')::date;
  v_valid_to := (v_validity->>'valid_to')::date;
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
    'validity', v_validity->'choice',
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
    'legal_bundle_version_document_id', v_terms#>>'{legal_text,id}', 'legal_document_sha256', v_terms#>>'{legal_text,content_sha256}',
    'validity_choice', v_validity->'choice');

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

-- ---------------------------------------------------------------------------
-- Online contract signing: the choice frozen on the signature request.
alter table public.customer_contract_signature_requests add column poa_validity_choice jsonb;
comment on column public.customer_contract_signature_requests.poa_validity_choice is
  'Fullmakt validity chosen by staff when the request was sent (gridex_poa_validity_choice_v1 form). Set only on insert; never changes. Null = signing day and 12 months (20261219260000).';

create function public.gridex_signature_request_poa_validity_guard_v1()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_pending text;
begin
  if tg_op = 'INSERT' then
    v_pending := nullif(current_setting('gridex.signature_poa_validity', true), '');
    if new.poa_validity_choice is null and v_pending is not null then
      new.poa_validity_choice := v_pending::jsonb;
    end if;
    if new.poa_validity_choice is not null
       and public.gridex_poa_validity_choice_v1(new.poa_validity_choice, null) is distinct from new.poa_validity_choice then
      raise exception using errcode = '22023', message = 'poa_validity_invalid';
    end if;
  elsif new.poa_validity_choice is distinct from old.poa_validity_choice then
    raise exception using errcode = '55000', message = 'poa_validity_frozen';
  end if;
  return new;
end $$;
revoke all on function public.gridex_signature_request_poa_validity_guard_v1() from public, anon, authenticated;
create trigger customer_contract_signature_requests_poa_validity_tg
  before insert or update on public.customer_contract_signature_requests
  for each row execute function public.gridex_signature_request_poa_validity_guard_v1();

-- The signature command with a validity choice. The v1 command does all the
-- work in this same transaction; the choice reaches the request it inserts
-- through a transaction-local setting, so the request is never stored without
-- it. A replay must carry the same choice.
create function public.gridex_queue_customer_contract_signature_command_v2(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_recipient_email text,
  p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb,
  p_poa_validity jsonb default null)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_choice jsonb := public.gridex_poa_validity_choice_v1(p_poa_validity, null);
  v_today date := (clock_timestamp() at time zone 'Europe/Stockholm')::date;
  v_result jsonb;
  v_stored jsonb;
  v_found boolean;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'signature_command_service_required';
  end if;
  perform set_config('gridex.signature_poa_validity', v_choice::text, true);
  v_result := public.gridex_queue_customer_contract_signature_command_v1(p_company_id, p_customer_id, p_contract_id,
    p_actor_user_id, p_recipient_email, p_channel, p_expires_in_hours, p_command_id, p_expected_request_id, p_mail);
  perform set_config('gridex.signature_poa_validity', '', true);
  if v_result is null or v_result->'replayed' is distinct from 'true'::jsonb then
    -- A new send (or the probe before one) is checked against today.
    perform public.gridex_poa_validity_choice_v1(v_choice, v_today);
  end if;
  if v_result is null then return null; end if;
  select r.poa_validity_choice, true into v_stored, v_found from public.customer_contract_signature_requests r
    where r.id = (v_result#>>'{request,request_id}')::uuid and r.company_id = p_company_id
      and r.customer_id = p_customer_id and r.customer_contract_id = p_contract_id;
  if not coalesce(v_found, false)
     or coalesce(v_stored, public.gridex_poa_validity_choice_v1(null, null)) is distinct from v_choice then
    raise exception using errcode = '23514', message = 'signature_command_scope_conflict';
  end if;
  return v_result || jsonb_build_object('poa_validity', v_choice);
end $$;
comment on function public.gridex_queue_customer_contract_signature_command_v2(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb) is
  'gridex_queue_customer_contract_signature_command_v1 plus the staff choice of fullmakt validity, frozen on the inserted request (20261219260000).';
revoke all on function public.gridex_queue_customer_contract_signature_command_v2(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.gridex_queue_customer_contract_signature_command_v2(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb)
  to service_role;

-- The frozen choice of the request behind a signing token, for the signing page.
create function public.gridex_signature_request_poa_validity_v1(p_token_hash text)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_choice jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'signature_service_role_required';
  end if;
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then return null; end if;
  select poa_validity_choice into v_choice from public.customer_contract_signature_requests where token_hash = p_token_hash;
  return v_choice;
end $$;
revoke all on function public.gridex_signature_request_poa_validity_v1(text) from public, anon, authenticated;
grant execute on function public.gridex_signature_request_poa_validity_v1(text) to service_role;

-- Online signing finalize: body copied from 20261028091248; only the validity
-- lines differ.

CREATE OR REPLACE FUNCTION public.gridex_finalize_customer_contract_signature_v2(
  p_token_hash text, p_signed_ip_hash text DEFAULT NULL, p_signed_user_agent text DEFAULT NULL,
  p_signer_ip text DEFAULT NULL, p_poa_accepted boolean DEFAULT false,
  p_poa_scopes text[] DEFAULT '{}'::text[], p_poa_terms_version text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
declare
  v_request public.customer_contract_signature_requests%rowtype;
  v_locator public.customer_contract_signature_requests%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_customer public.customers%rowtype;
  v_company public.companies%rowtype;
  v_price public.contract_price_snapshots%rowtype;
  v_legal_versions jsonb;
  v_signature jsonb;
  v_signature_hash text;
  v_accepted_at timestamptz;
  v_acceptance jsonb;
  v_acceptance_hash text;
  v_customer_type text;
  v_withdrawal_required boolean;
  v_withdrawal_deadline timestamptz;
  v_event jsonb;
  v_poa_doc public.legal_bundle_version_documents%rowtype;
  v_poa_bundle public.legal_bundle_versions%rowtype;
  v_legal_document_hash text;
  v_poa_snapshot jsonb := '{}'::jsonb;
  v_poa_id uuid;
  v_poa_evidence jsonb;
  v_poa_required boolean;
  v_signer_name text;
  v_signer_identity text;
  v_valid_from date;
  v_valid_to date;
  v_verifier text;
  v_scope text;
  v_site_id uuid;
  v_validity jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501',message='signature_service_role_required';
  end if;
  if coalesce(p_token_hash,'') !~ '^[0-9a-f]{64}$' then raise exception using errcode='22023',message='signature_token_invalid'; end if;
  select * into v_locator from public.customer_contract_signature_requests where token_hash=p_token_hash;
  if not found then raise exception using errcode='P0002',message='signature_link_not_found'; end if;
  perform id from public.companies where id=v_locator.company_id for share;
  select * into v_contract from public.customer_contracts where id=v_locator.customer_contract_id and company_id=v_locator.company_id for update;
  select * into v_request from public.customer_contract_signature_requests where token_hash=p_token_hash for update;
  if not found then raise exception using errcode='P0002',message='signature_link_not_found'; end if;
  if v_request.id is distinct from v_locator.id or v_request.token_hash is distinct from p_token_hash
    or v_request.company_id is distinct from v_locator.company_id or v_request.customer_id is distinct from v_locator.customer_id
    or v_request.customer_contract_id is distinct from v_locator.customer_contract_id then
    raise exception using errcode='40001',message='signature_request_scope_changed';
  end if;
  if v_contract.id is distinct from v_request.customer_contract_id or v_contract.company_id is distinct from v_request.company_id
    or v_contract.customer_id is distinct from v_request.customer_id then
    raise exception using errcode='23514',message='signature_exact_locked_chain_invalid';
  end if;
  perform public.ediel_require_contract_records_available_v1(v_request.company_id,v_request.customer_contract_id);
  if v_request.used_at is not null then
    if v_contract.status in ('signed','active','terminated','cancelled','expired') and v_contract.signed_at is not null then
      -- Replays return original evidence only. Never create/backfill consent or IP.
      select id into v_poa_id from public.powers_of_attorney
        where company_id=v_contract.company_id and customer_id=v_contract.customer_id
          and customer_contract_id=v_contract.id and source='ops_online_signature'
          and evidence_payload->>'signature_request_id'=v_request.id::text
          and id::text=v_contract.signature_snapshot#>>'{power_of_attorney_snapshot,power_of_attorney_id}'
          and evidence_payload->>'signature_snapshot_sha256'=v_contract.signature_snapshot_sha256;
      return public.gridex_get_customer_contract_signature_receipt_v1(p_token_hash)
        || jsonb_build_object('already_signed',true,'power_of_attorney_id',v_poa_id);
    end if;
    raise exception using errcode='55000',message='signature_link_already_used';
  end if;
  if v_request.revoked_at is not null then raise exception using errcode='55000',message='signature_link_revoked'; end if;
  if v_request.expires_at<=clock_timestamp() then raise exception using errcode='55000',message='signature_link_expired'; end if;
  select * into v_company from public.companies where id=v_request.company_id for share;
  if not found or not coalesce(v_company.is_active,false) or coalesce(v_company.lifecycle_status,'')<>'active' or v_company.suspended_at is not null then
    raise exception using errcode='55000',message='signature_tenant_not_operational';
  end if;
  if v_contract.status<>'pending_signature' or v_contract.signed_at is not null then
    raise exception using errcode='23514',message='contract_not_pending_signature';
  end if;
  select * into v_customer from public.customers where id=v_contract.customer_id and company_id=v_contract.company_id for share;
  if not found then raise exception using errcode='23514',message='signature_customer_scope_invalid'; end if;
  select * into v_price from public.contract_price_snapshots where id=v_contract.contract_price_snapshot_id and company_id=v_contract.company_id and contract_id=v_contract.id;
  if not found or nullif(v_price.snapshot_hash,'') is null then raise exception using errcode='23514',message='signature_pricing_snapshot_missing'; end if;

  if not exists(
    select 1 from public.contract_publication_versions cpv
    join public.contract_publications cp on cp.id=cpv.contract_publication_id
    join public.tenant_contract_assignments ta on ta.id=cp.assignment_id and ta.company_id=v_contract.company_id
    join public.contract_product_versions ctv on ctv.id=cpv.contract_product_version_id
    join public.price_plan_versions ppv on ppv.id=cpv.price_plan_version_id
    join public.legal_bundle_versions lbv on lbv.id=cpv.legal_bundle_version_id
    where cpv.id=v_contract.contract_publication_version_id
      and cpv.contract_product_version_id=v_contract.contract_product_version_id
      and cpv.price_plan_version_id=v_contract.price_plan_version_id
      and cpv.legal_bundle_version_id=v_contract.legal_bundle_version_id
      and cpv.status='published' and cpv.locked_at is not null
      and ctv.status='approved' and ctv.locked_at is not null
      and ppv.status in ('published','approved','active') and ppv.locked_at is not null
      and lbv.status='published' and lbv.locked_at is not null and cardinality(lbv.unresolved_variables)=0
  ) then raise exception using errcode='23514',message='signature_exact_locked_chain_invalid'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'legal_bundle_version_document_id',d.id,'module_key',d.module_key,'title',d.title,
    'legal_document_version',coalesce(d.template_version,left(d.content_sha256,12)),
    'document_sha256',d.content_sha256,'body_sha256',d.content_sha256
  ) order by d.sort_order,d.id),'[]'::jsonb)
  into v_legal_versions from public.legal_bundle_version_documents d where d.legal_bundle_version_id=v_contract.legal_bundle_version_id;
  if jsonb_array_length(v_legal_versions)=0 then raise exception using errcode='23514',message='signature_legal_document_set_missing'; end if;

  select power_of_attorney_required into v_poa_required from public.contract_product_versions
    where id=v_contract.contract_product_version_id;
  if coalesce(v_poa_required,true) and not coalesce(p_poa_accepted,false) then
    raise exception using errcode='22023',message='poa_explicit_consent_required';
  end if;
  if coalesce(p_poa_accepted,false) then
    if p_poa_terms_version is distinct from 'ops_online_poa_v1'
      or not coalesce(p_poa_scopes @> array['supplier_switch']::text[],false)
      or cardinality(p_poa_scopes) not between 1 and 2
      or not coalesce(p_poa_scopes <@ array['supplier_switch','facility_information_lookup']::text[],false)
      or exists(select 1 from unnest(p_poa_scopes) x group by x having count(*)>1)
      or array_position(p_poa_scopes,null) is not null then
      raise exception using errcode='22023',message='poa_explicit_scopes_invalid';
    end if;
    -- inet rejects invalid addresses; prefixes are not a single signing client.
    if nullif(btrim(p_signer_ip),'') is null or position('/' in p_signer_ip)>0 then
      raise exception using errcode='22023',message='poa_signer_ip_required';
    end if;
    begin perform p_signer_ip::inet;
    exception when invalid_text_representation then
      raise exception using errcode='22023',message='poa_signer_ip_invalid';
    end;
    if coalesce(v_customer.customer_type,'private')<>'private' then
      raise exception using errcode='22023',message='poa_authorized_business_signer_required';
    end if;
    v_signer_name:=coalesce(nullif(btrim(v_request.metadata->>'customer_full_name'),''),nullif(btrim(v_customer.full_name),''),nullif(btrim(concat_ws(' ',v_customer.first_name,v_customer.last_name)),''));
    v_signer_identity:=coalesce(nullif(btrim(v_customer.personal_number),''),nullif(btrim(v_customer.identity_number),''));
    if v_signer_name is null or v_signer_identity is null then
      raise exception using errcode='22023',message='poa_signer_identity_required';
    end if;
    v_site_id:=coalesce(v_contract.customer_site_id,v_contract.site_id);
    if (v_contract.customer_site_id is not null and v_contract.site_id is not null
        and v_contract.customer_site_id<>v_contract.site_id)
      or v_site_id is null or not exists(select 1 from public.customer_sites
        where id=v_site_id and company_id=v_contract.company_id and customer_id=v_contract.customer_id for share) then
      raise exception using errcode='23514',message='poa_site_scope_invalid';
    end if;
    if (select count(*) from public.legal_bundle_version_documents
      where legal_bundle_version_id=v_contract.legal_bundle_version_id and module_key='power_of_attorney')<>1 then
      raise exception using errcode='23514',message='poa_legal_document_missing_or_ambiguous';
    end if;
    select * into v_poa_doc from public.legal_bundle_version_documents
      where legal_bundle_version_id=v_contract.legal_bundle_version_id and module_key='power_of_attorney';
    select * into v_poa_bundle from public.legal_bundle_versions
      where id=v_contract.legal_bundle_version_id and company_id=v_contract.company_id for share;
    if not found or v_poa_bundle.status<>'published' or v_poa_bundle.locked_at is null then
      raise exception using errcode='23514',message='poa_legal_document_invalid';
    end if;
    -- Exact immutable producer formats; never accept either checksum merely
    -- because it matches. V5 includes title+LF; known historical V4 did not.
    if v_poa_bundle.rendered_snapshot->>'schema'='gridex_legal_bundle_v5' then
      v_legal_document_hash:=encode(extensions.digest(convert_to(v_poa_doc.title||E'\n'||v_poa_doc.rendered_body,'UTF8'),'sha256'),'hex');
    elsif v_poa_bundle.rendered_snapshot->>'schema'='gridex_legal_bundle_v4' then
      v_legal_document_hash:=encode(extensions.digest(convert_to(v_poa_doc.rendered_body,'UTF8'),'sha256'),'hex');
    elsif jsonb_typeof(v_poa_bundle.rendered_snapshot)='object' and not (v_poa_bundle.rendered_snapshot ? 'schema')
      and v_poa_bundle.legacy_legal_bundle_id is not null and v_poa_doc.legacy_legal_text_version_id is not null
      and jsonb_typeof(v_poa_bundle.rendered_snapshot->'documents')='array'
      and not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(v_poa_bundle.rendered_snapshot->'documents')='array' then v_poa_bundle.rendered_snapshot->'documents' else '[]'::jsonb end) x
        where jsonb_typeof(x) is distinct from 'object' or jsonb_typeof(x->'module_key') is distinct from 'string' or x->>'module_key'='')
      and (select count(*)=1 and bool_and(jsonb_typeof(x->'legacy_id')='string'
          and jsonb_typeof(x->'body_sha256')='string' and jsonb_typeof(x->'title')='string'
          and x->>'legacy_id'=v_poa_doc.legacy_legal_text_version_id::text
          and x->>'body_sha256'=v_poa_doc.content_sha256 and x->>'title'=v_poa_doc.title)
        from jsonb_array_elements(case when jsonb_typeof(v_poa_bundle.rendered_snapshot->'documents')='array' then v_poa_bundle.rendered_snapshot->'documents' else '[]'::jsonb end) x
        where x->>'module_key'=v_poa_doc.module_key) is true then
      v_legal_document_hash:=encode(extensions.digest(convert_to(v_poa_doc.rendered_body,'UTF8'),'sha256'),'hex');
    else
      raise exception using errcode='23514',message='poa_legal_document_format_unsupported';
    end if;
    if nullif(btrim(v_poa_doc.rendered_body),'') is null or cardinality(v_poa_doc.unresolved_variables)<>0
      or v_legal_document_hash is distinct from v_poa_doc.content_sha256 then
      raise exception using errcode='23514',message='poa_legal_document_invalid';
    end if;
  elsif cardinality(coalesce(p_poa_scopes,'{}'::text[]))<>0 then
    raise exception using errcode='22023',message='poa_scopes_without_consent';
  end if;

  -- Capture one actual acceptance instant after all blocking locks and validations.
  -- Reuse it for the signature, acceptance/evidence, signed/used timestamps and event.
  v_accepted_at:=clock_timestamp();
  if v_request.expires_at<=v_accepted_at then
    raise exception using errcode='55000',message='signature_link_expired';
  end if;

  if coalesce(p_poa_accepted,false) then
    v_poa_id:=gen_random_uuid();
    v_verifier:=public.gridex_new_public_resource_reference('poa_verification');
    -- The validity staff froze on this request (20261219260000); none = signing day + 12 months.
    v_validity:=public.gridex_poa_validity_resolve_v1(v_request.poa_validity_choice,(v_accepted_at at time zone 'Europe/Stockholm')::date);
    v_valid_from:=(v_validity->>'valid_from')::date;
    v_valid_to:=(v_validity->>'valid_to')::date;
    v_poa_snapshot:=jsonb_build_object(
      'schema','ops_online_poa_v1','power_of_attorney_id',v_poa_id,'signature_request_id',v_request.id,
      'company_id',v_contract.company_id,'customer_id',v_contract.customer_id,'customer_site_id',v_site_id,
      'customer_contract_id',v_contract.id,'accepted_at',v_accepted_at,'scopes',to_jsonb(p_poa_scopes),
      'valid_from',v_valid_from,'valid_to',v_valid_to,'validity',v_validity->'choice','verification_reference',v_verifier,
      'customer',jsonb_build_object('name',v_signer_name,'identity',v_signer_identity),
      'legal_bundle_version_id',v_contract.legal_bundle_version_id,'legal_bundle_version_document_id',v_poa_doc.id,
      'document_hash',v_poa_doc.content_sha256,
      'legal_text',jsonb_build_object('id',v_poa_doc.id,'title',v_poa_doc.title,'version',v_poa_doc.template_version,
        'body',v_poa_doc.rendered_body,'content_sha256',v_poa_doc.content_sha256),
      'request_evidence',jsonb_build_object('ip_address',p_signer_ip,'ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000)));
  end if;

  v_signature:=jsonb_build_object(
    'schema','gridex_online_contract_signature_v2','company_id',v_contract.company_id,'customer_id',v_contract.customer_id,
    'contract_id',v_contract.id,'signature_request_id',v_request.id,'channel',v_request.channel,'accepted_at',v_accepted_at,
    'recipient_email',v_request.recipient_email,'contract_number',v_contract.contract_number,'offer_reference',v_contract.offer_reference,
    'contract_publication_version_id',v_contract.contract_publication_version_id,'contract_product_version_id',v_contract.contract_product_version_id,
    'price_plan_version_id',v_contract.price_plan_version_id,'legal_bundle_version_id',v_contract.legal_bundle_version_id,
    'contract_price_snapshot_id',v_contract.contract_price_snapshot_id,'pricing_snapshot_sha256',v_price.snapshot_hash,
    'legal_versions',v_legal_versions,'tenant_communication_snapshot_sha256',v_contract.tenant_communication_snapshot_sha256,
    'customer_identity_snapshot',jsonb_strip_nulls(jsonb_build_object(
      'customer_id',v_customer.id,'customer_number',coalesce(v_contract.customer_number,v_customer.customer_number),
      'email',v_customer.email,'customer_type',v_customer.customer_type,
      'full_name',coalesce(nullif(btrim(v_request.metadata->>'customer_full_name'),''),
        nullif(btrim(v_customer.full_name),''),nullif(btrim(v_customer.company_name),''),
        nullif(btrim(concat_ws(' ',v_customer.first_name,v_customer.last_name)),''))
    )),
    'power_of_attorney_snapshot',v_poa_snapshot,
    'request_evidence',jsonb_build_object('ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000))
  );
  v_signature_hash:=encode(extensions.digest(convert_to(v_signature::text,'UTF8'),'sha256'),'hex');
  v_acceptance:=jsonb_build_object(
    'schema','gridex_contract_acceptance_v2','signature_request_id',v_request.id,'contract_id',v_contract.id,
    'accepted_at',v_signature->>'accepted_at','channel',v_request.channel,'signing_method','secure_link_click',
    'signature_snapshot_sha256',v_signature_hash,'pricing_snapshot_sha256',v_price.snapshot_hash,'legal_versions',v_legal_versions,
    'power_of_attorney_snapshot',v_poa_snapshot
  );
  v_acceptance_hash:=encode(extensions.digest(convert_to(v_acceptance::text,'UTF8'),'sha256'),'hex');

  insert into public.customer_legal_acceptances(
    company_id,customer_id,contract_id,acceptance_type,legal_text_version_id,
    legal_bundle_version_document_id,legal_module_key,legal_document_version,legal_document_sha256,
    accepted_at,accepted_ip_hash,accepted_user_agent,source,snapshot,metadata
  )
  select v_contract.company_id,v_contract.customer_id,v_contract.id,
    case public.gridex_legacy_legal_type_for_module(d.module_key)
      when 'privacy_policy' then 'privacy_policy' when 'withdrawal' then 'withdrawal_info'
      when 'power_of_attorney' then 'power_of_attorney' when 'price_terms' then 'price_snapshot' else 'terms' end,
    null,d.id,d.module_key,coalesce(d.template_version,left(d.content_sha256,12)),d.content_sha256,
    (v_signature->>'accepted_at')::timestamptz,p_signed_ip_hash,left(p_signed_user_agent,1000),'customer_portal',
    jsonb_build_object('signature_request_id',v_request.id,'signature_snapshot_sha256',v_signature_hash),
    jsonb_build_object('channel',v_request.channel,'pricing_snapshot_sha256',v_price.snapshot_hash)
  from public.legal_bundle_version_documents d where d.legal_bundle_version_id=v_contract.legal_bundle_version_id
    and (d.module_key<>'power_of_attorney' or coalesce(p_poa_accepted,false))
  on conflict do nothing;

  insert into public.customer_contract_acceptances(
    company_id,customer_contract_id,contract_publication_version_id,accepted_at,channel,signing_method,
    ip_hash,user_agent,customer_identity_snapshot,power_of_attorney_snapshot,acceptance_snapshot,acceptance_sha256
  ) values(
    v_contract.company_id,v_contract.id,v_contract.contract_publication_version_id,(v_signature->>'accepted_at')::timestamptz,
    v_request.channel,'secure_link_click',p_signed_ip_hash,left(p_signed_user_agent,1000),
    v_signature->'customer_identity_snapshot',
    v_poa_snapshot,v_acceptance,v_acceptance_hash
  ) on conflict (customer_contract_id,acceptance_sha256) do nothing;

  insert into public.customer_contract_evidence(company_id,customer_contract_id,evidence_type,evidence_snapshot,evidence_sha256,captured_at)
  values(v_contract.company_id,v_contract.id,'online_acceptance',v_signature,v_signature_hash,(v_signature->>'accepted_at')::timestamptz)
  on conflict (customer_contract_id,evidence_type,evidence_sha256) do nothing;

  select coalesce(v_customer.customer_type,'private') into v_customer_type;
  select exists(select 1 from public.legal_bundle_version_documents d where d.legal_bundle_version_id=v_contract.legal_bundle_version_id and d.module_key in ('withdrawal','withdrawal_right','withdrawal_form','distance_contract_information','pre_contract_information')) into v_withdrawal_required;
  v_withdrawal_deadline:=case when v_customer_type='private' and v_withdrawal_required then ((((v_signature->>'accepted_at')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date+15)::timestamp AT TIME ZONE 'Europe/Stockholm')
    -interval '1 microsecond' else null end;

  update public.customer_contracts set
    status='signed',signed_at=(v_signature->>'accepted_at')::timestamptz,
    snapshot_hash=v_price.snapshot_hash,
    is_distance_agreement=true,withdrawal_deadline_at=v_withdrawal_deadline,
    legal_versions_snapshot=v_legal_versions,signature_snapshot=v_signature,signature_snapshot_sha256=v_signature_hash,
    signed_ip_hash=p_signed_ip_hash,signed_user_agent=left(p_signed_user_agent,1000),locked_at=(v_signature->>'accepted_at')::timestamptz,
    lifecycle_stage='agreement_signed',signed_version=coalesce(terms_version,contract_version,'v1'),terms_signed_version=coalesce(terms_version,'v1'),
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('signature_status','signed','signature_method','secure_link_click','signature_request_id',v_request.id,'signature_snapshot_sha256',v_signature_hash,'pricing_snapshot_sha256',v_price.snapshot_hash),
    updated_at=now()
  where id=v_contract.id and company_id=v_contract.company_id
  returning * into v_contract;

  update public.customer_contract_signature_requests set used_at=(v_signature->>'accepted_at')::timestamptz where id=v_request.id;

  v_event:=public.gridex_record_customer_contract_event_v1(
    v_contract.company_id,v_contract.id,v_contract.customer_id,'signed',(v_signature->>'accepted_at')::timestamptz,
    'Avtal signerat online via säker engångslänk',
    jsonb_build_object('signature_request_id',v_request.id,'signature_snapshot_sha256',v_signature_hash,'pricing_snapshot_sha256',v_price.snapshot_hash,'channel',v_request.channel),
    null,null,
    encode(extensions.digest(convert_to((v_request.id::text||':signed'),'UTF8'),'sha256'),'hex')
  );

  if v_poa_id is not null then
    v_poa_evidence:=jsonb_build_object('source','ops_online_signature','capture_type','structured_complete',
      'capture_source','actual_signing_request','signature_request_id',v_request.id,'signature_snapshot_sha256',v_signature_hash,
      'accepted_at',v_accepted_at,'verification_reference',v_verifier,'ip_address',p_signer_ip,'ip_address_source','signer_reported',
      'user_agent',left(p_signed_user_agent,1000),'legal_bundle_version_document_id',v_poa_doc.id,
      'legal_document_sha256',v_poa_doc.content_sha256,'validity_choice',v_validity->'choice');
    insert into public.powers_of_attorney(id,company_id,customer_id,site_id,customer_site_id,contract_id,customer_contract_id,
      scope,status,signed_at,accepted_at,valid_from,valid_to,valid_until,source,accepted_source,method,
      signer_name,signer_identity_number,customer_number,accepted_ip,accepted_ip_hash,accepted_user_agent,
      legal_bundle_version_document_id,fullmakt_snapshot,signed_scope_snapshot,scope_summary,evidence_payload,reference,metadata)
    values(v_poa_id,v_contract.company_id,v_contract.customer_id,v_site_id,v_site_id,v_contract.id,v_contract.id,
      'supplier_switch','signed',v_accepted_at,v_accepted_at,v_valid_from,v_valid_to,v_valid_to,'ops_online_signature','ops_online_signature','secure_link_click',
      v_signer_name,v_signer_identity,v_customer.customer_number,p_signer_ip,
      encode(extensions.digest(convert_to(p_signer_ip,'UTF8'),'sha256'),'hex'),left(p_signed_user_agent,1000),
      v_poa_doc.id,v_poa_snapshot,to_jsonb(p_poa_scopes),jsonb_build_object('scopes',to_jsonb(p_poa_scopes)),
      v_poa_evidence,v_verifier,jsonb_build_object('online_signature_archive_pending',true,'signature_request_id',v_request.id));
    -- The existing date synchronizer runs on INSERT. Explicitly preserve the
    -- displayed inclusive last Swedish calendar day without changing its dates.
    update public.powers_of_attorney set expires_at=((v_valid_to+1)::timestamp at time zone 'Europe/Stockholm')
      where id=v_poa_id and company_id=v_contract.company_id and customer_id=v_contract.customer_id;
    foreach v_scope in array p_poa_scopes loop
      insert into public.power_of_attorney_scopes(company_id,power_of_attorney_id,customer_id,site_id,customer_contract_id,
        scope_type,status,is_active,valid_from,valid_to,metadata)
      values(v_contract.company_id,v_poa_id,v_contract.customer_id,v_site_id,v_contract.id,
        v_scope,'active',true,v_valid_from,v_valid_to,jsonb_build_object('source','ops_online_signature','signature_request_id',v_request.id));
    end loop;
  end if;
  -- Signed-trigger enqueue and this hold commit atomically. No worker can
  -- observe the intermediate queued state. Never overwrite another review.
  update public.customer_operation_jobs set
    status=case when v_poa_id is null then 'needs_review' else 'blocked' end,
    review_reason_code=case when v_poa_id is null then 'poa_not_granted' else 'poa_archive_pending' end,
    last_error=case when v_poa_id is null then 'Ingen fullmakt har godkänts. Granska fullmaktsunderlaget innan leverantörsbytet fortsätter.'
      else 'Fullmaktens privata PDF förbereds. Leverantörsbytet väntar på verifierat originalarkiv.' end,
    payload=coalesce(payload,'{}'::jsonb)||jsonb_build_object('online_poa_id',v_poa_id,'signature_request_id',v_request.id),
    updated_at=now()
  where company_id=v_contract.company_id and customer_id=v_contract.customer_id
    and idempotency_key='contract-signed:'||v_contract.id::text and job_type='start_supplier_switch'
    and status='queued' and payload->>'contract_id'=v_contract.id::text;

  return public.gridex_get_customer_contract_signature_receipt_v1(p_token_hash)
    || jsonb_build_object('already_signed',false,'withdrawal_deadline_at',v_withdrawal_deadline,'power_of_attorney_id',v_poa_id);
end
$_$;
REVOKE ALL ON FUNCTION public.gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text) TO service_role;

commit;
