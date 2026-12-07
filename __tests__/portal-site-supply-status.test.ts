// scenario: E08, E09, E10, E11, E12, E14, E25, K24
import { describe, expect, it } from 'vitest'
import { buildPortalSiteSupplyStatuses } from '@/lib/customer-portal/status'

const COMPANY = 'company-a'
const CUSTOMER = 'customer-a'
const today = '2026-12-01'

const oldSite = { id: 'site-old', customer_id: CUSTOMER, street: 'Gamla vägen 1', city: 'Lund' }
const newSite = { id: 'site-new', customer_id: CUSTOMER, street: 'Nya gatan 2', city: 'Malmö' }
const points = [
  { id: 'mp-old', site_id: 'site-old' },
  { id: 'mp-new', site_id: 'site-new' },
]

function request(overrides: Record<string, unknown>) {
  return {
    id: 'sw-1',
    company_id: COMPANY,
    customer_id: CUSTOMER,
    site_id: 'site-new',
    metering_point_id: 'mp-new',
    status: 'submitted',
    requested_start_date: '2026-12-01',
    confirmed_start_date: null,
    created_at: '2026-11-20T10:00:00Z',
    ...overrides,
  }
}

function period(overrides: Record<string, unknown>) {
  return {
    id: 'p-1',
    company_id: COMPANY,
    customer_id: CUSTOMER,
    metering_point_id: 'mp-new',
    status: 'confirmed_by_grid_owner',
    start_date: '2026-12-03',
    actual_start_date: null,
    created_at: '2026-11-25T10:00:00Z',
    ...overrides,
  }
}

function build(switchRequests: Record<string, unknown>[], supplyPeriods: Record<string, unknown>[] = []) {
  return buildPortalSiteSupplyStatuses({
    companyId: COMPANY,
    customerIds: [CUSTOMER],
    sites: [oldSite, newSite],
    meteringPoints: points,
    switchRequests,
    supplyPeriods,
    today,
  })
}

describe('portal supply status per site', () => {
  it('E08/K24: a submitted request says the grid owner is handling it and nobody else needs to act', () => {
    const [status] = build([request({ status: 'submitted' })])
    expect(status).toMatchObject({
      site_id: 'site-new',
      state: 'waiting_grid_owner',
      responsible: 'grid_owner',
      requested_start_date: '2026-12-01',
      confirmed_start_date: null,
      actual_start_date: null,
    })
    expect(status.label).toBe('Vi väntar på nätägaren')
    expect(status.message).toContain('Du behöver inte göra något')
    expect(status.address).toBe('Nya gatan 2, Malmö')
  })

  it('draft and queued requests are being prepared by the company, not sent', () => {
    for (const s of ['draft', 'queued']) {
      const [status] = build([request({ status: s })])
      expect(status.state).toBe('preparing')
      expect(status.responsible).toBe('company')
      expect(status.label).not.toBe('Vi väntar på nätägaren')
    }
  })

  it('E09/E14: an accepted request shows the confirmed date and keeps the requested date when they differ', () => {
    const [status] = build(
      [request({ status: 'accepted', confirmed_start_date: '2026-12-03' })],
      [period({})],
    )
    expect(status).toMatchObject({
      state: 'confirmed',
      requested_start_date: '2026-12-01',
      confirmed_start_date: '2026-12-03',
      actual_start_date: null,
      dates_differ: true,
      responsible: null,
    })
    expect(status.message).toContain('3 december 2026')
    expect(status.message).toContain('1 december 2026')
  })

  it('E14: a confirmed future date is never presented as an actual start before activation', () => {
    const [status] = build([request({ status: 'accepted', confirmed_start_date: '2026-11-15' })], [period({ start_date: '2026-11-15' })])
    expect(status.state).toBe('confirmed')
    expect(status.actual_start_date).toBeNull()
  })

  it('E10: a rejected request says the switch needs action and who is responsible', () => {
    const [status] = build([request({ status: 'rejected', rejection_reason_code: 'E10', rejection_reason_text: 'internal grid text' })])
    expect(status.state).toBe('rejected')
    expect(status.responsible).toBe('company')
    expect(status.label).toBe('Bytet behöver åtgärdas')
    expect(status.label).not.toBe('Leverantörsbyte förbereds')
    expect(status.message).not.toContain('internal grid text')
  })

  it('E11: an activated period shows that delivery started with the actual date and site', () => {
    const [status] = build(
      [request({ status: 'completed', confirmed_start_date: '2026-11-03' })],
      [period({ status: 'active', start_date: '2026-11-03', actual_start_date: '2026-11-04' })],
    )
    expect(status).toMatchObject({ state: 'started', actual_start_date: '2026-11-04', site_id: 'site-new' })
    expect(status.label).toBe('Din elhandel har startat')
    expect(status.message).toContain('4 november 2026')
    expect(status.message).toContain('Nya gatan 2, Malmö')
  })

  it('E11: an active period starting in the future is not reported as started', () => {
    const [status] = build([], [period({ status: 'active', start_date: '2026-12-10' })])
    expect(status.state).toBe('confirmed')
    expect(status.actual_start_date).toBeNull()
  })

  it('E12: an active old site and a pending new site are reported separately', () => {
    const statuses = build(
      [request({ status: 'submitted' })],
      [period({ id: 'p-old', metering_point_id: 'mp-old', status: 'active', start_date: '2025-01-01' })],
    )
    expect(statuses.map((s) => [s.site_id, s.state])).toEqual([
      ['site-old', 'started'],
      ['site-new', 'waiting_grid_owner'],
    ])
  })

  it('uses the newest request for a site', () => {
    const [status] = build([
      request({ id: 'sw-old', status: 'rejected', created_at: '2026-11-01T00:00:00Z' }),
      request({ id: 'sw-new', status: 'submitted', created_at: '2026-11-21T00:00:00Z' }),
    ])
    expect(status.state).toBe('waiting_grid_owner')
  })

  it('E25: ignores rows from another tenant, another customer or a site outside the portal scope', () => {
    const statuses = build(
      [
        request({ company_id: 'company-b', status: 'rejected' }),
        request({ customer_id: 'customer-b', status: 'rejected' }),
        request({ company_id: null, status: 'rejected' }),
        request({ site_id: 'foreign-site', metering_point_id: 'foreign-mp', status: 'rejected' }),
      ],
      [
        period({ company_id: 'company-b', status: 'active', start_date: '2025-01-01' }),
        period({ customer_id: 'customer-b', status: 'active', start_date: '2025-01-01' }),
        period({ metering_point_id: 'foreign-mp', status: 'active', start_date: '2025-01-01' }),
      ],
    )
    expect(statuses).toEqual([])
  })

  it('ignores ended and cancelled periods', () => {
    const statuses = build([], [
      period({ status: 'ended', start_date: '2025-01-01' }),
      period({ id: 'p-2', status: 'cancelled', start_date: '2025-01-01' }),
    ])
    expect(statuses).toEqual([])
  })
})
