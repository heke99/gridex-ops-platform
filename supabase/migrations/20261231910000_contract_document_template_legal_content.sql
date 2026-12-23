-- Avtalsmallar: a company's own template must hold the content the law requires (ellagen (1997:857)
-- 9 kap. 17 §; from 2027-01-01 elmarknadslagen (2026:1281) 12 kap. 14 §; distansavtalslagen
-- (2005:59) 2 kap.). Replaces the publish function of 20261231730000 with the same body and one more
-- check: the company's phone and website and the [[avsnitt:…]] markers. Published versions are not
-- changed here; one that lacks the content is refused when a new contract is about to be sent, until
-- the company updates it from the starter template and publishes again. No data is written.
begin;

create or replace function public.gridex_contract_document_template_publish_v1(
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
  v_sections text[];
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
  -- Content the law requires in every company template: the company's website and phone number, and
  -- the marked sections. forlangning and fortida_uppsagning depend on the contract's term and are
  -- checked by validate.ts, which also checks that each section has text and is always shown.
  v_sections := array['leverans', 'avtalets_ingaende', 'avtalstid', 'uppsagning', 'fakturering', 'ersattning',
    'information', 'klagomal', 'tvist', 'prisandring', 'angerfunktion', 'angerblankett'];
  if v_template.product_key in ('kvartspris', 'timpris', 'fastpris', 'mixpris_fast') then
    v_sections := v_sections || 'risker'::text;
  end if;
  if not (array['bolag.telefon', 'bolag.webb']::text[] <@ v_fields)
    or exists (select 1 from unnest(v_sections) as section(key)
      where v_version.source_text !~ ('(^|\n)[ \t]*\[\[avsnitt:' || section.key || '\]\][ \t\r]*(\n|$)')) then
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

commit;
