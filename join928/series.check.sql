select gridex_missing_values.history_valid_v1(q.id,q.company_id) as history,p.product_direction as direction,c.energy_direction as "contractDirection",
  (c.starts_at is not null and c.starts_at <= (q.period_start at time zone 'Europe/Stockholm')::date
   and (c.ends_at is null or c.ends_at >= ((q.period_end - interval '1 microsecond') at time zone 'Europe/Stockholm')::date)) as covering,
  jsonb_build_array(c.price_snapshot->'interval_resolution', c.price_snapshot#>'{pricing,interval_resolution}') as snapshot, r.decision,
      r.answer_ordinal as ordinal, (select count(distinct v.answer_ordinal)::int
        from gridex_missing_values.eligible_initial_review v where v.environment=r.environment
          and v.company_id=r.company_id and v.answer_ordinal<r.answer_ordinal and r.answer_ordinal>$12) as reviewed
      from gridex_missing_values.receipt r
      join gridex_missing_values.answer_row a using(inbound_id,company_id,grid_owner_id,environment)
      join gridex_missing_values.question q on q.id=a.question_id and q.environment=a.environment
        and q.company_id=a.company_id and q.customer_id=a.customer_id and q.grid_owner_id=a.grid_owner_id
      join public.metering_points p on p.id=q.point_id and p.company_id=q.company_id
  and p.customer_id=q.customer_id and p.grid_owner_id=q.grid_owner_id
  and p.normalized_metering_point_id=q.facility_id and p.status='active' and p.is_test_data=false
  join public.customer_contracts c on c.company_id=q.company_id and c.customer_id=q.customer_id
  and c.metering_point_id=p.id and c.status='active' and c.signed_at is not null
  and (c.starts_at is null or c.starts_at <= ((q.period_end - interval '1 microsecond') at time zone 'Europe/Stockholm')::date)
  and (c.ends_at is null or c.ends_at >= (q.period_start at time zone 'Europe/Stockholm')::date)
      where q.closed_at is null and r.environment='production' and r.inbound_id=$1 and r.source_digest=$2
        and r.company_id=$3 and r.grid_owner_id=$4 and a.customer_id=$5 and q.id=$6
        and q.case_number=$7 and q.facility_id=$8 and q.period_start=$9 and q.period_end=$10
        and r.decision='matched' and r.reason is null
        and ($11::text is null or exists(select from gridex_missing_values.claim c
          where c.inbound_id=r.inbound_id and c.digest=$11))
      for share of r,a,q,p,c