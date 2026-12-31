// scenario: P08
// Billing rule in code (segmentBounds): the first underlay covers the supply start
// to the end of that month. The empty invoice list states exactly that period for a
// mid-month start, read from the tenant's own supply periods.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ periods: [] as Record<string, unknown>[], reads: [] as URL[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: 'co-1', customerIds: ['cust-1'], branding: { brandName: 'Elbolaget' } }),
}))
vi.mock('@/lib/customer-portal/invoiceHistory', () => ({ listPortalInvoiceHistory: async () => ({ invoices: [], nextCursor: null, continued: false }) }))
vi.mock('@/lib/billing/readInvoiceEdielReview', () => ({ readPortalInvoiceReviewMonths: async () => [] }))
vi.mock('@/lib/supabase/service', () => {
  const chain = (url: URL): Record<string, unknown> => {
    const self: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'in', 'order', 'limit']) self[m] = (...args: unknown[]) => { url.searchParams.append(m, args.map(String).join(':')); return self }
    self.then = (resolve: (v: unknown) => unknown) => { io.reads.push(url); return resolve({ data: io.periods, error: null }) }
    return self
  }
  return { supabaseService: { from: (table: string) => chain(new URL(`https://db.invalid/${table}`)) } }
})

import PortalInvoicesPage from '@/app/portal/fakturor/page'

beforeEach(() => { io.reads.length = 0 })
const render = async () => renderToStaticMarkup(await PortalInvoicesPage())

it('names the first invoice period from a mid-month supply start to month end', async () => {
  io.periods = [{ start_date: '2026-11-15', status: 'active', company_id: 'co-1', customer_id: 'cust-1' }]
  const html = await render()
  expect(html).toContain('Din första faktura avser 15 november 2026 – 30 november 2026')
  expect(html).not.toContain('första hela förbrukningsmånad')
  expect(io.reads[0].pathname).toBe('/customer_supply_periods')
  expect(io.reads[0].searchParams.getAll('eq')).toContain('company_id:co-1')
})

it('handles a February start and keeps a neutral text without a known start', async () => {
  io.periods = [{ start_date: '2028-02-10', status: 'confirmed_by_grid_owner', company_id: 'co-1', customer_id: 'cust-1' }]
  expect(await render()).toContain('10 februari 2028 – 29 februari 2028')
  io.periods = []
  const html = await render()
  expect(html).toContain('Den första fakturan avser tiden från leveransstart till slutet av samma månad')
  expect(html).not.toContain('första hela förbrukningsmånad')
})

it.each([
  ['2027-07-10T00:00:00+01:00', '9 juli'],
  ['2027-07-10T00:00:00+02:00', '9 juli'],
  ['2027-07-10T00:00:00.000001+01:00', '10 juli'],
  ['2027-07-10T12:00:00+02:00', '10 juli'],
])('visar sista leveransdagen vid exklusivt slut %s', async (market_end_at, day) => {
  io.periods = [{ start_date: '2027-07-01', market_end_at, status: 'ending', company_id: 'co-1', customer_id: 'cust-1' }]
  expect(await render()).toContain('1 juli 2027 – ' + day + ' 2027')
  expect(io.reads[0].searchParams.getAll('in')).toContain('status:active,confirmed_by_grid_owner,ending')
})
