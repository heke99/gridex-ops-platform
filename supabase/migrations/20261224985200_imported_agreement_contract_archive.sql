-- Kundresan: ett uppladdat signerat avtal hamnade aldrig i avtalsarkivet.
--
-- Leverantörsbytet kräver ett arkiverat signerat avtal (customer_contract_lifecycle_readiness_v,
-- signed_pdf_not_archived_or_hash_mismatch), och kundens kopia kräver dessutom den kanoniska platsen i
-- bucketen customer-contract-documents (retention_actual_signed_pdf_archive_required). Inläsningen av ett
-- uppladdat avtal band dokumentet till uppladdningens plats utan arkivtid. Kunden kunde därför varken
-- byta till bolaget eller få sin avtalskopia.
--
-- Appen lägger nu en exakt kopia på den kanoniska platsen före inläsningen. När den kopian finns binder
-- inläsningen dokumentet dit och sätter arkivtiden. Saknas den gäller det tidigare beteendet, som
-- fortsätter att spärra bytet. Övriga kontroller och redan sparade dokument är oförändrade.
begin;
set local lock_timeout = '5s';

do $patch$
declare
  v_oid oid := 'public.gridex_finalize_admin_imported_signed_agreement_v1()'::regprocedure;
  v_def text := pg_get_functiondef(v_oid);
  v_pair text[];
  v_pairs constant text[][] := array[
    array[$f$    generation_snapshot,
    verified_at
  ) values (
    new.company_id,
    new.customer_contract_id,
    'signed_contract_pdf',
    new.storage_bucket,
    new.file_path,
$f$, $f$    generation_snapshot,
    verified_at,
    archived_at
  )
  select
    new.company_id,
    new.customer_contract_id,
    'signed_contract_pdf',
    case when archive.path is null then new.storage_bucket else 'customer-contract-documents' end,
    coalesce(archive.path, new.file_path),
$f$],
    array[$f$      'imported_by', new.created_by,
      'document_sha256', new.file_checksum
    ),
    now()
  )
  on conflict (customer_contract_id, document_type, document_sha256)
$f$, $f$      'imported_by', new.created_by,
      'document_sha256', new.file_checksum
    ),
    now(),
    case when archive.path is null then null else now() end
  from (select (
    select o.name from storage.objects o
    where o.bucket_id = 'customer-contract-documents'
      and o.name = new.company_id::text || '/' || new.customer_contract_id::text || '/signed-contract-' || new.file_checksum || '.pdf'
  ) as path) archive
  on conflict (customer_contract_id, document_type, document_sha256)
$f$],
    array[$f$    and d.storage_bucket = new.storage_bucket
    and d.storage_path = new.file_path
    and d.verified_at is not null;
$f$, $f$    and ((d.storage_bucket = new.storage_bucket and d.storage_path = new.file_path)
      or (d.storage_bucket = 'customer-contract-documents' and d.archived_at is not null
        and d.storage_path = new.company_id::text || '/' || new.customer_contract_id::text || '/signed-contract-' || new.file_checksum || '.pdf'))
    and d.verified_at is not null;
$f$]
  ];
begin
  foreach v_pair slice 1 in array v_pairs loop
    if (length(v_def) - length(replace(v_def, v_pair[1], ''))) <> length(v_pair[1]) then
      raise exception 'imported_agreement_archive_predecessor_mismatch';
    end if;
    v_def := replace(v_def, v_pair[1], v_pair[2]);
  end loop;
  execute v_def;
end;
$patch$;

commit;
