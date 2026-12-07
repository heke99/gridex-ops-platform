-- API-70: the customer attachment quota was a count followed by separate
-- storage and row writes, so concurrent uploads could pass the same last
-- slot. This command reserves the slot atomically: it serializes on the
-- existing per-customer support quota guard row, counts the customer's own
-- uploads of the rolling 24 hours (API-69: staff uploads never count) and
-- inserts the quarantined row in the same transaction, before any file is
-- stored. The caller stores the bytes afterwards and removes the quarantined
-- row if the upload is aborted (API-71), which frees the slot again.
create function public.gridex_reserve_customer_support_attachment_v1(
  p_company_id uuid, p_customer_id uuid, p_case_id uuid, p_api_client_id uuid,
  p_public_reference text, p_file_name text, p_declared_mime_type text,
  p_byte_size integer, p_sha256 text, p_storage_path text
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog
set lock_timeout = '2s'
set statement_timeout = '5s'
as $$
declare
  v_row public.customer_case_attachments%rowtype;
  v_now timestamptz;
  v_count integer;
begin
  if p_company_id is null or p_customer_id is null or p_case_id is null
    or p_public_reference is null or p_file_name is null or p_byte_size is null
    or p_sha256 is null or p_storage_path is null then
    raise exception 'support_attachment_command_invalid' using errcode = '22023';
  end if;
  perform 1 from public.customers where id = p_customer_id and company_id = p_company_id
    and merged_into_customer_id is null for key share;
  if not found then raise exception 'support_customer_not_found' using errcode = 'P0002'; end if;
  perform 1 from public.customer_cases where id = p_case_id and company_id = p_company_id
    and customer_id = p_customer_id and metadata->>'support_case' = 'true' for key share;
  if not found then raise exception 'support_case_not_found' using errcode = 'P0002'; end if;
  insert into gridex_private.customer_support_quota_guards(company_id, customer_id)
    values (p_company_id, p_customer_id)
    on conflict (company_id, customer_id) do update
      set revision = gridex_private.customer_support_quota_guards.revision + 1;
  v_now := clock_timestamp();
  select count(*) into v_count from (
    select 1 from public.customer_case_attachments
      where company_id = p_company_id and customer_id = p_customer_id
        and uploaded_by_kind = 'customer' and created_at >= v_now - interval '24 hours' limit 20
  ) recent;
  if v_count >= 20 then raise exception 'support_attachment_quota_exceeded' using errcode = 'P0001'; end if;
  insert into public.customer_case_attachments(company_id, customer_id, customer_case_id, public_reference,
    file_name, declared_mime_type, byte_size, sha256, storage_path, visibility, uploaded_by_kind,
    uploaded_by_user_id, api_client_id, scan_status, created_at)
  values (p_company_id, p_customer_id, p_case_id, p_public_reference, p_file_name, p_declared_mime_type,
    p_byte_size, p_sha256, p_storage_path, 'customer', 'customer', null, p_api_client_id, 'quarantined', v_now)
  returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'public_reference', v_row.public_reference, 'file_name', v_row.file_name,
    'detected_mime_type', v_row.detected_mime_type, 'byte_size', v_row.byte_size, 'sha256', v_row.sha256,
    'storage_path', v_row.storage_path, 'visibility', v_row.visibility, 'uploaded_by_kind', v_row.uploaded_by_kind,
    'scan_status', v_row.scan_status, 'scan_reason', v_row.scan_reason, 'created_at', v_row.created_at);
end;
$$;
revoke all on function public.gridex_reserve_customer_support_attachment_v1(uuid,uuid,uuid,uuid,text,text,text,integer,text,text) from public, anon, authenticated;
grant execute on function public.gridex_reserve_customer_support_attachment_v1(uuid,uuid,uuid,uuid,text,text,text,integer,text,text) to service_role;
comment on function public.gridex_reserve_customer_support_attachment_v1(uuid,uuid,uuid,uuid,text,text,text,integer,text,text) is
  'API-70: atomically reserves one customer attachment quota slot by inserting the quarantined row under the per-customer support quota guard.';
