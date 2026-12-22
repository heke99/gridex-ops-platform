// The grid-owner follow-up of a verification reset (migrations 20261224812000, 20261224840000):
// staff see the open rows on the customer card, and a fullmakt that arrives later starts the
// request that could not be made at the reset. Two companies in one table double; synthetic data.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ rows: [] as Row[], error: null as Error | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw new Error('unscoped read') } } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (company: string, table: string) => {
    let rows = table === 'facility_data_quality_issues' ? db.rows.filter((row) => row.company_id === company) : []
    const query: Record<string, unknown> = {
      eq: (key: string, value: unknown) => { rows = rows.filter((row) => row[key] === value); return query },
      in: (key: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[key])); return query },
      order: () => query, limit: () => query,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: db.error ? null : rows, error: db.error }).then(resolve),
    }
    return query
  },
  tenantUpdate: () => { throw new Error('no write expected') },
}))
vi.mock('@/lib/energy/gridOwnerRequests', () => ({ ensureGridOwnerInformationRequest: vi.fn() }))
vi.mock('@/lib/customer-operations/requestMissingFacilityInformationCore', () => ({ findValidPowerOfAttorney: vi.fn() }))

import GridOwnerFollowupPanel from '@/components/admin/customers/GridOwnerFollowupPanel'
import { runOutstandingGridOwnerFollowupsForCompany, startOutstandingGridOwnerFollowups } from '@/lib/customer-contracts/contractFacilityReverification'

const A = 'company-a', B = 'company-b', CUSTOMER = 'customer-1'
const row = (id: string, extra: Row = {}): Row => ({ id, company_id: A, customer_id: CUSTOMER, customer_site_id: 'site-1', issue_type: 'needs_grid_owner_followup',
  source: 'contract_send', status: 'open', created_at: '2026-12-20T10:00:00Z', metadata: { site_fields: ['facility_id'], metering_point_fields: ['facility_id', 'meter_point_id'] }, ...extra })
const render = async (companyId: string | null = A) => {
  const element = await GridOwnerFollowupPanel({ companyId, customerId: CUSTOMER, sites: [{ id: 'site-1', site_name: 'Hemmet' }] })
  return element ? renderToStaticMarkup(element) : ''
}

beforeEach(() => { vi.stubGlobal('React', React); db.rows = []; db.error = null })

describe('open grid-owner follow-ups on the customer card', () => {
  it('shows the facility, the unconfirmed values and that nobody has been asked', async () => {
    db.rows = [row('issue-1')]
    const html = await render()
    expect(html).toContain('Hemmet')
    expect(html).toContain(': anläggnings-id, mätpunkts-id')
    expect(html).toContain('Nätägaren är inte tillfrågad ännu')
    expect(html).not.toContain('issue-1')
  })

  it('shows when the grid owner was asked', async () => {
    db.rows = [row('issue-1', { status: 'waiting_grid_owner', metadata: { site_fields: ['grid_area_code'], grid_owner_request_id: 'request-1', grid_owner_requested_at: '2026-12-20T11:00:00Z' } })]
    expect(await render()).toContain('Nätägaren är tillfrågad 2026-12-20')
  })

  it('shows nothing for resolved rows, other customers, other issue kinds or another company', async () => {
    db.rows = [row('r', { status: 'resolved' }), row('c', { customer_id: 'customer-2' }), row('k', { issue_type: 'contract_send_value_conflict' }), row('b', { company_id: B })]
    expect(await render()).toBe('')
    expect(await render(null)).toBe('')
  })

  it('a failed read is shown, not hidden', async () => {
    db.error = new Error('synthetic')
    expect(await render()).toContain('Det gick inte att läsa')
  })
})

describe('starting the outstanding request when a fullmakt arrives', () => {
  const scope = { companyId: A, customerId: CUSTOMER, siteId: 'site-1', actorUserId: null }

  it('asks once per follow-up of exactly this facility that has no request', async () => {
    db.rows = [row('never-asked'), row('asked', { metadata: { grid_owner_request_id: 'request-0' } }), row('other-site', { customer_site_id: 'site-2' }), row('other-company', { company_id: B })]
    const request = vi.fn(async () => ({ status: 'requested' as const, requestId: 'request-1', requestStatus: 'ready_to_send', channel: null, followupIssueId: 'never-asked' }))
    expect(await startOutstandingGridOwnerFollowups(scope, { request })).toEqual(['request-1'])
    expect(request).toHaveBeenCalledExactlyOnceWith({ ...scope, followupIssueId: 'never-asked' })
  })

  it('never throws: a failed read leaves the rows open', async () => {
    db.error = new Error('synthetic')
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined)
    expect(await startOutstandingGridOwnerFollowups(scope, { request: vi.fn() })).toEqual([])
  })

  it('the scheduled run starts the request for each open facility of one company, however the fullmakt arrived', async () => {
    db.rows = [row('i1'), row('i2', { customer_id: 'customer-2', customer_site_id: 'site-2' }), row('waiting', { status: 'waiting_grid_owner', customer_site_id: 'site-3' }),
      row('b', { company_id: B, customer_site_id: 'site-b' })]
    const start = vi.fn(async (input: { siteId: string }) => [`request-${input.siteId}`])
    expect(await runOutstandingGridOwnerFollowupsForCompany({ companyId: A }, start)).toEqual({ ok: true, checked: 2, requestIds: ['request-site-1', 'request-site-2'] })
    expect(start).toHaveBeenCalledWith({ companyId: A, customerId: 'customer-2', siteId: 'site-2', actorUserId: null })
    expect(start.mock.calls.every(([input]) => (input as unknown as { companyId: string }).companyId === A)).toBe(true)
  })
})
