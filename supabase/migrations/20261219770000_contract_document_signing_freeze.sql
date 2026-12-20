-- Plan 20261219 avtalsmallar, step C: the company's filled contract template is frozen on
-- the signing link it is sent with.
--
-- 1. customer_contract_signature_requests gets the rendered document
--    (lib/contract-documents/render.ts, schema gridex_contract_document_v1) and its three
--    hashes: contract_document, contract_document_sha256, contract_template_version_id and
--    contract_template_body_sha256. Either all four are set or none (a request without a
--    template keeps today's flow). They are set only on insert and never change; the one
--    exception is a qualified Ediel record-retention transition, which may redact them.
-- 2. The insert check (trigger gridex_signature_request_contract_document_guard_v1):
--      - the document's own hash: documentSha256 is the sha256 of the canonical JSON of every
--        other property (gridex_contract_document_canonical_json_v1 is the SQL twin of
--        canonicalJson in render.ts: object keys sorted, no whitespace),
--      - the template version is the currently published version of the same company, with
--        the same body hash, product key and customer kind,
--      - the document names the contract's number, and its customer kind matches the
--        customer (private or not).
-- 3. gridex_queue_customer_contract_signature_command_v3 wraps the v2 command (20261219260000):
--    the document reaches the request v1 inserts through the transaction-local setting
--    gridex.signature_contract_document, as the fullmakt validity does. A new send checks that
--    the contract was not changed after the document was rendered (p_expected_contract_updated_at).
--    A new link revokes the earlier unused links (v1, unchanged) and freezes a new document.
--    A replay returns the request's stored document hash.
-- 4. gridex_signature_request_contract_document_v1(token_hash) returns the frozen document of a
--    signing link for the signing page.
--
-- Nothing existing is replaced: v2 stays as it is for callers without a document. Existing rows
-- keep null in every new column.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- Canonical JSON (the SQL twin of canonicalJson in lib/contract-documents/render.ts).
create function public.gridex_contract_document_canonical_json_v1(p_value jsonb)
returns text language plpgsql immutable strict
set search_path = pg_catalog, pg_temp as $$
declare
  v_out text;
begin
  case jsonb_typeof(p_value)
    when 'object' then
      select '{' || coalesce(string_agg(to_jsonb(e.key)::text || ':' || public.gridex_contract_document_canonical_json_v1(e.value),
          ',' order by e.key collate "C"), '') || '}'
        into v_out from jsonb_each(p_value) e;
    when 'array' then
      select '[' || coalesce(string_agg(public.gridex_contract_document_canonical_json_v1(a.value), ',' order by a.n), '') || ']'
        into v_out from jsonb_array_elements(p_value) with ordinality a(value, n);
    else
      v_out := p_value::text;
  end case;
  return v_out;
end $$;
comment on function public.gridex_contract_document_canonical_json_v1(jsonb) is
  'Canonical JSON of a rendered contract document: object keys sorted (code point order), no whitespace; the twin of canonicalJson in lib/contract-documents/render.ts (20261219770000).';
revoke all on function public.gridex_contract_document_canonical_json_v1(jsonb) from public, anon, authenticated;
grant execute on function public.gridex_contract_document_canonical_json_v1(jsonb) to service_role;

-- ---------------------------------------------------------------------------
alter table public.customer_contract_signature_requests
  add column contract_document jsonb,
  add column contract_document_sha256 text,
  add column contract_template_version_id uuid,
  add column contract_template_body_sha256 text;
alter table public.customer_contract_signature_requests
  add constraint customer_contract_signature_requests_contract_document_shape check (
    (contract_document is null) = (contract_document_sha256 is null)
    and (contract_document is null) = (contract_template_version_id is null)
    and (contract_document is null) = (contract_template_body_sha256 is null)
    and (contract_document is null or jsonb_typeof(contract_document) = 'object')
    and (contract_document_sha256 is null or contract_document_sha256 ~ '^[0-9a-f]{64}$')
    and (contract_template_body_sha256 is null or contract_template_body_sha256 ~ '^[0-9a-f]{64}$'));
comment on column public.customer_contract_signature_requests.contract_document is
  'Avtalsmallar step C: the rendered contract document (gridex_contract_document_v1) the customer signs through this link. Set only on insert; never changes. Null: no company template, today''s flow (20261219770000).';
comment on column public.customer_contract_signature_requests.contract_document_sha256 is
  'documentSha256 of contract_document (sha256 of its canonical JSON without that key). Set only on insert (20261219770000).';
comment on column public.customer_contract_signature_requests.contract_template_version_id is
  'The published contract_document_template_versions row the document was rendered from (20261219770000).';
comment on column public.customer_contract_signature_requests.contract_template_body_sha256 is
  'body_sha256 of that template version (20261219770000).';

create function public.gridex_signature_request_contract_document_guard_v1()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_pending jsonb;
  v_doc jsonb;
  v_template public.contract_document_templates%rowtype;
  v_version public.contract_document_template_versions%rowtype;
  v_contract_number text;
  v_customer_type text;
  v_qualified boolean := false;
begin
  if tg_op = 'UPDATE' then
    if (new.contract_document, new.contract_document_sha256, new.contract_template_version_id, new.contract_template_body_sha256)
       is distinct from (old.contract_document, old.contract_document_sha256, old.contract_template_version_id, old.contract_template_body_sha256) then
      if to_regprocedure('public.ediel_is_qualified_customer_record_transition_v1(text,jsonb,jsonb)') is not null then
        execute 'select public.ediel_is_qualified_customer_record_transition_v1($1,$2,$3)'
          into v_qualified using tg_table_name, to_jsonb(old), to_jsonb(new);
      end if;
      if coalesce(v_qualified, false) then return new; end if;
      raise exception using errcode = '55000', message = 'contract_document_frozen';
    end if;
    return new;
  end if;

  v_pending := nullif(current_setting('gridex.signature_contract_document', true), '')::jsonb;
  if v_pending is not null then
    -- The pending document belongs to exactly one contract; it never attaches to another.
    if v_pending->>'contract_id' is distinct from new.customer_contract_id::text
       or new.contract_document is not null or new.contract_document_sha256 is not null
       or new.contract_template_version_id is not null or new.contract_template_body_sha256 is not null then
      raise exception using errcode = '23514', message = 'contract_document_scope_conflict';
    end if;
    v_doc := v_pending->'document';
    if v_doc is not null and jsonb_typeof(v_doc) = 'object' then
      new.contract_document := v_doc;
      new.contract_document_sha256 := v_doc->>'documentSha256';
      new.contract_template_body_sha256 := v_doc->>'bodySha256';
      begin
        new.contract_template_version_id := (v_doc->>'templateVersionId')::uuid;
      exception when invalid_text_representation then
        raise exception using errcode = '22023', message = 'contract_document_invalid';
      end;
    end if;
  end if;
  if new.contract_document is null then
    if new.contract_document_sha256 is not null or new.contract_template_version_id is not null
       or new.contract_template_body_sha256 is not null then
      raise exception using errcode = '22023', message = 'contract_document_invalid';
    end if;
    return new;
  end if;

  v_doc := new.contract_document;
  if jsonb_typeof(v_doc) is distinct from 'object'
     or v_doc->>'schema' is distinct from 'gridex_contract_document_v1'
     or v_doc->>'documentSha256' is distinct from new.contract_document_sha256
     or v_doc->>'bodySha256' is distinct from new.contract_template_body_sha256
     or v_doc->>'templateVersionId' is distinct from new.contract_template_version_id::text
     or jsonb_typeof(v_doc->'blocks') is distinct from 'array'
     or jsonb_typeof(v_doc->'checkboxes') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'contract_document_invalid';
  end if;
  if encode(sha256(convert_to(public.gridex_contract_document_canonical_json_v1(v_doc - 'documentSha256'), 'UTF8')), 'hex')
     is distinct from new.contract_document_sha256 then
    raise exception using errcode = '22023', message = 'contract_document_hash_mismatch';
  end if;
  select * into v_version from public.contract_document_template_versions
    where id = new.contract_template_version_id and company_id = new.company_id;
  if found then
    select * into v_template from public.contract_document_templates
      where id = v_version.template_id and company_id = new.company_id;
  end if;
  if v_version.id is null or v_template.id is null or v_version.status is distinct from 'published'
     or v_version.body_sha256 is distinct from new.contract_template_body_sha256
     or v_template.product_key is distinct from v_doc->>'productKey'
     or v_template.customer_kind is distinct from v_doc->>'customerKind' then
    raise exception using errcode = '23514', message = 'contract_document_template_not_published';
  end if;
  select c.contract_number, cu.customer_type into v_contract_number, v_customer_type
    from public.customer_contracts c
    join public.customers cu on cu.id = c.customer_id and cu.company_id = c.company_id
    where c.id = new.customer_contract_id and c.company_id = new.company_id and c.customer_id = new.customer_id;
  if not found or v_contract_number is null or v_doc->>'contractNumber' is distinct from v_contract_number
     or (coalesce(v_customer_type, 'private') = 'private') is distinct from (v_doc->>'customerKind' = 'private') then
    raise exception using errcode = '23514', message = 'contract_document_contract_mismatch';
  end if;
  return new;
end $$;
revoke all on function public.gridex_signature_request_contract_document_guard_v1() from public, anon, authenticated;
create trigger customer_contract_signature_requests_contract_document_tg
  before insert or update on public.customer_contract_signature_requests
  for each row execute function public.gridex_signature_request_contract_document_guard_v1();

-- ---------------------------------------------------------------------------
-- The signature command with a frozen contract document. All work is done by v2/v1 in this
-- same transaction; the document reaches the request v1 inserts through a transaction-local
-- setting, so the request is never stored without it.
create function public.gridex_queue_customer_contract_signature_command_v3(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_recipient_email text,
  p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb,
  p_poa_validity jsonb, p_contract_document jsonb, p_expected_contract_updated_at timestamptz)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_key text := 'contract_signature_command:' || coalesce(p_command_id::text, 'initial:' || p_contract_id::text);
  v_existing boolean;
  v_updated_at timestamptz;
  v_result jsonb;
  v_found boolean;
  v_sha text;
  v_version uuid;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'signature_command_service_required';
  end if;
  if p_contract_document is not null and (jsonb_typeof(p_contract_document) is distinct from 'object'
     or p_expected_contract_updated_at is null) then
    raise exception using errcode = '22023', message = 'contract_document_invalid';
  end if;
  select true into v_existing from public.customer_contract_signature_requests
    where company_id = p_company_id and metadata ? 'signature_command_key' and metadata->>'signature_command_key' = v_key;
  if not coalesce(v_existing, false) and p_mail is not null and p_contract_document is not null then
    -- The same company-before-contract order as v1; the document was rendered from this exact row.
    perform id from public.companies where id = p_company_id for share;
    select updated_at into v_updated_at from public.customer_contracts
      where id = p_contract_id and company_id = p_company_id and customer_id = p_customer_id for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'signature_request_contract_not_found_for_tenant';
    end if;
    if v_updated_at is distinct from p_expected_contract_updated_at then
      raise exception using errcode = 'PT409', message = 'contract_document_stale';
    end if;
  end if;
  perform set_config('gridex.signature_contract_document',
    case when p_contract_document is null then ''
      else jsonb_build_object('contract_id', p_contract_id, 'document', p_contract_document)::text end, true);
  v_result := public.gridex_queue_customer_contract_signature_command_v2(p_company_id, p_customer_id, p_contract_id,
    p_actor_user_id, p_recipient_email, p_channel, p_expires_in_hours, p_command_id, p_expected_request_id, p_mail, p_poa_validity);
  perform set_config('gridex.signature_contract_document', '', true);
  if v_result is null then return null; end if;
  select r.contract_document_sha256, r.contract_template_version_id, true into v_sha, v_version, v_found
    from public.customer_contract_signature_requests r
    where r.id = (v_result#>>'{request,request_id}')::uuid and r.company_id = p_company_id
      and r.customer_id = p_customer_id and r.customer_contract_id = p_contract_id;
  if not coalesce(v_found, false) then
    raise exception using errcode = '23514', message = 'signature_command_scope_conflict';
  end if;
  -- A new request holds exactly the document sent; a replay returns what was frozen first.
  if v_result->'replayed' is distinct from 'true'::jsonb
     and v_sha is distinct from (p_contract_document->>'documentSha256') then
    raise exception using errcode = '23514', message = 'contract_document_scope_conflict';
  end if;
  return v_result || jsonb_build_object('contract_document_sha256', v_sha, 'contract_template_version_id', v_version);
end $$;
comment on function public.gridex_queue_customer_contract_signature_command_v3(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz) is
  'gridex_queue_customer_contract_signature_command_v2 plus the rendered contract document, frozen on the inserted request (20261219770000).';
revoke all on function public.gridex_queue_customer_contract_signature_command_v3(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.gridex_queue_customer_contract_signature_command_v3(uuid, uuid, uuid, uuid, text, text, double precision, uuid, uuid, jsonb, jsonb, jsonb, timestamptz)
  to service_role;

-- The frozen document behind a signing token, for the signing page and the signing action.
create function public.gridex_signature_request_contract_document_v1(p_token_hash text)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_result jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'signature_service_role_required';
  end if;
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then return null; end if;
  select case when r.contract_document is null then null else jsonb_build_object(
      'request_id', r.id, 'company_id', r.company_id, 'contract_id', r.customer_contract_id,
      'document', r.contract_document, 'document_sha256', r.contract_document_sha256,
      'template_version_id', r.contract_template_version_id, 'template_body_sha256', r.contract_template_body_sha256) end
    into v_result
  from public.customer_contract_signature_requests r where r.token_hash = p_token_hash;
  return v_result;
end $$;
revoke all on function public.gridex_signature_request_contract_document_v1(text) from public, anon, authenticated;
grant execute on function public.gridex_signature_request_contract_document_v1(text) to service_role;

commit;
