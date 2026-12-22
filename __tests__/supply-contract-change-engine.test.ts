// N7: ett nytt avtal på en pågående leverans från den 1 december 2026. Den riktiga fakturamotorn och den riktiga
// spärren för mätvärden körs på raderna så som databasen lämnar dem efter bytet (20261224980000, provat i
// supply-contract-change-sql.test.ts): november prissätts helt med det gamla avtalet och december helt med det nya.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { evaluateBillingGate } from '@/lib/billing/billingGate'
import { contractChangeMonthEnd, marketEndExtensionEnd } from '@/lib/billing/underlayIntervals'
import { canChangeSupplyContract, endedByContractChange, supplyContractChangeText } from '@/lib/customer-contracts/supplyContractChange'
import { contractBillingEndsRpc } from './helpers/contractBillingEndsRpc'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const stored: Array<{ underlay: Row; items: Row[] }> = []

function builder(table: string) {
  const filters: Array<[string, string, unknown]> = []
  const matches = (row: Row) => filters.every(([op, column, value]) => {
    const cell = row[column]
    if (op === 'eq') return cell === value
    if (op === 'in') return (value as unknown[]).includes(cell)
    if (cell === undefined || cell === null) return false
    if (op === 'lt') return String(cell) < String(value)
    if (op === 'lte') return String(cell) <= String(value)
    if (op === 'gt') return String(cell) > String(value)
    if (op === 'gte') return String(cell) >= String(value)
    return true
  })
  const rows = () => (tables[table] ?? []).filter(matches)
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'not', 'order', 'limit', 'is', 'neq']) chain[method] = () => chain
  chain.or = () => chain
  for (const op of ['eq', 'in', 'lt', 'lte', 'gt', 'gte'])
    chain[op] = (column: string, value: unknown) => { filters.push([op, column, value]); return chain }
  chain.range = (from: number, to: number) => Promise.resolve({ data: rows().slice(from, to + 1), error: null })
  chain.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null })
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve({ data: rows(), error: null }).then(resolve, reject)
  return chain
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Row) => {
      if (fn === 'gridex_read_effective_contract_price_timeline_v1') return { data: { kind: 'legacy' }, error: null }
      if (fn === 'gridex_read_contract_billing_ends_v1') return { data: contractBillingEndsRpc(tables, args), error: null }
      if (fn === 'gridex_read_billing_civil_month_authority_v1') return { data: [], error: null }
      if (fn === 'gridex_store_billing_underlay_batch') {
        const commands = args.p_commands as Array<{ underlay: Row; items: Row[] }>
        stored.push(...commands)
        return { data: commands.map((_, index) => `00000000-0000-4000-8000-0000000013${index.toString().padStart(2, '0')}`), error: null }
      }
      return { data: null, error: { code: 'XX000', message: `unexpected ${fn}` } }
    },
  },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined, getBillingPeriodLock: async () => null }))
vi.mock('@/lib/billing/sourceBasis', () => ({
  loadQualifiedBillingValues: async (_c: string, ids: string[]) => new Map(ids.map(id => [id, (tables.normalized_metering_values ?? []).find(r => r.id === id)])),
}))
vi.mock('@/lib/billing/consumptionEstimate', () => ({
  companyEstimatesMissingConsumption: async () => false, estimateMissingConsumption: async () => null, missingWindows: () => [],
}))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: async () => 'requested' }))


const uuid = (n: number) => `98e00000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), CU = uuid(3), MP = uuid(4), SITE = uuid(10), SOURCE = uuid(40)
const OLD = { contract: uuid(6), snapshot: uuid(7), version: uuid(8), supply: uuid(5), ore: 50 }
const NEW = { contract: uuid(16), snapshot: uuid(17), version: uuid(18), supply: uuid(15), ore: 70 }
const NOVEMBER = Date.parse('2026-10-31T23:00:00Z'), CHANGE = '2026-11-30T23:00:00.000Z'

function value(n: number): Row {
  const start = new Date(NOVEMBER + n * 86_400_000).toISOString(), end = new Date(NOVEMBER + (n + 1) * 86_400_000).toISOString()
  const part = start < CHANGE ? OLD : NEW, row = uuid(100 + n)
  return {
    id: row, company_id: C, customer_id: CU, metering_point_id: MP, supply_period_id: part.supply, site_id: SITE, customer_site_id: SITE, source_metering_value_id: uuid(300 + n),
    period_start: start, period_end: end, quantity_kwh: '10', unit: 'kWh', direction: 'consumption', quality_status: null, product_code: null,
    revision_status: 'current', revision_number: 1, billing_status: 'billable', billing_gate_status: 'eligible', price_area: 'SE3', metadata: {}, source_message_id: SOURCE,
    billing_source_message: { id: SOURCE, company_id: C, message_family: 'UTILTS', status: 'validated' },
    billing_source_basis: { version: 1, qualified: true, reason: null, normalizedValueId: row, sourceMessageId: SOURCE, quantityKwh: '10', quantityType: '136', quality: null, qualityEstablished: true, productCode: null },
    billing_gate_snapshot: { status: 'eligible', contract_id: part.contract, normalized_metering_value_id: row, source_message_id: SOURCE, supply_source_basis: {
      qualified: true, activated: true, periodId: part.supply, companyId: C, customerId: CU, meteringPointId: MP, marketStartAt: '2025-12-31T23:00:00Z', marketEndAt: null,
      marketStateVersion: 2, currentSourceMessageId: uuid(41), contractChangeId: uuid(50), ...(part === NEW ? { contractStartAt: CHANGE } : {}) } },
  }
}

function seed() {
  stored.length = 0
  const supply = { company_id: C, customer_id: CU, metering_point_id: MP, site_id: SITE, customer_site_id: SITE, market_state_version: 2 }
  tables.customer_supply_periods = [
    { ...supply, id: OLD.supply, contract_id: OLD.contract, customer_contract_id: OLD.contract, status: 'ended', source: 'contract_change', source_process: 'contract_change', source_message_id: null,
      source_end_message_id: null, start_date: '2026-01-01', actual_start_date: '2026-01-01', end_date: '2026-11-30', actual_end_date: '2026-11-30', market_start_at: '2025-12-31T23:00:00Z', market_end_at: CHANGE, metadata: {} },
    { ...supply, id: NEW.supply, contract_id: NEW.contract, customer_contract_id: NEW.contract, status: 'active', source: 'ediel_qualified_source', source_process: 'supplier_switch_confirmation', source_message_id: uuid(41),
      source_end_message_id: null, start_date: '2026-12-01', actual_start_date: '2026-12-01', end_date: null, actual_end_date: null, market_start_at: CHANGE, market_end_at: null, metadata: {} },
  ]
  const contract = { company_id: C, customer_id: CU, metering_point_id: MP, site_id: SITE, customer_site_id: SITE, energy_direction: 'consumption', ends_at: null }
  tables.customer_contracts = [
    { ...contract, id: OLD.contract, status: 'terminated', status_reason_code: 'contract_change', termination_reason: 'other', starts_at: '2026-01-01', actual_start_date: '2026-01-01', ended_at: '2026-11-30T00:00:00Z' },
    { ...contract, id: NEW.contract, status: 'active', starts_at: '2026-11-15', actual_start_date: '2026-12-01', confirmed_start_date: '2026-12-01', ended_at: null },
  ]
  tables.customer_sites = [{ id: SITE, company_id: C, move_out_date: null }]
  tables.customers = [{ id: CU, company_id: C, moved_out_at: null }]
  tables.contract_price_snapshots = [OLD, NEW].map((part) => ({
    id: part.snapshot, company_id: C, contract_id: part.contract, price_plan_version_id: part.version, valid_from: part === OLD ? '2026-01-01' : '2026-11-15', valid_to: null, pricing_model: 'fixed',
    snapshot_json: { pricing_model: 'fixed', price_area: 'SE3', interval_resolution: 'monthly', vat_rate: 25, fixed_price_ore_per_kwh: part.ore, monthly_fee_sek: 39 },
  }))
  tables.normalized_metering_values = Array.from({ length: 61 }, (_, n) => value(n))
  tables.notice_receipts = []
  tables.billing_underlays = []
  tables.billing_underlay_items = []
}

async function bill(month: string) {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: month })
  return { result, warnings: result.results.flatMap((row) => row.warnings) }
}

beforeEach(() => { vi.resetModules(); seed() })

describe('N7: fakturering före och efter ett avtalsbyte på samma leverans', () => {
  it.each([
    ['2026-11', OLD, 300, '2026-10-31T23:00:00.000Z', CHANGE],
    ['2026-12', NEW, 310, CHANGE, '2026-12-31T23:00:00.000Z'],
  ] as const)('%s: hela månaden i ett enda underlag (därmed en månadsavgift) med rätt avtal och pris', async (month, part, kwh, start, end) => {
    const { result, warnings } = await bill(month)
    expect(warnings).toEqual([])
    expect(result.readyForPricing).toBe(1)
    expect(stored).toHaveLength(1)
    const { underlay } = stored[0]
    expect(underlay).toMatchObject({ contract_id: part.contract, supply_period_id: part.supply, contract_price_snapshot_id: part.snapshot, billing_period_start: start, billing_period_end: end })
    expect(Number(underlay.total_kwh)).toBe(kwh)
    expect(underlay.pricing_snapshot).toMatchObject({ fixed_price_ore_per_kwh: part.ore })
  })

  it('spärren godtar den avslutade delen bara med databasens underlag för just den delen och det avtalet', () => {
    const [supplyPeriod] = tables.customer_supply_periods, [contract] = tables.customer_contracts
    const normalizedValue = value(3)
    const gate = (over: Row = {}, on: Row = {}, write = false) => evaluateBillingGate({ normalizedValue: { ...normalizedValue, ...over }, supplyPeriod, contract: { ...contract, ...on },
      sourceMessage: normalizedValue.billing_source_message as Row, qualifyTerminatedSupplyOnWrite: write }).reasons.map((reason) => reason.code)
    expect(gate()).toEqual([])
    // Första prövningen skickas alltid genom databasens spärr.
    expect(gate({ billing_gate_snapshot: {} }, {}, true)).toEqual([])
    expect(gate({ billing_gate_snapshot: {} })).toEqual(['contract_not_active'])
    const snapshot = normalizedValue.billing_gate_snapshot as Row
    for (const foreign of [{ periodId: NEW.supply }, { companyId: uuid(2) }, { contractChangeId: null }, { qualified: false }]) {
      expect(gate({ billing_gate_snapshot: { ...snapshot, supply_source_basis: { ...(snapshot.supply_source_basis as Row), ...foreign } } })).toEqual(['contract_not_active'])
    }
    // Ett avtal som avslutats av annat skäl omfattas inte.
    expect(gate({}, { status_reason_code: 'customer_request' })).toEqual(['contract_not_active'])
    expect(endedByContractChange({ ...supplyPeriod, source_process: 'supplier_switch_confirmation' }, contract)).toBe(false)
  })

  it('ett senare leveransslut gör inte redan godkända mätvärden efter bytet ogiltiga', () => {
    const supplyPeriod = { ...tables.customer_supply_periods[1], status: 'ended', end_date: '2026-12-20', actual_end_date: '2026-12-20', market_end_at: '2026-12-20T23:00:00Z', source_end_message_id: uuid(42), market_state_version: 3 }
    const contract = { ...tables.customer_contracts[1], status: 'terminated', termination_reason: 'supply_end', ended_at: '2026-12-20T00:00:00Z' }
    const normalizedValue = value(35)
    expect(evaluateBillingGate({ normalizedValue, supplyPeriod, contract, sourceMessage: normalizedValue.billing_source_message as Row }).reasons).toEqual([])
  })

  it('kundkortet visar kopplingen bara när ett annat avtal levererar på samma mätpunkt, med ren text', () => {
    const signed = { id: NEW.contract, status: 'signed', metering_point_id: MP }
    expect(canChangeSupplyContract(signed, [signed, { id: OLD.contract, status: 'active', metering_point_id: MP }])).toBe(true)
    expect(canChangeSupplyContract(signed, [signed, { id: OLD.contract, status: 'active', metering_point_id: uuid(99) }])).toBe(false)
    expect(canChangeSupplyContract(signed, [signed])).toBe(false)
    // Utan mätpunkt följer avtalet anläggningen.
    const open = { id: NEW.contract, status: 'signed', metering_point_id: null, site_id: SITE }
    expect(canChangeSupplyContract(open, [open, { id: OLD.contract, status: 'active', metering_point_id: MP, customer_site_id: SITE }])).toBe(true)
    expect(canChangeSupplyContract(open, [open, { id: OLD.contract, status: 'active', metering_point_id: MP, customer_site_id: uuid(99) }])).toBe(false)
    expect(canChangeSupplyContract({ ...open, site_id: null }, [{ id: OLD.contract, status: 'active', metering_point_id: MP }])).toBe(false)
    const change = { id: uuid(50), newContractId: NEW.contract, oldContractId: OLD.contract, effectiveOn: '2026-12-01', status: 'planned' as const, code: null, message: null }
    expect(supplyContractChangeText(change)).toBe('Avtalet börjar gälla den pågående leveransen 1 december 2026. Leveransen fortsätter utan avbrott.')
    expect(supplyContractChangeText({ ...change, status: 'applied' })).toBe('Avtalet gäller den pågående leveransen från och med 1 december 2026.')
  })

  it('ånger mitt i en månad: delen före ångern får ett eget underlag trots att dagarna efter väntar', async () => {
    // Databasen har delat leveransen den 11 november; avtalet är fortfarande aktivt (20261224982000).
    const cut = '2026-11-10T23:00:00.000Z'
    const [closed, open] = tables.customer_supply_periods
    Object.assign(closed, { end_date: '2026-11-10', actual_end_date: '2026-11-10', market_end_at: cut })
    Object.assign(open, { contract_id: OLD.contract, customer_contract_id: OLD.contract, start_date: '2026-11-11', actual_start_date: '2026-11-11', market_start_at: cut })
    tables.customer_contracts = [{ ...tables.customer_contracts[0], status: 'active', status_reason_code: null, termination_reason: null, ended_at: null }]
    tables.contract_price_snapshots = [tables.contract_price_snapshots[0]]
    for (const row of tables.normalized_metering_values) {
      const before = String(row.period_start) < cut
      row.supply_period_id = before ? OLD.supply : NEW.supply
      const gate = row.billing_gate_snapshot as Row
      gate.contract_id = OLD.contract
      gate.supply_source_basis = { ...(gate.supply_source_basis as Row), periodId: row.supply_period_id, contractStartAt: undefined }
      if (!before) Object.assign(row, { billing_status: 'pending_match', billing_gate_status: 'pending_match', billing_gate_snapshot: { status: 'pending_match' } })
    }
    const { result, warnings } = await bill('2026-11')
    expect({ warnings, ready: result.readyForPricing, stored: stored.map(({ underlay }) => [underlay.supply_period_id, underlay.billing_period_start, underlay.billing_period_end, Number(underlay.total_kwh), underlay.readiness_status]) })
      .toEqual({ warnings: expect.anything(), ready: 1, stored: expect.arrayContaining([[OLD.supply, '2026-10-31T23:00:00.000Z', cut, 100, expect.anything()]]) })
    // Månaden därefter får inget färdigt underlag.
    stored.length = 0
    expect((await bill('2026-12')).result.readyForPricing).toBe(0)
  })

  describe('byte den 1 juli: månadsvärden slutar en timme efter midnatt (normaltid)', () => {
    // Så som databasen lämnar raderna (20261224995400): delade klockan 01.00 sommartid.
    const july = '2026-06-30T23:00:00.000Z', midnight = '2026-06-30T22:00:00.000Z'
    const monthly = (n: number, part: typeof OLD, start: string, end: string): Row => {
      const row = value(n), basis = row.billing_source_basis as Row, gate = row.billing_gate_snapshot as Row
      return { ...row, supply_period_id: part.supply, period_start: start, period_end: end, quantity_kwh: '700', billing_source_basis: { ...basis, quantityKwh: '700' },
        billing_gate_snapshot: { ...gate, contract_id: part.contract, supply_source_basis: { ...(gate.supply_source_basis as Row), periodId: part.supply, ...(part === NEW ? { contractStartAt: july } : {}) } } }
    }
    beforeEach(() => {
      const [closed, open] = tables.customer_supply_periods
      Object.assign(closed, { end_date: '2026-06-30', actual_end_date: '2026-06-30', market_end_at: july })
      Object.assign(open, { start_date: '2026-07-01', actual_start_date: '2026-07-01', market_start_at: july })
      Object.assign(tables.customer_contracts[0], { ended_at: '2026-06-30T00:00:00Z', ends_at: '2026-06-30' })
      Object.assign(tables.customer_contracts[1], { starts_at: '2026-06-15', actual_start_date: '2026-07-01', confirmed_start_date: '2026-07-01' })
      tables.contract_price_snapshots[1].valid_from = '2026-06-15'
      tables.normalized_metering_values = [monthly(0, OLD, '2026-05-31T23:00:00.000Z', july), monthly(40, NEW, july, '2026-07-31T23:00:00.000Z')]
      // Maj är fakturerad till samma gräns.
      tables.billing_underlays = [{ id: uuid(9001), company_id: C, underlay_year: 2026, underlay_month: 5 }]
      tables.billing_underlay_items = [{ company_id: C, billing_underlay_id: uuid(9001), metering_point_id: MP, source_normalized_metering_value_id: uuid(9002), period_start: '2026-05-31T22:00:00.000Z', period_end: '2026-05-31T23:00:00.000Z' }]
    })
    it.each([
      ['2026-06', OLD, '2026-05-31T23:00:00.000Z', july],
      ['2026-07', NEW, july, '2026-07-31T23:00:00.000Z'],
    ] as const)('%s faktureras helt och med rätt avtal', async (month, part, start, end) => {
      const { result, warnings } = await bill(month)
      expect(warnings).toEqual([])
      expect(result.readyForPricing).toBe(1)
      expect(stored.map(({ underlay }) => [underlay.contract_id, underlay.billing_period_start, underlay.billing_period_end, Number(underlay.total_kwh)])).toEqual([[part.contract, start, end, 700]])
    })
    it('undantaget gäller bara den avslutade delen och bara timmen till månadens slut i normaltid', () => {
      const [closed, open] = tables.customer_supply_periods
      expect(contractChangeMonthEnd(closed)).toBe(july)
      expect(contractChangeMonthEnd(open)).toBeNull()
      for (const other of [{ market_end_at: midnight }, { market_end_at: '2026-07-01T01:00:00Z' }, { source_process: 'supplier_switch_confirmation' }, { end_date: '2026-11-30', market_end_at: CHANGE }]) {
        expect(contractChangeMonthEnd({ ...closed, ...other })).toBeNull()
      }
      expect(marketEndExtensionEnd(closed, { moveOutDate: '2026-06-30' })).toBeNull()
      const normalizedValue = tables.normalized_metering_values[0]
      const codes = (over: Row, extension: string | null = july) => evaluateBillingGate({ normalizedValue, supplyPeriod: closed, contract: { ...tables.customer_contracts[0], ...over },
        sourceMessage: normalizedValue.billing_source_message as Row, marketEndExtensionEnd: extension }).reasons.map((reason) => reason.code)
      expect(codes({})).toEqual([])
      expect(codes({}, null)).toEqual(['supply_period_does_not_cover_value', 'contract_does_not_cover_value'])
    })
  })

  it('ett avtal utan mätpunkt godtas bara för leveransen det tog över', () => {
    const normalizedValue = value(35), supplyPeriod = tables.customer_supply_periods[1]
    const codes = (over: Row, supply: Row = supplyPeriod) => evaluateBillingGate({ normalizedValue, supplyPeriod: supply, contract: { ...tables.customer_contracts[1], ...over },
      sourceMessage: normalizedValue.billing_source_message as Row }).reasons.map((reason) => reason.code)
    expect(codes({ metering_point_id: null, metadata: { supply_contract_change_id: uuid(50) } })).toEqual([])
    expect(codes({ metering_point_id: null, metadata: {} })).toEqual(['contract_meter_mismatch'])
    expect(codes({ metering_point_id: uuid(99), metadata: { supply_contract_change_id: uuid(50) } })).toEqual(['contract_meter_mismatch'])
    expect(codes({ metering_point_id: null, metadata: { supply_contract_change_id: uuid(50) } }, { ...supplyPeriod, contract_id: OLD.contract })).toEqual(['contract_meter_mismatch'])
  })
})
