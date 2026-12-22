// A customer whose facility a later customer has taken over keeps the facility
// ID and the metering point in the portal and the customer API until the own
// supply has ended, and never sees anything of the later customer.
import { beforeEach, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeDb> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  type Query = Record<string, (...args: unknown[]) => unknown> & PromiseLike<{ data: unknown[] | null; error: unknown }>
  const query = io.db.client.from(table) as Query
  const then = query.then.bind(query) as Query['then']
  query.then = ((done: (value: unknown) => unknown, failed: (error: unknown) => unknown) => then((result) => done({ ...result, count: Array.isArray(result.data) ? result.data.length : null }), failed)) as Query['then']
  const or = query.or.bind(query)
  // The store has no nested filters; the site part is applied as written.
  query.or = (expression) => { const sites = /^customer_site_id\.in\.\(([^)]*)\)/.exec(String(expression)); return sites ? query.in('customer_site_id', sites[1].split(',')) : or(expression) }
  return query
}, rpc: vi.fn(async () => ({ data: null, error: null })) } }))

import { listPortalSiteOverviewMeteringPoints, listPortalSiteOverviewPage } from '@/lib/customer-portal/siteOverview'
import { listPortalMeteringPointsForSites, listPortalSitesPage, portalContextFromResolved } from '@/lib/customer-portal/apiData'
import { publicPortalSiteRows } from '@/lib/customer-portal/publicDto'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OLD = id(2), NEW = id(3), OLD_SITE = id(4), NEW_SITE = id(5), POINT = id(6), FACILITY = '735999100000000010'
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
const created_at = '2026-11-10T10:00:00.000001Z'
const portal = (customer: string) => ({ companyId: COMPANY, customerIds: [customer] }) as unknown as CustomerPortalContext
const api = (customer: string) => ({ companyId: COMPANY, customerId: customer }) as unknown as ReturnType<typeof portalContextFromResolved>
const overview = async (customer: string) => {
  const { sites } = await listPortalSiteOverviewPage(portal(customer))
  return { sites, points: await listPortalSiteOverviewMeteringPoints(portal(customer), sites) }
}
const publicRows = async (customer: string) => {
  const sites = await listPortalSitesPage(api(customer), { limit: 25, cursor: null } as never)
  const points = await listPortalMeteringPointsForSites(api(customer), sites.items)
  return publicPortalSiteRows(COMPANY, sites.items, points)
}

beforeEach(() => {
  io.db = createFakeDb({
    customer_sites: [
      { id: OLD_SITE, company_id: COMPANY, customer_id: OLD, created_at, site_name: 'Gamla', facility_id: null, former_facility_id: FACILITY, status: 'active' },
      { id: NEW_SITE, company_id: COMPANY, customer_id: NEW, created_at, site_name: 'Nya', facility_id: FACILITY, former_facility_id: null, status: 'active' }],
    metering_points: [{ id: POINT, company_id: COMPANY, customer_id: NEW, site_id: NEW_SITE, customer_site_id: NEW_SITE, created_at, meter_point_id: FACILITY, status: 'draft', start_date: null, end_date: null, onboarding_status: 'new_customer_only' }],
    metering_point_handovers: [{ id: id(7), company_id: COMPANY, metering_point_id: POINT, previous_customer_id: OLD, previous_site_id: OLD_SITE, previous_status: 'active',
      previous_details: { start_date: '2026-01-01' }, new_customer_id: NEW, new_site_id: NEW_SITE, effective_date: day(10), created_at }],
  })
})

it('portal: the former customer sees the own ID and point during the remaining supply', async () => {
  const { sites, points } = await overview(OLD)
  expect(sites).toMatchObject([{ id: OLD_SITE, facility_id: FACILITY }])
  expect(points).toMatchObject([{ id: POINT, customer_id: OLD, site_id: OLD_SITE, meter_point_id: FACILITY, status: 'active' }])
})
it('API: the former customer gets the ID and the point with the own period', async () => {
  const { sites, meteringPoints } = await publicRows(OLD)
  expect(sites).toMatchObject([{ facility_id: FACILITY }])
  expect(meteringPoints).toMatchObject([{ metering_point_id: FACILITY, facility_reference: sites[0].facility_reference, status: 'active', start_date: '2026-01-01', end_date: day(9) }])
})
it('nothing of the new customer is shown to the former one', async () => {
  const shown = JSON.stringify([await overview(OLD), await publicRows(OLD)])
  for (const foreign of [NEW, NEW_SITE, 'Nya', 'new_customer_only', '"draft"']) expect(shown).not.toContain(foreign)
})
it('the new customer sees the point once, as the own', async () => {
  expect((await overview(NEW)).points).toMatchObject([{ id: POINT, site_id: NEW_SITE, status: 'draft' }])
  expect((await publicRows(NEW)).meteringPoints).toHaveLength(1)
})
it('the point is no longer shown when the supply has ended, but the ID is', async () => {
  io.db.tables.metering_point_handovers[0].effective_date = day(0)
  const { sites, points } = await overview(OLD)
  expect(sites[0].facility_id).toBe(FACILITY); expect(points).toEqual([])
})
it('a handover in another company shows nothing', async () => {
  io.db.tables.metering_point_handovers[0].company_id = id(99)
  expect((await overview(OLD)).points).toEqual([])
})
