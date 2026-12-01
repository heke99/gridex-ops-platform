-- API-149: portal_customer_events_page_v1 merged both sources first and then
-- filtered and ordered on coalesce(occurred_at, created_at), so neither
-- portal keyset index could be used and every page read the customer's whole
-- history. occurred_at is NOT NULL in both tables, so the coalesce was the
-- identity. Each branch now applies the cursor on occurred_at directly
-- (source_rank is constant per branch), orders by the keyset index and stops
-- after one page; the merged result keeps the same order, cursor semantics,
-- tenant/customer scope, linked-event de-duplication (API-41), signature,
-- SECURITY INVOKER and grants.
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
  with bounds as (
    select
      greatest(1, least(coalesce(p_limit, 51), 101)) as page_limit,
      coalesce(p_cursor_source_rank, 0) as cursor_rank
  ),
  customer_page as (
    select
      e.id,
      'customer_events'::text as source_table,
      2::integer as source_rank,
      e.event_type,
      e.source,
      e.occurred_at,
      e.created_at
    from public.customer_events e, bounds b
    where e.company_id = p_company_id
      and e.customer_id = p_customer_id
      and (
        p_cursor_occurred_at is null
        or e.occurred_at < p_cursor_occurred_at
        or (e.occurred_at = p_cursor_occurred_at and (
          2 < b.cursor_rank
          or (2 = b.cursor_rank and e.id < p_cursor_id)
        ))
      )
    order by e.occurred_at desc, e.id desc
    limit (select page_limit from bounds)
  ),
  domain_page as (
    select
      d.id,
      'domain_events'::text as source_table,
      1::integer as source_rank,
      d.event_type,
      d.source,
      d.occurred_at,
      d.created_at
    from public.domain_events d, bounds b
    where d.company_id = p_company_id
      and d.subject_customer_id = p_customer_id
      and (
        p_cursor_occurred_at is null
        or d.occurred_at < p_cursor_occurred_at
        or (d.occurred_at = p_cursor_occurred_at and (
          1 < b.cursor_rank
          or (1 = b.cursor_rank and d.id < p_cursor_id)
        ))
      )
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
    order by d.occurred_at desc, d.id desc
    limit (select page_limit from bounds)
  )
  select
    e.id,
    e.source_table,
    e.source_rank,
    e.event_type,
    e.source,
    e.occurred_at,
    e.created_at
  from (
    select * from customer_page
    union all
    select * from domain_page
  ) e
  order by e.occurred_at desc, e.source_rank desc, e.id desc
  limit (select page_limit from bounds);
$$;

revoke all on function public.portal_customer_events_page_v1(
  uuid, uuid, timestamptz, integer, uuid, integer
) from public, anon, authenticated;
grant execute on function public.portal_customer_events_page_v1(
  uuid, uuid, timestamptz, integer, uuid, integer
) to service_role;

commit;
