-- API-41: a website customer event is stored as a customer_events row and a
-- domain_events row whose payload.customer_event_id links back to it. The
-- feed previously returned both (UNION ALL), with different references and
-- times. Choose the customer_events representation (it carries the submitted
-- occurred_at) before ordering and pagination. Standalone domain events, and
-- links that do not resolve to a row of the same tenant and customer, stay.
begin;
set local search_path = public, pg_catalog;

create or replace function public.portal_customer_events_page_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_cursor_occurred_at timestamptz default null,
  p_cursor_source_rank integer default null,
  p_cursor_id uuid default null,
  p_limit integer default 51
)
returns table (
  id uuid,
  source_table text,
  source_rank integer,
  event_type text,
  source text,
  occurred_at timestamptz,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_catalog
as $$
  with all_events as (
    select
      e.id,
      'customer_events'::text as source_table,
      2::integer as source_rank,
      e.event_type,
      e.source,
      coalesce(e.occurred_at, e.created_at) as occurred_at,
      e.created_at
    from public.customer_events e
    where e.company_id = p_company_id
      and e.customer_id = p_customer_id

    union all

    select
      d.id,
      'domain_events'::text as source_table,
      1::integer as source_rank,
      d.event_type,
      d.source,
      coalesce(d.occurred_at, d.created_at) as occurred_at,
      d.created_at
    from public.domain_events d
    where d.company_id = p_company_id
      and d.subject_customer_id = p_customer_id
      and not exists (
        select 1
        from public.customer_events linked
        where linked.id = case
            when d.payload->>'customer_event_id'
              ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then (d.payload->>'customer_event_id')::uuid
          end
          and linked.company_id = p_company_id
          and linked.customer_id = p_customer_id
      )
  )
  select
    e.id,
    e.source_table,
    e.source_rank,
    e.event_type,
    e.source,
    e.occurred_at,
    e.created_at
  from all_events e
  where p_cursor_occurred_at is null
     or (e.occurred_at, e.source_rank, e.id)
        < (p_cursor_occurred_at, coalesce(p_cursor_source_rank, 0), p_cursor_id)
  order by e.occurred_at desc, e.source_rank desc, e.id desc
  limit greatest(1, least(coalesce(p_limit, 51), 101));
$$;

revoke all on function public.portal_customer_events_page_v1(
  uuid, uuid, timestamptz, integer, uuid, integer
) from public, anon, authenticated;
grant execute on function public.portal_customer_events_page_v1(
  uuid, uuid, timestamptz, integer, uuid, integer
) to service_role;

commit;
