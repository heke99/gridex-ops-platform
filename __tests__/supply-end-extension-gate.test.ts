// finding: ägarbeslut 2026-12-19 — dagarna efter leveransens kalenderslut, fram till marknadsslut/avtalsslut/
// uppsägningstidens slut, ska få leveransperiod och en eligible billing gate (aldrig efter marknadsslut eller utflyttning)
// The matcher finds the ended supply period for a value after its civil end only inside the market-end extension
// (marketEndExtensionEnd over the database's caps), and the gate accepts the value there. Two companies; negative cases.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractBillingEndsRpc } from './helpers/contractBillingEndsRpc'
import { evaluateBillingGate } from '@/lib/billing/billingGate'
import { marketEndExtensionEnd } from '@/lib/billing/underlayIntervals'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const committed: Row[] = []

function builder(table: string) {
  const eqs: Array<[string, unknown]> = []
  const ins: Array<[string, unknown[]]> = []
  const chain: Record<string, unknown> = {}
  const rows = () => (tables[table] ?? []).filter(row => eqs.every(([c, v]) => row[c] === v) && ins.every(([c, v]) => v.includes(row[c])))
  for (const method of ['select', 'lte', 'or', 'order', 'contains', 'not', 'is']) chain[method] = () => chain
  chain.eq = (column: string, value: unknown) => { eqs.push([column, value]); return chain }
  chain.in = (column: string, values: unknown[]) => { if (column !== 'status') ins.push([column, values]); return chain }
  chain.limit = () => chain
  chain.insert = async () => ({ error: null })
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve)
  return chain
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Row) => fn === 'gridex_read_contract_billing_ends_v1'
      ? { data: contractBillingEndsRpc(tables, args), error: null }
      : { data: null, error: { message: `unexpected ${fn}` } },
  },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/metering/normalizeMeteringValues', () => ({ readReplacedBoundProjection: async () => null }))
vi.mock('@/lib/billing/sourceBasis', () => ({
  loadQualifiedBillingValues: async (companyId: string, ids: string[]) => new Map(ids.map(id =>
    [id, (tables.qualified ?? []).find(row => row.id === id && row.company_id === companyId)])),
}))

const id = (company: number, value: number) => `${company}1200000-0000-4000-8000-${String(value).padStart(12, '0')}`
const MARKET_END = '2026-11-15T23:00:00.000Z' // 16 Nov 00:00 local; civil end 10 Nov
const hour = (day: number) => ({ period_start: `2026-11-${String(day).padStart(2, '0')}T22:00:00.000Z`,
  period_end: `2026-11-${String(day).padStart(2, '0')}T23:00:00.000Z` })

function fixture(company: number, contractEnd: string | null) {
  const c = (n: number) => id(company, n)
  const scope = { company_id: c(1), customer_id: c(2), metering_point_id: c(3) }
  const supply = {
    ...scope, id: c(4), status: 'ended', source: 'ediel_qualified_source', contract_id: c(5), customer_contract_id: c(5),
    site_id: c(6), source_message_id: c(7), source_end_message_id: c(8), start_date: '2026-01-01', end_date: '2026-11-10',
    actual_end_date: null, market_start_at: '2025-12-31T23:00:00.000Z', market_end_at: MARKET_END, market_state_version: 2, metadata: {},
  }
  const contract = {
    ...scope, id: c(5), status: 'terminated', termination_reason: 'supply_end', site_id: c(6), customer_site_id: c(6),
    starts_at: '2026-01-01', ends_at: contractEnd, ended_at: '2026-11-10T00:00:00.000Z',
  }
  const value = (n: number, interval: { period_start: string; period_end: string }, extra: Row = {}) => ({
    ...scope, id: c(100 + n), ...interval, source_metering_value_id: c(200 + n), source_message_id: c(9),
    quantity_kwh: '1', direction: 'consumption', unit: 'kWh', product_code: '8716867000030', quality_status: null,
    revision_status: 'current', revision_number: 1,
    billing_source_basis: { version: 1, qualified: true, normalizedValueId: c(100 + n), sourceMessageId: c(9),
      quantityKwh: '1', quantityType: '136', productCode: '8716867000030', quality: null, qualityEstablished: true },
    billing_source_message: { id: c(9), company_id: c(1), message_family: 'UTILTS', status: 'validated' },
    ...extra,
  })
  return { c, scope, supply, contract, value }
}

const codes = (decision: ReturnType<typeof evaluateBillingGate>) => decision.reasons.map(reason => reason.code)

describe('billing gate inside the market-end extension', () => {
  const { supply, contract, value } = fixture(1, '2026-11-20')
  const gate = (row: Row, extension: string | null, overrides: Row = {}) => evaluateBillingGate({
    normalizedValue: row, supplyPeriod: supply, contract: { ...contract, ...overrides }, sourceMessage: row.billing_source_message as Row,
    qualifyTerminatedSupplyOnWrite: true, marketEndExtensionEnd: extension,
  })

  it('accepts a value after the civil end up to the extension end and records it in the snapshot', () => {
    const decision = gate(value(1, hour(12)), MARKET_END)
    expect(codes(decision)).toEqual([])
    expect(decision.snapshot.market_end_extension_end).toBe(MARKET_END)
  })

  it('refuses it without an extension, after the extension end and after the market end', () => {
    expect(codes(gate(value(1, hour(12)), null))).toContain('supply_period_does_not_cover_value')
    expect(codes(gate(value(1, hour(14)), '2026-11-13T23:00:00.000Z'))).toContain('supply_period_does_not_cover_value')
    // Even an extension end wrongly later than the market end never bills past it.
    expect(codes(gate(value(1, { period_start: MARKET_END, period_end: '2026-11-16T00:00:00.000Z' }), '2026-11-20T23:00:00.000Z')))
      .toContain('supply_period_does_not_cover_value')
  })

  it('refuses production, negative quantities and a contract not ended by its supply end', () => {
    expect(codes(gate(value(1, hour(12), { direction: 'production' }), MARKET_END))).toContain('supply_period_does_not_cover_value')
    expect(codes(gate(value(1, hour(12), { quantity_kwh: '-1',
      billing_source_basis: { ...value(1, hour(12)).billing_source_basis, quantityKwh: '-1' } }), MARKET_END)))
      .toContain('supply_period_does_not_cover_value')
    expect(codes(gate(value(1, hour(12)), MARKET_END, { termination_reason: 'move_out' }))).toContain('supply_period_does_not_cover_value')
  })

  it('marketEndExtensionEnd: earlier of market end, contract end and move-out; null without a cap', () => {
    expect(marketEndExtensionEnd(supply, { contractEndDate: '2026-11-20' })).toBe(MARKET_END)
    expect(marketEndExtensionEnd(supply, { contractEndDate: '2026-11-13' })).toBe('2026-11-13T23:00:00.000Z')
    expect(marketEndExtensionEnd(supply, { openEndedContract: true, moveOutDate: '2026-11-12' })).toBe('2026-11-12T23:00:00.000Z')
    expect(marketEndExtensionEnd(supply, { contractEndDate: '2026-11-10' })).toBeNull()
    expect(marketEndExtensionEnd(supply, {})).toBeNull()
    expect(marketEndExtensionEnd(supply, { openEndedContract: true, moveOutDate: '2026-11-10' })).toBeNull()
    expect(marketEndExtensionEnd({ ...supply, status: 'ending' }, { openEndedContract: true })).toBeNull()
  })
})

describe('matcher: values after the civil end get their supply period and an eligible gate (two companies)', () => {
  // Company 1: fixed term to 20 November (cap = market end). Company 2: tillsvidare with a stored notice end 13 November.
  const one = fixture(1, '2026-11-20')
  const two = fixture(2, null)

  beforeEach(() => {
    committed.length = 0
    tables.customer_supply_periods = [one.supply, two.supply]
    tables.customer_contracts = [one.contract, two.contract]
    tables.customer_sites = [{ id: one.c(6), company_id: one.c(1), move_out_date: null }, { id: two.c(6), company_id: two.c(1), move_out_date: null }]
    tables.customers = [{ id: one.c(2), company_id: one.c(1), moved_out_at: null }, { id: two.c(2), company_id: two.c(1), moved_out_at: null }]
    tables.notice_receipts = [{ company_id: two.c(1), customer_id: two.c(2), contract_id: two.c(5), recorded_order: 1,
      planned_contract_end_on: '2026-11-13' }]
    tables.normalized_metering_values = []
    tables.qualified = []
  })

  async function match(f: typeof one, n: number, interval: { period_start: string; period_end: string }) {
    const row = f.value(n, interval)
    tables.normalized_metering_values.push({ id: row.id, company_id: row.company_id, source_metering_value_id: row.source_metering_value_id, revision_status: 'current' })
    tables.qualified.push(row)
    const { updateMeterValueBillingReadiness } = await import('@/lib/billing/meterValueBillingMatcher')
    const status = await updateMeterValueBillingReadiness({
      meterValue: { id: String(row.source_metering_value_id), company_id: String(row.company_id), metering_point_id: String(row.metering_point_id),
        period_start: interval.period_start, period_end: interval.period_end, source_ediel_message_id: String(row.source_message_id),
        canonical_dedupe_key: null, source_transaction_reference: null } as never,
      sourceMessageId: String(row.source_message_id),
      qualifiedValues: new Map([[String(row.id), row]]),
      commitBillingGate: async (command) => { committed.push(command.p_gate as unknown as Row) },
    })
    return { status, gate: committed.at(-1)! }
  }

  it('company 1 (fixed term): billable up to the market end, refused on the market-end day itself', async () => {
    const inside = await match(one, 1, hour(15))
    expect(inside.status).toBe('billable')
    expect(inside.gate.supply_period_id).toBe(one.supply.id)
    expect(inside.gate.billing_gate_status).toBe('eligible')
    expect((inside.gate.billing_gate_snapshot as Row).market_end_extension_end).toBe(MARKET_END)
    const after = await match(one, 2, hour(16))
    expect(after.status).toBe('pending_match')
    expect(after.gate.supply_period_id).toBeNull()
  })

  it('company 2 (tillsvidare with notice): billable to the stored notice-period end, not after it', async () => {
    expect((await match(two, 1, hour(13))).status).toBe('billable')
    const after = await match(two, 2, hour(14))
    expect(after.status).toBe('pending_match')
    expect(after.gate.supply_period_id).toBeNull()
  })

  it('a move-out or a move-out termination stops it; another company\'s receipt is never read', async () => {
    tables.customer_sites[0].move_out_date = '2026-11-11'
    expect((await match(one, 3, hour(11))).status).toBe('billable')
    expect((await match(one, 4, hour(12))).status).toBe('pending_match')
    tables.customer_contracts[1] = { ...two.contract, termination_reason: 'move_out' }
    expect((await match(two, 3, hour(11))).status).toBe('pending_match')
    tables.customer_contracts[1] = two.contract
    // A receipt with company 1's scope for company 2's contract does not apply; company 2's own one does.
    tables.notice_receipts.push({ company_id: one.c(1), customer_id: two.c(2), contract_id: two.c(5), recorded_order: 2,
      planned_contract_end_on: '2026-11-11' })
    expect((await match(two, 4, hour(13))).status).toBe('billable')
  })

  it('a value inside the civil end is matched as before', async () => {
    const inside = await match(two, 5, hour(9))
    expect(inside.status).toBe('billable')
    expect((inside.gate.billing_gate_snapshot as Row).market_end_extension_end).toBeUndefined()
  })
})
