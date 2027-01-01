// No Ediel masterplan ID: billing scenario regression
// Finding/scenario IDs: OPS-1811B-15 / TERM03.05 — a value the native owner qualified while the supply period was still
// open-ended keeps its stored proof after the grid owner's Z05 ends that same period; the final debit is not stopped as
// contract_not_active. Stale, foreign or changed-start proofs stay refused.
import { describe, expect, it } from 'vitest'
import { evaluateBillingGate } from '@/lib/billing/billingGate'

const id = (value: number) => `20000000-0000-4000-8000-${String(value).padStart(12, '0')}`
const [company, customer, site, point, agreement, period, startSource, endSource, meterSource, raw, normalized] =
  [2, 6, 7, 8, 9, 10, 32, 33, 41, 42, 43].map(id)
const marketStart = '2026-10-31T23:00:00+00:00', marketEnd = '2026-11-15T23:00:00+00:00'
const scope = { company_id: company, customer_id: customer, metering_point_id: point }
/** The native owner's proof written while the period was open-ended (state version 1, start source only). */
const openBasis = {
  qualified: true, activated: true, companyId: company, customerId: customer, meteringPointId: point, siteId: site, periodId: period,
  currentSourceMessageId: startSource, initialSourceMessageId: startSource, sourceMessageId: startSource,
  marketStateVersion: 1, marketStartAt: marketStart, marketEndAt: null,
}
const snapshot = (basis: Record<string, unknown>) => ({
  status: 'eligible', contract_id: agreement, supply_period_id: period, company_id: company, metering_point_id: point,
  source_metering_value_id: raw, normalized_metering_value_id: normalized, source_message_id: meterSource,
  period_start: '2026-11-15T22:00:00Z', period_end: '2026-11-15T23:00:00Z', revision_number: 1, supply_source_basis: basis,
})
const value = (basis: Record<string, unknown>, interval = { period_start: '2026-11-15T22:00:00Z', period_end: '2026-11-15T23:00:00Z' }) => ({
  ...scope, id: normalized, supply_period_id: period, ...interval, source_metering_value_id: raw, source_message_id: meterSource,
  quantity_kwh: '1', direction: 'consumption', unit: 'kWh', product_code: '8716867000030', quality_status: null,
  revision_status: 'current', revision_number: 1, billing_status: 'billable', billing_gate_status: 'eligible',
  billing_source_basis: { version: 1, qualified: true, normalizedValueId: normalized, sourceMessageId: meterSource,
    quantityKwh: '1', quantityType: '136', productCode: '8716867000030', quality: null, qualityEstablished: true },
  billing_gate_snapshot: snapshot(basis),
})
const sourceMessage = { id: meterSource, company_id: company, message_family: 'UTILTS', status: 'validated' }
/** The same period after the grid owner's Z05 (reason Z22): ended at the switch instant, state version 2. */
const ended = {
  ...scope, id: period, status: 'ended', source: 'ediel_qualified_source', source_process: 'supplier_switch_confirmation',
  contract_id: agreement, customer_contract_id: agreement, source_message_id: startSource, source_end_message_id: endSource,
  start_date: '2026-11-01', end_date: '2026-11-16', actual_end_date: null, market_start_at: marketStart, market_end_at: marketEnd,
  market_state_version: 2, metadata: {},
}
const terminated = { ...scope, id: agreement, status: 'terminated', termination_reason: 'supply_end', site_id: site, customer_site_id: site,
  starts_at: '2026-11-01', ends_at: '2026-11-16', ended_at: '2026-11-16T00:00:00+00:00' }
const read = (basis: Record<string, unknown>, overrides: Partial<Parameters<typeof evaluateBillingGate>[0]> = {}) =>
  evaluateBillingGate({ normalizedValue: value(basis), sourceMessage, supplyPeriod: ended, contract: terminated, qualifyTerminatedSupplyOnWrite: false, ...overrides })
const codes = (decision: ReturnType<typeof evaluateBillingGate>) => decision.reasons.map(reason => reason.code)

describe('OPS-1811B-15: final debit of a supply ended by Z05 after its values were qualified', () => {
  it('reads a value qualified while the same period was open as billable up to the qualified market end', () => {
    const decision = read(openBasis)
    expect(codes(decision)).toEqual([])
    expect(decision.eligible).toBe(true)
  })

  it('still refuses the value after the market end, so the old supplier never bills the new supplier\'s day', () => {
    const decision = evaluateBillingGate({ normalizedValue: value(openBasis, { period_start: '2026-11-15T23:00:00Z', period_end: '2026-11-16T00:00:00Z' }),
      sourceMessage, supplyPeriod: ended, contract: terminated, qualifyTerminatedSupplyOnWrite: false })
    expect(decision.eligible).toBe(false)
    expect(codes(decision)).toContain('supply_period_does_not_cover_value')
  })

  it.each([
    ['a proof of another period', { periodId: id(90) }],
    ['a proof of another customer', { customerId: id(90) }],
    ['a proof of another point', { meteringPointId: id(90) }],
    ['a proof bound to another current source', { currentSourceMessageId: id(90) }],
    ['a proof with another market start', { marketStartAt: '2026-11-01T23:00:00+00:00' }],
    ['a proof already bounded by another end', { marketEndAt: '2026-11-20T23:00:00+00:00' }],
    ['a proof newer than the ended state', { marketStateVersion: 3 }],
    ['a proof of the current state version with no end', { marketStateVersion: 2 }],
    ['an unactivated proof', { activated: false }],
    ['an unqualified proof', { qualified: false }],
  ])('refuses %s as contract_not_active', (_label, change) => {
    const decision = read({ ...openBasis, ...change })
    expect(decision.eligible).toBe(false)
    expect(codes(decision)).toContain('contract_not_active')
  })

  it('refuses the open proof when the contract was not ended by the supply end or the period is not ended', () => {
    for (const overrides of [
      { contract: { ...terminated, termination_reason: 'customer_request' } },
      { contract: { ...terminated, id: id(91) } },
      { supplyPeriod: { ...ended, source_end_message_id: null } },
      { supplyPeriod: { ...ended, status: 'cancelled' } },
    ]) expect(read(openBasis, overrides).eligible).toBe(false)
  })

  it('keeps the gate snapshot binding: another contract or value id in the stored snapshot is refused', () => {
    for (const changed of [{ contract_id: id(92) }, { normalized_metering_value_id: id(93) }, { status: 'blocked' }]) {
      const input = value(openBasis)
      expect(evaluateBillingGate({ normalizedValue: { ...input, billing_gate_snapshot: { ...input.billing_gate_snapshot, ...changed } },
        sourceMessage, supplyPeriod: ended, contract: terminated, qualifyTerminatedSupplyOnWrite: false }).eligible).toBe(false)
    }
  })
})

it('utflytt följd av nätägarens avslut räknas bara för samma leverans inom den bekräftade tiden', () => {
  const contract = { ...terminated, termination_reason: 'move_out', ended_at: '2026-11-15T00:00:00Z' }
  expect(read(openBasis, { contract }).eligible).toBe(true)
  const fresh = { ...value(openBasis), supply_period_id: null }
  expect(read(openBasis, { contract, normalizedValue: fresh }).eligible).toBe(false)
  expect(read(openBasis, { contract, normalizedValue: fresh, qualifyTerminatedSupplyOnWrite: true }).eligible).toBe(true)
  for (const change of [{ customer_id: id(90) }, { supply_period_id: id(91) }, { direction: 'production' }])
    expect(read(openBasis, { contract, normalizedValue: { ...value(openBasis), ...change } }).eligible).toBe(false)
  for (const change of [{ periodId: id(90) }, { customerId: id(91) }, { meteringPointId: id(92) }])
    expect(read({ ...openBasis, ...change }, { contract }).eligible).toBe(false)
  for (const change of [{ source_end_message_id: null }, { status: 'active' }, { market_end_at: '2026-11-15T22:59:59Z' }])
    expect(read(openBasis, { contract, supplyPeriod: { ...ended, ...change } }).eligible).toBe(false)
})
