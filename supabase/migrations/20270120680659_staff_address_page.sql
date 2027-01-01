-- PROD-88. The V1 function and its grants stay unchanged. As with V1,
-- only visible addresses count towards the page and its one look-ahead row.
-- Retain the same no-login owner, ownership checks and service-only grant.
create function public.gridex_staff_customer_visible_addresses_v2(
  p_company_id uuid,
  p_customer_id uuid,
  p_offset integer,
  p_limit integer
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if p_company_id is null or p_customer_id is null
     or p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 101 then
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
      limit p_limit offset p_offset
    ) page
  ), '[]'::jsonb);
end
$$;

do $$
declare
  migration_role text := current_user;
  owner_had_public_create boolean;
begin
  if not exists (
    select from pg_class t join pg_namespace n on n.oid = t.relnamespace join pg_roles o on o.oid = t.relowner
    where n.nspname = 'gridex_ediel_retention' and t.relname = 'record_tombstones'
      and o.rolname = 'gridex_ediel_retention_owner' and not o.rolcanlogin
      and pg_has_role(migration_role, o.oid, 'SET')
  ) then
    raise exception 'staff_visible_addresses_retention_owner_required' using errcode = '42501';
  end if;
  grant select (id, company_id, customer_id, type, street_1, street_2, postal_code, city, country, is_active, created_at)
    on public.customer_addresses to gridex_ediel_retention_owner;
  owner_had_public_create := has_schema_privilege('gridex_ediel_retention_owner', 'public', 'CREATE');
  if not owner_had_public_create then grant create on schema public to gridex_ediel_retention_owner; end if;
  alter function public.gridex_staff_customer_visible_addresses_v2(uuid, uuid, integer, integer) owner to gridex_ediel_retention_owner;
  set local role gridex_ediel_retention_owner;
  revoke all on function public.gridex_staff_customer_visible_addresses_v2(uuid, uuid, integer, integer) from public, anon, authenticated, service_role;
  grant execute on function public.gridex_staff_customer_visible_addresses_v2(uuid, uuid, integer, integer) to service_role;
  execute format('set local role %I', migration_role);
  if not owner_had_public_create then revoke create on schema public from gridex_ediel_retention_owner; end if;
end
$$;
