// scenario: E17
import { describe, expect, it } from 'vitest'
import { buildAdminDataChain, buildPortalCustomerStatus } from '@/lib/customer-portal/status'

const base = {
  today: '2026-12-01',
  contracts: [{ status: 'signed', price_plan_id: 'plan-1' }],
  sites: [{ id: 'site-1', facility_id: 'facility-1', resolution_status: 'facility_verified', grid_owner_id: 'owner-1' }],
  meteringPoints: [{ id: 'mp-1', site_id: 'site-1', metering_point_id: '735999', grid_owner_id: 'owner-1' }],
  legalAcceptances: [
    { acceptance_type: 'terms' },
    { acceptance_type: 'privacy_policy' },
    { acceptance_type: 'withdrawal_info' },
  ],
}

function withPower(power: Record<string, unknown>) {
  return { ...base, powersOfAttorney: [{ status: 'signed', scope: 'supplier_switch', ...power }] }
}

function fullmaktRow(input: ReturnType<typeof withPower>) {
  return buildAdminDataChain(input).rows.find((row) => row.label === 'Fullmakt')
}

describe('portal power of attorney validity (E17)', () => {
  it('counts a signed power that is valid today for the customer site', () => {
    const input = withPower({ site_id: 'site-1', valid_from: '2026-11-01', valid_to: '2027-11-01' })
    const status = buildPortalCustomerStatus(input)
    expect(status.issues).not.toContain('missing_power_of_attorney')
    expect(status.supplier_switch.can_dispatch).toBe(true)
    expect(fullmaktRow(input)?.ok).toBe(true)
  })

  it('counts a signed customer-level power without site or dates (unchanged behaviour)', () => {
    const status = buildPortalCustomerStatus(withPower({}))
    expect(status.issues).not.toContain('missing_power_of_attorney')
  })

  it('does not count an expired power', () => {
    const input = withPower({ site_id: 'site-1', valid_from: '2025-01-01', valid_to: '2026-11-30' })
    const status = buildPortalCustomerStatus(input)
    expect(status.issues).toContain('missing_power_of_attorney')
    expect(status.supplier_switch.can_dispatch).toBe(false)
    expect(fullmaktRow(input)?.ok).toBe(false)
  })

  it('does not count a power that is not yet valid', () => {
    const status = buildPortalCustomerStatus(withPower({ valid_from: '2026-12-02' }))
    expect(status.issues).toContain('missing_power_of_attorney')
  })

  it('treats valid_to as inclusive and timestamps in Swedish time', () => {
    expect(buildPortalCustomerStatus(withPower({ valid_to: '2026-12-01' })).issues).not.toContain('missing_power_of_attorney')
    // 2026-11-30T23:30Z is 2026-12-01 00:30 in Stockholm.
    expect(buildPortalCustomerStatus(withPower({ valid_to: '2026-11-30T23:30:00Z' })).issues).not.toContain('missing_power_of_attorney')
    expect(buildPortalCustomerStatus(withPower({ valid_to: '2026-11-30T22:30:00Z' })).issues).toContain('missing_power_of_attorney')
  })

  it('does not count a power bound to another site', () => {
    const input = withPower({ site_id: 'site-other' })
    expect(buildPortalCustomerStatus(input).issues).toContain('missing_power_of_attorney')
    expect(fullmaktRow(input)?.ok).toBe(false)
  })

  it('does not count a power bound to another metering point', () => {
    expect(buildPortalCustomerStatus(withPower({ metering_point_id: 'mp-other' })).issues).toContain('missing_power_of_attorney')
  })

  it('does not count an unparseable validity date', () => {
    expect(buildPortalCustomerStatus(withPower({ valid_to: 'not-a-date' })).issues).toContain('missing_power_of_attorney')
  })
})
