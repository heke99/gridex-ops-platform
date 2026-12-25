// r4456: 20.7, 21.4, PM.10, NY.63
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { meterValueWithinSupply, readConsumptionAuthority } from '@/lib/customer-portal/consumptionAccess'
import { buildPortalSiteSupplyStatuses } from '@/lib/customer-portal/status'

vi.mock('server-only', () => ({}))
const stack = createNativeRestStack()
const uuid = (n: number) => `20627000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companies = [1, 2, 3].map(n => ({
  n, company: uuid(n), point: uuid(10 + n), period: uuid(20 + n), old: uuid(30 + n), next: uuid(40 + n),
  oldSite: uuid(50 + n), nextSite: uuid(60 + n), nextPeriod: uuid(70 + n),
}))
type Fixture = typeof companies[number]
type Row = Record<string, unknown>
type Page = { values: Array<{customer_id: string; value_kwh: number; period_start: string}>; months: Row[]; site_months: Row[] }
const rows = async <T = Row>(sql: string, args: unknown[] = []) => (await stack.db().query<T>(sql, args)).rows
const asService = async <T = Row>(sql: string, args: unknown[]) => {
  await stack.db().exec('set role service_role')
  try { return await rows<T>(sql, args) } finally { await stack.db().exec('reset role') }
}
const page = async (c: Fixture, customer = c.old) => (await asService<{ data: Page }>(
  "select public.gridex_portal_consumption_page_v1($1,array[$2::uuid],'2027-04-01','2027-04-01') data", [c.company, customer]))[0].data
const monthly = (c: Fixture, customer = c.old) => asService(
  "select to_jsonb(m) data from public.gridex_portal_monthly_consumption_v2($1,array[$2::uuid],'2027-04-01','2027-04-01') m", [c.company, customer])
const scope = (c: Fixture, customerId = c.old) => ({ companyId: c.company, customerId })
const site = (c: Fixture, next = false) => ({ id: next ? c.nextSite : c.oldSite, company_id: c.company, customer_id: next ? c.next : c.old })
const windowFor = async (c: Fixture, next = false) => {
  const { windows, excludedPeriodIds } = await readConsumptionAuthority(scope(c, next ? c.next : c.old), [site(c, next)])
  expect(excludedPeriodIds).toEqual([])
  expect(windows).toHaveLength(1)
  return windows[0]
}
// Enbart syntetiska utgångsrader. Alla läsningar körs med normala behörighetskontroller.
async function fixture(sql: string) {
  await stack.db().exec('set session_replication_role=replica')
  try { await stack.db().exec(sql) } finally { await stack.db().exec('set session_replication_role=origin') }
}

beforeAll(async () => {
  await stack.start(async db => {
    await applyForwardMigration(db,'20270120627000_portal_planned_move_out')
    await applyForwardMigration(db,'20270120627100_portal_billing_month')
  })
  await stack.db().exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on t.tgrelid=c.oid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  for (const c of companies) await fixture(`
    insert into companies(id,name) values('${c.company}','Prov ${c.n}');
    insert into customers(id,company_id) values('${c.old}','${c.company}'),('${c.next}','${c.company}');
    insert into customer_sites(id,company_id,customer_id) values
      ('${c.oldSite}','${c.company}','${c.old}'), ('${c.nextSite}','${c.company}','${c.next}');
    insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,measurement_type)
      values('${c.point}','${c.company}','${c.old}','${c.oldSite}','${c.oldSite}','735999000000000001','consumption');
    insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,status,start_date,actual_start_date,
        market_start_at,end_date,source,source_process,source_message_id,metadata)
      values('${c.period}','${c.company}','${c.old}','${c.point}','active','2027-04-11','2027-04-11',
        '2027-04-10 23:00Z','2027-04-11','ediel_qualified_source','supplier_switch_confirmation','${uuid(80+c.n)}',
        '{"planned_end_source":"customer_lifecycle_close","planned_end_reason":"move_out","planned_end_recorded_at":"2027-04-10"}');
    insert into metering_values(company_id,customer_id,site_id,metering_point_id,direction,reading_type,read_at,
        period_start,period_end,value_kwh,is_current,revision_status)
      select '${c.company}','${c.old}','${c.oldSite}','${c.point}','consumption','consumption',t,
        t,t+interval '1h',case when t='2027-04-11 22:00Z' then 10*${c.n}
          when t='2027-04-11 23:00Z' or t='2027-04-10 22:00Z' then 999 else 1 end,true,'current'
      from generate_series('2027-04-10 22:00Z'::timestamptz,'2027-04-11 23:00Z',interval '1h') as t;
  `)
}, 180_000)
afterAll(async () => { await stack.stop(); expect(stack.unsupported).toEqual([]) })

describe.each(companies)('bolag $n', c => {
  it('sidan och båda månadssummorna tar med sista timmen men inga granntimmar', async () => {
    const data = await page(c)
    const expected = { total_kwh: 23 + 10*c.n, value_count: 24, expected_seconds: 86400, covered_seconds: 86400, is_complete: true }
    expect(data.months).toMatchObject([expected])
    expect(data.site_months).toMatchObject([{ ...expected, site_id: c.oldSite }])
    expect(await monthly(c)).toEqual([{ data: data.months[0] }])
    expect(data.values).toHaveLength(24)
    expect(data.values[0].value_kwh).toBe(10*c.n)
    expect(data.values.every(v => v.customer_id === c.old && v.value_kwh !== 999)).toBe(true)
  })

  it('detaljläsningen använder samma halvöppna gräns ned på mikrosekunden', async () => {
    const window = await windowFor(c)
    expect(window).toMatchObject({ from: '2027-04-10T23:00:00.000Z', to: '2027-04-11T23:00:00.000Z' })
    const allowed = (end: string) => meterValueWithinSupply(scope(c), {
      company_id: c.company, customer_id: c.old, metering_point_id: c.point, period_start: '2027-04-11T22:00:00Z', period_end: end,
    }, [window])
    expect(allowed('2027-04-11T23:00:00Z')).toBe(true)
    expect(allowed('2027-04-11T23:00:00.000001Z')).toBe(false)
  })

  it('vid kundbyte på samma mätpunkt börjar nästa kund exakt vid gränsen', async () => {
    try {
      await fixture(`
        update metering_points set customer_id='${c.next}',customer_site_id='${c.nextSite}',site_id='${c.nextSite}' where id='${c.point}';
        insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,status,start_date,actual_start_date,market_start_at)
          values('${c.nextPeriod}','${c.company}','${c.next}','${c.point}','active','2027-04-12','2027-04-12','2027-04-11 23:00Z');
        insert into metering_values(company_id,customer_id,site_id,metering_point_id,direction,reading_type,read_at,
            period_start,period_end,value_kwh,is_current,revision_status,source_transaction_id)
          select '${c.company}','${c.next}','${c.nextSite}','${c.point}','consumption','consumption',t,
            t,t+interval '1h',case when t='2027-04-11 23:00Z' then 100*${c.n} else 888 end,true,'current','next'
          from generate_series('2027-04-11 22:00Z'::timestamptz,'2027-04-11 23:00Z',interval '1h') as t;
      `)
      expect((await page(c)).values).toEqual([])
      const next = await page(c, c.next)
      expect(next.values).toMatchObject([{ customer_id: c.next, value_kwh: 100*c.n }])
      expect(next.months).toMatchObject([{ total_kwh: 100*c.n, value_count: 1, is_complete: false }])
      expect(await monthly(c, c.next)).toEqual([{ data: next.months[0] }])
      expect((await windowFor(c, true)).from).toBe('2027-04-11T23:00:00.000Z')
      expect((await readConsumptionAuthority(scope(c), [site(c)])).windows).toEqual([])
    } finally {
      await fixture(`delete from metering_values where customer_id='${c.next}';
        delete from customer_supply_periods where id='${c.nextPeriod}';
        update metering_points set customer_id='${c.old}',customer_site_id='${c.oldSite}',site_id='${c.oldSite}' where id='${c.point}'`)
    }
  })
})

it.each([
  "source='manual'", "source_process=null", "source_message_id=null", "source_end_message_id=gen_random_uuid()",
  "metadata=metadata-'planned_end_recorded_at'", "metadata=metadata-'planned_end_source'", "metadata=metadata-'planned_end_reason'",
  "actual_end_date=end_date", "status='ending'",
])('behåller svensk midnatt utan samtliga villkor för planerad utflytt (%s)', async change => {
  const c = companies[0]
  await fixture(`update customer_supply_periods set ${change} where id='${c.period}'`)
  try {
    expect((await windowFor(c)).to).toBe('2027-04-11T22:00:00.000Z')
    const data = await page(c)
    expect(data.months).toMatchObject([{ total_kwh: 23, value_count: 23, expected_seconds: 82800 }])
    expect(data.values).toHaveLength(23)
    if (change === "status='ending'") {
      const supplyPeriods = (await rows<{period: Row}>('select to_jsonb(p) period from customer_supply_periods p where id=$1', [c.period])).map(row => row.period)
      const [status] = buildPortalSiteSupplyStatuses({ companyId: c.company, customerIds: [c.old], sites: [site(c)],
        meteringPoints: [{ id: c.point, site_id: c.oldSite }], supplyPeriods, switchRequests: [], today: '2027-04-11' })
      expect(status.message).toMatch(/planerat slutdatum är 11 april 2027/i)
    }
  } finally {
    await fixture(`update customer_supply_periods set source='ediel_qualified_source',source_process='supplier_switch_confirmation',
      source_message_id='${uuid(80+c.n)}',source_end_message_id=null,actual_end_date=null,status='active',
      metadata='{"planned_end_source":"customer_lifecycle_close","planned_end_reason":"move_out","planned_end_recorded_at":"2027-04-10"}'
      where id='${c.period}'`)
  }
})

it('ett tidigare marknadsslut begränsar den sista timmen, en korsande mätning ger ingen energi', async () => {
  const c = companies[1]
  await fixture(`update customer_supply_periods set market_end_at='2027-04-11 22:30Z' where id='${c.period}'`)
  try {
    expect((await windowFor(c)).to).toBe('2027-04-11T22:30:00.000Z')
    const data = await page(c)
    expect(data.values).toHaveLength(23)
    expect(data.months).toMatchObject([{ total_kwh: null, is_complete: false, expected_seconds: 84600 }])
    expect(data.months[0].reason_codes).toContain('reading_crosses_boundary')
  } finally { await fixture(`update customer_supply_periods set market_end_at=null where id='${c.period}'`) }
})

it('vintergränsen är oförändrad även med en senare marknadsgräns', async () => {
  const c = companies[1]
  await fixture(`update customer_supply_periods set end_date='2027-12-11', market_end_at='2027-12-12 08:00Z' where id='${c.period}'`)
  try {
    expect((await windowFor(c)).to).toBe('2027-12-11T23:00:00.000Z')
    expect(await asService("select expected_seconds::integer seconds from gridex_portal_monthly_consumption_v2($1,array[$2::uuid],'2027-12-01','2027-12-01')",
      [c.company, c.old])).toEqual([{ seconds: 11 * 86400 }])
  } finally { await fixture(`update customer_supply_periods set end_date='2027-04-11',market_end_at=null where id='${c.period}'`) }
})

it('lämnar ägarskap, roller och lagrat slutdatum orörda', async () => {
  const [a,b] = companies
  await expect(page(a, b.old)).rejects.toThrow('portal_consumption_customer_scope_invalid')
  await expect(monthly(a, b.old)).rejects.toThrow('portal_consumption_customer_scope_invalid')
  for (const foreign of [b.oldSite, a.nextSite]) {
    await expect(asService('select gridex_portal_consumption_authority_v1($1,$2,array[$3::uuid])', [a.company, a.old, foreign]))
      .rejects.toThrow('consumption_site_scope_changed')
  }
  expect(await rows('select end_date::text, market_end_at from customer_supply_periods where id=$1', [a.period]))
    .toEqual([{ end_date: '2027-04-11', market_end_at: null }])
  const privileges = await rows(`select proname, has_function_privilege('anon', oid, 'execute') anon,
    has_function_privilege('authenticated', oid, 'execute') authenticated,
    has_function_privilege('service_role', oid, 'execute') service from pg_proc
    where oid in ('public.gridex_portal_consumption_authority_v1(uuid,uuid,uuid[])'::regprocedure,
      'public.gridex_portal_consumption_page_v1(uuid,uuid[],date,date)'::regprocedure,
      'public.gridex_portal_monthly_consumption_v2(uuid,uuid[],date,date)'::regprocedure,
      'gridex_private.portal_consumption_supply_windows_v1(uuid,uuid[])'::regprocedure)`)
  expect(privileges).toHaveLength(4)
  for (const row of privileges) expect(row).toMatchObject({ anon: false, authenticated: false, service: row.proname !== 'portal_consumption_supply_windows_v1' })
})

it('kör månadens låsande underlag i läs- och skrivtransaktion med samma begränsade behörighet', async () => {
  const routines = await rows(`select n.nspname, p.provolatile,
    has_function_privilege('anon', p.oid, 'execute') anon,
    has_function_privilege('authenticated', p.oid, 'execute') authenticated,
    has_function_privilege('service_role', p.oid, 'execute') service
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.oid in (
      'gridex_private.portal_monthly_consumption_v2(uuid,uuid[],date,date)'::regprocedure,
      'gridex_private.portal_site_monthly_consumption_v1(uuid,uuid[],date,date)'::regprocedure,
      'public.gridex_portal_monthly_consumption_v1(uuid,uuid[],date,date)'::regprocedure,
      'public.gridex_portal_monthly_consumption_v2(uuid,uuid[],date,date)'::regprocedure,
      'public.gridex_portal_consumption_page_v1(uuid,uuid[],date,date)'::regprocedure)`)
  expect(routines).toHaveLength(5)
  for (const row of routines) expect(row).toMatchObject({
    provolatile: 'v', anon: false, authenticated: false, service: row.nspname === 'public',
  })
})

it('bekräftelse utan faktisk start öppnar inte ett nytt fönster', async () => {
  const c = companies[2]
  await fixture(`update customer_supply_periods set status='confirmed_by_grid_owner',actual_start_date=null where id='${c.period}'`)
  try {
    expect((await readConsumptionAuthority(scope(c), [site(c)])).windows).toEqual([])
    const data = await page(c)
    expect(data.values).toEqual([])
    expect(data.months).toMatchObject([{ is_complete: false, value_count: 0, expected_seconds: 0 }])
  } finally { await fixture(`update customer_supply_periods set status='active',actual_start_date=start_date where id='${c.period}'`) }
})

it('även när endast juli efterfrågas ligger sista timmen i juni', async () => {
  const c = companies[2]
  await stack.db().exec('begin')
  try {
    await fixture(`update customer_supply_periods set start_date='2027-06-30',actual_start_date='2027-06-30',
        market_start_at='2027-06-29 23:00Z',end_date='2027-06-30' where id='${c.period}';
      update metering_values set period_start=period_start+interval '80 days', period_end=period_end+interval '80 days',
        read_at=read_at+interval '80 days' where customer_id='${c.old}'`)
    const args = [c.company, c.old]
    const range = (start: string, end: string) => asService<{ data: Page }>(
      'select gridex_portal_consumption_page_v1($1,array[$2::uuid],$3,$4) data', [...args, start, end])
    const [both] = await range('2027-06-01', '2027-07-01')
    expect(both.data.months).toMatchObject([{ month_key: '2027-06', value_count: 24, total_kwh: 53 }])
    expect(both.data.site_months).toMatchObject([{ month_key: '2027-06', value_count: 24, total_kwh: 53 }])
    for (const month of [both.data.months[0], both.data.site_months[0]]) {
      expect(Date.parse(String(month.period_start))).toBe(Date.parse('2027-05-31T23:00:00Z'))
      expect(Date.parse(String(month.period_end))).toBe(Date.parse('2027-06-30T23:00:00Z'))
    }
    const [july] = await range('2027-07-01', '2027-07-01')
    expect(july.data.months).toEqual([])
    expect(july.data.site_months).toEqual([])
  } finally { await stack.db().exec('rollback') }
})

it.each(['2027-03','2027-06','2027-10','2027-12'])('21.4 löpande leverans, hela %s enligt fakturans klocka', async month => {
  const { edielNormalTimeMonth } = await import('@/lib/billing/underlayIntervals')
  const { start, end } = edielNormalTimeMonth(month)
  const hours = (Date.parse(end) - Date.parse(start))/3600000
  const c = companies[0]
  await stack.db().exec('begin')
  try {
    await fixture(`update customer_supply_periods set start_date='2027-01-01',actual_start_date='2027-01-01',
        market_start_at='2026-12-31 23:00Z',end_date=null,metadata='{}' where id='${c.period}' and company_id='${c.company}';
      insert into metering_values(company_id,customer_id,site_id,metering_point_id,direction,reading_type,read_at,
        period_start,period_end,value_kwh,is_current,revision_status)
      select '${c.company}','${c.old}','${c.oldSite}','${c.point}','consumption','consumption',t,t,t+interval '1h',
        case when t<'${start}' or t>='${end}' then 999 else 1 end,true,'current'
      from generate_series('${start}'::timestamptz-interval '1h','${end}'::timestamptz,interval '1h') as t`)
    const args = [c.company,c.old,month+'-01']
    const [page] = await asService<{data: Page}>('select gridex_portal_consumption_page_v1($1,array[$2::uuid],$3,$3) data',args)
    const expected = {month_key:month,total_kwh:hours,value_count:hours,is_complete:true,expected_seconds:hours*3600}
    expect(page.data.months).toMatchObject([expected])
    expect(page.data.site_months).toMatchObject([expected])
    for(const version of ['v1','v2']) {
      const [result]=await asService(`select to_jsonb(m) data from gridex_portal_monthly_consumption_${version}($1,array[$2::uuid],$3,$3) m`,args)
      expect(result.data).toMatchObject(expected)
    }
  } finally { await stack.db().exec('rollback') }
})
