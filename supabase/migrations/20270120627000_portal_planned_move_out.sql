-- r4456: 20.7, PM.10, NY.63
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Match the announced last day used by 20270120577101. Only consumption
-- reads use this projection. The stored date and the overview are unchanged.
DO $portal$
DECLARE
  planned constant text := $p$sp.source='ediel_qualified_source' AND sp.source_process='supplier_switch_confirmation'
        AND sp.source_message_id IS NOT NULL AND sp.source_end_message_id IS NULL AND sp.actual_end_date IS NULL
        AND sp.status IN ('active','confirmed_by_grid_owner') AND isfinite(sp.market_start_at)
        AND sp.metadata->>'planned_end_source'='customer_lifecycle_close'
        AND sp.metadata->>'planned_end_reason'='move_out' AND sp.metadata->>'planned_end_recorded_at' IS NOT NULL
        AND isfinite(sp.end_date) AND sp.actual_start_date IS NOT NULL$p$;
  cutoff constant text := $e$least(sp.market_end_at, (sp.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00')$e$;
  -- Neither the detail reader nor the SQL window may reapply the local
  -- end_date ceiling once the exclusive instant has been calculated.
  projection constant text := 'CASE WHEN '||planned||' THEN NULL ELSE sp.end_date END AS end_date,
      sp.market_start_at, CASE WHEN '||planned||' THEN '||cutoff||' ELSE sp.market_end_at END AS market_end_at,';
  spec record;
  part record;
  prior text;
  updated text;
  attrs jsonb;
BEGIN
  FOR spec IN SELECT * FROM (VALUES
    ('public.gridex_portal_consumption_authority_v1(uuid,uuid,uuid[])'::regprocedure,
     'period.end_date,period.market_start_at,period.market_end_at,',replace(projection,'sp.','period.')),
    -- The page, its two totals and the standalone monthly read share these windows.
    ('gridex_private.portal_consumption_supply_windows_v1(uuid,uuid[])'::regprocedure,
     'sp.end_date, sp.market_start_at,
      sp.market_end_at,',projection),
    ('gridex_private.portal_monthly_consumption_v2(uuid,uuid[],date,date)'::regprocedure,NULL,NULL),
    ('gridex_private.portal_site_monthly_consumption_v1(uuid,uuid[],date,date)'::regprocedure,NULL,NULL)
  ) AS targets(routine,needle,replacement)
  LOOP
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=spec.routine;
    updated := prior;
    FOR part IN
      SELECT spec.needle,spec.replacement WHERE spec.needle IS NOT NULL
      UNION ALL
      SELECT * FROM (VALUES
        -- A month can contain different kinds of supply. Assign the clock
        -- to an already authorized window, never to the entire company.
        ($b$select w.customer_id, w.metering_point_id, w.starts_at, w.ends_at, w.confirmed$b$,
         $b$select w.*, w.confirmed and exists (
        select from public.customer_supply_periods sp
        where (sp.company_id,sp.customer_id,sp.metering_point_id) = (p_company_id,w.customer_id,w.metering_point_id)
          and $b$||planned||$b$
          and greatest(sp.actual_start_date::timestamp at time zone 'Europe/Stockholm',sp.market_start_at)=w.starts_at
          and $b$||cutoff||$b$=w.ends_at
      ) as market_clock$b$),
        ($b$m.local_start at time zone 'Europe/Stockholm' as starts_at,$b$,
         $b$m.local_start, m.local_start at time zone 'Europe/Stockholm' as starts_at,$b$),
        ($b$from month_bounds m
    join supply_bounds b on b.starts_at < m.ends_at and b.ends_at > m.starts_at$b$,
         $b$from supply_bounds b
    cross join lateral (
      select cal.month_key,
        case when b.market_clock then cal.local_start at time zone interval '+01:00' else cal.starts_at end as starts_at,
        case when b.market_clock then (cal.local_start + interval '1 month') at time zone interval '+01:00' else cal.ends_at end as ends_at
      from month_bounds cal
    ) m$b$),
        ('where b.starts_at < b.ends_at',
         'where b.starts_at < b.ends_at and b.starts_at < m.ends_at and b.ends_at > m.starts_at'),
        ('-- Planned dates can locate', 'min(m.starts_at) as month_start, max(m.ends_at) as month_end,
      -- Planned dates can locate'),
        ('w.has_unconfirmed_supply,', 'w.month_start, w.month_end, w.has_unconfirmed_supply,'),
        ('min(m.starts_at),
    min(m.ends_at)
  from coverage c
  join month_bounds m on m.month_key = c.month_key',
         'min(c.month_start),
    max(c.month_end)
  from coverage c')
      ) AS bounds(needle,replacement) WHERE spec.needle IS NULL
    LOOP
      IF cardinality(string_to_array(updated,part.needle))<>2 THEN
        RAISE EXCEPTION 'portal_planned_move_out_predecessor_changed % %',spec.routine,part.needle;
      END IF;
      updated := replace(updated,part.needle,part.replacement);
    END LOOP;
    EXECUTE replace(pg_get_functiondef(spec.routine),prior,updated);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=spec.routine AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
    THEN RAISE EXCEPTION 'portal_planned_move_out_attributes_changed %',spec.routine; END IF;
  END LOOP;
END $portal$;
COMMIT;
