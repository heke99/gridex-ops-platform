-- 24.2b. Inget fylls i för äldre avtal. Ett bevis skapas per jämförd fil.
begin;
set local lock_timeout = '5s';

create table gridex_ediel_retention.imported_pdf_proofs (
  document_id uuid primary key,
  source_id uuid not null unique,
  company_id uuid not null,
  customer_id uuid not null,
  contract_id uuid not null unique,
  source_path text not null unique,
  archive_path text not null unique,
  source_object_id uuid not null unique,
  archive_object_id uuid not null unique,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  byte_length bigint not null check (byte_length between 1 and 2097152),
  actor_user_id uuid not null,
  verified_at timestamptz not null default clock_timestamp(),
  original_deleted_at timestamptz,
  check (source_path like customer_id::text || '/%'),
  check (archive_path = company_id::text || '/' || contract_id::text || '/signed-contract-' || sha256 || '.pdf')
);
alter table gridex_ediel_retention.imported_pdf_proofs enable row level security;
alter table gridex_ediel_retention.imported_pdf_proofs force row level security;
revoke all on gridex_ediel_retention.imported_pdf_proofs from public, anon, authenticated, service_role;

-- Gamla verified_at beskriver importen. Det är bevisets egen tid som måste
-- motsvara arkivstämpeln. Äldre spärrar för oförändrad sökväg gäller fortsatt.
create function gridex_ediel_retention.require_imported_pdf_proof_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if new.storage_bucket = 'customer-documents' and new.document_type = 'signed_contract_pdf' then
    if tg_op = 'UPDATE' and (old.id is distinct from new.id or
       (old.archived_at is not null and (new.archived_at is distinct from old.archived_at
          or new.verified_at is distinct from old.verified_at))) then
      raise exception 'imported_pdf_evidence_immutable';
    end if;
    if new.archived_at is not null and not exists (
      select from gridex_ediel_retention.imported_pdf_proofs p
      where p.document_id = new.id and p.company_id = new.company_id
        and p.contract_id = new.customer_contract_id and p.source_path = new.storage_path
        and p.sha256 = new.document_sha256 and p.verified_at = new.archived_at
        and p.original_deleted_at is null
    ) then raise exception 'imported_pdf_verification_required'; end if;
  end if;
  return new;
end $$;
revoke all on function gridex_ediel_retention.require_imported_pdf_proof_v1() from public, anon, authenticated, service_role;
create trigger require_imported_pdf_proof before insert or update of id, archived_at, verified_at
  on public.customer_contract_documents for each row execute function gridex_ediel_retention.require_imported_pdf_proof_v1();

-- Bara serverns lagringsadapter får intyga en jämförelse. Först läser den
-- identiteterna, sedan görs alla kontroller om under lås efter återläsning.
create function public.gridex_imported_contract_pdf_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid,
  p_verified jsonb default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  c public.customer_contracts%rowtype;
  d public.customer_contract_documents%rowtype;
  s public.customer_authorization_documents%rowtype;
  proof gridex_ediel_retention.imported_pdf_proofs%rowtype;
  src storage.objects%rowtype;
  dst storage.objects%rowtype;
  path text;
  observation jsonb;
begin
  if auth.role() is distinct from 'service_role'
    or public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'contracts.create') is not true then
    raise exception 'imported_pdf_actor_required' using errcode = '42501';
  end if;
  perform id from public.companies where id = p_company_id and is_active
    and lifecycle_status = 'active' and suspended_at is null for share;
  if not found then raise exception 'imported_pdf_active_company_required'; end if;
  select * into strict c from public.customer_contracts
    where id = p_contract_id and company_id = p_company_id and customer_id = p_customer_id for update;
  perform public.ediel_require_contract_records_available_v1(c.company_id,c.id);
  if not exists (select from public.customers where id = c.customer_id and company_id = c.company_id)
    or public.gridex_protected_customer_access_v1(c.company_id,p_actor_user_id,c.customer_id,'document') = 'denied' then
    raise exception 'imported_pdf_customer_access_required' using errcode = '42501';
  end if;
  if c.signed_at is null or c.document_sha256 is null or c.document_sha256 !~ '^[0-9a-f]{64}$'
    or c.signature_snapshot_sha256 is distinct from encode(sha256(convert_to(c.signature_snapshot::text,'UTF8')),'hex')
    or (c.signature_snapshot @> jsonb_build_object('schema','gridex_imported_signed_contract_v1',
      'signing_method','imported_signed_document','company_id',c.company_id,'customer_id',c.customer_id,
      'contract_id',c.id,'signed_document_sha256',c.document_sha256)) is not true then
    raise exception 'imported_pdf_signature_required';
  end if;
  select * into strict s from public.customer_authorization_documents
    where id = (c.signature_snapshot->>'source_authorization_document_id')::uuid
      and company_id = c.company_id and customer_id = c.customer_id and customer_contract_id = c.id
      and document_type = 'complete_agreement' and mime_type = 'application/pdf'
      and storage_bucket = 'customer-documents' and file_checksum = c.document_sha256
      and file_size_bytes between 1 and 2097152
      and metadata @> '{"source":"customer_intake","documentRole":"signed_agreement"}'
      and (site_id is null or site_id = coalesce(c.customer_site_id,c.site_id))
      and file_path ~ ('^' || c.customer_id || '/' || coalesce('site-' || site_id,'customer') || '/complete_agreement/[^/]+$')
      for share;
  select * into strict d from public.customer_contract_documents
    where id = (c.signature_snapshot->>'signed_contract_document_id')::uuid
      and company_id = c.company_id and customer_contract_id = c.id
      and document_type = 'signed_contract_pdf' and mime_type = 'application/pdf'
      and storage_bucket = 'customer-documents' and storage_path = s.file_path
      and verified_at is not null and document_sha256 = c.document_sha256
      and generation_snapshot @> jsonb_build_object('schema','gridex_imported_signed_contract_document_v1',
        'authorization_document_id',s.id,'customer_id',c.customer_id,'contract_id',c.id,
        'document_sha256',c.document_sha256)
      for update;
  path := c.company_id || '/' || c.id || '/signed-contract-' || c.document_sha256 || '.pdf';
  select o.* into strict src from storage.objects o join storage.buckets b on b.id = o.bucket_id
    where b.public is false and o.bucket_id = s.storage_bucket and o.name = s.file_path
    and o.metadata->>'size' = s.file_size_bytes::text for share of o,b;
  select o.* into dst from storage.objects o join storage.buckets b on b.id = o.bucket_id
    where b.public is false and o.bucket_id = 'customer-contract-documents' and o.name = path for share of o,b;
  if not exists (select from storage.buckets where id = 'customer-contract-documents' and public is false for share)
     or (dst.id is not null and dst.metadata->>'size' is distinct from s.file_size_bytes::text) then
    raise exception 'imported_pdf_archive_target_mismatch';
  end if;
  observation := jsonb_build_object('companyId',c.company_id,'customerId',c.customer_id,'contractId',c.id,
    'documentId',d.id,'sourceId',s.id,'sha256',s.file_checksum,'byteLength',s.file_size_bytes,
    'sourcePath',s.file_path,'archivePath',path,'sourceObject',src.id,'archiveObject',dst.id,
    'sourceUpdated',src.updated_at,'archiveUpdated',dst.updated_at);
  if p_verified is null then return observation; end if;
  if dst.id is null or observation is distinct from p_verified then
    raise exception 'imported_pdf_object_changed' using errcode = '40001';
  end if;
  insert into gridex_ediel_retention.imported_pdf_proofs
    (document_id,source_id,company_id,customer_id,contract_id,source_path,archive_path,
      source_object_id,archive_object_id,sha256,byte_length,actor_user_id)
    values (d.id,s.id,c.company_id,c.customer_id,c.id,s.file_path,path,
      src.id,dst.id,s.file_checksum,s.file_size_bytes,p_actor_user_id)
    on conflict (document_id) do nothing;
  select * into strict proof from gridex_ediel_retention.imported_pdf_proofs
    where document_id = d.id and source_id = s.id and company_id = c.company_id and customer_id = c.customer_id
      and contract_id = c.id and source_path = s.file_path and archive_path = path
      and source_object_id = src.id and archive_object_id = dst.id and sha256 = s.file_checksum
      and byte_length = s.file_size_bytes and original_deleted_at is null;
  if d.archived_at is null then
    update public.customer_contract_documents set archived_at = proof.verified_at where id = d.id;
    if not found then raise exception 'imported_pdf_document_missing'; end if;
  elsif d.archived_at is distinct from proof.verified_at then
    raise exception 'imported_pdf_stamp_mismatch';
  end if;
  return observation || jsonb_build_object('bound',true);
end $$;
revoke all on function public.gridex_imported_contract_pdf_v1(uuid,uuid,uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.gridex_imported_contract_pdf_v1(uuid,uuid,uuid,uuid,jsonb) to service_role;

-- Läs samma arkivbevis även från befintlig bevarandekontroll, intag och
-- beredskapskontroll. Övriga dokument och deras kontrollvillkor är oförändrade.
create function gridex_ediel_retention.imported_pdf_record_v1(r jsonb)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select case when r->>'storage_bucket' = 'customer-documents' then coalesce((
    select r || jsonb_build_object('storage_bucket','customer-contract-documents',
      'storage_path',p.archive_path,'verified_at',p.verified_at)
    from gridex_ediel_retention.imported_pdf_proofs p
    join storage.objects o on o.id = p.archive_object_id and o.bucket_id = 'customer-contract-documents'
      and o.name = p.archive_path and o.metadata->>'size' = p.byte_length::text
    where p.document_id = (r->>'id')::uuid and p.company_id = (r->>'company_id')::uuid
      and p.contract_id = (r->>'customer_contract_id')::uuid and p.sha256 = r->>'document_sha256'
      and p.source_path = r->>'storage_path' and p.verified_at = (r->>'archived_at')::timestamptz
      and (p.original_deleted_at is not null or exists (
        select from storage.objects s where s.id = p.source_object_id and s.name = p.source_path
          and s.bucket_id = 'customer-documents' and s.metadata->>'size' = p.byte_length::text))
  ),r) else r end
$$;
revoke all on function gridex_ediel_retention.imported_pdf_record_v1(jsonb) from public, anon, authenticated, service_role;

-- Ändra bara uppslaget i varje läsare. Avbryt om dess form inte motsvarar
-- den förväntade. Vissa äldre schemabilder saknar interna läsare.
do $migration$
declare
  f regprocedure;
  body text;
  anchor text;
  projection text := 'doc:=jsonb_populate_record(doc,gridex_ediel_retention.imported_pdf_record_v1(to_jsonb(doc))); ';
begin
  f := 'gridex_ediel_retention.record_basis_v1(uuid,text,uuid)'::regprocedure;
  body := pg_get_functiondef(f);
  anchor := $a$source:=rowdata->>'document_sha256';path:=rowdata->>'storage_path';$a$;
  if strpos(body,anchor) = 0 then raise exception 'missing_pdf_basis_reader'; end if;
  execute replace(body,anchor,'rowdata:=gridex_ediel_retention.imported_pdf_record_v1(rowdata); ' || anchor);

  f := to_regprocedure('gridex_contract_source_intake.scope_v1(uuid,uuid,text,text)');
  if f is not null then
    body := pg_get_functiondef(f);
    anchor := $a$IF doc.id IS NULL OR doc.mime_type IS DISTINCT FROM 'application/pdf'$a$;
    if strpos(body,anchor) = 0 then raise exception 'missing_pdf_intake_reader'; end if;
    execute replace(body,anchor,projection || anchor);
  end if;
  f := to_regprocedure('gridex_received_sources.document_reference_facts_v1(uuid,text,uuid,uuid)');
  if f is not null then
    body := pg_get_functiondef(f);
    anchor := 'IF src.source_message_id IS NULL OR doc.id IS NULL';
    if strpos(body,anchor) = 0 then raise exception 'missing_pdf_source_reader'; end if;
    execute replace(body,anchor,projection || anchor);
  end if;
  f := to_regprocedure('public.gridex_contract_platform_readiness_internal_v1(uuid)');
  if f is not null then
    body := pg_get_functiondef(f);
    anchor := $a$d.storage_bucket='customer-contract-documents'$a$;
    if strpos(body,anchor) = 0 then raise exception 'missing_pdf_readiness_reader'; end if;
    execute replace(body,anchor,$a$(gridex_ediel_retention.imported_pdf_record_v1(to_jsonb(d))->>'storage_bucket')='customer-contract-documents'$a$);
  end if;
end
$migration$;
commit;
