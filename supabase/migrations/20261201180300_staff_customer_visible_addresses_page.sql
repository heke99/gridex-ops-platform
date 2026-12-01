-- API-117, API-118: Staff customer detail reads one page of visible addresses.
--
-- The detail used to read up to 101 addresses, then read the customer's whole
-- retention journal (every class, with hashes) and drop erased addresses in
-- TypeScript. An erased address therefore took a place on the page (99 rows
-- returned while visible rows remained) and has_more was based on raw rows.
--
-- This read model removes erased address history in SQL before ORDER/LIMIT
-- through an anti-join on the record_tombstones primary key
-- (retention_class, target_id). Measured in an isolated PG17 container (60 000
-- company addresses, 102 for the customer, 601 journal rows for the customer,
-- 60 000 in total): before 5 + 917 shared buffers and 601 journal rows shipped;
-- after 9 buffers and only the 101 visible candidate rows.
--
-- Security: SECURITY DEFINER with a fixed search_path; the customer must belong
-- to the company (same FOR SHARE scope check as
-- ediel_customer_record_tombstones_v1, so failures still stop the response);
-- every row repeats company and customer ownership. The row lock makes the
-- function VOLATILE, like the journal RPC it replaces. Only service_role, the
-- current caller of the Staff detail read, may execute it.

create function public.gridex_staff_customer_visible_addresses_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_limit integer
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if p_company_id is null or p_customer_id is null or p_limit is null or p_limit not between 1 and 101 then
    raise exception 'staff_customer_address_page_invalid' using errcode = '22023';
  end if;
  perform 1 from public.customers
    where id = p_customer_id and company_id = p_company_id for share;
  if not found then
    raise exception 'customer_record_customer_scope_required';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', page.id, 'type', page.type, 'street_1', page.street_1, 'street_2', page.street_2,
      'postal_code', page.postal_code, 'city', page.city, 'country', page.country, 'is_active', page.is_active
    ) order by page.created_at desc, page.id desc)
    from (
      select a.id, a.type, a.street_1, a.street_2, a.postal_code, a.city, a.country, a.is_active, a.created_at
      from public.customer_addresses a
      where a.company_id = p_company_id
        and a.customer_id = p_customer_id
        and not exists (
          select 1 from gridex_ediel_retention.record_tombstones t
          where t.retention_class = 'customer_address_history'
            and t.target_id = a.id
            and t.company_id = p_company_id
            and t.customer_id = p_customer_id
        )
      order by a.created_at desc, a.id desc
      limit p_limit
    ) page
  ), '[]'::jsonb);
end
$$;

revoke all on function public.gridex_staff_customer_visible_addresses_v1(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.gridex_staff_customer_visible_addresses_v1(uuid, uuid, integer) to service_role;
