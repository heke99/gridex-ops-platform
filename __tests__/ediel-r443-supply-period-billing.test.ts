// r4456: F1
// R44.3 M03 / PROV.A10. Synthetic data, service ports adapted from billing-ready-underlay-stores-contract-snapshot-json.test.ts. Actual billingGate and underlayEngine.
// r4456: NY.64
import { expect, it, vi } from 'vitest'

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

const B = uuid(22), SPB = uuid(24), CTB = uuid(25)
const boundary = '2026-09-15T22:00:00.000Z'
function reading(b: boolean, start:string, end:string, amount:string) {
  const id = b ? uuid(28) : NMV, source = b ? uuid(29) : uuid(19)
  return {...meteringValue, id, customer_id:b ? B : CU, supply_period_id:b ? SPB : SP, period_start:start, period_end:end,
    quantity_kwh:amount,source_message_id:source,source_metering_value_id:b ? uuid(30):uuid(20), revision_number:1,
    billing_source_message:{id:source,company_id:C,message_family:'UTILTS',status:'validated'},
    billing_source_basis:{version:1,qualified:true,normalizedValueId:id,sourceMessageId:source,quantityKwh:amount,quantityType:'136',productCode:null,quality:null,qualityEstablished:true}}
}
it.each([false,true])('binds billing readiness to each customer at the Stockholm transfer boundary (crossing = %s)', async crossing => {
  seedEngine(false)
  tables.customer_supply_periods.push({...tables.customer_supply_periods[0],id:SPB,customer_id:B,contract_id:CTB,start_date:'2026-09-16'})
  tables.customer_supply_periods[0].end_date='2026-09-15'
  tables.customer_contracts.push({...tables.customer_contracts[0],id:CTB,customer_id:B,starts_at:'2026-09-16'})
  tables.contract_price_snapshots.push({...tables.contract_price_snapshots[0],id:uuid(26),contract_id:CTB})
  tables.normalized_metering_values = crossing ? [reading(false,meteringValue.period_start,meteringValue.period_end,'612.5')] :
    [reading(false,meteringValue.period_start,boundary,'200'),reading(true,boundary,meteringValue.period_end,'412.5')]
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-09' })
  const commands = (rpcCalls.find(c=>c.fn==='gridex_store_billing_underlay_batch')?.args.p_commands ?? []) as Array<{underlay:Row,items:Row[]}>
  expect(commands).toHaveLength(2)
  for (const [customerId, amount] of [[CU, '200'], [B, '412.5']]) {
    const command = commands.find(({underlay}) => underlay.customer_id === customerId)
    expect(command?.underlay).toMatchObject(crossing
      ? {status:'pending', readiness_status:'blocked'}
      : {status:'validated', readiness_status:'ready', total_kwh:amount})
    expect(command?.items.map(item => item.status)).toEqual([crossing ? 'needs_review' : 'ready_for_pricing'])
  }
  expect(result.readyForPricing).toBe(crossing ? 0 : 2)
  if (crossing) for (const row of result.results) expect(row.warnings).toContainEqual(expect.stringContaining('source_interval_requires_finer_data'))
})

it('en redan särredovisad inmatningsperiod ger inget andra underlag', async () => {
  seedEngine(false)
  tables.normalized_metering_values = [{ ...reading(false, meteringValue.period_start, meteringValue.period_end, '100'), direction: 'production' }]
  tables.customer_supply_periods[0].source_process = 'production_receipt_obligation'
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({
    companyId: C, billingMonth: '2026-09', separateProductionPeriodIds: [SP], automationRun: { id: uuid(51), lockToken: uuid(52) },
  })
  expect(result.underlays).toBe(0)
  expect(rpcCalls.some(call => call.fn === 'gridex_store_billing_underlay_batch')).toBe(false)
})

it.each(['production','consumption'])('manuell körning med %s får inte spara inmatning i förbrukningens flöde', async direction => {
  seedEngine(false)
  tables.normalized_metering_values = [{ ...reading(false, meteringValue.period_start, meteringValue.period_end, '100'), direction: 'production' }]
  tables.customer_contracts[0].energy_direction = direction
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-09', createdBy: uuid(51) })
  expect(result.results[0].warnings).toContainEqual(expect.stringContaining('production_settled_separately'))
  expect(rpcCalls.some(call => call.fn === 'gridex_store_billing_underlay_batch')).toBe(false)
})

it('rejects overlapping civil supply dates before creating either underlay', async () => {
  seedEngine(true)
  tables.customer_supply_periods.push({...tables.customer_supply_periods[0],id:SPB,customer_id:B,contract_id:CTB,start_date:'2026-09-16'})
  tables.customer_supply_periods[0].end_date='2026-09-16'
  const {generateBillingUnderlaysForMonth} = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({companyId:C,billingMonth:'2026-09'})
  expect(result.readyForPricing).toBe(0)
  expect(result.results[0].warnings).toContainEqual(expect.stringContaining('Överlappande leveransperioder'))
  expect(rpcCalls.some(call=>call.fn==='gridex_store_billing_underlay_batch')).toBe(false)
})

it('håller Gridex och två uppdragsbolags underlag isär under samtidiga körningar', async () => {
  seedEngine(false)
  const companies = [C, uuid(101), uuid(102)]
  for (const name of ['customer_supply_periods', 'customer_contracts', 'contract_price_snapshots']) {
    const [template] = tables[name]
    tables[name] = companies.map(company_id => ({ ...template, company_id }))
  }
  tables.normalized_metering_values = companies.map((company_id, i) => {
    const row = reading(false, meteringValue.period_start, meteringValue.period_end, String(100 + i))
    const id = uuid(110 + i)
    return { ...row, company_id, id, billing_source_message: { ...row.billing_source_message, company_id },
      billing_source_basis: { ...row.billing_source_basis, normalizedValueId: id } }
  })
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const runs = await Promise.all(companies.map((companyId, i) => generateBillingUnderlaysForMonth({
    companyId, billingMonth: '2026-09', automationRun: { id: uuid(120 + i), lockToken: uuid(130 + i) },
  })))
  expect(runs.map(run => run.readyForPricing)).toEqual([1, 1, 1])
  const calls = rpcCalls.filter(call => call.fn === 'gridex_store_billing_underlay_batch')
  expect(calls).toHaveLength(3)
  companies.forEach((id, i) => {
    expect(calls.find(call => call.args.p_company_id === id)?.args.p_commands).toMatchObject([{
      underlay: { metering_point_id: MP, total_kwh: String(100 + i) },
      items: [{ source_normalized_metering_value_id: uuid(110 + i) }],
    }])
  })
})

it('stoppar körningen om två mätpunkter får samma underlags-id', async () => {
  seedEngine(false)
  const point = uuid(31)
  tables.customer_supply_periods.push({ ...tables.customer_supply_periods[0], id: SPB, metering_point_id: point, customer_id: B, contract_id: CTB })
  tables.customer_contracts.push({ ...tables.customer_contracts[0], id: CTB, metering_point_id: point, customer_id: B })
  tables.contract_price_snapshots.push({ ...tables.contract_price_snapshots[0], id: uuid(26), contract_id: CTB })
  const { period_start, period_end } = meteringValue
  tables.normalized_metering_values = [
    reading(false, period_start, period_end, '100'),
    { ...reading(true, period_start, period_end, '200'), metering_point_id: point },
  ]
  // Provets RPC räknar från noll vid varje anrop och ger därför båda samma id.
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  await expect(generateBillingUnderlaysForMonth({
    companyId: C, billingMonth: '2026-09', automationRun: { id: uuid(32), lockToken: uuid(33) },
  })).rejects.toThrow('billing_underlay_batch_result_count_mismatch')
  expect(rpcCalls.filter(call => call.fn === 'gridex_store_billing_underlay_batch')).toHaveLength(2)
})

it.each(['linked', 'empty', 'wrong_owner', 'wrong_period', 'wrong_contract', 'conflicting_contract'] as const)(
  'separat produktionsersättning stoppar bara en säkert identifierad kund (%s)', async mode => {
    seedEngine(false)
    tables.customer_contracts[0].energy_direction = 'production'
    if (mode === 'wrong_contract') tables.customer_contracts[0].customer_id = B
    if (mode === 'conflicting_contract') tables.customer_supply_periods[0].customer_contract_id = CTB
    if (mode !== 'empty') tables.normalized_metering_values = [{
      ...reading(false, meteringValue.period_start, meteringValue.period_end, '100'), direction: 'production',
      customer_id: mode === 'wrong_owner' ? B : CU, supply_period_id: mode === 'wrong_period' ? SPB : SP,
    }]
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const { selectInternalDrafts } = await import('@/lib/billing/stoppedCustomers')
    const basis = await generateBillingUnderlaysForMonth({
      companyId: C, billingMonth: '2026-09', automationRun: { id: uuid(51), lockToken: uuid(52) },
    })
    expect(basis.results).toHaveLength(1)
    expect(basis.results[0].warnings).toContainEqual(expect.stringContaining('production_settled_separately'))
    const known = mode === 'linked' || mode === 'empty'
    if (known) expect(basis.results[0]).toHaveProperty('stoppedCustomerId', CU)
    else expect(basis.results[0]).not.toHaveProperty('stoppedCustomerId')
    tables.billing_underlays = [CU, B].map((customer_id, i) => ({ id: uuid(80 + i), company_id: C, customer_id }))
    const ready = tables.billing_underlays.map(row => ({ status: 'ready_for_pricing', underlayId: String(row.id) }))
    const selection = await selectInternalDrafts(C, { review: 1, stopped: 0, requested: 0,
      decisions: [{ decision: 'REVIEW', meteringPointId: MP, customerId: CU }] },
    { results: [...basis.results, ...ready] }, basis.failedCustomerIds ?? [])
    expect(selection).toEqual(known ? { blocked: 1, ids: [uuid(81)] } : { blocked: 2, ids: [] })
  },
)
