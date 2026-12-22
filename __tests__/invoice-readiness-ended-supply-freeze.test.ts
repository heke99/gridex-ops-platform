// No Ediel masterplan ID: billing scenario TERM03.05 / OPS-1811B-15 (a supplier switch's final debit is billable and
// its billing configuration is frozen by the readiness owner, so invoice preparation is not refused).
// Proved through the real evaluateBillingMonthInvoiceReadiness against a PostgREST-shaped fixture whose
// gridex_read_billing_underlay_source_basis_v1 returns the shape the SQL owner actually emits for a qualified ordinary
// ended supply (20261124050700 / 20261125100138): `terminatedPricingContract` = the exact underlay contract, only when
// the source owner revalidated the stored underlay against its ended supply period (ordinary_ended_pricing_v1).
// - the terminated contract's final debit over its ended, market-closed supply is ready and frozen with the company's terms;
// - a basis without the qualified ended-supply projection, for another contract, or requiring correction stays blocked
//   and nothing is frozen;
// - every read and write is scoped to the caller's company.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const store = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  updates: [] as Array<{ ids: unknown[]; patch: Row }>,
  basis: {} as Row,
  basisById: {} as Record<string, Row>,
  companyFilters: [] as Array<{ table: string; companyId: unknown }>,
}))

vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
const completeness = vi.hoisted(() => vi.fn<typeof import('@/lib/metering/validation').evaluateMeteringCompletenessForMonth>())
vi.mock('@/lib/metering/validation', () => ({
  companyAllowsEstimatedMeteringValues: async () => false,
  evaluateMeteringCompletenessForMonth: completeness,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      let patch: Row | undefined
      const rows = () => (store.tables[table] ?? []).filter(row => filters.every(matches => matches(row)))
      const result = () => {
        const matched = rows()
        if (patch) {
          if (table !== 'billing_underlays') throw new Error('Unexpected table write')
          store.updates.push({ ids: matched.map(row => row.id), patch })
          for (const row of matched) Object.assign(row, patch)
        }
        return Promise.resolve({ data: matched, error: null })
      }
      const query = {
        select: () => query, order: () => query, limit: () => query,
        lte(key: string, value: string) { filters.push(row => String(row[key]) <= value); return query },
        or(expression: string) {
          const match = /^(\w+)\.is\.null,\1\.gte\.(.+)$/.exec(expression)
          if (match) filters.push(row => row[match[1]] == null || String(row[match[1]]) >= match[2])
          return query
        },
        range: result,
        lt(key: string, value: string) { filters.push(row => String(row[key]) < value); return query },
        gt(key: string, value: string) { filters.push(row => String(row[key]) > value); return query },
        eq(key: string, value: unknown) {
          if (key === 'company_id') store.companyFilters.push({ table, companyId: value })
          filters.push(row => row[key] === value)
          return query
        },
        in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return query },
        is(key: string, value: unknown) { filters.push(row => row[key] === value); return query },
        not(key: string, _operator: 'is', value: unknown) { filters.push(row => (row[key] ?? null) !== value); return query },
        update(value: Row) { patch = value; return query },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => result().then(resolve),
      }
      return query
    },
    rpc: async (name: string, args: { p_company_id: string; p_underlay_ids: string[] }) => {
      expect(name).toBe('gridex_read_billing_underlay_source_basis_v1')
      expect(args.p_company_id).toBe(companyId)
      return { data: args.p_underlay_ids.map(id => ({ id, totalKwh: '360', sourceBasisHash: 'b'.repeat(64), ...(store.basisById[id] ?? store.basis) })), error: null }
    },
  },
}))

import { evaluateBillingMonthInvoiceReadiness } from '@/lib/billing/invoiceReadiness'

const companyId = 'company-a'
const billingMonth = '2026-11'
const underlayId = 'underlay-a'
/** What gridex_read_billing_underlay_source_basis_v1 emits for A's qualified final debit after the Z05 (Z22). */
const qualifiedEndedSupplyBasis = () => ({
  qualified: true,
  correctionRequired: false,
  terminatedPricingContract: { id: 'contract-a', contract_type: 'spot', starts_at: '2026-11-01', ends_at: null },
})
const evaluate = () => evaluateBillingMonthInvoiceReadiness({ companyId, billingMonth })

beforeEach(() => {
  completeness.mockResolvedValue({ billingMonth, status: 'complete', issues: [], meteringPointCount: 1, valueCount: 360, estimatedValueCount: 0 })
  store.updates.length = 0
  store.companyFilters.length = 0
  store.basis = qualifiedEndedSupplyBasis()
  store.basisById = {}
  store.tables = {
    billing_underlays: [{
      id: underlayId, company_id: companyId, underlay_year: 2026, underlay_month: 11, status: 'validated', readiness_status: 'ready',
      customer_id: 'customer-a', contract_id: 'contract-a', supply_period_id: 'supply-a', metering_point_id: 'point-a',
      contract_price_snapshot_id: 'snapshot-a', pricing_snapshot_id: 'snapshot-a', price_area: 'SE3', missing_values_count: 0,
      calculated_total_sek_inc_vat: 450, total_kwh: '360',
      billing_period_start: '2026-11-01', billing_period_end: '2026-11-15',
      billing_configuration_snapshot: null, billing_configuration_snapshot_sha256: null,
      invoice_export_locked_at: null, invoice_readiness_status: null, billing_block_reason: null, payload: {},
    }],
    companies: [{
      id: companyId, name: 'Supplier A AB', legal_name: 'Supplier A AB', org_number: '556000-0001', is_active: true,
      status: 'active', operating_environment: 'test', invoice_export_enabled: true,
      invoice_export_target_system: 'nordfin', billing_provider_environment: 'test',
      // The shape gridex_save_company_billing_settings_v1 writes.
      billing_settings: {
        payment_terms: { due_days: 30 },
        invoice_profile: { id: `ops:${companyId}:r1`, status: 'active', distribution_method: 'customer_choice', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr' },
        settings_revision: { number: 1 },
      },
    }],
    billing_provider_connections: [{ id: 'provider-a', company_id: companyId, status: 'ready', provider: 'nordfin', environment: 'test', settings: { client_id: '48' } }],
    customer_contracts: [{
      id: 'contract-a', company_id: companyId, customer_id: 'customer-a', status: 'terminated', termination_reason: 'supply_end',
      customer_site_id: 'site-a', contract_price_snapshot_id: 'snapshot-a', price_area_used: 'SE3', vat_rate: 25,
      invoice_recipient: 'Synthetic Own Customer', invoice_email: 'invoice-a@example.invalid',
    }],
    contract_price_snapshots: [{ id: 'snapshot-a', company_id: companyId, contract_id: 'contract-a', snapshot_json: { price_area: 'SE3' } }],
    customers: [{ id: 'customer-a', company_id: companyId, customer_number: 'A-1' }],
    customer_sites: [{ id: 'site-a', company_id: companyId, customer_id: 'customer-a', price_area_code: 'SE3' }],
    metering_points: [{ id: 'point-a', company_id: companyId, customer_id: 'customer-a', customer_site_id: 'site-a',
      meter_point_id: '735999000000000001', price_area_code: 'SE3' }],
    // A's supply ended by the grid owner's Z05 at local 00:00 of 16 November.
    customer_supply_periods: [{ id: 'supply-a', company_id: companyId, customer_id: 'customer-a', contract_id: 'contract-a',
      metering_point_id: 'point-a', status: 'ended', start_date: '2026-11-01', end_date: '2026-11-16' }],
  }
})

describe('TERM03.05 / OPS-1811B-15: the final debit of a qualified ended supply is frozen for invoice preparation', () => {
  it('readiness treats the terminated contract over its market-ended supply as billable and freezes the company terms', async () => {
    const readiness = await evaluate()
    expect(readiness.issues.filter(issue => issue.severity === 'blocked')).toEqual([])
    expect([readiness.status, readiness.readyUnderlayIds]).toEqual(['ready', [underlayId]])
    const freezes = store.updates.filter(update => 'billing_configuration_snapshot_sha256' in update.patch)
    expect(freezes).toHaveLength(1)
    expect(freezes[0].ids).toEqual([underlayId])
    expect(freezes[0].patch.billing_configuration_snapshot_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(freezes[0].patch.billing_configuration_snapshot).toMatchObject({
      schema: 'billing_configuration_v1', company_id: companyId, contract_id: 'contract-a',
      payment_terms: { dueDays: 30, defaulted: false },
      invoice_profile: { profileId: `ops:${companyId}:r1` },
      provider: { provider: 'nordfin', environment: 'test' },
    })
    expect(store.companyFilters.every(filter => filter.companyId === companyId)).toBe(true)
  })

  // 20261222990100: the point has a new customer when the previous customer's final invoice is made.
  it('the previous customer is still billable after a new customer took over the metering point, a stranger is not', async () => {
    Object.assign(store.tables.metering_points[0], { customer_id: 'customer-new', customer_site_id: 'site-new' })
    expect(await evaluate()).toMatchObject({ status: 'ready', readyUnderlayIds: [underlayId] })
    store.tables.billing_underlays[0].billing_configuration_snapshot_sha256 = null
    store.tables.customer_supply_periods[0].customer_id = 'customer-new'
    expect((await evaluate()).status).toBe('blocked')
  })

  // The provider and environment chosen under Fakturapartner are the only source, as for every file and send.
  it('uses the chosen invoice environment, never the market environment, and names a missing choice', async () => {
    Object.assign(store.tables.companies[0], { operating_environment: 'test', billing_provider_environment: 'production' })
    store.tables.billing_provider_connections.push({ ...store.tables.billing_provider_connections[0], id: 'provider-b', environment: 'production' })
    expect(await evaluate()).toMatchObject({ status: 'ready', readyUnderlayIds: [underlayId] })
    expect(store.tables.billing_underlays[0].billing_configuration_snapshot).toMatchObject({ provider: { environment: 'production' } })

    store.tables.billing_underlays[0].billing_configuration_snapshot_sha256 = null
    Object.assign(store.tables.companies[0], { operating_environment: 'production', billing_provider_environment: null })
    const readiness = await evaluate()
    expect(readiness.status).toBe('blocked')
    expect(readiness.issues).toContainEqual(expect.objectContaining({ code: 'invoice_provider_environment_missing', message: expect.stringContaining('är inte vald') }))
  })

  // AVT-017: 20 days in the signed contract and 30 in the settings stops before the terms are frozen.
  it('blocks and freezes nothing when the signed payment terms differ from the settings', async () => {
    store.tables.customer_contract_signature_requests = [{ id: 'signed-a', company_id: companyId, customer_contract_id: 'contract-a', used_at: '2026-10-01', revoked_at: null,
      contract_document: { blocks: [{ type: 'paragraph', lines: [[{ text: '20', bold: false, field: 'avtal.betalningsvillkor' }]] }] } }]
    const readiness = await evaluate()
    expect(readiness.status).toBe('blocked')
    expect(readiness.issues.map(issue => issue.code)).toContain('payment_terms_differ_from_contract')
    expect(store.tables.billing_underlays[0].billing_configuration_snapshot_sha256).toBeNull()
  })

  it.each([
    ['no qualified ended-supply projection', () => ({ qualified: true, correctionRequired: false })],
    ['a projection for another contract', () => ({ ...qualifiedEndedSupplyBasis(), terminatedPricingContract: { id: 'contract-b' } })],
    ['a correction under review', () => ({ ...qualifiedEndedSupplyBasis(), correctionRequired: true })],
    ['an unqualified source', () => ({ ...qualifiedEndedSupplyBasis(), qualified: false })],
  ])('keeps the terminated contract blocked and frozen nothing with %s', async (_reason, basis) => {
    store.basis = basis()
    const readiness = await evaluate()
    expect(readiness.status).toBe('blocked')
    expect(readiness.readyUnderlayIds).toEqual([])
    expect(store.updates.filter(update => 'billing_configuration_snapshot_sha256' in update.patch)).toEqual([])
    expect(store.tables.billing_underlays[0].billing_configuration_snapshot_sha256).toBeNull()
  })

  it('keeps an ended supply period of a different period id blocked even with the contract projection', async () => {
    store.tables.billing_underlays[0].supply_period_id = 'supply-other'
    const readiness = await evaluate()
    expect(readiness.status).toBe('blocked')
    expect(readiness.issues.map(issue => issue.code)).toContain('delivery_not_started')
    expect(store.tables.billing_underlays[0].billing_configuration_snapshot_sha256).toBeNull()
  })
})

it.each([
  ['hour', 'quarter_hour', 'hour', false],
  ['quarter_hour', 'monthly', 'quarter_hour', true],
  [null, 'quarter_hour', 'hour', false],
] as const)('uses the ended contract and its locked resolution %s with meter %s', async (locked, reading, resolution, mismatch) => {
  Object.assign(store.tables.customer_contracts[0], { contract_type: 'variable_hourly', metering_point_id: 'point-a' })
  Object.assign(store.tables.metering_points[0], { reading_frequency: reading })
  Object.assign(store.tables.contract_price_snapshots[0], { snapshot_json: { price_area: 'SE3', interval_resolution: locked } })
  store.tables.customer_contracts.push({
    id: 'contract-b', company_id: companyId, customer_id: 'customer-b', metering_point_id: 'point-a',
    status: 'active', contract_type: 'fixed', starts_at: '2026-11-01',
  })
  completeness.mockClear()
  await evaluate()
  expect(completeness).toHaveBeenCalledWith(expect.objectContaining({
    companyId,
    meteringPoints: [expect.objectContaining({
      meteringPointId: 'point-a', requiredResolution: resolution, meterCannotDeliver: mismatch,
    })],
  }))
})

it.each([
  ['legacy dates', 360, 'hour', false, 'ready'],
  ['last hour missing', 359, 'hour', false, 'blocked'],
  ['later preliminary values', 361, 'hour', false, 'ready'],
  ['other customer', 360, 'hour', false, 'blocked'],
  ['other supply', 360, 'hour', false, 'blocked'],
  ['quarantined', 360, 'hour', false, 'blocked'],
  ['other direction', 360, 'hour', false, 'blocked'],
  ['blocked gate', 360, 'hour', false, 'blocked'],
  ['quarter-hour contract', 360, 'quarter_hour', false, 'blocked'],
  ['exact half-day end', 348, 'hour', true, 'ready'],
] as const)('checks actual final debit coverage for %s', async (scenario, count, interval, exact, status) => {
  const actual = await vi.importActual<typeof import('@/lib/metering/validation')>('@/lib/metering/validation')
  completeness.mockImplementationOnce(actual.evaluateMeteringCompletenessForMonth)
  const instant = (index: number) => new Date(Date.parse('2026-10-31T23:00:00Z') + index * 3_600_000).toISOString()
  const hours = exact ? 348 : 360
  store.basis.totalKwh = String(hours)
  Object.assign(store.tables.billing_underlays[0], {
    energy_direction: 'consumption', billing_period_end: exact ? '2026-11-15' : '2026-11-16',
    payload: exact ? { billing_period_start_instant: instant(0), billing_period_end_instant: instant(hours) } : {},
  })
  Object.assign(store.tables.contract_price_snapshots[0], { snapshot_json: { price_area: 'SE3', interval_resolution: interval } })
  store.tables.normalized_metering_values = Array.from({ length: count }, (_, index) => ({
    id: String(index).padStart(4, '0'), revision_status: 'current', metering_point_id: 'point-a', company_id: companyId,
    period_start: instant(index), period_end: instant(index + 1), quantity_kwh: '1',
    status: 'stored', customer_id: 'customer-a', supply_period_id: 'supply-a', direction: 'consumption',
    billing_status: 'billable', billing_gate_status: 'eligible',
    quality_status: index >= hours ? 'preliminary' : null,
  }))
  const last = store.tables.normalized_metering_values[count - 1]
  if (scenario === 'other customer') last.customer_id = 'customer-b'
  if (scenario === 'other supply') last.supply_period_id = 'supply-b'
  if (scenario === 'quarantined') last.status = 'quarantined'
  if (scenario === 'other direction') last.direction = 'production'
  if (scenario === 'blocked gate') last.billing_gate_status = 'blocked'
  const result = await evaluate()
  expect(result.status).toBe(status)
  expect(result.readyUnderlayIds).toEqual(status === 'ready' ? [underlayId] : [])
  expect(store.updates.filter(change => 'billing_configuration_snapshot_sha256' in change.patch)).toHaveLength(status === 'ready' ? 1 : 0)
  if (status === 'ready') expect(result.issues).toEqual([])
})

it('retains the last microsecond of a quarter-hour delivery obligation', async () => {
  const actual = await vi.importActual<typeof import('@/lib/metering/validation')>('@/lib/metering/validation')
  const start = '2026-11-02T00:00:00.000Z'
  store.tables.normalized_metering_values = [{
    id: 'value', revision_status: 'current', metering_point_id: 'point-a', company_id: companyId,
    period_start: start, period_end: '2026-11-02T00:15:00.000Z', quantity_kwh: '1',
  }]
  const result = await actual.evaluateMeteringCompletenessForMonth({
    companyId, billingMonth, meteringPoints: [{
      meteringPointId: 'point-a', requiredResolution: 'quarter_hour',
      expectedPeriod: { start, end: '2026-11-02T00:15:00.000001Z' },
    }],
  })
  expect(result.issues.map(issue => issue.code)).toEqual(['metering_gap'])
})

it.each(['point-a', 'point-b'])('keeps correction and metering issues on the affected underlay with sibling on %s', async point => {
  const [a] = store.tables.billing_underlays
  const b: Row = { ...a, id: 'underlay-b', customer_id: 'customer-b', contract_id: 'contract-b',
    supply_period_id: 'supply-b', metering_point_id: point, missing_values_count: 1 }
  const foreign: Row = { ...b, id: 'foreign', company_id: 'another-company' }
  store.tables.billing_underlays.push(b, foreign)
  store.basisById[underlayId] = { qualified: false, correctionRequired: true }
  store.basisById['underlay-b'] = { qualified: false, correctionRequired: false }
  completeness.mockResolvedValueOnce({
    billingMonth, status: 'incomplete', meteringPointCount: 2, valueCount: 360, estimatedValueCount: 1,
    issues: [
      { code: 'metering_estimated', severity: 'warning', underlayId, meteringPointId: 'point-a', message: 'A' },
      { code: 'metering_gap', severity: 'blocked', underlayId: 'underlay-b', meteringPointId: point, message: 'B' },
    ],
  })
  const result = await evaluate()
  const correction = 'billing_source_correction_required'
  const unavailable = 'billing_source_basis_unavailable'
  const relevant = [correction, unavailable, 'incomplete_metering_coverage', 'metering_estimated', 'metering_gap']
  const codes = (issues: unknown) => (issues as Array<{ code: string }>).map(issue => issue.code)
    .filter(code => relevant.includes(code)).sort()
  expect(result.readyUnderlayIds).toEqual([])
  expect(codes(result.issues)).toEqual([...relevant].sort())
  expect(codes(a.invoice_readiness_issues)).toEqual([correction, 'metering_estimated'])
  expect(codes(b.invoice_readiness_issues)).toEqual([unavailable, 'incomplete_metering_coverage', 'metering_gap'])
  expect(JSON.stringify(a.invoice_readiness_issues)).not.toContain('underlay-b')
  expect(JSON.stringify(b.invoice_readiness_issues)).not.toContain(underlayId)
  expect(foreign.invoice_readiness_issues).toBeUndefined()
  expect(store.updates.some(change => 'billing_configuration_snapshot_sha256' in change.patch)).toBe(false)
})

it('retains the shared period lock and batches identical reasons without freezing either debit', async () => {
  const [a] = store.tables.billing_underlays
  const b: Row = { ...a, id: 'underlay-b' }
  store.tables.billing_underlays.push(b)
  store.tables.billing_period_locks = [{ company_id: companyId, billing_year: 2026, billing_month: 11, status: 'locked' }]
  const result = await evaluate()
  expect(result.readyUnderlayIds).toEqual([])
  expect(result.issues.map(issue => issue.code)).toEqual(['period_locked'])
  expect(a.invoice_readiness_issues).toEqual(result.issues)
  expect(b.invoice_readiness_issues).toEqual(result.issues)
  expect(store.updates.map(change => change.ids)).toEqual([[underlayId, 'underlay-b']])
})

// A new invoice for an earlier month is stored in the month it is made, after the delivery ended.
it.each([
  ['a rebill', { rebill_of: 'underlay-0', rebilled_month: '2026-11' }],
  ['a reconciliation', { reconciliation_of: 'underlay-0', reconciliation_role: 'charge_final', reconciled_month: '2026-11' }],
])('judges %s made after the delivery ended by its own period', async (_name, payload) => {
  Object.assign(store.tables.billing_underlays[0], { underlay_month: 12, payload })
  const result = await evaluateBillingMonthInvoiceReadiness({ companyId, billingMonth: '2026-12' })
  expect(result.issues.map(issue => issue.code)).not.toContain('delivery_not_started')
  expect(result.readyUnderlayIds).toEqual([underlayId])
})
