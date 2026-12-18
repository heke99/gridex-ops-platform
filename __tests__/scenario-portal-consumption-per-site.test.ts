// scenario: K09
// The consumption page names each site with its own complete-month totals from
// gridex_portal_consumption_page_v1.site_months (migration 20261202100001, proven
// natively). A site that is not the customer's own is never shown.
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const id = (n: number) => `5c3e0009-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), siteA = id(10), siteB = id(11), foreign = id(12)
const io = vi.hoisted(() => ({ page: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => ({ companyId, customerIds: [customerId], branding: { brandName: 'Elbolaget' } }),
  listPortalSites: async () => [
    { id: siteA, customer_id: customerId, street: 'Gamla vägen 1', postal_code: '22100', city: 'Lund' },
    { id: siteB, customer_id: customerId, street: 'Nya gatan 2', postal_code: '21100', city: 'Malmö' },
  ],
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: io.page, error: null }) } }))

import PortalConsumptionPage from '@/app/portal/forbrukning/page'

const month = (key: string, kwh: number, complete: boolean) => ({ month_key: key, total_kwh: kwh, value_count: 3, is_complete: complete, reason_codes: complete ? [] : ['coverage_gap'] })

it('shows complete-month totals per own site with its address', async () => {
  io.page = {
    values: [], months: [month('2026-11', 8, false)],
    site_months: [{ site_id: siteA, ...month('2026-11', 3, false) }, { site_id: siteB, ...month('2026-11', 5, true) },
      { site_id: foreign, ...month('2026-11', 99, true) }],
  }
  const html = renderToStaticMarkup(await PortalConsumptionPage())
  const section = html.slice(html.indexOf('Förbrukning per anläggning'))
  expect(section).toMatch(/Gamla vägen 1, 22100 Lund[\s\S]*2026-11[\s\S]*3 kWh[\s\S]*månaden är inte komplett ännu/)
  expect(section).toMatch(/Nya gatan 2, 21100 Malmö[\s\S]*2026-11[\s\S]*5 kWh/)
  expect(html).not.toContain('99 kWh')
})

it('keeps the page when an older database returns no site_months', async () => {
  io.page = { values: [], months: [month('2026-11', 8, false)] }
  const html = renderToStaticMarkup(await PortalConsumptionPage())
  expect(html).toContain('8 kWh')
  expect(html).not.toContain('Förbrukning per anläggning')
})
