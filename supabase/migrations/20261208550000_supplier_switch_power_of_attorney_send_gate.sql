-- S1-E, ediel-defect D6-Z03-FULLMAKT: the send-time Z03 gate requires a valid fullmakt.
--
-- gridex_assert_supplier_switch_ready is the database gate every Z03 passes
-- before it is enqueued, bound or dispatched (gridex_enqueue_normal_supplier_switch_v1,
-- ediel_bind_switch_original_before_method_v1, gridex_bilateral_prodat.bind_switch_h_v1,
-- the zz_supplier_switch_dispatch_readiness trigger). It relied only on
-- customer_contract_lifecycle_readiness_v.valid_power_of_attorney, which accepts
-- any signed/active/accepted row for the contract and site and ignores the
-- scope, valid_from, expires_at and the metering point.
--
-- The gate now also requires the governing fullmakt: the newest row for the
-- same company, customer, contract and site whose signed scope includes
-- supplier_switch and whose metering point (if any) is the contract's point at
-- that site. It must be status 'signed' (a website claim is stored as
-- 'pending_verification' until it is verified), not revoked, accepted no later
-- than the send time and inside valid_from, valid_to, valid_until and
-- expires_at at the send time (Europe/Stockholm calendar days, expires_at as an
-- instant). The newest row governs so a later revocation cannot be bypassed by
-- an older fullmakt. No stored data is changed.

create or replace function public.gridex_supplier_switch_power_of_attorney_v1(
  p_company_id uuid,
  p_contract_id uuid,
  p_at timestamptz default statement_timestamp()
) returns uuid
language sql
stable
set search_path to 'pg_catalog', 'pg_temp'
as $$
  with contract as (
    select c.id, c.company_id, c.customer_id, c.metering_point_id,
           coalesce(c.customer_site_id, c.site_id) as exact_site
      from public.customer_contracts c
     where c.company_id = p_company_id
       and c.id = p_contract_id
       and (c.customer_site_id is null or c.site_id is null or c.customer_site_id = c.site_id)
  ), governing as (
    select p.id, p.status, p.accepted_at, p.signed_at, p.revoked_at,
           p.valid_from, p.valid_to, p.valid_until, p.expires_at
      from contract c
      join public.powers_of_attorney p
        on p.company_id = c.company_id
       and p.customer_id = c.customer_id
       and (p.contract_id = c.id or p.customer_contract_id = c.id)
       and (p.contract_id is null or p.customer_contract_id is null or p.contract_id = p.customer_contract_id)
       and coalesce(p.customer_site_id, p.site_id) = c.exact_site
       and (p.site_id is null or p.customer_site_id is null or p.site_id = p.customer_site_id)
       and p.scope = 'supplier_switch'
       -- Only an empty array or an array that includes supplier_switch covers a Z03.
       and jsonb_typeof(p.signed_scope_snapshot) = 'array'
       and (jsonb_array_length(p.signed_scope_snapshot) = 0
            or p.signed_scope_snapshot ? 'supplier_switch')
       and (p.metering_point_id is null or (
             (c.metering_point_id is null or p.metering_point_id = c.metering_point_id)
             and exists (
               select 1 from public.metering_points m
                where m.id = p.metering_point_id
                  and m.company_id = c.company_id
                  and m.customer_id = c.customer_id
                  and (m.site_id = c.exact_site or m.customer_site_id = c.exact_site))))
     order by p.created_at desc, p.id desc
     limit 1
  )
  select g.id
    from governing g
   where g.status = 'signed'
     and coalesce(g.accepted_at, g.signed_at) <= p_at
     and g.revoked_at is null
     and (g.valid_from is null or g.valid_from <= (p_at at time zone 'Europe/Stockholm')::date)
     and (g.valid_to is null or g.valid_to >= (p_at at time zone 'Europe/Stockholm')::date)
     and (g.valid_until is null or g.valid_until >= (p_at at time zone 'Europe/Stockholm')::date)
     and (g.expires_at is null or p_at < g.expires_at)
$$;

comment on function public.gridex_supplier_switch_power_of_attorney_v1(uuid, uuid, timestamptz) is
  'The fullmakt that authorizes a Z03 for the contract at p_at, or NULL. Newest matching row (company, customer, contract, site, supplier_switch scope, metering point) governs; it must be signed, not revoked and inside valid_from/valid_to/valid_until/expires_at.';

revoke all on function public.gridex_supplier_switch_power_of_attorney_v1(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.gridex_supplier_switch_power_of_attorney_v1(uuid, uuid, timestamptz) to service_role;

create or replace function public.gridex_assert_supplier_switch_ready(p_company_id uuid, p_contract_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_readiness record;
  v_power_of_attorney_id uuid;
begin
  select * into v_readiness
  from public.customer_contract_lifecycle_readiness_v
  where company_id=p_company_id and customer_contract_id=p_contract_id;
  if not found then
    raise exception using errcode='P0002',message='supplier_switch_contract_readiness_missing';
  end if;
  if not v_readiness.switch_ready then
    raise exception using errcode='23514',message='supplier_switch_not_ready',
      detail=array_to_string(v_readiness.blockers,',');
  end if;
  v_power_of_attorney_id := public.gridex_supplier_switch_power_of_attorney_v1(p_company_id, p_contract_id, statement_timestamp());
  if v_power_of_attorney_id is null then
    raise exception using errcode='23514',message='supplier_switch_not_ready',
      detail='valid_power_of_attorney_missing';
  end if;
  return jsonb_build_object(
    'ready',true,'contract_id',p_contract_id,
    'lifecycle_stage',v_readiness.lifecycle_stage,
    'power_of_attorney_id',v_power_of_attorney_id,
    'checked_at',clock_timestamp()
  );
end $$;

revoke all on function public.gridex_assert_supplier_switch_ready(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_assert_supplier_switch_ready(uuid, uuid) to service_role;
