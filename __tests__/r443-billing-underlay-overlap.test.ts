// r443: prodspärrar
// Ingen dag får ligga i två levande fakturaunderlag för samma mätpunkt och energiriktning.
// Spärren är migreringens egen (20261222050000), lagringsfunktionerna är de verkliga ur
// supabase/schema.sql och månadskörningen är den verkliga motorn. Källkvalificeringen ersätts.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALIGNMENT, bootConstraintDatabase } from './helpers/r443ProductionForm'
import { overlappingUnderlayScope, underlayWriteError } from '@/lib/billing/underlayPeriodOverlap'

type Row = Record<string, unknown>
const LIMIT = 30_000
const uuid = (n: number) => `21000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const A = uuid(1), B = uuid(2), PLAN = uuid(3), VERSION = uuid(4), ACTOR = uuid(5)
const tables: Record<string, Row[]> = {}
const batches: Row[][] = []
const state = { db: null as unknown as PGlite }

function builder(table: string) {
  const equals: [string, unknown][] = []
  const rows = () => (tables[table] ?? []).filter((row) => equals.every(([column, value]) => row[column] === value))
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'in', 'not', 'lt', 'lte', 'gt', 'gte', 'or', 'order', 'limit', 'is', 'neq']) chain[method] = () => chain
  chain.eq = (column: string, value: unknown) => { equals.push([column, value]); return chain }
  chain.range = () => Promise.resolve({ data: rows(), error: null })
  chain.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null })
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve)
  return chain
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => builder(table),
  rpc: async (name: string, args: { p_company_id: string; p_commands: Row[] }) => {
    if (name === 'gridex_read_effective_contract_price_timeline_v1') return { data: { kind: 'legacy' }, error: null }
    if (name === 'gridex_read_correctable_estimates_v1') return { data: [], error: null }
    if (name === 'gridex_open_final_estimate_corrections_v1') return { data: 0, error: null }
    if (name !== 'gridex_store_billing_underlay_batch') return { data: null, error: { code: 'XX000', message: name } }
    batches.push(args.p_commands)
    try {
      // Samma transaktion för hela batchen som i gridex_store_billing_underlay_batch.
      const { rows } = await state.db.query<{ ids: string[] }>(`select coalesce(jsonb_agg(gridex_billing_source.gridex_store_billing_underlay_before_source_v2($1, c->'underlay', '[]', null) order by i), '[]') ids
        from jsonb_array_elements($2::jsonb) with ordinality x(c, i)`, [args.p_company_id, JSON.stringify(args.p_commands)])
      return { data: rows[0].ids, error: null }
    } catch (error) {
      const e = error as { code?: string; message?: string; detail?: string }
      return { data: null, error: { code: e.code, message: e.message, details: e.detail ?? null, hint: null } }
    }
  },
} }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined, getBillingPeriodLock: async () => null }))
vi.mock('@/lib/billing/sourceBasis', () => ({ loadQualifiedBillingValues: async (_company: string, ids: string[]) =>
  new Map(ids.map((id) => [id, tables.normalized_metering_values.find((row) => row.id === id)])) }))
vi.mock('@/lib/billing/billingGate', () => ({ evaluateBillingGate: () => ({ eligible: true, reasons: [] }) }))
vi.mock('@/lib/billing/consumptionEstimate', () => ({ companyEstimatesMissingConsumption: async () => false, estimateMissingConsumption: async () => null, missingWindows: () => [] }))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: async () => 'requested' }))

const site = (n: number) => ({ customer: uuid(n + 1), point: uuid(n + 2), supply: uuid(n + 3), contract: uuid(n + 4), price: uuid(n + 5), value: uuid(n + 6), site: uuid(n + 7) })
const first = site(0x100), second = site(0x200), foreign = site(0x300)
const underlay = (columns: Row = {}) => {
  const row: Row = { company_id: A, customer_id: first.customer, metering_point_id: first.point, underlay_year: 2026, underlay_month: 11, status: 'received', ...columns }
  return `insert into public.billing_underlays(${Object.keys(row).join(',')}) values (${Object.values(row).map((value) => (value === null ? 'null' : `'${value}'`)).join(',')});`
}
const period = (start: string, end: string, columns: Row = {}) => underlay({ billing_period_start: start, billing_period_end: end, ...columns })
const refused = { code: '23P01', constraint: 'billing_underlays_live_period_excl' }

describe.each(['main', 'production'] as const)('överlappande fakturaunderlag, %s', (form) => {
  let db: PGlite
  beforeAll(async () => {
    db = await bootConstraintDatabase(form)
    await db.exec(ALIGNMENT)
    await db.exec(ALIGNMENT)
    // Mätpunkten har anläggning och mätpunkts-id (NOT NULL i produktionen).
    for (const [company, s] of [[A, first], [A, second], [B, foreign]] as const) {
      await db.exec(`insert into public.customers(id, company_id) values ('${s.customer}', '${company}'); insert into public.metering_points(id, company_id, customer_id, site_id, metering_point_id) values ('${s.point}', '${company}', '${s.customer}', '${s.site}', '7359990000000${s.point.slice(-5)}')`)
    }
  }, LIMIT * 2)
  beforeEach(async () => { state.db = db; batches.length = 0; await db.exec('truncate public.billing_underlays, public.billing_import_batches, public.billing_import_rows') })
  afterAll(async () => { await db?.close() })

  it.each([
    ['slutet av månaden', period('2026-11-15', '2026-12-01')],
    ['en del inuti perioden', period('2026-11-10', '2026-11-12')],
    ['en period över månadsskiftet', period('2026-10-15', '2026-11-02', { underlay_month: 10 })],
    ['samma period för en annan kund', period('2026-11-01', '2026-12-01', { customer_id: second.customer })],
    ['hela månaden utan period', underlay()],
    ['en annan kund på samma mätpunkt', period('2026-11-29', '2026-12-01', { customer_id: second.customer })],
    ['samma mätpunkt under ett annat bolag', period('2026-11-15', '2026-12-01', { company_id: B, customer_id: foreign.customer })],
  ])('nekar %s när hela november har ett levande underlag', async (_name, write) => {
    await db.exec(period('2026-11-01', '2026-12-01'))
    await expect(db.exec(write)).rejects.toMatchObject(refused)
  }, LIMIT)

  it('en rad utan period gäller hela månaden, åt båda håll', async () => {
    await db.exec(underlay())
    await expect(db.exec(period('2026-11-15', '2026-12-01'))).rejects.toMatchObject(refused)
    await expect(db.exec(underlay())).rejects.toMatchObject(refused)
    await db.exec(period('2026-12-01', '2027-01-01', { underlay_month: 12 }))
    await expect(db.exec(underlay({ underlay_month: 12 }))).rejects.toMatchObject(refused)
  }, LIMIT)

  it('tillåter delning kant i kant, andra riktningar, andra mätpunkter och ett annat bolags egen mätpunkt', async () => {
    await db.exec(period('2026-11-01', '2026-11-15'))
    await db.exec(period('2026-11-15', '2026-12-01', { customer_id: second.customer }))
    await db.exec(period('2026-11-01', '2026-12-01', { energy_direction: 'production' }))
    await db.exec(period('2026-11-01', '2026-12-01', { energy_direction: 'consumption_correction' }))
    await db.exec(period('2026-11-01', '2026-12-01', { metering_point_id: second.point, customer_id: second.customer }))
    await db.exec(period('2026-11-01', '2026-12-01', { company_id: B, metering_point_id: foreign.point, customer_id: foreign.customer }))
    // Överlapp nekas även i de andra riktningarna och hos det andra bolaget.
    await expect(db.exec(period('2026-11-20', '2026-12-01', { energy_direction: 'production' }))).rejects.toMatchObject(refused)
    await expect(db.exec(period('2026-11-20', '2026-12-01', { company_id: B, metering_point_id: foreign.point, customer_id: foreign.customer }))).rejects.toMatchObject(refused)
  }, LIMIT)

  it('ett misslyckat underlag spärrar inte, men kan inte återupplivas ovanpå ett levande', async () => {
    await db.exec(period('2026-11-01', '2026-12-01', { status: 'failed' }))
    await db.exec(period('2026-11-15', '2026-12-01'))
    await expect(db.exec(`update public.billing_underlays set status = 'validated' where status = 'failed'`)).rejects.toMatchObject(refused)
  }, LIMIT)

  it('undantar bara avstämningen av ett låst estimat och den låsta E66-projektionen', async () => {
    await db.exec(period('2026-11-01', '2026-12-01', { status: 'exported', source_system: 'consumption_estimate' }))
    await db.exec(period('2026-11-01', '2026-12-01', { underlay_month: 12, source_system: 'consumption_estimate_reconciliation', payload: `{"reconciliation_of":"${uuid(9)}"}` }))
    await db.exec(underlay({ billing_block_reason: 'mixed_e66_multisource_pricing_unqualified' }))
    await expect(db.exec(period('2026-11-20', '2026-12-01', { source_system: 'consumption_estimate_reconciliation' }))).rejects.toMatchObject(refused)
    await expect(db.exec(underlay({ billing_block_reason: 'missing_meter_values' }))).rejects.toMatchObject(refused)
  }, LIMIT)

  it('befintliga överlapp stoppar migreringen före ändring', async () => {
    const old = await bootConstraintDatabase('main')
    await old.exec(period('2026-11-01', '2026-12-01') + period('2026-11-15', '2026-12-01'))
    await expect(old.exec(ALIGNMENT)).rejects.toThrow(/data_violation: billing_underlays_live_period_excl: 1 överlappande par/)
    await old.close()
  }, LIMIT)

  it('importen avvisar bara den överlappande raden, med ett begripligt besked', async () => {
    const row = (n: number, month: number) => ({ row_number: n, underlay: { customer_id: first.customer, metering_point_id: first.point, underlay_year: 2026, underlay_month: month, status: 'received' } })
    const { rows } = await db.query<{ r: Row }>('select public.gridex_import_billing_underlays_v1($1, $2, $3, $4) r', [A, ACTOR, '{}', JSON.stringify([row(1, 11), row(2, 11), row(3, 12)])])
    expect(rows[0].r).toMatchObject({ imported: 2, failed: 1 })
    const issue = await db.query<{ d: string }>(`select issues->0->>'description' d from public.billing_import_rows where status = 'failed'`)
    expect(issue.rows).toEqual([{ d: 'Mätpunkten har redan ett levande underlag för hela eller delar av perioden. Raden importerades inte.' }])
  }, LIMIT)

  it('månadskörningen sparar övriga mätpunkter och håller bara den överlappande för granskning', async () => {
    const START = '2026-10-31T23:00:00.000Z', END = '2026-11-30T23:00:00.000Z'
    const snapshot = { snapshot_schema: 'gridex_contract_pricing_v7_signed_receipt', pricing_model: 'spot', price_area: 'SE3', energy_direction: 'consumption', markup_ore_per_kwh: 4.9, interval_resolution: 'monthly', vat_rate: 25 }
    const both = [first, second]
    tables.normalized_metering_values = both.map((s) => ({ id: s.value, company_id: A, customer_id: s.customer, metering_point_id: s.point, supply_period_id: s.supply, site_id: s.site, customer_site_id: s.site,
      period_start: START, period_end: END, quantity_kwh: '612.5', unit: 'kWh', direction: 'consumption', revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_snapshot: { status: 'eligible' }, price_area: 'SE3', metadata: {} }))
    tables.customer_supply_periods = both.map((s) => ({ id: s.supply, company_id: A, customer_id: s.customer, metering_point_id: s.point, contract_id: s.contract, site_id: s.site, customer_site_id: s.site, status: 'active', start_date: '2026-09-01', end_date: null }))
    tables.customer_contracts = both.map((s) => ({ id: s.contract, company_id: A, customer_id: s.customer, metering_point_id: s.point, status: 'active', starts_at: '2026-09-01', energy_direction: 'consumption', price_plan_id: PLAN }))
    tables.contract_price_snapshots = both.map((s) => ({ id: s.price, company_id: A, contract_id: s.contract, price_plan_version_id: VERSION, valid_from: '2026-09-01', valid_to: null, pricing_model: 'spot',
      snapshot_schema_version: 'gridex_contract_pricing_v7_signed_receipt', snapshot_json: snapshot, base_price_components_snapshot: [{ source_type: 'spot', weight_percent: 100 }], price_components_snapshot: [] }))
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const run = () => generateBillingUnderlaysForMonth({ companyId: A, billingMonth: '2026-11' })
    await db.exec(underlay({ source_system: 'ediel_utilts' }))
    const held = await run()
    expect(batches.map((batch) => batch.length)).toEqual([2, 1])
    expect(held.readyForPricing).toBe(1)
    expect(held.results.filter((row) => row.warnings.some((warning) => warning.startsWith('billing_underlay_period_overlap:')))).toMatchObject([{ status: 'needs_review', underlayId: null }])
    expect((await db.query('select metering_point_id p, status s from public.billing_underlays order by 1')).rows).toEqual([{ p: first.point, s: 'received' }, { p: second.point, s: 'validated' }])
    // När den gamla raden är avvisad går båda igenom, och en omkörning uppdaterar samma rader.
    await db.exec(`update public.billing_underlays set status = 'failed' where metering_point_id = '${first.point}'`)
    expect((await run()).readyForPricing).toBe(2)
    expect((await run()).readyForPricing).toBe(2)
    expect((await db.query(`select id from public.billing_underlays where status <> 'failed'`)).rows).toHaveLength(2)
  }, LIMIT)
})

it('andra fel lämnas orörda och ett okänt DETAIL ger ändå ett begripligt fel', () => {
  const overlap = { code: '23P01', message: 'conflicting key value violates exclusion constraint "billing_underlays_live_period_excl"', details: null }
  expect(overlappingUnderlayScope(overlap)).toBeNull()
  expect(underlayWriteError(overlap)).toMatchObject({ message: expect.stringMatching(/^billing_underlay_period_overlap: Mätpunkten har redan/), cause: overlap })
  const other = { code: '23P01', message: 'conflicting key value violates exclusion constraint "other"' }
  expect(underlayWriteError(other)).toBe(other)
  expect(underlayWriteError(null)).toBeNull()
})
