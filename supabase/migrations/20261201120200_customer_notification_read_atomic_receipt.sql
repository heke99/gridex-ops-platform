-- API-177: the notification read update and its idempotency receipt were
-- stored separately. When the receipt write failed the notification stayed
-- read, the API answered 503 and the same key then returned 409 until manual
-- reconciliation. This function updates the notifications and completes the
-- caller's processing ledger row in one transaction. A repeated call for a
-- completed row returns the stored original receipt (replayed = true), so a
-- retry with the same key always yields the first answer.
begin;
set local search_path = public, pg_catalog;

create or replace function public.gridex_mark_customer_notifications_read_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_api_client_id uuid,
  p_idempotency_record_id uuid,
  p_notification_ids uuid[],
  p_references text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_ledger public.customer_portal_write_idempotency%rowtype;
  v_now timestamptz := date_trunc('milliseconds', clock_timestamp());
  v_requested integer := coalesce(cardinality(p_notification_ids), 0);
  v_updated integer;
  v_persisted integer;
  v_read_count integer;
  v_read_at timestamptz;
  v_body jsonb;
begin
  if p_company_id is null or p_customer_id is null or p_api_client_id is null
     or p_idempotency_record_id is null
     or v_requested = 0 or v_requested > 100
     or v_requested <> coalesce(cardinality(p_references), -1)
     or v_requested <> (select count(distinct value) from unnest(p_notification_ids) value where value is not null) then
    raise exception 'customer_notification_read_invalid_command' using errcode = '22023';
  end if;

  select l.* into v_ledger
  from public.customer_portal_write_idempotency l
  where l.id = p_idempotency_record_id
    and l.company_id = p_company_id
    and l.api_client_id = p_api_client_id
    and l.customer_id = p_customer_id
    and l.route = '/api/v1/customer/notifications/read'
  for update;

  if found and v_ledger.status = 'completed' then
    return jsonb_build_object(
      'status', coalesce(v_ledger.response_status, 200),
      'body', v_ledger.response_body,
      'replayed', true);
  end if;
  if not found or v_ledger.status <> 'processing' then
    raise exception 'customer_notification_read_ledger_unavailable' using errcode = '55000';
  end if;

  update public.customer_notifications n
  set status = 'read', read_at = v_now, updated_at = v_now
  where n.company_id = p_company_id
    and n.customer_id = p_customer_id
    and n.id = any(p_notification_ids)
    and n.read_at is null;
  get diagnostics v_updated = row_count;

  -- Every requested notification must belong to this tenant and customer
  -- and carry a persisted read time; otherwise nothing is committed.
  select count(*), count(n.read_at), max(n.read_at)
    into v_persisted, v_read_count, v_read_at
  from public.customer_notifications n
  where n.company_id = p_company_id
    and n.customer_id = p_customer_id
    and n.id = any(p_notification_ids);
  if v_persisted <> v_requested or v_read_count <> v_requested then
    raise exception 'customer_notification_read_incomplete' using errcode = 'P0002';
  end if;

  v_body := jsonb_build_object('data', jsonb_build_object(
    'updated_count', v_updated,
    'notification_references', to_jsonb(p_references),
    'read_at', to_char(v_read_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));

  update public.customer_portal_write_idempotency
  set status = 'completed', response_status = 200, response_body = v_body,
      error_code = null, completed_at = v_now, updated_at = v_now
  where id = v_ledger.id;

  return jsonb_build_object('status', 200, 'body', v_body, 'replayed', false);
end;
$$;

revoke all on function public.gridex_mark_customer_notifications_read_v1(uuid, uuid, uuid, uuid, uuid[], text[])
  from public, anon, authenticated;
grant execute on function public.gridex_mark_customer_notifications_read_v1(uuid, uuid, uuid, uuid, uuid[], text[])
  to service_role;

commit;
