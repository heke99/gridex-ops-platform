// r4456: 21.4, PM.10, NY.63
// Mina sidor och fakturaunderlaget ska visa samma timmar i samma månad även efter ett bekräftat slut.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { captureBefore } from './helpers/forwardMigration'
import { edielNormalTimeMonth, segmentBounds } from '@/lib/billing/underlayIntervals'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

let db: PGlite
const [company, other] = [randomUUID(), randomUUID()]
type Month = { month_key: string; total_kwh: number; is_complete: boolean; expected_seconds: number }
let meter = 0
async function supply(end: string, own: string, change = '') {
  const [customer, site, point, period] = Array.from({ length: 4 }, () => randomUUID())
  await db.exec(`set session_replication_role=replica;
    insert into customers(id,company_id) values('${customer}','${own}');
    insert into customer_sites(id,company_id,customer_id) values('${site}','${own}','${customer}');
    insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,measurement_type)
      values('${point}','${own}','${customer}','${site}','${site}','${735999000000000000 + ++meter * 1000}','consumption');
    insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,status,start_date,actual_start_date,market_start_at,
        end_date,actual_end_date,market_end_at,source,source_process,source_message_id,source_end_message_id)
      values('${period}','${own}','${customer}','${point}','ended','2027-05-01','2027-05-01','2027-04-30 23:00Z',
        '${end}','${end}','${end} 00:00+01','ediel_qualified_source','supplier_switch_confirmation',gen_random_uuid(),gen_random_uuid());
    insert into metering_values(company_id,customer_id,site_id,metering_point_id,direction,reading_type,read_at,period_start,period_end,value_kwh,is_current,revision_status)
      select '${own}','${customer}','${site}','${point}','consumption','consumption',t,t,t+interval '1h',1,true,'current'
      from generate_series('2027-04-30 20:00Z'::timestamptz,'2027-07-12',interval '1h') t;
    ${change ? `update customer_supply_periods set ${change} where id='${period}';` : ''}
    set session_replication_role=origin`)
  return customer
}
async function months(customer: string, own = company): Promise<Month[]> {
  await db.exec('set role service_role')
  try {
    const { rows } = await db.query<Month>(`select month_key,total_kwh::float8 total_kwh,is_complete,expected_seconds::float8 expected_seconds
      from public.gridex_portal_monthly_consumption_v2($1,array[$2::uuid],'2027-05-01','2027-07-01') order by month_key`, [own, customer])
    return rows
  } finally { await db.exec('reset role') }
}
beforeAll(async () => {
  const migrations = ['20270120680500_billing_month_same_clock_after_end', '20270120680501_portal_month_same_clock_after_end']
  db = await createFullCanonicalDatabase(captureBefore(migrations[0]))
  for (const file of migrations) {
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  }
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing;
    alter role service_role with bypassrls; set session_replication_role=replica;
    insert into companies(id,name) values('${company}','Prov 1'),('${other}','Prov 2'); set session_replication_role=origin`)
}, 120000)
afterAll(async () => { await db?.close() })

it.each(['2027-07-01', '2027-07-10'])('slut %s: varje timme i en månad, samma som underlaget', async end => {
  for (const own of [company, other]) {
    const page = await months(await supply(end, own), own)
    const period = { status: 'ended', source: 'ediel_qualified_source', source_message_id: 'a', source_end_message_id: 'b', start_date: '2027-05-01',
      market_start_at: '2027-05-01T00:00:00+01:00', end_date: end, market_end_at: `${end}T00:00:00+01:00` }
    const billed = ['2027-05', '2027-06', '2027-07'].flatMap(month => {
      const bounds = stockholmMonthBounds(month), part = segmentBounds(period, bounds.start, bounds.end, edielNormalTimeMonth(month))
      const hours = (Date.parse(part.end) - Date.parse(part.start)) / 3600_000
      return hours > 0 ? [{ month_key: month, total_kwh: hours, is_complete: true, expected_seconds: hours * 3600 }] : []
    })
    expect(page).toEqual(billed)
    expect(page.reduce((sum, row) => sum + row.total_kwh, 0)).toBe((Date.parse(`${end}T00:00:00+01:00`) - Date.parse('2027-04-30T23:00:00Z')) / 3600_000)
  }
})
it('motprov: en period utan bekräftat slut från marknaden följer svensk kalender', async () => {
  const page = await months(await supply('2027-07-10', company, "source='manual'"))
  expect(page.map(row => row.total_kwh)).toEqual([31 * 24 - 1, 30 * 24, 9 * 24 + 1])
})
it('ett annat bolag kan inte läsa kunden', async () => {
  const customer = await supply('2027-07-10', company)
  await expect(months(customer, other)).rejects.toThrow('portal_consumption_customer_scope_invalid')
})

it('sparad juni i svensk kalender styr båda gränserna även när maj och juli följer normaltid', async () => {
  const customer = await supply('2027-07-10', company)
  await db.exec(`set session_replication_role=replica;
    insert into billing_underlays(id,company_id,customer_id,metering_point_id,supply_period_id,underlay_year,underlay_month,
      billing_period_start,billing_period_end,status,energy_direction,payload)
    select gen_random_uuid(),company_id,customer_id,metering_point_id,id,2027,6,'2027-06-01','2027-07-01','validated','consumption',
      jsonb_build_object('billing_period_start_instant','2027-05-31T22:00:00Z','billing_period_end_instant','2027-06-30T22:00:00Z')
    from customer_supply_periods where customer_id='${customer}' and company_id='${company}';
    set session_replication_role=origin`)
  const totals = [743, 720, 217]
  const page = await months(customer)
  expect(page.map(row => row.total_kwh)).toEqual(totals)
  expect(page.map(row => row.expected_seconds)).toEqual(totals.map(hours => hours * 3600))
  await db.exec('set role service_role')
  try {
    const { rows } = await db.query<{ kwh: number }>(`select (r->>'total_kwh')::float8 kwh from jsonb_array_elements(
      public.gridex_portal_consumption_page_v1($1,array[$2::uuid],'2027-05-01','2027-07-01')->'site_months') r order by r->>'month_key'`, [company, customer])
    expect(rows.map(row => row.kwh)).toEqual(totals)
  } finally { await db.exec('reset role') }
})

it('utan sparat underlag används samma skarv även när bara juni är styrkt som kalendermånad', async () => {
  const who = await supply('2027-07-10', company)
  await db.exec('begin')
  try {
    // Avgränsa till klockvalet. Bevisläsningen har egna prov. Begäran och
    // mätvärdena går genom de riktiga tabellerna och båda läsningarna.
    await db.exec(`set local session_replication_role=replica;
      insert into grid_owner_data_requests(company_id,customer_id,metering_point_id,request_scope,status,automation_origin,automation_key,
        requested_period_start,requested_period_end,request_payload)
      select company_id,customer_id,metering_point_id,'meter_values','sent','metering_market_data_autopilot_v1',
        'meter-values:'||company_id||':'||metering_point_id||':2027-06','2027-05-31','2027-06-30',
        '{"billing_month":"2027-06","time_zone":"Europe/Stockholm","requested_period_start":"2027-05-31T22:00:00.000Z","requested_period_end":"2027-06-30T22:00:00.000Z"}'
      from customer_supply_periods where customer_id='${who}' and company_id='${company}';
      set local session_replication_role=origin;
      create or replace function public.gridex_read_billing_civil_month_authority_v1(p_company_id uuid,p_month date,p_period_ids uuid[])
        returns table(period_id uuid,source_message_id uuid,market_start_at timestamptz) language sql security definer set search_path='pg_catalog' as $$
        select id,source_message_id,market_start_at from public.customer_supply_periods
        where company_id=p_company_id and id=any(p_period_ids) and p_month='2027-06-01'::date $$`)
    const totals = (await months(who)).map(row => row.total_kwh)
    expect(totals).toEqual([744, 719, 217])
    await db.exec('set local role service_role')
    const { rows } = await db.query<{ kwh: number }>(`select (r->>'total_kwh')::float8 kwh from jsonb_array_elements(
      public.gridex_portal_consumption_page_v1($1,array[$2::uuid],'2027-07-01','2027-07-01')->'site_months') r`, [company, who])
    expect(rows).toEqual([{ kwh: totals[2] }])
  } finally { await db.exec('rollback') }
})
