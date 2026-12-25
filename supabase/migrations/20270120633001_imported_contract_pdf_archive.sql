-- 24.2b. Inget fylls i för äldre avtal. Ett bevis skapas per jämförd fil.
begin;
set local lock_timeout = '5s';
create schema gridex_contract_archive;
revoke all on schema gridex_contract_archive from public, anon, authenticated, service_role;

create table gridex_contract_archive.imported_pdf_proofs (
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
  byte_length bigint not null check (byte_length between 1 and 10485760),
  actor_user_id uuid not null,
  verified_at timestamptz not null default clock_timestamp(),
  original_deleted_at timestamptz,
  check (source_path like customer_id::text || '/%' or
    source_path like 'companies/' || company_id || '/customers/' || customer_id || '/complete_agreement/%'),
  check (archive_path = company_id::text || '/' || contract_id::text || '/signed-contract-' || sha256 || '.pdf')
);
alter table gridex_contract_archive.imported_pdf_proofs enable row level security;
alter table gridex_contract_archive.imported_pdf_proofs force row level security;
revoke all on gridex_contract_archive.imported_pdf_proofs from public, anon, authenticated, service_role;

-- Gamla verified_at beskriver importen. Det är bevisets egen tid som måste
-- motsvara arkivstämpeln. Äldre spärrar för oförändrad sökväg gäller fortsatt.
create function gridex_contract_archive.require_imported_pdf_proof_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if new.storage_bucket = 'customer-documents' and new.document_type = 'signed_contract_pdf' then
    if tg_op = 'UPDATE' and (old.id is distinct from new.id or
       (old.archived_at is not null and (new.archived_at is distinct from old.archived_at
          or new.verified_at is distinct from old.verified_at))) then
      raise exception 'imported_pdf_evidence_immutable';
    end if;
    if new.archived_at is not null and not exists (
      select from gridex_contract_archive.imported_pdf_proofs p
      where p.document_id = new.id and p.company_id = new.company_id
        and p.contract_id = new.customer_contract_id and p.source_path = new.storage_path
        and p.sha256 = new.document_sha256 and p.verified_at = new.archived_at
        and p.original_deleted_at is null
    ) then raise exception 'imported_pdf_verification_required'; end if;
  end if;
  return new;
end $$;
revoke all on function gridex_contract_archive.require_imported_pdf_proof_v1() from public, anon, authenticated, service_role;
create trigger require_imported_pdf_proof before insert or update of id, archived_at, verified_at
  on public.customer_contract_documents for each row execute function gridex_contract_archive.require_imported_pdf_proof_v1();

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
  proof gridex_contract_archive.imported_pdf_proofs%rowtype;
  src storage.objects%rowtype;
  dst storage.objects%rowtype;
  path text;
  observation jsonb;
begin
  if auth.role() is distinct from 'service_role'
    or public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'contracts.write') is not true then
    raise exception 'imported_pdf_actor_required' using errcode = '42501';
  end if;
  perform public.gridex_assert_contract_permission(p_actor_user_id,'contracts.create');
  perform id from public.companies where id = p_company_id and is_active and status = 'active'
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
      and file_size_bytes between 1 and 10485760
      and metadata @> '{"source":"customer_intake","documentRole":"signed_agreement"}'
      and (site_id is null or site_id = coalesce(c.customer_site_id,c.site_id))
      and (file_path ~ ('^' || c.customer_id || '/' || coalesce('site-' || site_id,'customer') || '/complete_agreement/[^/]+$')
        or file_path ~ ('^companies/' || c.company_id || '/customers/' || c.customer_id || '/complete_agreement/[^/]+$'))
      for share;
  if exists (select from public.customer_authorization_documents
    where storage_bucket = s.storage_bucket and file_path = s.file_path and id <> s.id) then
    raise exception 'imported_pdf_ambiguous_source';
  end if;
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
  insert into gridex_contract_archive.imported_pdf_proofs
    (document_id,source_id,company_id,customer_id,contract_id,source_path,archive_path,
      source_object_id,archive_object_id,sha256,byte_length,actor_user_id)
    values (d.id,s.id,c.company_id,c.customer_id,c.id,s.file_path,path,
      src.id,dst.id,s.file_checksum,s.file_size_bytes,p_actor_user_id)
    on conflict (document_id) do nothing;
  select * into strict proof from gridex_contract_archive.imported_pdf_proofs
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
create function gridex_contract_archive.imported_pdf_record_v1(r jsonb)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select case when r->>'storage_bucket' = 'customer-documents' then coalesce((
    select r || jsonb_build_object('storage_bucket','customer-contract-documents',
      'storage_path',p.archive_path,'verified_at',p.verified_at)
    from gridex_contract_archive.imported_pdf_proofs p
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
revoke all on function gridex_contract_archive.imported_pdf_record_v1(jsonb) from public, anon, authenticated, service_role;

-- Ändra bara uppslaget i varje läsare. Avbryt om dess form inte motsvarar
-- den förväntade. Vissa äldre schemabilder saknar interna läsare.
do $migration$
declare
  f regprocedure;
  body text;
  anchor text;
  projection text := 'doc:=jsonb_populate_record(doc,gridex_contract_archive.imported_pdf_record_v1(to_jsonb(doc))); ';
begin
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
    execute replace(body,anchor,$a$(gridex_contract_archive.imported_pdf_record_v1(to_jsonb(d))->>'storage_bucket')='customer-contract-documents'$a$);
  end if;
end
$migration$;

-- Uppgifterna till den befintliga gallringsrollen begränsas till just
-- de båda platserna för den aktuella handlingen.
create function gridex_contract_archive.original_path_v1(k text, target uuid, path text)
returns text language sql stable security definer set search_path = pg_catalog as $$
  select source_path from gridex_contract_archive.imported_pdf_proofs
    where k = 'contract_signed_pdf_bytes' and document_id = target and archive_path = path
$$;
revoke all on function gridex_contract_archive.original_path_v1(text,uuid,text) from public, anon, authenticated, service_role;

do $retention$
declare
  migration_role constant name := current_user;
  owner_role name;
  had_create boolean;
  f regprocedure := 'gridex_ediel_retention.record_basis_v1(uuid,text,uuid)'::regprocedure;
  body text;
  anchor text;
  pdf_check text;
begin
  select pg_get_userbyid(proowner) into strict owner_role from pg_proc where oid = f;
  if owner_role <> migration_role then
    if owner_role <> 'gridex_ediel_retention_owner' then raise exception 'unexpected_pdf_retention_owner'; end if;
    had_create := has_schema_privilege(owner_role,'public','CREATE');
    grant usage, create on schema gridex_contract_archive to gridex_ediel_retention_owner;
    grant execute on function gridex_contract_archive.original_path_v1(text,uuid,text),
      gridex_contract_archive.imported_pdf_record_v1(jsonb) to gridex_ediel_retention_owner;
    if not had_create then grant create on schema public to gridex_ediel_retention_owner; end if;
    set local role gridex_ediel_retention_owner;
  end if;
  body := pg_get_functiondef(f);
  -- Bara platskontrollen ska läsa kopian. Beslutet ska fortfarande bära
  -- kontrollsumman av den låsta, oförändrade dokumentraden för slutkvittot.
  pdf_check := substring(body from $a$source:=rowdata->>'document_sha256';path:=rowdata->>'storage_path';.*?retention_actual_signed_pdf_archive_required';END IF;$a$);
  if pdf_check is null then raise exception 'missing_pdf_basis_reader'; end if;
  body := replace(body,pdf_check,
    'declare pdf_record jsonb := gridex_contract_archive.imported_pdf_record_v1(rowdata); begin ' ||
    replace(pdf_check,'rowdata','pdf_record') || ' end;');
  -- Lagringsplatsen för avtal medger redan 10 MiB. Bara ett verifierat
  -- inskannat original med exakt denna arkivkopia får använda högre gräns.
  anchor := 'IF bytes NOT BETWEEN 1 AND 2097152 THEN';
  if strpos(body,anchor) = 0 then raise exception 'missing_pdf_basis_size_limit'; end if;
  execute replace(body,anchor,$a$IF bytes NOT BETWEEN 1 AND
    (case when rowdata->>'storage_bucket' = 'customer-documents'
      and gridex_contract_archive.original_path_v1(k,target,path) = rowdata->>'storage_path'
      then 10485760 else 2097152 end) THEN$a$);

  -- Samma tombstone och lagringsuppdrag, också vid återupptaget borttagande.
  body := pg_get_functiondef('public.ediel_begin_customer_record_retention_v1(uuid,uuid,uuid)'::regprocedure);
  anchor := $a$'storagePath',t.storage_path,'replay',true$a$;
  if strpos(body,anchor) = 0 then raise exception 'missing_pdf_replay_target'; end if;
  body := replace(body,anchor,anchor || $a$,'originalStoragePath',gridex_contract_archive.original_path_v1(t.retention_class,t.target_id,t.storage_path)$a$);
  anchor := $a$'storagePath',basis->>'storagePath','replay',false$a$;
  if strpos(body,anchor) = 0 then raise exception 'missing_pdf_purge_target'; end if;
  execute replace(body,anchor,anchor || $a$,'originalStoragePath',gridex_contract_archive.original_path_v1(d.retention_class,d.target_id,basis->>'storagePath')$a$);

  -- Kontrollera beslut, aktör och fil igen i samma transaktion som raderingen.
  create function gridex_contract_archive.require_purge_v1(target uuid, path text, digest text, bytes bigint)
  returns void language plpgsql security definer set search_path = pg_catalog as $fn$
  declare
    t gridex_ediel_retention.record_tombstones%rowtype;
    d gridex_ediel_retention.record_decisions%rowtype;
    actor uuid := public.ediel_retention_session_actor_v1();
    basis jsonb;
  begin
    select * into t from gridex_ediel_retention.record_tombstones
      where retention_class = 'contract_signed_pdf_bytes' and target_id = target
        and storage_path = path and source_hash = digest and byte_length = bytes;
    if not found then raise exception 'imported_pdf_purge_required'; end if;
    perform gridex_ediel_retention.record_actor_v1(t.company_id,actor,t.retention_class,'ediel.retention.purge');
    select * into strict d from gridex_ediel_retention.record_decisions where id = t.decision_id
      and company_id = t.company_id and target_id = t.target_id and retention_class = t.retention_class for update;
    basis := gridex_ediel_retention.record_basis_v1(t.company_id,t.retention_class,t.target_id);
    if basis->>'targetHash' is distinct from t.target_hash or basis->>'storagePath' is distinct from path
       or gridex_ediel_retention.record_current_review_v1(d) is distinct from t.review_id then
      raise exception 'imported_pdf_current_review_required';
    end if;
    perform gridex_ediel_retention.record_actor_v1(t.company_id,actor,t.retention_class,'ediel.retention.purge');
  end $fn$;
  revoke all on function gridex_contract_archive.require_purge_v1(uuid,text,text,bigint) from public, anon, authenticated, service_role;
  execute format('grant execute on function gridex_contract_archive.require_purge_v1(uuid,text,text,bigint) to %I',migration_role);

  -- Returnerar inga sökvägar. En pågående gallring kräver en kvalificerad
  -- Storage-radering även när en annan läspolicy annars skulle tillåta läsning.
  create function gridex_contract_archive.storage_access_v1(path text)
  returns text language plpgsql security definer set search_path = pg_catalog as $fn$
  begin
    if not exists (select from gridex_ediel_retention.record_tombstones
      where retention_class = 'contract_signed_pdf_bytes' and storage_path = path) then return 'ordinary'; end if;
    if to_regprocedure('storage.operation()') is not null then
      if storage.operation() = 'storage.object.delete_many'
        and exists (select from public.ediel_contract_retention_storage_target_v1(path)) then return 'remove'; end if;
    end if;
    return 'blocked';
  end $fn$;
  revoke all on function gridex_contract_archive.storage_access_v1(text) from public, anon, authenticated, service_role;
  execute format('grant execute on function gridex_contract_archive.storage_access_v1(text) to %I',migration_role);

  if owner_role <> migration_role then
    execute format('set local role %I',migration_role);
    if not had_create then revoke create on schema public from gridex_ediel_retention_owner; end if;
    revoke create on schema gridex_contract_archive from gridex_ediel_retention_owner;
  end if;
end
$retention$;

create function gridex_contract_archive.file_visibility_v1(bucket text, target text)
returns text language plpgsql security definer set search_path = pg_catalog as $$
declare path text;
begin
  if bucket = 'customer-documents' then
    select archive_path into path from gridex_contract_archive.imported_pdf_proofs where source_path = target;
  elsif bucket = 'customer-contract-documents' then
    select archive_path into path from gridex_contract_archive.imported_pdf_proofs where archive_path = target;
  end if;
  if path is null then return 'ordinary'; end if;
  return gridex_contract_archive.storage_access_v1(path);
end $$;
revoke all on function gridex_contract_archive.file_visibility_v1(text,text) from public, anon, authenticated, service_role;
grant execute on function gridex_contract_archive.file_visibility_v1(text,text) to authenticated, anon;

create policy imported_pdf_delete on storage.objects for delete to authenticated
  using (bucket_id = 'customer-documents' and gridex_contract_archive.file_visibility_v1(bucket_id,name) = 'remove');
create policy imported_pdf_delete_visibility on storage.objects for select to authenticated
  using (bucket_id = 'customer-documents' and gridex_contract_archive.file_visibility_v1(bucket_id,name) = 'remove');
create policy imported_pdf_tombstoned on storage.objects as restrictive for select to authenticated, anon
  using (gridex_contract_archive.file_visibility_v1(bucket_id,name) <> 'blocked');

-- Inga ersättningar eller flyttar av bevisade filer. Originalet tas bort
-- först. Den befintliga triggern kräver även sitt ordinarie kvitto för kopian.
create function gridex_contract_archive.guard_storage_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare p gridex_contract_archive.imported_pdf_proofs%rowtype;
begin
  if tg_op = 'UPDATE' and (to_jsonb(old) - 'last_accessed_at') = (to_jsonb(new) - 'last_accessed_at') then return new; end if;
  if tg_op <> 'DELETE' and (
      (new.bucket_id = 'customer-documents' and exists (select from gridex_contract_archive.imported_pdf_proofs where source_path = new.name))
      or (new.bucket_id = 'customer-contract-documents' and exists (select from gridex_contract_archive.imported_pdf_proofs where archive_path = new.name))
  ) then raise exception 'imported_pdf_storage_immutable'; end if;
  if tg_op = 'INSERT' then return new; end if;
  if old.bucket_id = 'customer-documents' then
    select * into p from gridex_contract_archive.imported_pdf_proofs where source_path = old.name for update;
  elsif old.bucket_id = 'customer-contract-documents' then
    select * into p from gridex_contract_archive.imported_pdf_proofs where archive_path = old.name for update;
  end if;
  if p.document_id is null then return coalesce(new,old); end if;
  if tg_op <> 'DELETE' then raise exception 'imported_pdf_storage_immutable'; end if;
  perform gridex_contract_archive.require_purge_v1(p.document_id,p.archive_path,p.sha256,p.byte_length);
  if old.bucket_id = 'customer-documents' then
    if old.id <> p.source_object_id or p.original_deleted_at is not null then raise exception 'imported_pdf_source_changed'; end if;
    update gridex_contract_archive.imported_pdf_proofs set original_deleted_at = clock_timestamp() where document_id = p.document_id;
  elsif old.id <> p.archive_object_id or p.original_deleted_at is null or exists (
      select from storage.objects where bucket_id = 'customer-documents' and name = p.source_path
    ) then raise exception 'imported_pdf_original_removal_required';
  end if;
  return old;
end $$;
revoke all on function gridex_contract_archive.guard_storage_v1() from public, anon, authenticated, service_role;
create trigger imported_contract_pdf_custody before insert or update or delete on storage.objects
  for each row execute function gridex_contract_archive.guard_storage_v1();

create function gridex_contract_archive.guard_source_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if tg_op <> 'DELETE' and new.storage_bucket = 'customer-documents' and exists (
    select from gridex_contract_archive.imported_pdf_proofs
      where source_path = new.file_path and source_id <> new.id
  ) then raise exception 'imported_pdf_source_already_bound'; end if;
  if tg_op <> 'INSERT' and exists (
    select from gridex_contract_archive.imported_pdf_proofs where source_id = old.id
  ) and (tg_op = 'DELETE' or
    (new.id,new.company_id,new.customer_id,new.customer_contract_id,new.site_id,new.document_type,
      new.storage_bucket,new.file_path,new.file_checksum,new.file_size_bytes,new.mime_type)
    is distinct from
    (old.id,old.company_id,old.customer_id,old.customer_contract_id,old.site_id,old.document_type,
      old.storage_bucket,old.file_path,old.file_checksum,old.file_size_bytes,old.mime_type)
  ) then raise exception 'imported_pdf_original_immutable'; end if;
  return coalesce(new,old);
end $$;
revoke all on function gridex_contract_archive.guard_source_v1() from public, anon, authenticated, service_role;
create trigger imported_contract_pdf_original before insert or update or delete on public.customer_authorization_documents
  for each row execute function gridex_contract_archive.guard_source_v1();
commit;
