// finding: K23
// Mina anläggningar erbjuder kunden att själv anmäla utflytt för sin egen
// anläggning. Formulärets tenant och kund kommer från sessionens kontext.
import React, { type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const company = '00000000-0000-4000-8000-000000000001'
const customer = '00000000-0000-4000-8000-000000000002'
const site = '00000000-0000-4000-8000-000000000003'
const io = vi.hoisted(() => ({ sites: [] as Record<string, unknown>[] }))

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'> & { prefetch?: boolean }) => {
  const anchor = { ...props }
  delete anchor.prefetch
  return React.createElement('a', anchor)
} }))
vi.mock('@/app/portal/anlaggningar/actions', () => ({ submitPortalMoveOutAction: vi.fn() }))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: company, customerIds: [customer] }),
  getPortalSelectedSite: async () => null,
}))
vi.mock('@/lib/customer-portal/siteOverview', () => ({
  listPortalSiteOverviewPage: async () => ({ sites: io.sites, nextCursor: null }),
  listPortalSiteOverviewMeteringPoints: async () => [],
  listPortalGridOwnerNames: async () => new Map(),
}))

import PortalSitesPage from '@/app/portal/anlaggningar/page'

beforeEach(() => {
  vi.stubGlobal('React', React)
  io.sites = [{ id: site, company_id: company, customer_id: customer, site_name: 'Hemma', status: 'active' }]
})

async function render(params: Record<string, string> = {}) {
  return renderToStaticMarkup(await PortalSitesPage({ searchParams: Promise.resolve(params) }))
}

it('K23: anläggningskortet har en utflyttsanmälan bunden till kundens egen tenant, kund och anläggning', async () => {
  const html = await render()
  expect(html).toContain('Anmäl utflytt')
  expect(html).toContain(`name="expected_company_id" value="${company}"`)
  expect(html).toContain(`name="customer_id" value="${customer}"`)
  expect(html).toContain(`name="site_id" value="${site}"`)
  expect(html).toMatch(/name="intent_id" value="[0-9a-f-]{36}"/)
  expect(html).toMatch(/type="date" required="" min="\d{4}-\d{2}-\d{2}"[^>]*name="requested_move_out_date"/)
})

it('K23: en redan utflyttad anläggning erbjuder ingen ny anmälan', async () => {
  io.sites = [{ ...io.sites[0], status: 'moved_out' }]
  expect(await render()).not.toContain('Anmäl utflytt')
})

it('K23: ett avslag förklaras utan att något skickats', async () => {
  const html = await render({ move_out: 'blocked', reason: 'conflict' })
  expect(html).toContain('Det finns redan en aktiv utflyttsanmälan för anläggningen')
  const unknown = await render({ move_out: 'blocked', reason: 'toString' })
  expect(unknown).toContain('kunde inte skickas just nu')
})
