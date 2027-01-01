// finding: OPS-1811B-12
// OPS-1811B-12: a price version change inside one supply segment (two ordinary,
// non-addendum contract_price_snapshots in the same civil month) must split the
// month at the version's Stockholm validity boundary, send each half with its own
// frozen snapshot JSON and metered kWh, and the real store (taken from
// supabase/schema.sql in PGlite) must accept both price bases. The harness is the
// one used by billing-ready-underlay-stores-contract-snapshot-json.test.ts; the
// qualified-supply authority is ported as absent, so an accepted price basis stops
// at billing_underlay_qualified_supply_source_required and nothing is written.
import { installUnderlayEstimatePorts } from './helpers/underlayEstimatePorts'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: async () => ({ guard: { userId: '20000000-0000-4000-8000-00000000000c' } }),
  requireAdminOperationalCompany: async () => '20000000-0000-4000-8000-000000000001',
}))

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const rpcCalls: Array<{ fn: string; args: Row }> = []
const storeErrors: Row[] = []
const effectivePriceTimelines = new Map<string, { data: unknown; error: Row | null }>()
let projectAutomationStores = false
let invalidAutomationProjection: 'missing' | 'different' | null = null
const effectiveTimelineRpc = 'gridex_read_effective_contract_price_timeline_v1'

function builder(table: string) {
  if (table === 'billing_automation_runs') {
    const insert = {
      insert: (row: Row) => {
        expect(row).toMatchObject({ company_id: C, status: 'running', export_requested: false, export_confirmed: false })
        return insert
      },
      select: () => insert,
      single: async () => ({ data: { id: uuid(73) }, error: null }),
    }
    return insert
  }
  // The shared source port honours equality predicates and ID cursor pages.
  const eqs: Array<[string, unknown]> = []
  let afterId: string | undefined
  let sortById = false
  let limit: number | undefined
  const rows = () => {
    const selected = (tables[table] ?? []).filter(row =>
      eqs.every(([column, value]) => row[column] === value) &&
      (afterId === undefined || (typeof row.id === 'string' && row.id > afterId)),
    )
    if (sortById) selected.sort((a, b) => String(a.id).localeCompare(String(b.id)))
    return selected.slice(0, limit)
  }
  const result = () => Promise.resolve({ data: rows(), error: null })
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'in', 'not', 'lt', 'lte', 'gte', 'or', 'is', 'neq']) {
    chain[method] = () => chain
  }
  chain.eq = (column: string, value: unknown) => { eqs.push([column, value]); return chain }
  chain.gt = (column: string, value: unknown) => {
    if (column === 'id' && typeof value === 'string') afterId = value
    return chain
  }
  chain.order = (column: string) => { if (column === 'id') sortById = true; return chain }
  chain.limit = (requested: number) => {
    limit = projectAutomationStores && table === 'billing_underlays' && sortById ? Math.min(1, requested) : requested
    return chain
  }
  chain.range = result
  chain.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null })
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => result().then(resolve, reject)
  return chain
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => builder(table),
    rpc: (fn: string, args: Row) => {
      rpcCalls.push({ fn, args })
      if (fn === effectiveTimelineRpc) {
        return Promise.resolve(effectivePriceTimelines.get(String(args.p_contract_id)) ?? { data: { kind: 'legacy' }, error: null })
      }
      const error = fn === 'gridex_store_billing_underlay_batch' ? storeErrors.shift() : undefined
      if (error) return Promise.resolve({ data: null, error })
      if (fn === 'gridex_finish_monthly_billing_run_v1') {
        return Promise.resolve({ data: args.p_run_id, error: null })
      }
      if (fn === 'gridex_prepare_test_price_series_by_underlays_v1') {
        return Promise.resolve({ data: { invoiceId: uuid(74), existing: false }, error: null })
      }
      const commands = (args.p_commands as Array<{ underlay: Row }>) ?? []
      const ids = commands.map((_, i) => `underlay-${i}`)
      if (fn === 'gridex_store_billing_underlay_batch' && projectAutomationStores) {
        commands.forEach(({ underlay }, index) => {
          const timeline = ((underlay.payload as Row).contract_price_timeline ?? {}) as Row
          let digest = typeof timeline.basisSha256 === 'string' ? timeline.basisSha256 : null
          if (index === 1 && invalidAutomationProjection === 'missing') digest = null
          if (index === 1 && invalidAutomationProjection === 'different') digest = 'e'.repeat(64)
          tables.billing_underlays.push({ ...underlay, id: ids[index], company_id: C, price_timeline_basis_sha256: digest })
        })
      }
      return Promise.resolve({ data: ids, error: null })
    },
  },
}))
vi.mock('@/lib/automation/locks', () => ({
  withAutomationLock: async (options: { lockKey: string; run: (lock: { lockKey: string; lockToken: string }) => Promise<unknown> }) =>
    options.run({ lockKey: options.lockKey, lockToken: uuid(75) }),
}))
vi.mock('@/lib/tenant/governance', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/tenant/governance')>(),
  requireCompanyOperationalForWrites: async (companyId: string) => { expect(companyId).toBe(C) },
}))
vi.mock('@/lib/metering/monthlyAutopilot', () => ({
  runMeteringMarketDataAutopilot: async () => ({ review: 0, stopped: 0, requested: 0, decisions: [] }),
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({
  assertBillingPeriodOpen: async () => undefined,
  getBillingPeriodLock: async () => null,
  captureTestPriceSeriesBillingConfiguration: async ({ companyId, underlayIds }: { companyId: string; underlayIds: string[] }) => {
    expect(companyId).toBe(C)
    expect(underlayIds).toEqual(['underlay-0', 'underlay-1'])
    return true
  },
}))
vi.mock('@/lib/billing/sourceBasis', () => ({
  loadQualifiedBillingValues: async (_c: string, ids: string[]) => new Map(ids.map(id => [id, (tables.normalized_metering_values ?? []).find(r => r.id === id)])),
}))
vi.mock('@/lib/billing/billingGate', () => ({ evaluateBillingGate: () => ({ eligible: true, reasons: [] }) }))
const estimatesMissingConsumption = vi.hoisted(() => vi.fn(async () => false))
const requestHistoricalMetering = vi.hoisted(() => vi.fn(async (): Promise<'draft_for_operator' | 'work_in_progress'> => 'draft_for_operator'))
vi.mock('@/lib/billing/consumptionEstimate', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/consumptionEstimate')>(),
  companyEstimatesMissingConsumption: estimatesMissingConsumption, estimateMissingConsumption: async () => null,
}))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: requestHistoricalMetering }))

const uuid = (n: number) => `20000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), CU = uuid(2), MP = uuid(3), SP = uuid(4), CT = uuid(5), SNAP = uuid(6), PV = uuid(7), NMV = uuid(8), SITE = uuid(9), PP = uuid(10)
// Contract price snapshot as persisted at signing: snapshot_json carries none of the keys the engine's pricing payload adds.
const snapshotJson = {
  snapshot_schema: 'gridex_contract_pricing_v7_signed_receipt', pricing_model: 'spot', price_area: 'SE3',
  energy_direction: 'consumption', markup_ore_per_kwh: 4.9, interval_resolution: 'monthly', vat_rate: 25,
}
const engineAddedKeys = ['contract_price_snapshot_id', 'pricing_model', 'base_price_components', 'price_components']
const meteringValue = {
  id: NMV, company_id: C, customer_id: CU, metering_point_id: MP, supply_period_id: SP, site_id: SITE, customer_site_id: SITE,
  period_start: '2026-08-31T22:00:00.000Z', period_end: '2026-09-30T22:00:00.000Z', quantity_kwh: '612.5', unit: 'kWh', direction: 'consumption',
  revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_snapshot: { status: 'eligible' },
  price_area: 'SE3', metadata: {},
}

function seedEngine(withValues: boolean) {
  rpcCalls.length = 0
  storeErrors.length = 0
  projectAutomationStores = false
  invalidAutomationProjection = null
  effectivePriceTimelines.clear()
  tables.normalized_metering_values = withValues ? [meteringValue] : []
  tables.customer_supply_periods = [{
    id: SP, company_id: C, customer_id: CU, metering_point_id: MP, contract_id: CT, site_id: SITE, customer_site_id: SITE,
    status: 'active', start_date: '2026-09-01', end_date: null,
  }]
  tables.customer_contracts = [{ id: CT, company_id: C, customer_id: CU, metering_point_id: MP, status: 'active', starts_at: '2026-09-01', energy_direction: 'consumption', price_plan_id: PP }]
  tables.contract_price_snapshots = [{
    id: SNAP, company_id: C, contract_id: CT, price_plan_version_id: PV, valid_from: '2026-09-01', valid_to: null, pricing_model: 'spot',
    snapshot_schema_version: 'gridex_contract_pricing_v7_signed_receipt', snapshot_json: snapshotJson,
    base_price_components_snapshot: [{ key: 'energy' }], price_components_snapshot: [{ key: 'markup' }],
  }]
  tables.billing_underlays = []
  tables.billing_underlay_items = []
}

async function engineCommands(withValues: boolean) {
  seedEngine(withValues)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-09' })
  const store = rpcCalls.find(c => c.fn === 'gridex_store_billing_underlay_batch')
  return (store?.args.p_commands ?? []) as Array<{ underlay: Row; items: Row[] }>
}

const schema = readFileSync('supabase/schema.sql', 'utf8')
const storeStart = schema.indexOf('CREATE FUNCTION public.gridex_store_billing_underlay(p_company_id uuid')
const storeFunction = schema.slice(storeStart, schema.indexOf('END $_$;', storeStart) + 'END $_$;'.length)
const priceTimelineFunctions = [
  'has_unapplied_test_price_addendum_v1',
  'require_no_unapplied_test_price_addendum_v1',
  'require_contract_price_timeline_v1',
].map(name => {
  const ddl = schema.match(new RegExp(`^CREATE FUNCTION gridex_billing_source\\.${name}\\([\\s\\S]*?^ *\\$\\$;`, 'm'))?.[0]
  if (!ddl) throw new Error(`${name} not found in schema.sql`)
  return ddl
})
let db: PGlite

beforeAll(async () => {
  expect(storeStart).toBeGreaterThan(0)
  db = new PGlite()
  await db.exec(`
    create role service_role; create schema extensions; create schema gridex_billing_source; create schema gridex_received_sources;
    create schema gridex_bilateral_prodat; create schema gridex_regulated_supply;
    grant usage on schema public, gridex_billing_source, gridex_received_sources to service_role;
    create table public.billing_underlays(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, underlay_year int, underlay_month int,
      billing_period_start date, billing_period_end date, energy_direction text, status text);
    create table public.normalized_metering_values(id uuid primary key, company_id uuid);
    create table public.customer_supply_periods(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, contract_id uuid, status text, start_date date, end_date date);
    create table public.customer_contracts(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, status text, starts_at date, ends_at date, termination_reason text);
    create table public.contract_price_snapshots(id uuid primary key, company_id uuid, contract_id uuid, price_plan_version_id uuid, snapshot_json jsonb, valid_from date, valid_to date, source text);
    create table gridex_billing_source.test_price_addendum_reviews(company_id uuid, contract_id uuid, effective_at timestamptz);
    create table public.price_plan_versions(id uuid primary key, company_id uuid, status text, locked_at timestamptz, content_sha256 text);
    create table gridex_billing_source.underlay_bindings(underlay_id uuid primary key, company_id uuid, source_basis jsonb, source_basis_hash text, exact_total_kwh numeric, actor_user_id uuid);
    create function public.ediel_require_invoice_source_copies_available_v1(uuid, uuid) returns void language sql as $$select$$;
    create function gridex_billing_source.lock_values_v1(uuid, uuid[], uuid) returns void language sql as $$select$$;
    create function gridex_bilateral_prodat.lock_supply_v1() returns void language sql as $$select$$;
    create function gridex_regulated_supply.lock_graph_v1() returns void language sql as $$select$$;
    -- These cases seed active supply only. Market qualification is outside this fixture.
    create function gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods, public.customer_contracts, timestamptz, timestamptz)
      returns boolean language sql as $$select false$$;
    create function gridex_received_sources.planned_move_out_supply_window_v1(public.customer_supply_periods, public.customer_contracts, timestamptz, timestamptz)
      returns boolean language sql as $$select false$$;
    create function gridex_received_sources.billing_supply_basis_v1(uuid, uuid, timestamptz, timestamptz) returns jsonb language sql as $$select null::jsonb$$;
  `)
  for (const ddl of priceTimelineFunctions) await db.exec(ddl)
  await installUnderlayEstimatePorts(db, schema)
  await db.exec(storeFunction)
  await db.query('insert into public.customer_supply_periods values($1,$2,$3,$4,$5,$6,$7,null)', [SP, C, CU, MP, CT, 'active', '2026-09-01'])
  await db.query('insert into public.customer_contracts(id,company_id,customer_id,metering_point_id,status,starts_at) values($1,$2,$3,$4,$5,$6)', [CT, C, CU, MP, 'active', '2026-09-01'])
  await db.query(
    `insert into public.contract_price_snapshots(id,company_id,contract_id,price_plan_version_id,snapshot_json,valid_from,source)
      values($1,$2,$3,$4,$5,$6,$7)`,
    [SNAP, C, CT, PV, JSON.stringify(snapshotJson), '2026-09-01', 'signature_prepare'],
  )
  await db.query('insert into public.price_plan_versions values($1,$2,$3,now(),$4)', [PV, C, 'active', 'a'.repeat(64)])
})

afterAll(async () => { await db?.close() })

async function storeAsServiceRole(underlay: Row, items: Row[]) {
  await db.exec('set role service_role')
  try {
    return await db.query('select public.gridex_store_billing_underlay($1, $2, $3, null) id', [C, JSON.stringify(underlay), JSON.stringify(items)])
  } finally {
    await db.exec('reset role')
  }
}


const SNAP2 = uuid(41), PV2 = uuid(42), NMV2 = uuid(43)
const cutover = '2026-09-14T22:00:00.000Z' // 2026-09-15 00:00 Europe/Stockholm
const firstPricing = { ...snapshotJson, pricing_model: 'fixed', fixed_price_ore_per_kwh: 42 }
const secondPricing = { ...firstPricing, fixed_price_ore_per_kwh: 78 }

function seedVersionChange(values: Row[]) {
  seedEngine(true)
  const first = {
    ...tables.contract_price_snapshots[0], customer_id: CU, pricing_model: 'fixed', source: 'signature_prepare',
    valid_from: '2026-09-01', valid_to: '2026-09-14', snapshot_json: firstPricing,
    base_price_components_snapshot: [], price_components_snapshot: [],
  }
  const second = {
    ...first, id: SNAP2, price_plan_version_id: PV2, source: 'issue_signed_terms',
    valid_from: '2026-09-15', valid_to: null, snapshot_json: secondPricing,
  }
  tables.contract_price_snapshots = [first, second]
  tables.normalized_metering_values = values
}

async function generate() {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-09' })
  const store = rpcCalls.find(c => c.fn === 'gridex_store_billing_underlay_batch')
  return { result, commands: (store?.args.p_commands ?? []) as Array<{ underlay: Row; items: Row[] }> }
}

describe('OPS-1811B-12 price version change inside a segment', () => {
  beforeAll(async () => {
    await db.query(`update public.contract_price_snapshots set valid_to='2026-09-14', snapshot_json=$1 where id=$2`, [JSON.stringify(firstPricing), SNAP])
    await db.query(
      `insert into public.contract_price_snapshots(id,company_id,contract_id,price_plan_version_id,snapshot_json,valid_from,source)
        values($1,$2,$3,$4,$5,$6,$7)`,
      [SNAP2, C, CT, PV2, JSON.stringify(secondPricing), '2026-09-15', 'issue_signed_terms'],
    )
    await db.query('insert into public.price_plan_versions values($1,$2,$3,now(),$4)', [PV2, C, 'active', 'b'.repeat(64)])
  })

  it('splits the month at the version boundary and the real store accepts both price bases', async () => {
    seedVersionChange([
      { ...meteringValue, period_end: cutover, quantity_kwh: '336' },
      { ...meteringValue, id: NMV2, period_start: cutover, quantity_kwh: '384' },
    ])
    const { result, commands } = await generate()
    expect(result).toMatchObject({ readyForPricing: 2, needsReview: 0 })
    expect(commands).toHaveLength(2)
    expect(commands.map(({ underlay }) => underlay.readiness_status)).toEqual(['ready', 'ready'])
    expect(commands[0].underlay).toMatchObject({
      contract_price_snapshot_id: SNAP, price_plan_version_id: PV, total_kwh: '336',
      billing_period_start: meteringValue.period_start, billing_period_end: cutover,
      payload: { contract_price_timeline: { from: meteringValue.period_start, until: meteringValue.period_end, snapshotIds: [SNAP, SNAP2] } },
    })
    expect(commands[1].underlay).toMatchObject({
      contract_price_snapshot_id: SNAP2, price_plan_version_id: PV2, total_kwh: '384',
      billing_period_start: cutover, billing_period_end: meteringValue.period_end,
      payload: { contract_price_timeline: { from: meteringValue.period_start, until: meteringValue.period_end, snapshotIds: [SNAP, SNAP2] } },
    })
    expect(commands[0].underlay.pricing_snapshot).toStrictEqual(firstPricing)
    expect(commands[1].underlay.pricing_snapshot).toStrictEqual(secondPricing)
    expect(commands.map(({ items }) => items.map(item => item.source_normalized_metering_value_id))).toEqual([[NMV], [NMV2]])
    for (const { underlay, items } of commands) {
      await expect(storeAsServiceRole(underlay, items)).rejects.toThrow(/billing_underlay_qualified_supply_source_required/)
    }
    const rows = await db.query<{ n: number }>('select count(*)::int n from public.billing_underlays')
    expect(rows.rows[0].n).toBe(0)
  })

  it('the real store refuses a half priced with the other version', async () => {
    seedVersionChange([
      { ...meteringValue, period_end: cutover, quantity_kwh: '336' },
      { ...meteringValue, id: NMV2, period_start: cutover, quantity_kwh: '384' },
    ])
    const { commands } = await generate()
    const [first, second] = commands
    await expect(storeAsServiceRole({
      ...second.underlay, contract_price_snapshot_id: SNAP, pricing_snapshot_id: SNAP, price_plan_version_id: PV, pricing_snapshot: firstPricing,
    }, second.items)).rejects.toThrow(/billing_underlay_supply_contract_price_basis_required/)
    await expect(storeAsServiceRole({
      ...first.underlay, contract_price_snapshot_id: SNAP2, pricing_snapshot_id: SNAP2, price_plan_version_id: PV2, pricing_snapshot: secondPricing,
    }, first.items)).rejects.toThrow(/billing_underlay_supply_contract_price_basis_required/)
  })

  it('holds the segment for review when a metering interval crosses the version boundary', async () => {
    seedVersionChange([{ ...meteringValue, quantity_kwh: '720' }])
    const { result, commands } = await generate()
    expect(result).toMatchObject({ readyForPricing: 0, needsReview: 1 })
    expect(result.results[0].warnings).toContainEqual(expect.stringMatching(/^billing_price_version_source_period_incomplete:/))
    expect(commands).toHaveLength(0)
  })

  it('holds the segment when the two versions leave a gap', async () => {
    seedVersionChange([
      { ...meteringValue, period_end: cutover, quantity_kwh: '336' },
      { ...meteringValue, id: NMV2, period_start: cutover, quantity_kwh: '384' },
    ])
    tables.contract_price_snapshots[1].valid_from = '2026-09-16'
    const { result, commands } = await generate()
    expect(result).toMatchObject({ readyForPricing: 0, needsReview: 1 })
    expect(result.results[0].warnings).toContainEqual(expect.stringMatching(/^billing_price_snapshot_segment_incomplete:/))
    expect(commands).toHaveLength(0)
  })
})
