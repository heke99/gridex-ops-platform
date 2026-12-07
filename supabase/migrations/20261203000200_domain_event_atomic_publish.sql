-- OPS-1811-29: the general domain event publisher (lib/events/domainEvents.ts)
-- wrote domain_events and the webhook fan-out job in event_outbox as two
-- separate PostgREST operations. A failure between them left an event without
-- a fan-out job, and the scheduled worker only reads existing jobs, so the
-- event was never delivered. This function writes both rows in one
-- transaction.
--
-- Contract:
--   * company_id, event_type, aggregate_type and aggregate_id are required.
--   * With an idempotency key the call is serialised per key. An existing event
--     is reused only when it belongs to the same company; a key held by another
--     tenant is refused (23514) and nothing is written. A reused event gets its
--     missing fan-out job in the same transaction (repair of legacy partial
--     writes).
--   * The fan-out job is written with the same company as the event.
--   * Only service_role may execute.
begin;
set local search_path = public, pg_catalog;

create or replace function public.gridex_publish_domain_event_v1(p_event jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_company_id uuid := nullif(p_event->>'company_id', '')::uuid;
  v_event_type text := nullif(p_event->>'event_type', '');
  v_aggregate_type text := nullif(p_event->>'aggregate_type', '');
  v_aggregate_id text := nullif(p_event->>'aggregate_id', '');
  v_key text := nullif(p_event->>'idempotency_key', '');
  v_event public.domain_events%rowtype;
  v_replayed boolean := false;
begin
  if v_company_id is null or v_event_type is null or v_aggregate_type is null or v_aggregate_id is null then
    raise exception 'domain_event_invalid_command' using errcode = '22023';
  end if;

  if v_key is not null then
    perform pg_advisory_xact_lock(hashtextextended('domain_event_publish:' || v_key, 0));
    select d.* into v_event from public.domain_events d where d.idempotency_key = v_key;
    if found then
      if v_event.company_id is distinct from v_company_id then
        raise exception 'domain_event_scope_mismatch' using errcode = '23514';
      end if;
      v_replayed := true;
    end if;
  end if;

  if not v_replayed then
    insert into public.domain_events (
      company_id, event_type, aggregate_type, aggregate_id, subject_customer_id,
      actor_user_id, source, payload, idempotency_key
    ) values (
      v_company_id, v_event_type, v_aggregate_type, v_aggregate_id,
      nullif(p_event->>'subject_customer_id', '')::uuid,
      nullif(p_event->>'actor_user_id', '')::uuid,
      coalesce(nullif(p_event->>'source', ''), 'application'),
      coalesce(p_event->'payload', '{}'::jsonb),
      v_key
    )
    returning * into v_event;
  end if;

  insert into public.event_outbox (
    company_id, domain_event_id, destination_type, destination_key, status,
    attempts, max_attempts, available_at, payload
  ) values (
    v_event.company_id, v_event.id, 'webhook', 'webhook_fanout_v1', 'queued', 0, 12, now(),
    jsonb_build_object(
      'event_type', v_event.event_type,
      'aggregate_type', v_event.aggregate_type,
      'aggregate_id', v_event.aggregate_id)
  )
  on conflict (domain_event_id, destination_type, destination_key)
    where destination_key is not null
  do nothing;

  return jsonb_build_object('event', to_jsonb(v_event), 'replayed', v_replayed);
end;
$$;

revoke all on function public.gridex_publish_domain_event_v1(jsonb)
  from public, anon, authenticated;
grant execute on function public.gridex_publish_domain_event_v1(jsonb)
  to service_role;

commit;
