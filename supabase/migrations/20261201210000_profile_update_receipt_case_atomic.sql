-- OPS-1711-14: the customer API profile-update receipt, its review case and the
-- link between them were written in three separate calls. A failed link left a
-- case without a receipt link (and a retry created a second case); a missing
-- schema answered 200 without a case. This command writes receipt, case and
-- link in one transaction, reuses the receipt stored for the same tenant, API
-- client, customer and idempotency key, and completes a legacy submitted
-- receipt that lacks its case exactly once. Same principle as the portal's
-- gridex_submit_portal_completion_v1 and gridex_portal_intake.create_completion.
begin;
set local search_path = public, pg_catalog;

create function public.gridex_record_profile_update_receipt_v1(
  p_company_id uuid,
  p_api_client_id uuid,
  p_customer_id uuid,
  p_idempotency_key text,
  p_site_id uuid,
  p_payload jsonb,
  p_result jsonb,
  p_needs_review boolean
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $receipt$
declare
  saved public.customer_portal_completions%rowtype;
  case_id uuid;
  replayed boolean := false;
begin
  if p_company_id is null or p_api_client_id is null or p_customer_id is null
     or nullif(btrim(coalesce(p_idempotency_key, '')), '') is null
     or jsonb_typeof(p_payload) is distinct from 'object'
     or jsonb_typeof(p_result) is distinct from 'object'
     or p_needs_review is null then
    raise exception 'profile_update_receipt_invalid_command' using errcode = '22023';
  end if;

  -- Serialize attempts with the same key before reading or writing the receipt.
  perform pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('profile-update-receipt', p_company_id, p_api_client_id, p_customer_id, p_idempotency_key)::text, 0));

  perform from public.integration_api_clients c
  where c.id = p_api_client_id and c.company_id = p_company_id;
  if not found then raise exception 'profile_update_receipt_forbidden' using errcode = '42501'; end if;
  perform from public.customers c
  where c.id = p_customer_id and c.company_id = p_company_id for share;
  if not found then raise exception 'profile_update_receipt_forbidden' using errcode = '42501'; end if;
  if p_site_id is not null then
    perform from public.customer_sites s
    where s.id = p_site_id and s.company_id = p_company_id and s.customer_id = p_customer_id for share;
    if not found then raise exception 'profile_update_receipt_forbidden' using errcode = '42501'; end if;
  end if;

  select * into saved from public.customer_portal_completions r
  where r.company_id = p_company_id and r.api_client_id = p_api_client_id and r.customer_id = p_customer_id
    and r.completion_type = 'profile_update' and r.idempotency_key = p_idempotency_key
  for update;

  if found then
    replayed := true;
    -- A submitted receipt stored before this command may lack its case: add it once, in this transaction.
    if saved.status = 'submitted' and saved.linked_case_id is null then
      -- An earlier separate case write whose link failed is linked, never duplicated.
      select c.id into case_id from public.customer_cases c
      where c.company_id = saved.company_id and c.customer_id = saved.customer_id
        and c.site_id is not distinct from saved.site_id and c.source = 'customer_portal_api'
        and c.metadata->>'completionId' = saved.id::text and c.metadata->>'completionType' = saved.completion_type
      order by c.created_at, c.id limit 1 for update;
      if case_id is null then
      insert into public.customer_cases(company_id, customer_id, site_id, case_type, status, priority, title, description,
        reason_category, next_action, source, metadata)
      values (saved.company_id, saved.customer_id, saved.site_id, 'technical_blocker', 'action_required', 'normal',
        'Kund har kompletterat uppgifter i portalen',
        'Kunden har lämnat uppgifter som behöver granskas innan masterdata uppdateras.',
        'portal_completion', 'Granska portalkompletteringen och uppdatera rätt masterdatafält.', 'customer_portal_api',
        jsonb_build_object('completionId', saved.id, 'completionType', saved.completion_type, 'payload', saved.submitted_payload))
      returning id into strict case_id;
      end if;
      update public.customer_portal_completions
      set linked_case_id = case_id, updated_at = clock_timestamp()
      where id = saved.id and company_id = saved.company_id and customer_id = saved.customer_id
      returning * into strict saved;
    end if;
  else
    saved := gridex_portal_intake.create_completion(p_company_id, p_customer_id, p_site_id, 'profile_update',
      p_payload, p_result, null, p_api_client_id, p_idempotency_key, null, p_needs_review);
  end if;

  if saved.status = 'submitted' then
    perform gridex_portal_intake.require_completion_case(saved, 'customer_portal_api');
  end if;

  return jsonb_build_object(
    'id', saved.id,
    'completion_reference', saved.completion_reference,
    'status', saved.status,
    'created_at', saved.created_at,
    'site_id', saved.site_id,
    'linked_case_id', saved.linked_case_id,
    'result_payload', saved.result_payload,
    'replayed', replayed);
end
$receipt$;

revoke all on function public.gridex_record_profile_update_receipt_v1(uuid, uuid, uuid, text, uuid, jsonb, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.gridex_record_profile_update_receipt_v1(uuid, uuid, uuid, text, uuid, jsonb, jsonb, boolean)
  to service_role;

commit;
