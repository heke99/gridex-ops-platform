-- Contract templates (avtalsmallar): the product key portfoljpris for contracts
-- priced 100 % through the managed purchase portfolio (owner request 2026-12-20).
-- Until now contractDocumentProductKey (lib/customer-contracts/documentProduct.ts)
-- had no template for such a contract.
--
-- * contract_document_templates.product_key: the CHECK constraint created inline
--   by 20261219730000 (derived name contract_document_templates_product_key_check)
--   is dropped and re-added under that name with portfoljpris. The lookup below
--   finds the one CHECK constraint on product_key whatever it is called and refuses
--   to run if there is not exactly one. Every existing row satisfies the wider list,
--   so re-adding it only re-checks the table's few rows (one per company, product and
--   kind) under the lock the drop already holds.
-- * gridex_contract_document_template_save_draft_v1 is replaced with the same body
--   and signature; only its product list gains portfoljpris. Grants are re-stated.
-- * The validation hash (gridex_contract_document_template_validation_sha256_v1)
--   takes the product key as plain text and needs no change: it equals
--   contractTemplateValidationSha256 in lib/contract-documents/validate.ts for the
--   new key too. The publish and get_published functions have no product list.
-- * The product list equals CONTRACT_DOCUMENT_PRODUCT_KEYS in
--   lib/contract-documents/registry.ts.
-- Forward only. No RLS policy, grant to authenticated or table data changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare
  v_names text[];
begin
  select coalesce(array_agg(con.conname::text order by con.conname), '{}'::text[]) into v_names
  from pg_constraint con
  where con.conrelid = 'public.contract_document_templates'::regclass
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) like '%product_key%';
  if cardinality(v_names) <> 1 then
    raise exception using errcode = '55000',
      message = 'contract_document_templates_product_key_check_not_unique: ' || array_to_string(v_names, ',');
  end if;
  execute format('alter table public.contract_document_templates drop constraint %I', v_names[1]);
end $$;

alter table public.contract_document_templates
  add constraint contract_document_templates_product_key_check check (product_key in
    ('kvartspris', 'rorligt_manadspris', 'mixpris_fast', 'mixpris_forvaltat', 'fastpris', 'timpris', 'portfoljpris'));

create or replace function public.gridex_contract_document_template_save_draft_v1(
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
    ('kvartspris', 'rorligt_manadspris', 'mixpris_fast', 'mixpris_forvaltat', 'fastpris', 'timpris', 'portfoljpris') then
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

comment on constraint contract_document_templates_product_key_check on public.contract_document_templates is
  'Template products; equals CONTRACT_DOCUMENT_PRODUCT_KEYS in lib/contract-documents/registry.ts (portfoljpris added by 20261219780000).';

commit;
