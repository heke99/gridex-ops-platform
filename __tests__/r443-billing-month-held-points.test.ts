// r4456: F1
// r443: en nekad mätpunkt stoppar inte bolagets månadskörning
// Månadskörningen (generateBillingUnderlaysForMonth) och lagringsfunktionerna är de verkliga, mot samma
// PGlite-databas som helpers/billingUnderlayFixture.ts. Utbytta gränser: schemaberedskap, uppskattning
// av saknad förbrukning och periodlåsets läsning.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { heldUnderlayPoints } from '@/lib/billing/underlayGenerationResult'
import * as fixture from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, estimates: false, beforeStore: null as null | (() => Promise<void>) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { committedServiceFetch } = await import('./helpers/committedServiceBridge')
  const rpc = committedServiceFetch(() => io.db)
  return { supabaseService: createClient('https://synthetic.example.test', 'synthetic-service-key', { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      if (String(input).includes('/rpc/gridex_store_billing_underlay_batch') && io.beforeStore) {
        const beforeStore = io.beforeStore
        io.beforeStore = null
        await beforeStore()
      }
      return String(input).includes('/rpc/') ? rpc(input, init) : read(String(input), init)
    } } }) }
})
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined, getBillingPeriodLock: async () => null }))
vi.mock('@/lib/billing/consumptionEstimate', async (original) => {
  const actual = await original<typeof import('@/lib/billing/consumptionEstimate')>()
  return { ...actual, companyEstimatesMissingConsumption: async () => io.estimates, missingWindows: (...args: Parameters<typeof actual.missingWindows>) => io.estimates ? actual.missingWindows(...args) : [] }
})
vi.mock('@/lib/onboarding/infoRequests', async (original) => ({ ...await original<object>(), createCustomerInfoRequest: async () => { throw new Error('begäran kunde inte skapas') } }))

const OPERATORS: Record<string, string> = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' }
/** PostgREST-läsning med kolumnens egen typ, så att tider och datum jämförs som i databasen. */
async function read(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input), table = url.pathname.replace('/rest/v1/', '')
  if ((init?.method ?? 'GET') !== 'GET' || !/^[a-z_0-9]+$/.test(table)) throw new Error(`Unsupported request ${init?.method} ${table}`)
  const types = new Map((await io.db.query<{ n: string; t: string }>(`select attname n, format_type(atttypid, atttypmod) t from pg_attribute where attrelid = $1::regclass and attnum > 0`, [`public.${table}`])).rows.map((row) => [row.n, row.t]))
  const values: string[] = [], where: string[] = []
  let order = '', page = ''
  const term = (column: string, text: string): string => {
    const [operator, ...rest] = text.split('.'), value = rest.join('.')
    if (operator === 'not' && value === 'is.null') return `"${column}" is not null`
    if (operator === 'is' && value === 'null') return `"${column}" is null`
    const json = /^(\w+)->>(\w+)$/.exec(column)
    if (json && types.has(json[1]) && operator === 'eq') return `"${json[1]}"->>'${json[2]}' = $${values.push(value)}`
    if (!types.has(column)) throw new Error(`Unsupported column ${table}.${column}`)
    if (operator === 'in') return `"${column}" in (${value.slice(1, -1).split(',').map((item) => `$${values.push(item.replace(/^"|"$/g, ''))}::text::${types.get(column)}`).join(',')})`
    if (!OPERATORS[operator]) throw new Error(`Unsupported filter ${column}.${text}`)
    return `"${column}" ${OPERATORS[operator]} $${values.push(value)}::text::${types.get(column)}`
  }
  for (const [key, value] of url.searchParams) {
    if (key === 'select') continue
    if (key === 'order') order = ` order by ${value.split(',').map((part) => part.replace(/^(\w+)\.(asc|desc)$/, '"$1" $2')).join(',')}`
    else if (key === 'limit' || key === 'offset') page += ` ${key} ${Number(value)}`
    else if (key === 'or') {
      const alternatives = value.slice(1, -1).replace(/and\([^)]*\)/g, (group) => group.replaceAll(',', ';')).split(',')
      where.push(`(${alternatives.map((part) => part.startsWith('and(')
        ? `(${part.slice(4, -1).split(';').map((inner) => term(inner.split('.')[0], inner.split('.').slice(1).join('.'))).join(' and ')})`
        : term(part.split('.')[0], part.split('.').slice(1).join('.'))).join(' or ')})`)
    } else where.push(term(key, value))
  }
  const { rows: data } = await io.db.query<{ r: unknown }>(`select to_jsonb(x) r from public.${table} x${where.length ? ` where ${where.join(' and ')}` : ''}${order}${page}`, values)
  return Response.json(data.map((row) => row.r))
}

const { A, LIMIT, NIGHT, billed, daily, deliver, live, own, receive, rows, seed, tasks, underlay, uuid, whole } = fixture
/** En annan kund i samma bolag, med egen mätpunkt. */
const other = { company: A, id: uuid(0x400), site: uuid(0x401), point: uuid(0x402), request: uuid(0x403), supply: uuid(0x404), contract: uuid(0x405), price: uuid(0x406) }
const snapshot = { snapshot_schema: 'gridex_contract_pricing_v7_signed_receipt', pricing_model: 'spot', price_area: 'SE3', energy_direction: 'consumption', markup_ore_per_kwh: 4.9, interval_resolution: 'monthly', vat_rate: 25 }

beforeAll(async () => {
  await fixture.bootUnderlayDatabase()
  io.db = fixture.db
  await applyForwardMigration(fixture.db, '20270120679400_correction_task_on_finalized_underlay')
  await applyForwardMigration(fixture.db, '20270120680510_estimated_consumption_billing')
  await seed('delete from public.customer_supply_periods where id = $1', [fixture.next.supply])
  await seed('insert into public.customers(id, company_id, customer_number) values ($1, $2, $3)', [other.id, A, other.id])
  await seed('insert into public.customer_sites(id, company_id, customer_id) values ($1, $2, $3)', [other.site, A, other.id])
  await seed('insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id, metering_point_id) values ($1, $2, $3, $4, $4, $5)', [other.point, A, other.id, other.site, '735999000000000031'])
  await seed(`insert into public.grid_owner_data_requests(id, company_id, customer_id, site_id, metering_point_id, request_scope) values ($1, $2, $3, $4, $5, 'billing_underlay')`, [other.request, A, other.id, other.site, other.point])
  await seed(`insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, contract_id, status, start_date) values ($1, $2, $3, $4, $5, 'active', '2026-01-01')`, [other.supply, A, other.id, other.point, other.contract])
  await seed(`insert into public.customer_contracts(id, company_id, customer_id, metering_point_id, status, starts_at, contract_price_snapshot_id, price_area_used) values ($1, $2, $3, $4, 'active', '2026-01-01', $5, 'SE3')`, [other.contract, A, other.id, other.point, other.price])
  await seed(`insert into public.contract_price_snapshots(id, company_id, customer_id, contract_id, price_plan_version_id, snapshot_json, snapshot_hash, valid_from, source) select $1, company_id, $2, $3, price_plan_version_id, snapshot_json, snapshot_hash, valid_from, source from public.contract_price_snapshots where id = $4`, [other.price, other.id, other.contract, own.price])
  await seed(`update public.contract_price_snapshots set snapshot_json = $1, pricing_model = 'spot', snapshot_schema_version = 'gridex_contract_pricing_v7_signed_receipt', base_price_components_snapshot = '[{"source_type":"spot","weight_percent":100}]' where company_id = $2`, [JSON.stringify(snapshot), A])
}, 180_000)
afterAll(fixture.closeUnderlayDatabase)
beforeEach(async () => { io.estimates = false; await fixture.resetUnderlays(); await seed(`update public.metering_points set measurement_type = 'consumption'`) })

const run = async (automated = false) => {
  // Mätvärdenas faktureringsspärr har egna prov; källans kvalificering är utbytt i fixturen.
  await seed(`update public.normalized_metering_values set billing_gate_snapshot = '{"status":"eligible"}'`)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  return generateBillingUnderlaysForMonth({ companyId: A, billingMonth: '2026-11', createdBy: fixture.ACTOR,
    ...(automated ? { automationRun: { id: uuid(915), lockToken: uuid(916) } } : {}) })
}
const of = async (point: string) => rows<{ id: string; kwh: number }>(`select id, total_kwh::float8 kwh from public.billing_underlays where metering_point_id = $1 and status in ('pending','received','validated','exported')`, [point])
const invoice = (id: string, status: string) => seed(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, partner_invoice_reference, status) values ($1, $2, $3::uuid, $3::uuid::text, $3::uuid::text, $4)`, [A, own.id, id, status])

it.each(['issued', 'credited'])('ett rättat underlag med %s faktura hålls ensamt; de andra mätpunkterna sparas i samma körning', async (status) => {
  await deliver(daily(1, 30, 10))
  expect((await run()).heldPoints).toBeUndefined()
  const [ready] = await of(own.point)
  await invoice(ready.id, status)
  const before = await underlay(ready.id)
  await deliver(whole(200))
  await deliver(whole(700), { who: other })
  const result = await run()
  expect(result.heldPoints).toEqual([{ meteringPointId: own.point, energyDirection: 'consumption', reason: 'invoiced', underlayId: ready.id, message: expect.stringContaining('fakturerats') }])
  expect(result).toMatchObject({ readyForPricing: 1, needsReview: 1 })
  expect(result.results.find((row) => row.status === 'needs_review')).toMatchObject({ underlayId: null, warnings: [expect.stringMatching(/^billing_source_finalized_underlay_requires_correction: /)] })
  // Personen som startade körningen ser samma sak.
  expect(heldUnderlayPoints(result.results)).toEqual([{ meteringPointId: own.point, text: expect.stringMatching(/^Mätvärdena har rättats efter att perioden fakturerats/) }])
  expect(await underlay(ready.id)).toEqual(before)
  expect((await of(other.point)).map((row) => row.kwh)).toEqual([700])
  expect(await billed()).toBe(300 + 700)
  expect(await tasks()).toMatchObject([{ status: 'open', reason: 'invoiced', was: 300, now: 200 }])
  // Nästa körning ger samma besked och ändrar inget.
  expect((await run()).heldPoints).toEqual(result.heldPoints)
  expect(await billed()).toBe(1000)
}, LIMIT)

it('utan faktura men med en mätpunkt som inte är klar: den gamla mängden spärras, resten sparas', async () => {
  await deliver(daily(1, 30, 10))
  await run()
  const [ready] = await of(own.point)
  await receive(daily(1, 30, 5, NIGHT))
  await deliver(whole(700), { who: other })
  const result = await run()
  expect(result.heldPoints).toMatchObject([{ meteringPointId: own.point, reason: 'not_ready', underlayId: ready.id }])
  expect(result.results.find((row) => row.status === 'needs_review')!.warnings.join(' ')).toContain('Flera register')
  expect((await of(other.point)).map((row) => row.kwh)).toEqual([700])
  await expect(fixture.service('select gridex_billing_source.assert_invoice_sources_uncorrected_v1($1, $2)', [A, [ready.id]])).rejects.toThrow()
}, LIMIT)

it('okänd riktning håller mätpunkten, inte bolaget', async () => {
  await deliver(whole(500), { code: 'E19' })
  await deliver(whole(700), { who: other })
  const result = await run()
  expect(result.heldPoints).toMatchObject([{ meteringPointId: own.point, energyDirection: null, reason: 'direction_unknown' }])
  expect(await live()).toMatchObject([{ kwh: 700 }])
}, LIMIT)

it('en ny upplösning innan fakturering räknas en gång i den verkliga månadskörningen', async () => {
  await deliver(whole(500))
  await deliver(whole(700), { who: other })
  expect(await run()).toMatchObject({ readyForPricing: 2, needsReview: 0 })
  expect(await billed()).toBe(1200)
  await deliver(daily(1, 30, 10))
  expect(await run()).toMatchObject({ readyForPricing: 2, needsReview: 0 })
  expect(await of(own.point)).toMatchObject([{ kwh: 300 }])
  expect(await billed()).toBe(1000)
}, LIMIT)

it('ett okänt fel stoppar fortfarande hela körningen', async () => {
  await deliver(whole(500))
  await fixture.db.exec(`alter table public.billing_underlay_events add constraint probe check (event_type <> 'underlay_generated') not valid`)
  try { await expect(run()).rejects.toMatchObject({ code: '23514' }) } finally { await fixture.db.exec('alter table public.billing_underlay_events drop constraint probe') }
}, LIMIT)

it('återstart efter avbrott på andra mätpunkten sparar exakt ett underlag per punkt', async () => {
  await receive(whole(500))
  await receive(whole(700), { who: other })
  await seed(`update public.normalized_metering_values set billing_gate_snapshot = '{"status":"eligible"}'`)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const automate = (id: number) => generateBillingUnderlaysForMonth({
    companyId: A, billingMonth: '2026-11', createdBy: fixture.ACTOR,
    automationRun: { id: uuid(id), lockToken: uuid(id + 1) },
  })
  // Stoppa den andra skrivningen oavsett i vilken ordning punkterna läses.
  await fixture.db.exec(`
    create sequence public.f1_probe;
    alter table public.billing_underlay_events add constraint f1_interrupt
      check (event_type <> 'underlay_generated' or nextval('public.f1_probe') <> 2) not valid;
    grant usage on sequence public.f1_probe to service_role;
  `)
  try {
    await expect(automate(901)).rejects.toMatchObject({ code: '23514' })
    expect(await live()).toHaveLength(1)
  } finally {
    await fixture.db.exec('alter table public.billing_underlay_events drop constraint f1_interrupt; drop sequence public.f1_probe')
  }
  const [first] = await live()
  const restarted = await automate(903)
  expect(restarted.readyForPricing).toBe(2)
  expect(restarted.results.map(row => row.underlayId)).toContain(first.id)
  expect(await live()).toHaveLength(2)
  expect(await billed()).toBe(1200)
}, LIMIT)

it.each([['utan mätvärden', 0, 5000 * 0.1], ['med fem dygn som saknas', 25, 25 * 10 + 5000 * 0.1 * 5 / 30]] as const)('en kund %s får en uppskattad faktura och den andra går vidare på riktiga värden', async (_, days, expected) => {
  io.estimates = true
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await seed(`update public.customers set customer_type = 'private'`)
  await seed(`update public.grid_owner_data_requests set request_scope = 'billing_underlay', sent_at = '2026-12-05', requested_period_start = null, requested_period_end = null`)
  if (days) await receive(daily(1, days, 10))
  await deliver(whole(700), { who: other })
  const result = await run()
  expect(result).toMatchObject({ readyForPricing: 2, needsReview: 0 })
  expect((await of(other.point)).map((row) => row.kwh)).toEqual([700])
  const [estimated] = await of(own.point)
  expect(estimated.kwh).toBeCloseTo(expected, 2)
  const [stored] = await rows<{ system: string; estimate: Record<string, unknown> }>(`select source_system system, payload->'estimate' estimate from public.billing_underlays where id = $1`, [estimated.id])
  expect(stored).toMatchObject({ system: days ? 'normalized_metering_values+consumption_estimate' : 'consumption_estimate', estimate: { source: 'template', annual_kwh: 5000, settings_revision: 0, method: 'annual_consumption_profile' } })
}, LIMIT)

it('sista tillåtna uppskattningen binds i en annan körning före lagring, bara den kunden stannar', async () => {
  io.estimates = true
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await seed("update public.customers set customer_type = 'private'")
  await seed("update public.grid_owner_data_requests set request_scope='billing_underlay',sent_at='2026-12-05',requested_period_start=null,requested_period_end=null")
  await deliver(whole(700), { who: other })
  io.beforeStore = async () => {
    await seed(`with prior as (
      insert into public.billing_underlays(company_id,customer_id,metering_point_id,supply_period_id,contract_id,underlay_year,underlay_month,
        billing_period_start,billing_period_end,status,total_kwh,source_system,energy_direction,settlement_type)
      select $1,$2,$3,$4,$5,2026,m,make_date(2026,m,1),make_date(2026,m+1,1),'validated',100,'consumption_estimate','consumption','invoice'
      from generate_series(9,10) m returning id,company_id
    ) insert into gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh)
      select id,company_id,'{"estimate":{}}',repeat('a',64),100 from prior`, [A,own.id,own.point,own.supply,own.contract])
  }
  const result = await run()
  expect(io.beforeStore).toBeNull()
  expect(result).toMatchObject({ readyForPricing: 1, needsReview: 1 })
  expect(result.results.find(row => row.status === 'needs_review')?.warnings).toContainEqual(expect.stringContaining('estimate_limit_reached'))
  expect((await of(other.point)).map(row => row.kwh)).toEqual([700])
  expect(await of(own.point)).toHaveLength(2)
  expect(await rows("select customer_id from public.customer_operation_tasks where task_type='metering_estimate_limit_reached'")).toEqual([{ customer_id: own.id }])
}, LIMIT)

describe('E2: fel nivå i mejlfilen', () => {
  // Ladda månadsmotorn även när bara de här två fallen körs.
  beforeAll(async () => { await import('@/lib/billing/underlayEngine') }, 180_000)
  it.each([['före uppskattning', true], ['vid bindning', true], ['före uppskattning', false], ['vid bindning', false]] as const)('en avvikelse %s håller bara den berörda företagskunden (automatisk %s)', async (when, automated) => {
    io.estimates = true
    const caseId = uuid(0x460), [start, end] = fixture.NOVEMBER
    await seed("update public.customers set customer_type='business' where id=$1", [own.id])
    await seed("update public.grid_owner_data_requests set request_scope='billing_underlay',sent_at='2026-12-05',requested_period_start=null,requested_period_end=null")
    await seed(`insert into gridex_billing_source.annual_consumption_statements(company_id,customer_id,metering_point_id,source,annual_kwh)
      values ($1,$2,$3,'contract',36000)`, [A, own.id, own.point])
    await seed(`insert into public.metering_request_cases(id,company_id,customer_id,metering_point_id,data_request_id,environment,period_start,period_end,resolution,status,step)
      values ($1,$2,$3,$4,$5,'production',$6,$7,'month','vantar_pa_svar','mejlat')`, [caseId,A,own.id,own.point,own.request,start,end])
    const file = async () => {
      await seed(`update public.metering_request_cases set status='behover_atgard',step='granska',action_code='granska_varden',
        action_text='Värdena avviker från den vanliga nivån.' where id=$1`, [caseId])
    }
    try {
      expect(await fixture.service('select public.gridex_read_estimate_basis_v1($1,$2,$3,$4,$5) r', [A,own.id,own.point,start,end]))
        .toMatchObject({ state: 'ready', customerType: 'business', annual: { source: 'contract', annualKwh: 36000 } })
      await deliver(whole(700), { who: other })
      if (when === 'före uppskattning') await file()
      else io.beforeStore = file
      const result = await run(automated)
      expect(io.beforeStore).toBeNull()
      expect(result).toMatchObject({ readyForPricing: 1, needsReview: 1 })
      if (automated) expect(result.failedCustomerIds).toEqual([own.id])
      expect(result.results.find(row => row.status === 'needs_review')?.warnings).toContainEqual(expect.stringContaining('estimate_mail_review'))
      expect(await of(own.point)).toEqual([])
      expect((await of(other.point)).map(row => row.kwh)).toEqual([700])
    } finally {
      io.beforeStore = null
      await seed('delete from public.metering_request_cases where id=$1', [caseId])
      await seed("delete from gridex_billing_source.annual_consumption_statements where customer_id=$1 and source='contract'", [own.id])
      await seed("update public.customers set customer_type='private' where id=$1", [own.id])
    }
  }, LIMIT)
})
