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

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, estimates: false, beforeStore: null as null | (() => Promise<void>), tasks: [] as Array<{ customerId: string; meteringPointId: string | null; description: string }> }))
vi.mock('@/lib/customers/dataTasks', async (original) => ({ ...await original<object>(), createCustomerDataTask: async (task: (typeof io.tasks)[number]) => { io.tasks.push(task) } }))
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
      if (/\/rpc\/gridex_read_billing_(month_edges|civil_month_authority)_v1$/.test(String(input))) return table(String(input), init)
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
/** Funktioner som svarar med rader. */
async function table(input: string, init?: RequestInit): Promise<Response> {
  const args = JSON.parse(String(init?.body)) as { p_company_id: string; p_month: string; p_period_ids: string[] }
  return Response.json(await fixture.service(`select coalesce(jsonb_agg(to_jsonb(x)), '[]') r from public.${input.split('/rpc/')[1]}(p_company_id => $1, p_month => $2, p_period_ids => $3) x`,
    [args.p_company_id, args.p_month, args.p_period_ids]))
}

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
  // Ladda månadsflödet under uppstarten, innan ett enskilt prov skapar sin tillfälliga trigger.
  await import('@/lib/billing/underlayEngine')
  await applyForwardMigration(fixture.db, '20270120679400_correction_task_on_finalized_underlay')
  for (const file of ['20270120680500_billing_month_same_clock_after_end', '20270120680501_portal_month_same_clock_after_end']) await applyForwardMigration(fixture.db, file)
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
beforeEach(async () => { io.estimates = false; io.beforeStore = null; io.tasks.length = 0; await fixture.resetUnderlays(); await seed(`update public.metering_points set measurement_type = 'consumption'`) })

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

const automate = async (billingMonth = '2026-11') => {
  await seed(`update public.normalized_metering_values set billing_gate_snapshot = '{"status":"eligible"}'`)
  // Ett avslutat avtal kräver ett sparat bevis som binder mätvärdet till just detta leveransslut.
  await seed(`update public.normalized_metering_values v set billing_gate_snapshot=jsonb_build_object(
    'status','eligible','contract_id',s.contract_id,'normalized_metering_value_id',v.id,'source_message_id',v.source_message_id,
    'supply_source_basis',jsonb_build_object('qualified',true,'activated',true,'companyId',s.company_id,'customerId',s.customer_id,
      'meteringPointId',s.metering_point_id,'periodId',s.id,'currentSourceMessageId',s.source_end_message_id,
      'marketStateVersion',s.market_state_version,'marketEndAt',s.market_end_at))
    from public.customer_supply_periods s join public.customer_contracts c on c.id=s.contract_id and c.company_id=s.company_id
    where v.supply_period_id=s.id and v.company_id=s.company_id and v.customer_id=s.customer_id and v.metering_point_id=s.metering_point_id
      and s.status='ended' and c.termination_reason='supply_end'`)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  return generateBillingUnderlaysForMonth({ companyId: A, billingMonth, createdBy: fixture.ACTOR, automationRun: { id: uuid(911), lockToken: uuid(912) } })
}
/** Databasen nekar en enda kund med det angivna felet. */
async function refusing<T>(message: string, code: string, work: () => Promise<T>, detail?: Record<string, string>): Promise<T> {
  await fixture.db.exec(`create function public.ft_probe() returns trigger language plpgsql as $f$ begin
      if new.metering_point_id = '${own.point}' and new.customer_id = '${own.id}' then
        raise exception '${message}' using errcode = '${code}'${detail ? ", detail = '" + JSON.stringify(detail) + "'" : ''}; end if; return new; end $f$;
    create trigger ft_probe before insert on public.billing_underlays for each row execute function public.ft_probe()`)
  try { return await work() } finally { await fixture.db.exec('drop trigger ft_probe on public.billing_underlays; drop function public.ft_probe()') }
}

it.each([
  ['billing_underlay_invalid_segment', '22023'], ['billing_underlay_invalid_energy_direction', '22023'],
  ['billing_underlay_exact_period_required', '22023'], ['billing_underlay_qualified_supply_source_required', '23514'],
  ['billing_underlay_value_not_gate_eligible', '23514'], ['billing_underlay_quantity_must_be_positive_direction_is_separate', '23514'],
])('en kund vars uppgifter databasen nekar blir ett ärende, och bolagets andra kund får sitt underlag: %s', async (message, code) => {
  await receive(whole(500))
  await receive(whole(700), { who: other })
  const result = await refusing(message, code, () => automate())
  expect(result).toMatchObject({ readyForPricing: 1, needsReview: 1, failedCustomerIds: [own.id] })
  expect(result.results.find(row => row.status === 'needs_review')).toMatchObject({ stoppedCustomerId: own.id })
  expect(await live()).toMatchObject([{ kwh: 700 }])
  expect(io.tasks).toMatchObject([{ customerId: own.id, meteringPointId: own.point }])
  // När felet är rättat får kunden sitt underlag, och den andra faktureras inte igen.
  expect(await automate()).toMatchObject({ readyForPricing: 2, needsReview: 0 })
  expect(await billed()).toBe(1200)
}, LIMIT)

it.each([
  ['billing_underlay_unexpected_failure', 'P0001'], ['billing_underlay_unexpected_failure', '23514'],
  ['billing_underlay_company_mismatch', '23503'], ['billing_underlay_commands_must_be_array', '22023'],
  ['billing_underlay_invalid_segment', '23514'], ['billing_underlay_supply_contract_price_basis_required', '23514'],
  ['billing_underlay_customer_tenant_mismatch', '23503'], ['billing_underlay_invalid_segment', '42501'], ['något annat', '23514'],
])('motprov: %s (%s) stoppar fortfarande hela körningen', async (message, code) => {
  await receive(whole(500))
  await expect(refusing(message, code, () => automate())).rejects.toMatchObject({ code })
  expect(await live()).toEqual([])
  expect(io.tasks).toEqual([])
}, LIMIT)

it('nekat prisunderlag med rätt bolag och avtal håller bara det avtalet', async () => {
  await receive(whole(500))
  await receive(whole(700), { who: other })
  const result = await refusing('billing_underlay_supply_contract_price_basis_required', '23514', () => automate(),
    { companyId: A, contractId: own.contract, reason: 'supply_contract_price_basis' })
  expect(result).toMatchObject({ priceTimelineReviewContractIds: [own.contract], readyForPricing: 1, needsReview: 1 })
  const { selectInternalDrafts } = await import('@/lib/billing/stoppedCustomers')
  const ready = result.results.find(row => row.status === 'ready_for_pricing')!
  const checks = { decisions: [], stopped: 0, review: 0, requested: 0 }
  expect(await selectInternalDrafts(A, checks, result, result.failedCustomerIds ?? []))
    .toEqual({ blocked: 1, ids: [ready.underlayId] })
  expect(result.results.find(row => row.status === 'needs_review')).toMatchObject({ stoppedCustomerId: own.id })
  expect(await live()).toMatchObject([{ kwh: 700 }])
}, LIMIT)

it.each([
  { companyId: fixture.B, contractId: own.contract }, { companyId: A, contractId: other.contract },
  { companyId: fixture.B, contractId: other.contract },
])('nekat prisunderlag utanför aktuell kund och bolag stoppar körningen: %j', async detail => {
  await receive(whole(500))
  await expect(refusing('billing_underlay_supply_contract_price_basis_required', '23514', () => automate(), detail))
    .rejects.toMatchObject({ code: '23514' })
  expect(io.tasks).toEqual([])
}, LIMIT)

it('ett fel med fel bolag i omfånget stoppar även ett annars känt kundfel', async () => {
  await receive(whole(500))
  await expect(refusing('billing_underlay_invalid_segment', '22023', () => automate(), { companyId: fixture.B }))
    .rejects.toMatchObject({ code: '22023' })
  expect(io.tasks).toEqual([])
}, LIMIT)

it('motprov: en körning som en person har startat sparar allt eller inget', async () => {
  await receive(whole(500))
  await receive(whole(700), { who: other })
  await expect(refusing('billing_underlay_invalid_segment', '22023', run)).rejects.toMatchObject({ code: '22023' })
  expect(await live()).toEqual([])
}, LIMIT)

const HOUR = 3_600_000
const hourly = (from: string, until: string) => Array.from({ length: (Date.parse(until) - Date.parse(from)) / HOUR }, (_, i) => ({
  from: new Date(Date.parse(from) + i * HOUR).toISOString(), until: new Date(Date.parse(from) + (i + 1) * HOUR).toISOString(), kwh: 1 }))
/** Bekräftad leverans maj 2027 och framåt, för en eller två kunder på var sin mätpunkt.
 *  Beviset för slutet (Z04 och Z05) är utbytt här och provas i r4456-former-customer-invoice. Tiderna prövas som i drift. */
async function summer(end: string | null, who = own) {
  await fixture.db.exec(`create or replace function gridex_billing_source.ordinary_ended_supply_v1(period public.customer_supply_periods, contract public.customer_contracts, start_at timestamptz, end_at timestamptz)
    returns boolean language sql stable as $f$ select period.status = 'ended' and period.market_start_at <= start_at and end_at <= period.market_end_at $f$`)
  await seed(`update public.customer_supply_periods set status = $2, source = 'ediel_qualified_source', source_process = 'supplier_switch_confirmation', source_message_id = gen_random_uuid(),
    start_date = '2027-05-01', actual_start_date = '2027-05-01', market_start_at = '2027-05-01 00:00+01', market_end_at = $3::timestamptz, end_date = ($3::timestamptz at time zone interval '+01:00')::date,
    source_end_message_id = case when $3::timestamptz is null then null else gen_random_uuid() end where id = $1`, [who.supply, end ? 'ended' : 'active', end])
}
const restore = () => seed(`update public.customer_supply_periods set status = 'active', source = 'manual', source_process = null, source_message_id = null, source_end_message_id = null,
  start_date = '2026-01-01', actual_start_date = null, market_start_at = null, market_end_at = null, end_date = null where id = any($1)`, [[own.supply, other.supply]])

it.each(['2027-07-01T00:00:00+01:00', '2027-07-10T00:00:00+01:00'])('slut %s: varje timme faktureras en gång och den andra kunden stoppas inte', async (end) => {
  try {
    await summer(end)
    await summer(null, other)
    await receive(hourly('2027-04-30T23:00:00Z', end))
    await receive(hourly('2027-04-30T23:00:00Z', '2027-07-31T23:00:00Z'), { who: other })
    for (const month of ['2027-05', '2027-06', '2027-07']) expect((await automate(month)).results.filter((row) => row.status !== 'ready_for_pricing'), month).toEqual([])
    const items = await rows<{ point: string; hours: number; starts: number }>(`select u.metering_point_id point, count(*)::int hours, count(distinct i.period_start)::int starts
      from public.billing_underlays u join public.billing_underlay_items i on i.billing_underlay_id = u.id where u.status = 'validated' group by 1`)
    const expected = (until: string) => (Date.parse(until) - Date.parse('2027-04-30T23:00:00Z')) / HOUR
    expect(items.find((row) => row.point === own.point)).toMatchObject({ hours: expected(end), starts: expected(end) })
    expect(items.find((row) => row.point === other.point)).toMatchObject({ hours: expected('2027-07-31T23:00:00Z'), starts: expected('2027-07-31T23:00:00Z') })
    expect(io.tasks).toEqual([])
  } finally { await restore() }
}, 120_000)

it('en timme som blir över efter en redan sparad kalendermånad blir ett ärende, och det sparade ändras inte', async () => {
  try {
    await summer('2027-07-01T00:00:00+01:00')
    await receive(hourly('2027-05-31T22:00:00Z', '2027-06-30T23:00:00Z'))
    const id = uuid(0x777)
    await seed(`insert into public.billing_underlays(id, company_id, customer_id, metering_point_id, supply_period_id, underlay_year, underlay_month, billing_period_start, billing_period_end, status, energy_direction, total_kwh, payload)
      values ($1, $2, $3, $4, $5, 2027, 6, '2027-06-01', '2027-07-01', 'validated', 'consumption', 720, '{"billing_period_start_instant":"2027-05-31T22:00:00Z","billing_period_end_instant":"2027-06-30T22:00:00Z"}')`,
    [id, A, own.id, own.point, own.supply])
    const before = await underlay(id)
    // Den andra kunden saknar mätvärden för månaden och granskas av det skälet.
    const { results, failedCustomerIds } = await automate('2027-07')
    expect(failedCustomerIds).toEqual([own.id])
    expect(results.find(row => row.warnings.some(warning => warning.includes('kortare än ett dygn'))))
      .toMatchObject({ stoppedCustomerId: own.id })
    expect(results.map((row) => row.warnings.join(' ')).filter((text) => text.includes(own.supply) || text.includes('entydig'))).toEqual([expect.stringContaining('kortare än ett dygn')])
    expect(io.tasks).toMatchObject([{ customerId: own.id, description: expect.stringContaining('kortare än ett dygn') }])
    expect(await underlay(id)).toEqual(before)
  } finally { await restore() }
}, LIMIT)

it('kundbyte 10 juli på samma mätpunkt: nekad första kund hindrar inte den andra', async () => {
  const end = '2027-07-10T00:00:00+01:00', { next } = fixture
  try {
    await summer(end)
    await seed('update public.customer_supply_periods set start_date=$2 where id=$1', [other.supply, '2027-08-01'])
    await seed("update public.customer_contracts set status='terminated',termination_reason='supply_end' where id=$1", [own.contract])
    await seed('update public.customer_contracts set status=$2 where id=$1', [next.contract, 'active'])
    await seed(`insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,status,start_date,
      actual_start_date,market_start_at,source,source_process,source_message_id)
      values ($1,$2,$3,$4,$5,'active','2027-07-10','2027-07-10',$6,'ediel_qualified_source','supplier_switch_confirmation',gen_random_uuid())`,
      [next.supply,A,next.id,next.point,next.contract,end])
    await receive([{ from: '2027-06-30T23:00:00Z', until: end, kwh: 216 }])
    await receive([{ from: end, until: '2027-07-31T23:00:00Z', kwh: 528 }], { who: next })
    const result = await refusing('billing_underlay_invalid_segment', '22023', () => automate('2027-07'))
    expect(result).toMatchObject({ readyForPricing: 1, needsReview: 1, failedCustomerIds: [own.id] })
    expect(io.tasks).toMatchObject([{ customerId: own.id, meteringPointId: own.point }])
    expect(await rows("select customer_id,total_kwh::int kwh from public.billing_underlays where status='validated'"))
      .toEqual([{ customer_id: next.id, kwh: 528 }])
    const retry = await automate('2027-07')
    expect(retry, JSON.stringify(retry.results)).toMatchObject({ readyForPricing: 2, needsReview: 0 })
    expect(await billed()).toBe(744)
  } finally {
    await seed('delete from public.customer_supply_periods where id=$1', [next.supply])
    await seed('update public.customer_contracts set termination_reason=null where id=$1', [own.contract])
    await fixture.supplyTo(own, next)
    await restore()
  }
}, 90_000)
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
