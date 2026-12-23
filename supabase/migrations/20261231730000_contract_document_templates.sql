-- Company contract templates (avtalsmallar) with merge fields: step A of
-- quality/audits/samlad-atgardsplan-20261219/avtalsmallar-plan.md.
--
-- * contract_document_templates: one template per company, product and
--   customer kind (owner decisions 2026-12-20 add fastpris and timpris).
-- * contract_document_template_versions: draft, published or superseded
--   versions of the template text (lib/contract-documents/format.ts), with
--   body_sha256 = sha256(source_text) and the field and checkbox keys found in
--   the text. company_id equals the template's (composite foreign key).
-- * A published version is immutable: content and deletes are refused by a
--   trigger. The only later change is published -> superseded, made by the
--   publish function when a newer version is published. At most one published
--   (and one draft) version per template.
-- * RLS: members of the company read its rows (gridex_can_read_company). No
--   write grants: writes go through the SECURITY DEFINER functions below,
--   callable only by service_role, each taking an actor that must be an active
--   owner of the company (company_memberships.membership_role = 'owner';
--   owner decision 1, 2026-12-20).
-- * Publish takes the draft version id and the validation hash computed by
--   lib/contract-documents/validate.ts. The server re-checks what it can:
--   non-empty text, body hash, key arrays equal to the keys in the text,
--   villkor.accept, the customer signature block, the dynamic-price consent
--   for kvartspris/timpris, the fullmakt checkboxes for business, and the
--   withdrawal section and early-start checkbox (for private customers, and
--   for sole traders in business templates; owner decision 3), and recomputes the validation
--   hash from the stored version. It supersedes the previous published version
--   and writes audit_logs rows.
-- Forward only; changes no existing table, function or trigger.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table public.contract_document_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  product_key text not null check (product_key in
    ('kvartspris', 'rorligt_manadspris', 'mixpris_fast', 'mixpris_forvaltat', 'fastpris', 'timpris')),
  customer_kind text not null check (customer_kind in ('private', 'business')),
  title text not null check (length(btrim(title)) between 1 and 200),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint contract_document_templates_company_product_kind_key unique (company_id, product_key, customer_kind),
  constraint contract_document_templates_id_company_key unique (id, company_id)
);

create table public.contract_document_template_versions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null,
  company_id uuid not null,
  version_number integer not null check (version_number >= 1),
  source_text text not null check (length(source_text) <= 200000),
  body_sha256 text not null check (body_sha256 ~ '^[0-9a-f]{64}$'),
  field_keys text[] not null default '{}'::text[],
  checkbox_keys text[] not null default '{}'::text[],
  status text not null default 'draft' check (status in ('draft', 'published', 'superseded')),
  validation_sha256 text check (validation_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  published_by uuid,
  published_at timestamptz,
  superseded_at timestamptz,
  superseded_by_version_id uuid references public.contract_document_template_versions(id),
  constraint contract_document_template_versions_template_company_fk foreign key (template_id, company_id)
    references public.contract_document_templates(id, company_id),
  constraint contract_document_template_versions_number_key unique (company_id, template_id, version_number),
  constraint contract_document_template_versions_published_shape check (
    (status = 'draft') = (published_at is null and published_by is null and validation_sha256 is null)),
  constraint contract_document_template_versions_superseded_shape check (
    (status = 'superseded') = (superseded_at is not null and superseded_by_version_id is not null))
);
create unique index contract_document_template_versions_one_published
  on public.contract_document_template_versions (company_id, template_id) where status = 'published';
create unique index contract_document_template_versions_one_draft
  on public.contract_document_template_versions (company_id, template_id) where status = 'draft';
create index contract_document_template_versions_company_idx
  on public.contract_document_template_versions (company_id, template_id, version_number desc);

comment on table public.contract_document_templates is
  'Company contract template per product and customer kind (20261219730000). Writes only through gridex_contract_document_template_*_v1.';
comment on table public.contract_document_template_versions is
  'Versions of a company contract template; published versions are immutable (20261219730000).';

alter table public.contract_document_templates enable row level security;
alter table public.contract_document_templates force row level security;
alter table public.contract_document_template_versions enable row level security;
alter table public.contract_document_template_versions force row level security;
revoke all on table public.contract_document_templates from public, anon, authenticated, service_role;
revoke all on table public.contract_document_template_versions from public, anon, authenticated, service_role;
grant select on table public.contract_document_templates to authenticated, service_role;
grant select on table public.contract_document_template_versions to authenticated, service_role;

create policy contract_document_templates_company_read on public.contract_document_templates
  for select to authenticated using (public.gridex_can_read_company(company_id));
create policy contract_document_template_versions_company_read on public.contract_document_template_versions
  for select to authenticated using (public.gridex_can_read_company(company_id));

-- Template identity never changes.
create function public.gridex_contract_document_template_guard_v1()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $$
begin
  if new.id <> old.id or new.company_id <> old.company_id or new.product_key <> old.product_key
    or new.customer_kind <> old.customer_kind or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception using errcode = '23514', message = 'contract_document_template_identity_immutable';
  end if;
  return new;
end $$;
revoke all on function public.gridex_contract_document_template_guard_v1() from public, anon, authenticated;
create trigger contract_document_templates_guard
  before update on public.contract_document_templates
  for each row execute function public.gridex_contract_document_template_guard_v1();

-- Versions start as drafts. A draft may be edited; only the publish function
-- turns it into a published version. A published version is immutable except
-- published -> superseded by the publish function; superseded versions and
-- published versions cannot be deleted.
create function public.gridex_contract_document_template_version_guard_v1()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception using errcode = '23514', message = 'contract_document_template_version_must_start_as_draft';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception using errcode = '23514', message = 'contract_document_template_version_immutable';
    end if;
    return old;
  end if;
  if new.id <> old.id or new.template_id <> old.template_id or new.company_id <> old.company_id
    or new.version_number <> old.version_number or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception using errcode = '23514', message = 'contract_document_template_version_identity_immutable';
  end if;
  if old.status = 'draft' and new.status = 'draft' then
    return new;
  end if;
  if old.status = 'draft' and new.status = 'published'
    and current_setting('gridex.contract_document_template_publish', true) = old.id::text
    and (new.source_text, new.body_sha256, new.field_keys, new.checkbox_keys)
      is not distinct from (old.source_text, old.body_sha256, old.field_keys, old.checkbox_keys) then
    return new;
  end if;
  if old.status = 'published' and new.status = 'superseded'
    and current_setting('gridex.contract_document_template_supersede', true) = old.id::text
    and (new.source_text, new.body_sha256, new.field_keys, new.checkbox_keys, new.validation_sha256,
         new.published_by, new.published_at, new.updated_by, new.updated_at)
      is not distinct from (old.source_text, old.body_sha256, old.field_keys, old.checkbox_keys, old.validation_sha256,
         old.published_by, old.published_at, old.updated_by, old.updated_at) then
    return new;
  end if;
  if old.status = 'draft' then
    raise exception using errcode = '23514', message = 'contract_document_template_publish_requires_rpc';
  end if;
  raise exception using errcode = '23514', message = 'contract_document_template_version_immutable';
end $$;
revoke all on function public.gridex_contract_document_template_version_guard_v1() from public, anon, authenticated;
create trigger contract_document_template_versions_guard
  before insert or update or delete on public.contract_document_template_versions
  for each row execute function public.gridex_contract_document_template_version_guard_v1();

-- The keys in a template text, with the same patterns as
-- extractContractTemplateKeys (lib/contract-documents/format.ts): sorted
-- (COLLATE "C") and distinct. p_kind is 'field' or 'checkbox'.
create function public.gridex_contract_document_template_keys_v1(p_source text, p_kind text)
returns text[] language sql immutable
set search_path = pg_catalog, pg_temp as $$
  select coalesce(array_agg(keys.k order by keys.k collate "C"), '{}'::text[])
  from (
    select distinct m[1] as k
    from regexp_matches(coalesce(p_source, ''),
      case p_kind when 'field' then '\{\{([a-z]+\.[a-z_]+)\}\}' else '(?:^|\n)[ \t]*\[ \] ([a-z]+\.[a-z_]+):' end, 'g') as m
  ) keys
$$;
revoke all on function public.gridex_contract_document_template_keys_v1(text, text) from public, anon, authenticated;

-- The validation hash of contractTemplateValidationSha256 (validate.ts).
create function public.gridex_contract_document_template_validation_sha256_v1(
  p_product_key text, p_customer_kind text, p_body_sha256 text, p_field_keys text[], p_checkbox_keys text[])
returns text language sql immutable
set search_path = pg_catalog, pg_temp as $$
  select encode(sha256(convert_to(concat_ws(E'\n', 'gridex-contract-document-validation-v1', p_product_key, p_customer_kind,
    p_body_sha256, array_to_string(p_field_keys, ','), array_to_string(p_checkbox_keys, ',')), 'UTF8')), 'hex')
$$;
revoke all on function public.gridex_contract_document_template_validation_sha256_v1(text, text, text, text[], text[])
  from public, anon, authenticated;

-- Owner decision 1 (2026-12-20): only an active owner of the company edits and
-- publishes its templates. The company must be active or onboarding.
create function public.gridex_contract_document_template_require_owner_v1(p_company_id uuid, p_actor_user_id uuid)
returns void language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_document_template_service_role_required';
  end if;
  if p_company_id is null or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'contract_document_template_scope_required';
  end if;
  if not exists (select 1 from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding')) then
    raise exception using errcode = '55000', message = 'contract_document_template_company_not_operational';
  end if;
  if not exists (
    select 1 from public.company_memberships m
    where m.company_id = p_company_id and m.user_id = p_actor_user_id
      and m.membership_role = 'owner' and m.status = 'active' and coalesce(m.is_active, false)
      and m.disabled_at is null and m.removed_at is null and m.suspended_at is null) then
    raise exception using errcode = '42501', message = 'contract_document_template_owner_required';
  end if;
end $$;
revoke all on function public.gridex_contract_document_template_require_owner_v1(uuid, uuid) from public, anon, authenticated;

create function public.gridex_contract_document_template_audit_v1(
  p_version public.contract_document_template_versions, p_template public.contract_document_templates,
  p_action text, p_actor uuid, p_previous_status text, p_new_status text, p_metadata jsonb default '{}'::jsonb)
returns void language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
begin
  insert into public.audit_logs(company_id, actor_user_id, actor_type, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_version.company_id, p_actor, 'user', 'contract_document_template_version', p_version.id::text, p_action,
    case when p_previous_status is null then null else jsonb_build_object('status', p_previous_status) end,
    case when p_new_status is null then null else jsonb_build_object('status', p_new_status) end,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'template_id', p_template.id, 'product_key', p_template.product_key, 'customer_kind', p_template.customer_kind,
      'version_number', p_version.version_number, 'body_sha256', p_version.body_sha256, 'source', 'contract_document_template'),
    gen_random_uuid()::text, 'contract-document-template:' || p_template.id::text,
    'contract_document_template_version', p_version.id::text, p_previous_status, p_new_status);
end $$;
revoke all on function public.gridex_contract_document_template_audit_v1(public.contract_document_template_versions,
  public.contract_document_templates, text, uuid, text, text, jsonb) from public, anon, authenticated;

create function public.gridex_contract_document_template_save_draft_v1(
  p_company_id uuid, p_actor_user_id uuid, p_product_key text, p_customer_kind text, p_title text,
  p_source_text text, p_field_keys text[], p_checkbox_keys text[], p_expected_draft_version_id uuid default null)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_template public.contract_document_templates%rowtype;
  v_version public.contract_document_template_versions%rowtype;
  v_hash text;
  -- One line: runs of whitespace (newlines, tabs) become one space.
  v_title text := btrim(regexp_replace(coalesce(p_title, ''), '[[:space:]]+', ' ', 'g'));
  v_unchanged boolean := false;
begin
  perform public.gridex_contract_document_template_require_owner_v1(p_company_id, p_actor_user_id);
  if p_product_key is null or p_product_key not in
    ('kvartspris', 'rorligt_manadspris', 'mixpris_fast', 'mixpris_forvaltat', 'fastpris', 'timpris') then
    raise exception using errcode = '22023', message = 'contract_document_template_product_invalid';
  end if;
  if p_customer_kind is null or p_customer_kind not in ('private', 'business') then
    raise exception using errcode = '22023', message = 'contract_document_template_kind_invalid';
  end if;
  if length(v_title) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'contract_document_template_title_invalid';
  end if;
  if coalesce(p_source_text, '') !~ '[^[:space:]]' then
    raise exception using errcode = '22023', message = 'contract_document_template_source_empty';
  end if;
  if length(p_source_text) > 200000 then
    raise exception using errcode = '22023', message = 'contract_document_template_source_too_large';
  end if;
  if coalesce(p_field_keys, '{}') is distinct from public.gridex_contract_document_template_keys_v1(p_source_text, 'field')
    or coalesce(p_checkbox_keys, '{}') is distinct from public.gridex_contract_document_template_keys_v1(p_source_text, 'checkbox') then
    raise exception using errcode = '23514', message = 'contract_document_template_keys_mismatch';
  end if;
  v_hash := encode(sha256(convert_to(p_source_text, 'UTF8')), 'hex');

  insert into public.contract_document_templates(company_id, product_key, customer_kind, title, created_by)
  values (p_company_id, p_product_key, p_customer_kind, v_title, p_actor_user_id)
  on conflict (company_id, product_key, customer_kind) do nothing;
  -- Locks the template: saves and publishes of one template are serial.
  select * into v_template from public.contract_document_templates
    where company_id = p_company_id and product_key = p_product_key and customer_kind = p_customer_kind for update;
  if v_template.title <> v_title then
    update public.contract_document_templates set title = v_title, updated_by = p_actor_user_id, updated_at = now()
      where id = v_template.id returning * into v_template;
  end if;

  select * into v_version from public.contract_document_template_versions
    where template_id = v_template.id and status = 'draft' for update;
  if found then
    if p_expected_draft_version_id is not null and p_expected_draft_version_id <> v_version.id then
      raise exception using errcode = '40001', message = 'contract_document_template_draft_conflict';
    end if;
    if v_version.body_sha256 = v_hash then
      v_unchanged := true;
    else
      update public.contract_document_template_versions
        set source_text = p_source_text, body_sha256 = v_hash, field_keys = coalesce(p_field_keys, '{}'),
            checkbox_keys = coalesce(p_checkbox_keys, '{}'), updated_by = p_actor_user_id, updated_at = now()
        where id = v_version.id returning * into v_version;
    end if;
  else
    if p_expected_draft_version_id is not null then
      raise exception using errcode = '40001', message = 'contract_document_template_draft_conflict';
    end if;
    insert into public.contract_document_template_versions(template_id, company_id, version_number, source_text, body_sha256,
      field_keys, checkbox_keys, created_by, updated_by)
    values (v_template.id, p_company_id,
      coalesce((select max(version_number) from public.contract_document_template_versions where template_id = v_template.id), 0) + 1,
      p_source_text, v_hash, coalesce(p_field_keys, '{}'), coalesce(p_checkbox_keys, '{}'), p_actor_user_id, p_actor_user_id)
    returning * into v_version;
  end if;
  if not v_unchanged then
    perform public.gridex_contract_document_template_audit_v1(v_version, v_template, 'contract_document_template.draft_saved',
      p_actor_user_id, null, 'draft', '{}'::jsonb);
  end if;
  return jsonb_build_object('template_id', v_template.id, 'version_id', v_version.id, 'version_number', v_version.version_number,
    'status', v_version.status, 'body_sha256', v_version.body_sha256, 'unchanged', v_unchanged);
end $$;
revoke all on function public.gridex_contract_document_template_save_draft_v1(uuid, uuid, text, text, text, text, text[], text[], uuid)
  from public, anon, authenticated;
grant execute on function public.gridex_contract_document_template_save_draft_v1(uuid, uuid, text, text, text, text, text[], text[], uuid)
  to service_role;

create function public.gridex_contract_document_template_publish_v1(
  p_company_id uuid, p_actor_user_id uuid, p_version_id uuid, p_validation_sha256 text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_version public.contract_document_template_versions%rowtype;
  v_template public.contract_document_templates%rowtype;
  v_previous public.contract_document_template_versions%rowtype;
  v_has_previous boolean := false;
  v_fields text[];
  v_checkboxes text[];
begin
  perform public.gridex_contract_document_template_require_owner_v1(p_company_id, p_actor_user_id);
  if p_version_id is null or coalesce(p_validation_sha256, '') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'contract_document_template_publish_input_invalid';
  end if;
  select * into v_version from public.contract_document_template_versions where id = p_version_id and company_id = p_company_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'contract_document_template_version_not_found';
  end if;
  select * into v_template from public.contract_document_templates
    where id = v_version.template_id and company_id = p_company_id for update;
  select * into v_version from public.contract_document_template_versions where id = p_version_id for update;
  if v_version.status = 'published' and v_version.validation_sha256 = p_validation_sha256 then
    return jsonb_build_object('template_id', v_template.id, 'version_id', v_version.id, 'version_number', v_version.version_number,
      'status', v_version.status, 'body_sha256', v_version.body_sha256, 'published_at', v_version.published_at,
      'superseded_version_id', null, 'already_published', true);
  end if;
  if v_version.status <> 'draft' then
    raise exception using errcode = '23514', message = 'contract_document_template_not_draft';
  end if;

  -- What the server can re-check without the TypeScript parser.
  v_fields := public.gridex_contract_document_template_keys_v1(v_version.source_text, 'field');
  v_checkboxes := public.gridex_contract_document_template_keys_v1(v_version.source_text, 'checkbox');
  if v_version.source_text !~ '[^[:space:]]'
    or v_version.body_sha256 <> encode(sha256(convert_to(v_version.source_text, 'UTF8')), 'hex')
    or v_version.field_keys is distinct from v_fields or v_version.checkbox_keys is distinct from v_checkboxes then
    raise exception using errcode = '23514', message = 'contract_document_template_keys_mismatch';
  end if;
  if not ('villkor.accept' = any(v_checkboxes))
    or v_version.source_text !~ '(^|\n)[ \t]*\[\[underskrift:kund\]\][ \t\r]*(\n|$)'
    or (v_template.product_key = 'kvartspris' and not ('samtycke.kvartspris' = any(v_checkboxes)))
    or (v_template.product_key = 'timpris' and not ('samtycke.timpris' = any(v_checkboxes)))
    or (v_template.customer_kind = 'business'
        and not (array['fullmakt.information', 'fullmakt.byte']::text[] <@ v_checkboxes))
    or not ('anger.tidig_start' = any(v_checkboxes))
    or v_version.source_text !~ '(^|\n)[ \t]*\{\{#om[ \t]+angerratt\}\}[ \t\r]*(\n|$)' then
    raise exception using errcode = '23514', message = 'contract_document_template_required_content_missing';
  end if;
  if p_validation_sha256 <> public.gridex_contract_document_template_validation_sha256_v1(v_template.product_key,
      v_template.customer_kind, v_version.body_sha256, v_fields, v_checkboxes) then
    raise exception using errcode = '23514', message = 'contract_document_template_validation_mismatch';
  end if;

  select * into v_previous from public.contract_document_template_versions
    where template_id = v_template.id and status = 'published' for update;
  v_has_previous := found;
  if v_has_previous then
    perform set_config('gridex.contract_document_template_supersede', v_previous.id::text, true);
    update public.contract_document_template_versions
      set status = 'superseded', superseded_at = clock_timestamp(), superseded_by_version_id = v_version.id
      where id = v_previous.id returning * into v_previous;
    perform set_config('gridex.contract_document_template_supersede', '', true);
    perform public.gridex_contract_document_template_audit_v1(v_previous, v_template, 'contract_document_template.superseded',
      p_actor_user_id, 'published', 'superseded', jsonb_build_object('superseded_by_version_id', v_version.id));
  end if;
  perform set_config('gridex.contract_document_template_publish', v_version.id::text, true);
  update public.contract_document_template_versions
    set status = 'published', published_by = p_actor_user_id, published_at = clock_timestamp(),
        validation_sha256 = p_validation_sha256
    where id = v_version.id returning * into v_version;
  perform set_config('gridex.contract_document_template_publish', '', true);
  perform public.gridex_contract_document_template_audit_v1(v_version, v_template, 'contract_document_template.published',
    p_actor_user_id, 'draft', 'published', jsonb_build_object('validation_sha256', p_validation_sha256,
      'superseded_version_id', case when v_has_previous then v_previous.id end));
  return jsonb_build_object('template_id', v_template.id, 'version_id', v_version.id, 'version_number', v_version.version_number,
    'status', v_version.status, 'body_sha256', v_version.body_sha256, 'published_at', v_version.published_at,
    'superseded_version_id', case when v_has_previous then v_previous.id end, 'already_published', false);
end $$;
revoke all on function public.gridex_contract_document_template_publish_v1(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.gridex_contract_document_template_publish_v1(uuid, uuid, uuid, text) to service_role;

-- The company's published template for a product and kind, or null.
create function public.gridex_contract_document_template_get_published_v1(
  p_company_id uuid, p_product_key text, p_customer_kind text)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_result jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_document_template_service_role_required';
  end if;
  if p_company_id is null or p_product_key is null or p_customer_kind is null then
    raise exception using errcode = '22023', message = 'contract_document_template_scope_required';
  end if;
  select jsonb_build_object('template_id', t.id, 'company_id', t.company_id, 'product_key', t.product_key,
      'customer_kind', t.customer_kind, 'title', t.title, 'version_id', v.id, 'version_number', v.version_number,
      'source_text', v.source_text, 'body_sha256', v.body_sha256, 'field_keys', to_jsonb(v.field_keys),
      'checkbox_keys', to_jsonb(v.checkbox_keys), 'validation_sha256', v.validation_sha256,
      'published_by', v.published_by, 'published_at', v.published_at)
    into v_result
  from public.contract_document_templates t
  join public.contract_document_template_versions v on v.template_id = t.id and v.company_id = t.company_id
  where t.company_id = p_company_id and t.product_key = p_product_key and t.customer_kind = p_customer_kind
    and v.status = 'published';
  return v_result;
end $$;
revoke all on function public.gridex_contract_document_template_get_published_v1(uuid, text, text) from public, anon, authenticated;
grant execute on function public.gridex_contract_document_template_get_published_v1(uuid, text, text) to service_role;

commit;
