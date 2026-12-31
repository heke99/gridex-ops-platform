select gridex_missing_values.history_valid_v1(q.id,q.company_id) as history,p.product_direction as direction,c.energy_direction as "contractDirection",
  (c.starts_at is not null and c.starts_at <= (q.period_start at time zone 'Europe/Stockholm')::date
   and (c.ends_at is null or c.ends_at >= ((q.period_end - interval '1 microsecond') at time zone 'Europe/Stockholm')::date)) as covering,
  jsonb_build_array(c.price_snapshot->'interval_resolution', c.price_snapshot#>'{pricing,interval_resolution}') as snapshot
    from gridex_missing_values.question q join public.metering_points p on p.id=q.point_id and p.company_id=q.company_id
  and p.customer_id=q.customer_id and p.grid_owner_id=q.grid_owner_id
  and p.normalized_metering_point_id=q.facility_id and p.status='active' and p.is_test_data=false
  join public.customer_contracts c on c.company_id=q.company_id and c.customer_id=q.customer_id
  and c.metering_point_id=p.id and c.status='active' and c.signed_at is not null
  and (c.starts_at is null or c.starts_at <= ((q.period_end - interval '1 microsecond') at time zone 'Europe/Stockholm')::date)
  and (c.ends_at is null or c.ends_at >= (q.period_start at time zone 'Europe/Stockholm')::date)
    where q.closed_at is null and q.environment='production' and q.company_id=$1
      and q.customer_id=$2 and q.grid_owner_id=$3 and q.id=$4 and q.facility_id=$5
      and q.case_number=$6 and q.period_start=$7 and q.period_end=$8
    for share of q,p,c