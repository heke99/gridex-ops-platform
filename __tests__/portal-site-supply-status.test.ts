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
    expect(status.label).toBe('Vi väntar på nätbolaget')
    expect(status.message).toContain('Du behöver inte göra något')
    expect(status.address).toBe('Nya gatan 2, Malmö')
  })

  it('draft and queued requests are being prepared by the company, not sent', () => {
    for (const s of ['draft', 'queued']) {
      const [status] = build([request({ status: s })])
      expect(status.state).toBe('preparing')
      expect(status.responsible).toBe('company')
      expect(status.label).not.toBe('Vi väntar på nätbolaget')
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
    expect(status.message).toMatch(/planerat startdatum.*väntar på besked/)
  })

  it('E10: a rejected request says the switch needs action and who is responsible', () => {
    const [status] = build([request({ status: 'rejected', rejection_reason_code: 'E10', rejection_reason_text: 'internal grid text' })])
    expect(status.state).toBe('rejected')
    expect(status.responsible).toBe('company')
    expect(status.label).toBe('Bytet kunde inte genomföras – vi utreder')
    expect(status.label).not.toBe('Vi förbereder bytet till oss')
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

  it('keeps cancelled periods out of the supply summary', () => {
    expect(build([], [period({ status: 'cancelled', start_date: '2025-01-01' })])).toEqual([])
  })

  it('PROD-188: an ending delivery takes precedence over its older completed switch', () => {
    const [status] = build(
      [request({ status: 'completed', confirmed_start_date: '2026-11-03' })],
      [period({ status: 'ending', start_date: '2026-11-03', actual_start_date: '2026-11-04', end_date: '2026-12-15' })],
    )
    expect(status).toMatchObject({ state: 'ending', actual_start_date: '2026-11-04', actual_end_date: null })
    expect(status.message).toMatch(/planerat slutdatum är 15 december 2026/i)
    expect(status.message).not.toContain('startar')
  })

  it('PROD-188: an ended delivery displays the actual dates over recorded plans and old requests', () => {
    const [status] = build(
      [request({ status: 'accepted', confirmed_start_date: '2026-11-03' })],
      [period({ status: 'ended', start_date: '2026-11-03', actual_start_date: '2026-11-04', end_date: '2026-11-28', actual_end_date: '2026-11-29' })],
    )
    expect(status).toMatchObject({ state: 'ended', actual_start_date: '2026-11-04', actual_end_date: '2026-11-29' })
    expect(status.message).toContain('4 november 2026')
    expect(status.message).toContain('29 november 2026')
    expect(status.message).not.toMatch(/28 november|startar/)
  })

  it('PROD-188: an actual end takes precedence over a stale ending status', () => {
    const [status] = build([], [period({ status: 'ending', start_date: '2026-11-01', actual_end_date: '2026-11-30', end_date: '2026-12-02' })])
    expect(status).toMatchObject({ state: 'ended', actual_end_date: '2026-11-30', actual_start_date: null })
    expect(status.message).not.toContain('2 december')
  })

  it('PROD-188: historical ended rows without actual dates never invent an actual start or end', () => {
    const [status] = build([], [period({ status: 'ended', start_date: '2025-01-01', end_date: '2026-11-20' })])
    expect(status).toMatchObject({ state: 'ended', actual_start_date: null, actual_end_date: null })
    expect(status.message).toContain('har avslutats')
    expect(status.message).not.toMatch(/1 januari|20 november/)
  })

  it('PROD-188: an active historical row never reports its planned date as an actual start', () => {
    const [status] = build([], [period({ status: 'active', start_date: '2026-11-01' })])
    expect(status).toMatchObject({ state: 'started', actual_start_date: null, actual_end_date: null })
    expect(status.message).not.toContain('1 november')
  })

  it('PROD-188: a new delivery and other sites are kept separate from historical end data', () => {
    const statuses = build([], [
      period({ id: 'period-ended-a', status: 'ended', start_date: '2026-11-01', actual_end_date: '2026-11-20' }),
      period({ id: 'period-active-b', status: 'active', start_date: '2026-11-21', actual_start_date: '2026-11-22' }),
      period({ id: 'period-ended-old', metering_point_id: 'mp-old', status: 'ended', start_date: '2025-11-01', actual_end_date: '2026-11-30' }),
      period({ id: 'period-other-company', company_id: 'company-b', status: 'ended', start_date: '2026-11-25', actual_end_date: today }),
    ])
    expect(statuses).toMatchObject([
      { site_id: 'site-old', state: 'ended', actual_end_date: '2026-11-30' },
      { site_id: 'site-new', state: 'started', actual_start_date: '2026-11-22', actual_end_date: null },
    ])
  })

  it('PROD-188: a genuinely new future request on the same ended point remains visible', () => {
    const [status] = build([
      request({ id: 'switch-historical', status: 'completed', created_at: '2026-11-15T10:00:00Z' }),
      request({ id: 'switch-new', status: 'submitted', requested_start_date: '2026-12-03', created_at: '2026-12-01T10:00:00Z' }),
    ], [period({ status: 'ended', start_date: '2026-11-20', actual_end_date: '2026-11-28' })])
    expect(status).toMatchObject({ state: 'waiting_grid_owner', requested_start_date: '2026-12-03', actual_end_date: null })
  })

  it('PROD-188: a verified new confirmation period preserves the next switch after an ended period', () => {
    const [status] = build([], [
      period({ status: 'ended', start_date: '2026-11-01', actual_end_date: '2026-11-29' }),
      period({ id: 'new-period', start_date: '2026-12-05', created_at: '2026-11-26T10:00:00Z' }),
    ])
    expect(status).toMatchObject({ state: 'confirmed', confirmed_start_date: '2026-12-05', actual_end_date: null })
  })

  it('PROD-188: a newer canonical confirmation remains visible when an older ended interval lacks end dates', () => {
    const [status] = build([], [
      period({ status: 'ended', start_date: '2026-11-01' }),
      period({ id: 'later-period', start_date: '2026-12-05', created_at: '2026-11-26T10:00:00Z' }),
    ])
    expect(status).toMatchObject({ state: 'confirmed', confirmed_start_date: '2026-12-05', actual_end_date: null })
  })

  it('PROD-188: a scoped customer cannot supply another scoped customer’s site through a mismatched period', () => {
    const statuses = buildPortalSiteSupplyStatuses({
      companyId: COMPANY,
      customerIds: [CUSTOMER, 'other-customer'],
      sites: [newSite], meteringPoints: points, switchRequests: [], today,
      supplyPeriods: [period({ customer_id: 'other-customer', status: 'ended', start_date: '2026-11-01', actual_end_date: '2026-11-29' })],
    })
    expect(statuses).toEqual([])
  })


  it('PROD-188: an ended site ignores another linked customer’s mismatched new switch', () => {
    const statuses = buildPortalSiteSupplyStatuses({
      companyId: COMPANY,
      customerIds: [CUSTOMER, 'other-customer'],
      sites: [newSite], meteringPoints: points, today,
      switchRequests: [request({ customer_id: 'other-customer', status: 'submitted', created_at: '2026-12-01T10:00:00Z' })],
      supplyPeriods: [period({ status: 'ended', start_date: '2026-11-01', actual_end_date: '2026-11-29' })],
    })
    expect(statuses).toMatchObject([{ site_id: 'site-new', state: 'ended', actual_end_date: '2026-11-29' }])
  })


  it.each(['ending', 'ended'])('PROD-188: a market-confirmed last delivery day is inclusive when stored status is %s', status => {
    const [current] = build([], [period({ status, start_date: '2026-11-01', actual_end_date: today, end_date: '2026-12-04' })])
    expect(current).toMatchObject({ state: 'ending', actual_end_date: null })
    expect(current.message).toContain('Sista leveransdag är 1 december 2026')
    expect(current.message).not.toContain('4 december')
  })

  it('PROD-188: an advance end notice already marked ended is still ending before its last delivery date', () => {
    const [status] = build([], [period({ status: 'ended', start_date: '2026-11-01', actual_end_date: '2026-12-03' })])
    expect(status).toMatchObject({ state: 'ending', actual_end_date: null })
    expect(status.message).toContain('Sista leveransdag är 3 december 2026')
  })


  it('PROD-188: an expired move-out plan keeps the old active row from eclipsing a new grid confirmation', () => {
    const [status] = build([], [
      period({ id: 'moving-out', status: 'active', start_date: '2026-11-01', actual_start_date: '2026-11-02', end_date: '2026-11-29' }),
      period({ id: 'new-period', status: 'confirmed_by_grid_owner', start_date: '2026-12-03' }),
    ])
    expect(status).toMatchObject({ state: 'confirmed', confirmed_start_date: '2026-12-03', actual_start_date: null, actual_end_date: null })
  })

  it('PROD-188: an expired planned active row cannot eclipse a recorded end from another period', () => {
    const [status] = build([], [
      period({ id: 'moving-out', status: 'active', start_date: '2026-11-01', actual_start_date: '2026-11-02', end_date: '2026-11-29' }),
      period({ id: 'confirmed-end', status: 'ended', start_date: '2026-11-12', actual_end_date: '2026-11-30' }),
    ])
    expect(status).toMatchObject({ state: 'ended', actual_end_date: '2026-11-30' })
  })

  it('PROD-188: an expired confirmed window without an actual end alone supplies no current state', () => {
    expect(build([], [period({ status: 'confirmed_by_grid_owner', start_date: '2026-11-01', end_date: '2026-11-29' })])).toEqual([])
  })


  it('PROD-188: a newer future switch can follow an ended legacy period without stored end dates', () => {
    const [status] = build([
      request({ status: 'submitted', created_at: '2026-11-30T10:00:00Z', requested_start_date: '2026-12-07' }),
    ], [period({ status: 'ended', created_at: '2026-09-10T10:00:00Z', start_date: '2026-10-01' })])
    expect(status).toMatchObject({ state: 'waiting_grid_owner', requested_start_date: '2026-12-07', actual_end_date: null })
  })


  it.each([
    ['rejected', 'rejected'],
    ['failed', 'needs_followup'],
    ['manual_followup_required', 'needs_followup'],
  ])('PROD-188: an independently newer %s switch keeps its current action state', (requestStatus, expectedState) => {
    const ended = period({ status: 'ended', start_date: '2026-11-01', actual_end_date: '2026-11-28' })
    const newRequest = request({ status: requestStatus, created_at: '2026-11-30T10:00:00Z', requested_start_date: '2026-12-07' })
    expect(build([newRequest], [ended])[0]).toMatchObject({ state: expectedState, actual_end_date: null })
    const oldRequest = { ...newRequest, created_at: '2026-11-12T10:00:00Z', requested_start_date: '2026-11-15' }
    expect(build([oldRequest], [ended])[0]).toMatchObject({ state: 'ended', actual_end_date: '2026-11-28' })
  })

  it('PROD-188: a newer cancelled move retains the existing cancellation message', () => {
    const ended = period({ status: 'ended', start_date: '2026-11-01', actual_end_date: '2026-11-28' })
    const later = { status: 'cancelled_before_start', created_at: '2026-11-30T10:00:00Z', requested_start_date: '2026-12-07' }
    expect(build([request({ ...later, process_type: 'move_in' })], [ended])[0]).toMatchObject({ state: 'move_cancelled' })
    expect(build([request(later)], [ended])[0]).toMatchObject({ state: 'ended', actual_end_date: '2026-11-28' })
  })

})
