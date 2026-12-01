// OPS-1711-37: supplier-switch readiness is evaluated inside one contract, its site, the site's metering
// point and grid owner, and a valid supplier-switch power for that binding; facts from other sites,
// other contracts or expired/meter-data powers must not combine into a dispatchable status.
import { describe, expect, it } from 'vitest'
import { buildPortalCustomerStatus } from '@/lib/customer-portal/status'

const legal = [{ acceptance_type: 'terms' }, { acceptance_type: 'privacy_policy' }, { acceptance_type: 'withdrawal_info' }]
const siteA = { id: 'site-a', facility_id: 'facility-a' }
const siteB = { id: 'site-b', facility_id: 'facility-b', resolution_status: 'facility_verified', grid_owner_id: 'owner-b' }
const pointB = { id: 'mp-b', site_id: 'site-b', metering_point_id: '735999000000000002', grid_owner_id: 'owner-b' }
const power = (extra: Record<string, unknown> = {}) => ({ status: 'signed', scope: 'supplier_switch', valid_from: '2026-11-01', valid_to: '2027-11-01', ...extra })

const complete = {
  today: '2026-12-01',
  contracts: [{ id: 'contract-a', status: 'signed', site_id: 'site-a', price_plan_id: 'plan-a' }],
  sites: [{ ...siteA, resolution_status: 'facility_verified', grid_owner_id: 'owner-a' }, siteB],
  meteringPoints: [{ id: 'mp-a', site_id: 'site-a', metering_point_id: '735999000000000001', grid_owner_id: 'owner-a' }, pointB],
  powersOfAttorney: [power({ site_id: 'site-a' })],
  legalAcceptances: legal,
}

describe('OPS-1711-37 switch status per contract and site', () => {
  it('a complete binding for contract A at site A can be dispatched', () => {
    expect(buildPortalCustomerStatus(complete).supplier_switch).toMatchObject({ can_create_request: true, can_dispatch: true })
  })

  it('does not borrow metering point, grid owner and verification from another site', () => {
    const status = buildPortalCustomerStatus({
      ...complete,
      sites: [siteA, siteB],
      meteringPoints: [pointB],
      powersOfAttorney: [power({ site_id: 'site-a' })],
    })
    expect(status.supplier_switch.can_create_request).toBe(false)
    expect(status.supplier_switch.can_dispatch).toBe(false)
    expect(status.issues).toEqual(expect.arrayContaining(['missing_metering_point', 'missing_grid_owner']))
  })

  it('does not borrow the price plan from an application for another contract', () => {
    const status = buildPortalCustomerStatus({
      ...complete,
      contracts: [{ id: 'contract-a', status: 'signed', site_id: 'site-a' }],
      applications: [{ contract_id: 'contract-other', price_plan_id: 'plan-other' }],
    })
    expect(status.issues).toContain('missing_price_plan')
    expect(status.supplier_switch.can_dispatch).toBe(false)
  })

  it('does not accept an expired or meter-data-only power for the switch', () => {
    for (const powers of [[power({ site_id: 'site-a', valid_until: '2026-11-30', valid_to: null })], [power({ site_id: 'site-a', scope: 'meter_data' })], [power({ site_id: 'site-b' })], [power({ contract_id: 'contract-other' })]]) {
      const status = buildPortalCustomerStatus({ ...complete, powersOfAttorney: powers })
      expect(status.supplier_switch.can_dispatch).toBe(false)
      expect(status.issues).toContain('missing_power_of_attorney')
    }
  })

  it('does not combine facts across two contracts at different sites', () => {
    const status = buildPortalCustomerStatus({
      ...complete,
      contracts: [
        { id: 'contract-a', status: 'signed', site_id: 'site-a' },
        { id: 'contract-b', status: 'draft', site_id: 'site-b', price_plan_id: 'plan-b' },
      ],
      sites: [siteA, siteB],
      meteringPoints: [pointB],
    })
    expect(status.supplier_switch.can_dispatch).toBe(false)
  })
})
