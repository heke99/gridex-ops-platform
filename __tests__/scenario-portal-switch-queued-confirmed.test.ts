// scenario: E19, E22
// E19: a queued notification is "förbereds" (company), never "skickad till
// nätägaren", because a queued job is no transport receipt. E22: a confirmed
// future start is shown as confirmed, and "startat" only after a matching
// active period has started.
import { expect, it } from 'vitest'
import { buildPortalSiteSupplyStatuses } from '@/lib/customer-portal/status'

const site = { id: 'site-1', customer_id: 'cust-1', street: 'Synttorget 1', city: 'Stockholm' }
const request = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 'sw-1', company_id: 'co-1', customer_id: 'cust-1', site_id: 'site-1', status,
  requested_start_date: '2026-12-10', confirmed_start_date: null, created_at: '2026-11-20T10:00:00Z', ...extra,
})
const period = (extra: Record<string, unknown>) => ({
  id: 'p-1', company_id: 'co-1', customer_id: 'cust-1', metering_point_id: 'mp-1', status: 'confirmed_by_grid_owner',
  start_date: '2026-12-10', actual_start_date: null, created_at: '2026-11-25T10:00:00Z', ...extra,
})
const build = (requests: object[], periods: object[] = [], today = '2026-12-01') => buildPortalSiteSupplyStatuses({
  companyId: 'co-1', customerIds: ['cust-1'], sites: [site], meteringPoints: [{ id: 'mp-1', site_id: 'site-1' }],
  switchRequests: requests as never, supplyPeriods: periods as never, today,
})

it('E19: queued is prepared by the company and does not claim the grid owner has it', () => {
  const [status] = build([request('queued')])
  expect(status).toMatchObject({ state: 'preparing', responsible: 'company', label: 'Leverantörsbytet förbereds' })
  expect(status.message).not.toContain('skickad till nätägaren')
  const [sent] = build([request('submitted')])
  expect(sent).toMatchObject({ state: 'waiting_grid_owner', responsible: 'grid_owner' })
})

it('E22: a confirmed future start is not active until the matching period has started', () => {
  const [future] = build([request('accepted', { confirmed_start_date: '2026-12-10' })], [period({})])
  expect(future).toMatchObject({ state: 'confirmed', confirmed_start_date: '2026-12-10', actual_start_date: null })
  const [dueNotActivated] = build([request('accepted')], [period({ start_date: '2026-11-30' })])
  expect(dueNotActivated).toMatchObject({ state: 'confirmed', actual_start_date: null })
  const [notYet] = build([request('accepted')], [period({ status: 'active', start_date: '2026-12-10' })])
  expect(notYet.state).toBe('confirmed')
  const [started] = build([request('accepted')], [period({ status: 'active', start_date: '2026-12-10', actual_start_date: '2026-12-10' })], '2026-12-11')
  expect(started).toMatchObject({ state: 'started', actual_start_date: '2026-12-10', label: 'Din elhandel har startat' })
})
