// The same company, same permissions, same source snapshot. Count function calls
// instead of asserting wall time on a shared runner.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { isCaptured } from './helpers/forwardMigration'
import { seed } from './helpers/alarmMailDatabase'

const metering = '20270120679140_daily_metering_performance.sql'
const quality = '20270120679141_data_quality_scan_performance.sql'
const company = "md5('company1')::uuid"

async function setup(db: PGlite) {
  await db.exec(`set request.jwt.claims='{"role":"service_role"}';
    set track_functions='all';
    insert into gridex_correction_process.epochs(table_name)
      select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture');`)
  // (1) One missing hour due to a permission lock. (2) Preliminary.
  // (3) Complete on an existing watch. (4) Missing. (5) Complete, no watch.
  await seed(db, `
    create temp table demo as
      select md5('company'||c)::uuid company, md5('customer'||c)::uuid customer,
        md5('point'||c||'-'||p)::uuid point, p
      from generate_series(1,2) c, generate_series(1,5) p;
    insert into companies(id,name,status,is_active)
      select distinct company,'Prov '||company,'active',true from demo;
    insert into customers(id,company_id,status,email,onboarding_status)
      select distinct customer,company,'active','prov@example.invalid','completed' from demo;
    insert into metering_points(id,company_id,customer_id,site_id,metering_point_id,product_direction,status,start_date)
      select point,company,customer,point,point::text,'consumption','active','2026-01-01' from demo;
    insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,status)
      select company,customer,point,'2026-01-01','active' from demo;
    insert into metering_series_watch(company_id,metering_point_id,supply_period_id,measurement_day,
        preliminary_due_at,final_due_date,first_detected_at,last_checked_at)
      select company,point,s.id,'2026-12-14','2026-12-15 09:00+01','2026-12-28',
        '2026-12-15 07:00+01','2026-12-15 07:00+01'
      from demo d join customer_supply_periods s on s.company_id=d.company and s.metering_point_id=d.point where p=3;
    insert into metering_values(company_id,customer_id,metering_point_id,period_start,period_end,read_at,
        quantity_kwh,value_kwh,permission_id)
      select company,customer,point,t,t+interval '1 hour',t,case when i in (2,3,4) then -1 else 1 end,
        case when i=4 then 0 when i=5 then -1 end,case when i=3 and p=1 then gen_random_uuid() end
      from demo cross join generate_series(1,48) i
      cross join lateral (select '2026-12-14 23:00+00'::timestamptz-i*interval '1 hour' as t) instant where p<>4;
    insert into normalized_metering_values(company_id,customer_id,metering_point_id,period_start,period_end,
        quantity_kwh,source_type,source_metering_value_id,status,quality_status,created_at)
      select v.company_id,v.customer_id,v.metering_point_id,v.period_start,v.period_end,v.quantity_kwh,
        'test',v.id,'active',case when d.p=2 then 'preliminary' else 'final' end,'2026-12-15 08:00+01'
      from metering_values v join demo d on v.company_id=d.company and v.metering_point_id=d.point;
    analyze metering_values; analyze normalized_metering_values; analyze metering_points; analyze customer_supply_periods;
  `)
}

async function observe(db: PGlite) {
  const rows = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
  const calls = async () => Object.fromEntries((await db.query<{ name: string; n: number }>(`
    select funcname name,calls::int n from pg_stat_xact_user_functions
    where funcname in ('gridex_metering_day_direction_v1','gridex_metering_day_reception_v1','metering_value_readable_v1')
  `)).rows.map(r => [r.name,r.n]))
  await db.exec('begin')
  const grants = await rows(`select oid::text,proowner,proacl::text,prosecdef,proconfig from pg_proc where oid in (
    'public.gridex_metering_day_state_v1(uuid,uuid,uuid,timestamptz,timestamptz)'::regprocedure,
    'public.gridex_metering_daily_control_v1(uuid,date,date,timestamptz)'::regprocedure,
    'public.gridex_scan_data_quality_v1(uuid,date,uuid)'::regprocedure) order by oid`)
  const before = await calls()
  await db.exec('set local role service_role')
  const daily = await rows(`select gridex_metering_daily_control_v1(${company},'2026-12-14','2026-12-28','2026-12-15 10:00+01') receipt`)
  await db.exec('reset role')
  const afterDaily = await calls()
  await db.exec('set local role service_role')
  const scan = await rows(`select gridex_scan_data_quality_v1(${company},'2026-12-01',null) receipt`)
  await db.exec('reset role')
  const counts = await calls()
  for (const key of Object.keys(counts)) {
    const start = key === 'metering_value_readable_v1' ? afterDaily : before
    counts[key] -= start[key] ?? 0
  }
  await db.exec('set local role service_role')
  const pointScan = await rows(`select gridex_scan_data_quality_v1(${company},'2026-12-01',md5('point1-1')::uuid) receipt`)
  await db.exec('reset role')
  const watches = await rows('select to_jsonb(w)-\'id\' item from metering_series_watch w order by company_id,metering_point_id')
  const issues = await rows(`select company_id,entity_id,entity_type,issue_type,severity,message,status,period_month,source,
    resolution_reason,open_key from data_quality_issues order by company_id,entity_id,issue_type`)
  const alerts = await rows(`select company_id,alert_type,severity,title,message,status,source,resolution_reason,open_key
    from dashboard_alerts order by company_id,alert_type`)
  const isolated = await rows(`select
    (select count(*)::int from metering_series_watch where company_id<>${company} and status='saknas') untouched,
    (select count(*)::int from data_quality_issues where company_id<>${company}) foreign_issues,
    (select count(*)::int from dashboard_alerts where company_id<>${company}) foreign_alerts,
    (select count(*)::int from data_quality_issues i join metering_values m on m.id=i.entity_id
      where i.issue_type='invalid_metering_value' and m.permission_id is not null) locked`)
  await db.exec('rollback')
  return { counts, result: { grants, daily, scan, pointScan, watches, issues, alerts, isolated } }
}

it('preserves receipts, access checks, watches, issues and alerts with fewer repeated reads', async () => {
  const db = await createFullCanonicalDatabase(isCaptured(metering) ? '67e76cccb4f01524f1c374e8debabde35e869b01' : undefined)
  try {
    await setup(db)
    const original = await observe(db)
    for (const file of [metering,quality]) await db.exec(readFileSync('supabase/migrations/' + file,'utf8'))
    const updated = await observe(db)
    expect(updated.result).toEqual(original.result)
    expect(updated.result.daily[0]).toMatchObject({ receipt: { received: 1, preliminary: 1, requested: 2, open: 3 } })
    expect(updated.result.pointScan).toEqual([{ receipt: { issues: 2 } }])
    expect(updated.result.issues.filter(row => row.issue_type === 'invalid_metering_value')).toHaveLength(11)
    expect(updated.result.isolated).toEqual([{ untouched: 1, foreign_issues: 0, foreign_alerts: 0, locked: 0 }])
    expect(updated.counts.gridex_metering_day_reception_v1).toBeGreaterThan(0)
    expect(updated.counts.metering_value_readable_v1).toBeGreaterThanOrEqual(11)
    for (const key of ['gridex_metering_day_direction_v1','gridex_metering_day_reception_v1','metering_value_readable_v1'])
      expect(updated.counts[key],key).toBeLessThan(original.counts[key])
  } finally { await db.close() }
},180_000)
