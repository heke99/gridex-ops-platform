import { existsSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import { applyForwardMigration, captureBefore } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const company = '00000000-0000-4000-8000-00000000000a'
const other = '00000000-0000-4000-8000-00000000000b'
const customer = '00000000-0000-4000-8000-0000000000c1'
const site = '00000000-0000-4000-8000-0000000000e1'
const point = '00000000-0000-4000-8000-0000000000d1'
const former = '00000000-0000-4000-8000-0000000000c8', later = '00000000-0000-4000-8000-0000000000c9', moved = '00000000-0000-4000-8000-0000000000d9', third = '00000000-0000-4000-8000-00000000000c'
// Körs före när filen finns i grenen. Rättningarna ska fungera både med och utan den.
const counts = '20270120679555_portfolio_and_analytics_counts'
const migrations = [
  ...(existsSync(`supabase/migrations/${counts}.sql`) ? [counts] : []),
  '20270120679650_metering_months_stockholm', '20270120679651_forecast_basis', '20270120679652_portfolio_zone_snapshot',
  '20270120679653_analytics_completed_run_and_actuals', '20270120679654_price_readiness_stockholm_date', '20270120679655_price_preview_same_content', '20270120679657_metering_months_rebuild',
]
let db: PGlite

const rows = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
/** Värden varje steg inom perioden, utan att importkedjan behövs. */
const values = (from: string, to: string, step: string, kwh: number, extra = '') => db.exec(`
  insert into metering_values(company_id,customer_id,metering_point_id,read_at,period_start,period_end,value_kwh${extra ? ',' + extra.split('=')[0] : ''})
  select '${company}','${customer}','${point}',t,t,t+interval '${step}',${kwh}${extra ? ',' + extra.split('=')[1] : ''}
  from generate_series('${from}'::timestamptz,'${to}'::timestamptz-interval '1 second',interval '${step}') t`)

beforeAll(async () => {
  // Ett gammalt månadsvärde ska flyttas när filerna körs. Då måste databasen vara den före filerna.
  const earlier = captureBefore(`${migrations[0]}.sql`)
  db = await createFullCanonicalDatabase(earlier)
  await db.exec(`set session_replication_role=replica;
    -- Värdena läggs in direkt. Importens källprov har egna tester.
    create or replace function gridex_correction_process.capture_v1() returns trigger language plpgsql as $$ begin return coalesce(new,old); end $$;
    insert into companies(id,name) values('${company}','A'),('${other}','B');
    insert into customers(id,company_id,status) values('${customer}','${company}','active');
    insert into customer_sites(id,company_id,customer_id,site_name) values('${site}','${company}','${customer}','Hem');
    insert into metering_points(id,company_id,customer_id,site_id,metering_point_id,status,bidding_zone_code,metering_method)
      values('${point}','${company}','${customer}','${site}','735999000000000001','active','SE3','Z04');
    insert into metering_point_monthly_consumption(company_id,metering_point_id,month,kwh,value_count) values('${company}','${point}','2025-11-01',7,1)`)
  // Ett månadsvärde som ligger på fel sida om skiftet när migreringen körs.
  await values('2025-11-30 23:00Z', '2025-12-31 23:00Z', '31 days', 310)
  // Historik från den gamla månadsgränsen. Punkten har sedan bytt kund.
  await db.exec(`insert into companies(id,name) values('${third}','C');
    insert into customers(id,company_id,status) values('${former}','${third}','active'),('${later}','${third}','active');
    insert into metering_points(id,company_id,customer_id,site_id,metering_point_id,status,bidding_zone_code)
      values('${moved}','${third}','${former}','00000000-0000-4000-8000-0000000000e9','735999000000000002','active','SE2');
    insert into metering_values(company_id,customer_id,metering_point_id,read_at,period_start,period_end,value_kwh)
      select '${third}','${former}','${moved}',t,t,t+interval '1 hour',1 from generate_series('2025-01-31 23:00Z'::timestamptz,'2025-04-30 21:00Z',interval '1 hour') t`)
  await db.query(`select gridex_rebuild_company_analytics_month($1,'2025-03-01')`, [third])
  await db.exec(`update metering_points set customer_id='${later}' where id='${moved}'`)
  if (!process.env.FORE) for (const migration of migrations) {
    if (earlier) await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'))
    else await applyForwardMigration(db, migration)
  }
}, 120_000)
afterAll(async () => { await db.close() })
beforeEach(async () => { await db.exec('begin; set local session_replication_role=replica') })
afterEach(async () => { await db.exec('rollback') })

const month = (value: string) => rows(`select kwh::float kwh,value_count n from metering_point_monthly_consumption where metering_point_id=$1 and month=$2`, [point, value])
const history = (value: string, companyId = company) => rows<{ month: string; kwh: number; n: number; coverage: number }>(
  `select month::text,total_kwh::float kwh,value_count::int n,coverage::float coverage from gridex_forecast_metering_history_v1($1,$2,$3,$3)`, [companyId, point, value])

describe('månadsförbrukning i svensk tid', () => {
  it('flyttar ett redan räknat månadsvärde till rätt svensk månad vid installationen', async () => {
    expect(await month('2025-12-01')).toEqual([{ kwh: 310, n: 1 }])
    expect(await month('2025-11-01')).toEqual([{ kwh: 0, n: 0 }])
  })

  it('räknar om gammal statistik på kunden som hade värdena när punkten har flyttats', async () => {
    const kept = await rows(`select customer_id::text k,actual_kwh::float kwh from customer_monthly_metrics where month='2025-03-01' and customer_id=any($1) order by 1`, [[former, later]])
    expect(kept).toEqual([{ k: former, kwh: 743 }, { k: later, kwh: 0 }])
  })

  it.each([['2026-12-01', '2026-11-30 23:00Z', '2026-12-31 23:00Z', 744], ['2026-03-01', '2026-02-28 23:00Z', '2026-03-31 22:00Z', 743],
    ['2026-10-01', '2026-09-30 22:00Z', '2026-10-31 23:00Z', 745]])('räknar alla svenska timmar i %s', async (value, from, to, hours) => {
    await values(from, to, '1 hour', 1)
    await values(to, new Date(Date.parse(to.replace(' ', 'T').replace('Z', ':00Z')) + 3_600_000).toISOString(), '1 hour', 1000)
    await db.query('select gridex_rebuild_metering_monthly_consumption($1,$2,$2)', [company, value])
    expect(await month(value)).toEqual([{ kwh: hours, n: hours }])
    expect(await rows('select kwh::float kwh from gridex_ediel_ack_replay.readable_point_month_v1($1,$2,$3)', [company, point, value])).toEqual([{ kwh: hours }])
    expect(await rows(`select coverage::float coverage,total_kwh::float kwh from gridex_forecast_metering_history_v1($1,$2,$3,$3)`, [company, point, value]))
      .toEqual([{ coverage: 1, kwh: hours }])
  })

  it('saknar mätvärden först när hela den svenska månaden är tom', async () => {
    const missing = () => rows('select metering_point_id from gridex_missing_metering_points_v1($1,$2)', [company, '2026-05-01'])
    await values('2026-04-30 21:00Z', '2026-04-30 22:00Z', '1 hour', 1)
    expect(await missing()).toHaveLength(1)
    await values('2026-04-30 22:00Z', '2026-04-30 23:00Z', '1 hour', 1)
    expect(await missing()).toHaveLength(0)
  })

  it('skriver inte om en oförändrad månad men skriver en ändrad', async () => {
    await values('2026-05-31 22:00Z', '2026-06-01 22:00Z', '1 hour', 1)
    const rebuild = async () => (await rows<{ n: number }>('select gridex_rebuild_metering_monthly_consumption($1,$2,$2) n', [company, '2026-06-01']))[0].n
    expect([await rebuild(), await rebuild()]).toEqual([1, 0])
    await values('2026-06-01 22:00Z', '2026-06-01 23:00Z', '1 hour', 1)
    expect(await rebuild()).toBe(1)
  })
})

describe('prognosens underlag', () => {
  it('räknar inte ersatta värden, produktion eller rader utan värde', async () => {
    await values('2026-02-10 00:00Z', '2026-02-10 01:00Z', '1 hour', 5, 'quantity_kwh=1')
    await values('2026-02-10 00:00Z', '2026-02-10 01:00Z', '1 hour', 50, "is_current,meter_number=false,'gammal'")
    await values('2026-02-10 00:00Z', '2026-02-10 01:00Z', '1 hour', 500, "reading_type='production'")
    await db.exec(`insert into metering_values(company_id,customer_id,metering_point_id,read_at,period_start,period_end) values('${company}','${customer}','${point}',now(),'2026-02-11Z','2026-02-12Z')`)
    expect(await rows(`select total_kwh::float kwh,value_count::int n from gridex_forecast_metering_period_totals_v1($1,$2,'2026-01-31 23:00Z','2026-02-28 23:00Z')`, [company, point]))
      .toEqual([{ kwh: 5, n: 1 }])
    expect(await history('2026-02-01')).toEqual([expect.objectContaining({ kwh: 5, n: 1 })])
  })

  it('visar delvis täckning, räknar överlapp en gång och läser bara det egna bolaget', async () => {
    await values('2026-06-30 22:00Z', '2026-07-15 10:00Z', '1 hour', 1)
    await values('2026-06-30 22:00Z', '2026-07-01 22:00Z', '1 day', 24)
    const july = (await history('2026-07-01'))[0]
    expect(july.coverage).toBeCloseTo(14.5 / 31, 4)
    expect(await history('2026-07-01', other)).toEqual([])
  })

  it('läser filterval från alla mätpunkter i bolaget', async () => {
    await db.exec(`insert into metering_points(company_id,site_id,metering_point_id,status,bidding_zone_code)
      select '${company}','${site}',lpad(i::text,18,'0'),'active',case when i=2100 then 'SE1' else 'SE4' end from generate_series(1,2100) i`)
    expect(await rows('select gridex_analytics_filter_options_v1($1) o', [company])).toEqual([{ o: { bidding_zones: ['SE1', 'SE3', 'SE4'], metering_methods: ['Z04'], statuses: ['active'] } }])
    expect(await rows('select gridex_analytics_filter_options_v1($1) o', [other])).toEqual([{ o: { bidding_zones: [], metering_methods: [], statuses: [] } }])
  })

  it('lämnar mätpunktens egenskaper vid körningen till prognosen', async () => {
    const [{ points }] = await rows<{ points: Array<Record<string, unknown>> }>(`select points from gridex_forecast_point_inventory_v2($1,'2026-08-01','2026-09-01')`, [company])
    expect(points).toEqual([expect.objectContaining({ id: point, metering_point_status: 'active', metering_method: 'Z04', customer_type: 'private' })])
  })
})

describe('sparad statistik', () => {
  const run = (id: number, status: string, created: string, end: string, kwh: number) => db.exec(`
    insert into forecast_runs(id,company_id,forecast_type,period_start,period_end,status,created_at)
      values('00000000-0000-4000-8000-0000000000f${id}','${company}','consumption','2026-08-01','${end}','${status}','${created}');
    insert into forecast_run_items(company_id,forecast_run_id,customer_id,metering_point_id,bidding_zone_code,period_start,period_end,forecast_kwh)
      values('${company}','00000000-0000-4000-8000-0000000000f${id}','${customer}','${point}','SE3','2026-08-01','2026-09-01',${kwh})`)
  const metrics = () => rows('select forecast_kwh::float forecast,actual_kwh::float actual,total_customers customers from company_monthly_metrics where company_id=$1 and month=$2', [company, '2026-08-01'])

  it('väljer den senaste färdiga körningen som täcker månaden', async () => {
    await run(1, 'completed', '2026-08-02', '2026-09-01', 100)
    await run(2, 'running', '2026-08-03', '2026-09-01', 999)
    await run(3, 'completed', '2026-08-04', '2026-08-01', 555)
    await db.query('select gridex_rebuild_company_analytics_month($1,$2)', [company, '2026-08-01'])
    expect(await metrics()).toEqual([{ forecast: 100, actual: 0, customers: 1 }])
  })

  it('för in sena värden i en äldre månad utan att ändra dess kundantal eller andra månader', async () => {
    await run(1, 'completed', '2026-08-02', '2026-09-01', 100)
    await db.query('select gridex_rebuild_company_analytics_month($1,$2)', [company, '2026-08-01'])
    await db.exec(`insert into customers(company_id,status) values('${company}','active')`)
    const refresh = async () => (await rows<{ m: string[] }>(`select gridex_refresh_metering_actuals_v1($1,'2026-06-01','2026-11-01')::text[] m`, [company]))[0].m
    expect(await refresh()).toEqual([])
    await values('2026-07-31 22:00Z', '2026-08-31 22:00Z', '31 days', 150)
    expect(await refresh()).toEqual(['2026-08-01'])
    expect(await metrics()).toEqual([{ forecast: 100, actual: 150, customers: 1 }])
    expect(await rows(`select actual_kwh::float kwh,diff_kwh::float diff from bidding_zone_monthly_metrics where company_id=$1 and month='2026-08-01' and bidding_zone_code='SE3'`, [company])).toEqual([{ kwh: 150, diff: 50 }])
    expect(await rows(`select actual_kwh::float kwh from customer_monthly_metrics where company_id=$1 and month='2026-08-01'`, [company])).toEqual([{ kwh: 150 }])
    expect(await refresh()).toEqual([])
  })
})

describe('månadsstatistiken byter bara två ställen i funktionen', () => {
  const definition = async () => (await rows<{ d: string }>(`select pg_get_functiondef('gridex_rebuild_company_analytics_month(uuid,date)'::regprocedure) d`))[0].d
  const change = () => readFileSync('supabase/migrations/20270120679653_analytics_completed_run_and_actuals.sql', 'utf8').match(/DO \$migration\$[\s\S]*?\$migration\$;/)![0]
  const before = (sql: string) => sql.replace("    and fr.status = 'completed'\n    and fr.period_end > v_month\n", '    and fr.period_end >= v_month\n').replace('fr.created_at desc, fr.id desc', 'fr.created_at desc')

  it('behåller en annan ändring i samma funktion', async () => {
    const wanted = (await definition()).replace('  v_run_id uuid;\n', '  v_run_id uuid;\n  v_annan_rattning integer;\n')
    expect(before(wanted)).not.toBe(wanted)
    await db.exec(before(wanted))
    await db.exec(change())
    expect(await definition()).toBe(wanted)
  })

  it('avbryter om stället som ska bytas saknas', async () => {
    await expect(db.exec(change())).rejects.toThrow('company_analytics_month_prerequisite_changed')
  })
})

describe('punkt som har bytt kund, elområde eller nätägare', () => {
  const next = '00000000-0000-4000-8000-0000000000c2'
  const owner = (n: number) => `00000000-0000-4000-8000-0000000000a${n}`
  const april = async (table: string, key: string) => Object.fromEntries((await rows<{ k: string; kwh: number }>(
    `select ${key}::text k,actual_kwh::float kwh from ${table} where company_id=$1 and month='2026-04-01'`, [company])).map(row => [row.k, row.kwh]))
  const customers = () => april('customer_monthly_metrics', 'customer_id')
  const refresh = () => db.query(`select gridex_refresh_metering_actuals_v1($1,'2026-01-01','2026-05-01')`, [company])
  const period = (who: string, from: string, to: string | null) => db.query(
    `insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,end_date,status) values($1,$2,$3,$4,$5,$6)`,
    [company, who, point, from, to, to ? 'ended' : 'active'])
  const late = (who: string | null, kwh: number, extra = '', value = '') => db.exec(`insert into metering_values(company_id,customer_id,metering_point_id,read_at,period_start,period_end,value_kwh,meter_number${extra})
    values('${company}',${who ? `'${who}'` : 'null'},'${point}',now(),'2026-04-20Z','2026-04-20 01:00Z',${kwh},'sen'${value})`)
  beforeEach(async () => {
    await db.exec(`insert into customers(id,company_id,status) values('${next}','${company}','active');
      insert into grid_owners(id,company_id,name,owner_code) values('${owner(1)}','${company}','Nät 1','N1'),('${owner(2)}','${company}','Nät 2','N2');
      update metering_points set grid_owner_id='${owner(1)}' where id='${point}'`)
    await values('2026-04-10 00:00Z', '2026-04-10 01:00Z', '1 hour', 100)
    await db.query(`select gridex_rebuild_company_analytics_month($1,'2026-04-01')`, [company])
    expect(await customers()).toEqual({ [customer]: 100, [next]: 0 })
  })

  it('lägger ett sent värde på kunden som hade leveransen, inte på dagens kund', async () => {
    await db.exec(`update metering_points set customer_id='${next}' where id='${point}'`)
    await late(customer, 50)
    await refresh()
    expect(await customers()).toEqual({ [customer]: 150, [next]: 0 })
  })

  it('delar bytesmånaden mellan kunderna efter leveransperioderna', async () => {
    await period(customer, '2026-01-01', '2026-04-15')
    await period(next, '2026-04-16', null)
    await db.exec(`update metering_points set customer_id='${next}' where id='${point}'`)
    await late(next, 50)
    await refresh()
    expect(await customers()).toEqual({ [customer]: 100, [next]: 50 })
  })

  it.each([['ett värde utan kund', null, false], ['ett värde på fel kund enligt leveransperioden', next, true], ['två kunder utan leveransperiod', next, false]] as const)(
    'rör inte kundernas rader vid %s men rättar bolagets total', async (_name, who, periods) => {
      if (periods) await period(customer, '2026-01-01', null)
      await db.exec(`update metering_points set customer_id='${next}' where id='${point}'`)
      await late(who, 50, ...(who ? [] : [',status,billing_status,billing_gate_status', ",'quarantined','blocked','blocked'"]))
      await refresh()
      expect(await customers()).toEqual({ [customer]: 100, [next]: 0 })
      expect(await april('company_monthly_metrics', 'company_id')).toEqual({ [company]: 150 })
    })

  it('rör inte dagens kund när bara dagens ägare pekar ut den', async () => {
    await db.exec(`update metering_points set customer_id='${next}' where id='${point}';
      update metering_values set customer_id='${next}' where metering_point_id='${point}' and period_start>='2026-04-01'`)
    await late(next, 50)
    await refresh()
    expect(await customers()).toEqual({ [customer]: 100, [next]: 0 })
  })

  it('använder elområdet och nätägaren som värdena har', async () => {
    await db.exec(`update metering_values set bidding_zone_code='SE3',grid_owner_id='${owner(1)}' where metering_point_id='${point}' and period_start>='2026-04-01';
      update metering_points set bidding_zone_code='SE4',grid_owner_id='${owner(2)}' where id='${point}'`)
    await late(customer, 50, ',price_area,grid_owner_id', `,'SE3','${owner(1)}'`)
    await refresh()
    expect(await april('bidding_zone_monthly_metrics', 'bidding_zone_code')).toMatchObject({ SE3: 150, SE4: 0 })
    expect(await april('grid_owner_monthly_metrics', 'grid_owner_id')).toMatchObject({ [owner(1)]: 150, [owner(2)]: 0 })
  })

  it.each(['utan spår', 'med ändringslogg'])('rör inte elområde och nätägare när punkten har bytt och värdet saknar uppgiften, %s', async trace => {
    if (trace === 'med ändringslogg') await db.exec(`
      update bidding_zone_monthly_metrics set metering_points_count=9; update grid_owner_monthly_metrics set metering_points_count=9;
      insert into audit_logs(company_id,entity_type,entity_id,action,old_values,new_values,actor_type,system_actor,request_id,correlation_id,resource_type,resource_id)
      values('${company}','metering_points','${point}','metering_points_update','{"bidding_zone_code":"SE3","grid_owner_id":"${owner(1)}"}',
        '{"bidding_zone_code":"SE4","grid_owner_id":"${owner(2)}"}','system','prov','p','p','metering_points','${point}')`)
    await db.exec(`update metering_points set bidding_zone_code='SE4',grid_owner_id='${owner(2)}' where id='${point}'`)
    await late(customer, 50)
    await refresh()
    expect(await april('bidding_zone_monthly_metrics', 'bidding_zone_code')).toMatchObject({ SE3: 100, SE4: 0 })
    expect(await april('grid_owner_monthly_metrics', 'grid_owner_id')).toMatchObject({ [owner(1)]: 100, [owner(2)]: 0 })
  })

  it('använder punktens uppgifter när inget har bytts', async () => {
    await late(customer, 50)
    await refresh()
    expect(await customers()).toEqual({ [customer]: 150, [next]: 0 })
    expect(await april('bidding_zone_monthly_metrics', 'bidding_zone_code')).toMatchObject({ SE3: 150 })
    expect(await april('grid_owner_monthly_metrics', 'grid_owner_id')).toMatchObject({ [owner(1)]: 150 })
  })
})

describe('fryst portföljprognos', () => {
  const zones = () => rows(`select bidding_zone_code zone,forecast_12m_kwh::float kwh from gridex_customer_portfolio_bidding_zones($1,'2026-08-01')`, [company])
  beforeEach(async () => {
    await db.exec(`set local request.jwt.claims='{"role":"service_role"}';
      insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,status) values('${company}','${customer}','${point}','2026-01-01','active')`)
    await values('2026-06-30 22:00Z', '2026-07-31 22:00Z', '31 days', 100)
    await db.query('select gridex_rebuild_metering_monthly_consumption($1,$2,$2)', [company, '2026-07-01'])
    await db.query('select gridex_snapshot_customer_portfolio_month($1,$2)', [company, '2026-08-01'])
  })

  it('visar samma frysta tal per område som i totalen efter en sen rättelse', async () => {
    const [{ total }] = await rows<{ total: number }>(`select sum(forecast_kwh)::float total from gridex_customer_portfolio_forecast_cached_internal($1,'2026-08-01')`, [company])
    expect(total).toBeGreaterThan(0)
    await db.exec(`update metering_point_monthly_consumption set kwh=9000 where month='2026-07-01'`)
    expect(await zones()).toEqual([{ zone: 'SE3', kwh: total }])
  })

  it('hittar inte på en fördelning för en äldre fryst månad som saknar den', async () => {
    await db.exec('update customer_portfolio_forecast_snapshots set zone_forecast_kwh=null')
    expect(await zones()).toEqual([{ zone: 'SE3', kwh: null }])
  })
})

it('prövar prisernas färskhet mot svensk dag efter svensk midnatt', async () => {
  const [{ definition }] = await rows<{ definition: string }>(`select pg_get_viewdef('gridex_market_price_readiness_v'::regclass) definition`)
  // Kör vyns verkliga uttryck med en fast klocka kl. 00.30 svensk tid (22.30 UTC dagen före).
  const at = "'2026-07-10 22:30Z'::timestamptz"
  const day = (date: string) => `insert into spot_price_daily_summaries(source,price_area,price_date,status,provider_fetched_at,verified_at,period_start,period_end,
      average_sek_per_kwh,min_sek_per_kwh,max_sek_per_kwh,interval_count,expected_interval_count,covered_duration_minutes,expected_duration_minutes,quality_issues,source_checksum)
    values('elprisetjustnu','SE3','${date}','verified','2026-07-10 21:00Z','2026-07-10 21:00Z','${date}'::date-interval '2 hours','${date}'::date+interval '22 hours',
      0.5,0.5,0.5,96,96,1440,1440,'[]','kontroll-${date}')`
  await db.exec(`insert into company_market_price_sources(company_id,source_key,enabled,price_areas,max_age_minutes) values('${company}','elprisetjustnu',true,'{SE3}',600);
    ${day('2026-07-10')}`)
  const sql = definition.replaceAll('now()', at).replaceAll(/\bCURRENT_DATE\b/g, `(${at} at time zone 'UTC')::date`)
  const check = () => rows(`select issue_count::int n from (${sql.replace(/;$/, '')}) r where check_key ~ 'fresh'`)
  expect(await check()).toEqual([{ n: 1 }])
  await db.exec(day('2026-07-11'))
  expect(await check()).toEqual([{ n: 0 }])
})

describe('samma prisindikation med ny kontrolltid', () => {
  const publish = async (asOf: string, price = 0.5) => (await rows<{ r: { created: boolean } }>(`select gridex_publish_market_price_preview_v2(
    p_provider=>'elprisetjustnu',p_price_area=>'SE3',p_reference_period=>'latest_complete_day',p_period_start=>'2026-08-01',p_period_end=>'2026-08-01',
    p_source_as_of=>$1::timestamptz,p_generated_at=>$1::timestamptz,p_price_sek_per_kwh=>$2,p_stale_after=>$1::timestamptz+interval '3 hours',
    p_requested_days=>1,p_included_days=>1,p_source_checksum=>'samma') r`, [asOf, price]))[0].r.created
  const versions = () => rows(`select status,(source_as_of at time zone 'UTC')::text as as_of,(stale_after at time zone 'UTC')::text stale from market_price_previews order by status,source_as_of`)
  beforeEach(async () => { await db.exec(`set local request.jwt.claims='{"role":"service_role"}'`) })

  it('flyttar giltigheten utan ny version och aldrig bakåt', async () => {
    expect(await publish('2026-08-01 10:00Z')).toBe(true)
    expect(await publish('2026-08-01 11:00Z')).toBe(false)
    expect(await publish('2026-08-01 10:30Z')).toBe(false)
    expect(await versions()).toEqual([{ status: 'active', as_of: '2026-08-01 11:00:00', stale: '2026-08-01 14:00:00' }])
  })

  it('sparar en ny version när priset ändras och behåller den gamla', async () => {
    await publish('2026-08-01 10:00Z')
    expect(await publish('2026-08-01 11:00Z', 0.6)).toBe(true)
    expect(await versions()).toEqual([
      { status: 'active', as_of: '2026-08-01 11:00:00', stale: '2026-08-01 14:00:00' },
      { status: 'superseded', as_of: '2026-08-01 10:00:00', stale: '2026-08-01 13:00:00' },
    ])
  })
})
