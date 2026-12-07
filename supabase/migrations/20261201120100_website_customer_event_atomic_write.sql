-- API-42, API-43: a website customer event was written as three separate
-- PostgREST operations (customer_events, domain_events, event_outbox). A
-- failure between them left events without a webhook job, and the customer
-- event key was company-scoped while the API idempotency ledger is
-- customer-scoped. This function writes all three rows in one transaction.
--
-- Key contract:
--   idempotency_key         customer-scoped durable key (company|client|customer|operation|key)
--   legacy_idempotency_key  pre-API-42 company-scoped key; an existing row is
--                           reused only when it belongs to the same tenant and customer
-- Re-running with the same keys returns the existing rows (replayed = true)
-- and creates any missing domain event or webhook job.
begin;
set local search_path = public, pg_catalog;

create or replace function public.gridex_record_website_customer_event_v1(p_command jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_company_id uuid := nullif(p_command->>'company_id', '')::uuid;
  v_customer_id uuid := nullif(p_command->>'customer_id', '')::uuid;
  v_api_client_id uuid := nullif(p_command->>'api_client_id', '')::uuid;
  v_key text := nullif(p_command->>'idempotency_key', '');
  v_legacy_key text := nullif(p_command->>'legacy_idempotency_key', '');
  v_event_type text := nullif(p_command->>'event_type', '');
  v_customer_event public.customer_events%rowtype;
  v_domain_event public.domain_events%rowtype;
  v_domain_key text;
  v_replayed boolean := false;
begin
  if v_company_id is null or v_customer_id is null or v_api_client_id is null
     or v_key is null or v_key !~ '^[0-9a-f]{64}$'
     or (v_legacy_key is not null and v_legacy_key !~ '^[0-9a-f]{64}$')
     or v_event_type is null then
    raise exception 'website_customer_event_invalid_command' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'website_customer_event:' || v_company_id::text || ':' || v_key, 0));

  select e.* into v_customer_event
  from public.customer_events e
  where e.company_id = v_company_id
    and e.customer_id = v_customer_id
    and e.idempotency_key in (v_key, coalesce(v_legacy_key, v_key))
  order by (e.idempotency_key = v_key) desc
  limit 1;

  if found then
    v_replayed := true;
  else
    insert into public.customer_events (
      company_id, api_client_id, customer_id, portal_identity_id, external_customer_id,
      event_type, source, idempotency_key, payload, metadata, occurred_at
    ) values (
      v_company_id, v_api_client_id, v_customer_id,
      nullif(p_command->>'portal_identity_id', '')::uuid,
      nullif(p_command->>'external_customer_id', ''),
      v_event_type, coalesce(nullif(p_command->>'source', ''), 'website'), v_key,
      coalesce(p_command->'payload', '{}'::jsonb), coalesce(p_command->'metadata', '{}'::jsonb),
      coalesce(nullif(p_command->>'occurred_at', '')::timestamptz, now())
    )
    returning * into v_customer_event;
  end if;

  v_domain_key := 'website-event:' || v_customer_event.idempotency_key;
  select d.* into v_domain_event
  from public.domain_events d
  where d.idempotency_key = v_domain_key;

  if found then
    if v_domain_event.company_id is distinct from v_company_id
       or v_domain_event.subject_customer_id is distinct from v_customer_id then
      raise exception 'website_customer_event_scope_mismatch' using errcode = '23514';
    end if;
  else
    insert into public.domain_events (
      company_id, event_type, aggregate_type, aggregate_id, subject_customer_id,
      source, payload, idempotency_key
    ) values (
      v_company_id, v_customer_event.event_type, 'customer',
      coalesce(nullif(p_command->>'aggregate_id', ''), v_customer_event.id::text), v_customer_id,
      coalesce(nullif(p_command->>'domain_source', ''), 'website_customer_events'),
      coalesce(p_command->'domain_payload', '{}'::jsonb)
        || jsonb_build_object('customer_event_id', v_customer_event.id),
      v_domain_key
    )
    returning * into v_domain_event;
  end if;

  insert into public.event_outbox (
    company_id, domain_event_id, destination_type, destination_key, status,
    attempts, max_attempts, available_at, payload
  ) values (
    v_company_id, v_domain_event.id, 'webhook', 'webhook_fanout_v1', 'queued', 0, 12, now(),
    jsonb_build_object(
      'event_type', v_domain_event.event_type,
      'aggregate_type', v_domain_event.aggregate_type,
      'aggregate_id', v_domain_event.aggregate_id)
  )
  on conflict (domain_event_id, destination_type, destination_key)
    where destination_key is not null
  do nothing;

  return jsonb_build_object(
    'customer_event_id', v_customer_event.id,
    'domain_event_id', v_domain_event.id,
    'replayed', v_replayed);
end;
$$;

revoke all on function public.gridex_record_website_customer_event_v1(jsonb)
  from public, anon, authenticated;
grant execute on function public.gridex_record_website_customer_event_v1(jsonb)
  to service_role;

commit;
