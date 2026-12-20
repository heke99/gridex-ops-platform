-- Read-only report for 20261219640000_meter_value_billed_once.sql (row 4v, FK-09).
-- Lists source values that are in more than one finalized (bound) billing underlay for the same
-- company and metering point, and bound items whose metering point is missing or differs from the
-- underlay's. The migration stops with these counts instead of deleting anything.
-- Works before and after the migration; it reads only existing tables. Output carries IDs and
-- periods only, no customer names or personal data.

begin read only;

with bound_values as (
  select b.company_id, b.underlay_id, u.metering_point_id, u.underlay_year, u.underlay_month,
    u.billing_period_start, u.billing_period_end, s.kind as source_kind, s.value_id as source_value_id,
    u.metering_point_id is not null and u.company_id = b.company_id and i.company_id = b.company_id
      and (i.metering_point_id is null or i.metering_point_id = u.metering_point_id) as scope_ok
  from gridex_billing_source.underlay_bindings b
  join public.billing_underlays u on u.id = b.underlay_id
  join public.billing_underlay_items i on i.billing_underlay_id = b.underlay_id
  cross join lateral (values ('normalized_metering_value', i.source_normalized_metering_value_id),
                             ('metering_value', i.meter_value_id)) as s(kind, value_id)
  where s.value_id is not null
)
select 'conflict' as finding, company_id, metering_point_id, source_kind, source_value_id,
  count(distinct underlay_id) as underlay_count,
  array_agg(distinct underlay_id) as underlay_ids,
  array_agg(distinct format('%s-%s %s..%s', underlay_year, lpad(underlay_month::text, 2, '0'),
    billing_period_start, billing_period_end)) as underlay_periods
from bound_values
where scope_ok
group by company_id, metering_point_id, source_kind, source_value_id
having count(distinct underlay_id) > 1
union all
select 'unscoped' as finding, company_id, metering_point_id, source_kind, source_value_id,
  1, array[underlay_id], array[format('%s-%s', underlay_year, lpad(underlay_month::text, 2, '0'))]
from bound_values
where not scope_ok
order by finding, company_id, metering_point_id, source_value_id;

-- Totals per company (the same counts the migration reports).
with bound_values as (
  select b.company_id, b.underlay_id, u.metering_point_id, s.kind as source_kind, s.value_id as source_value_id
  from gridex_billing_source.underlay_bindings b
  join public.billing_underlays u on u.id = b.underlay_id
  join public.billing_underlay_items i on i.billing_underlay_id = b.underlay_id
  cross join lateral (values ('normalized_metering_value', i.source_normalized_metering_value_id),
                             ('metering_value', i.meter_value_id)) as s(kind, value_id)
  where s.value_id is not null and u.metering_point_id is not null
)
select company_id, count(*) as conflicting_values
from (
  select company_id from bound_values
  group by company_id, metering_point_id, source_kind, source_value_id
  having count(distinct underlay_id) > 1
) clashes
group by company_id
order by company_id;

rollback;
