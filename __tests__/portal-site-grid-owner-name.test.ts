// scenario: SITE01.04, P09
import React, { type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const company = '00000000-0000-4000-8000-000000000001'
const customer = '00000000-0000-4000-8000-000000000002'
const ownerA = '00000000-0000-4000-8000-0000000000a1'
const shared = '00000000-0000-4000-8000-0000000000a3'
const ownerForeign = '00000000-0000-4000-8000-0000000000a2'
const calls = vi.hoisted(() => ({ filters: [] as Array<[string, string, unknown]>, rows: [] as Record<string, unknown>[], sites: [] as Record<string, unknown>[] }))

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'> & { prefetch?: boolean }) => {
  const anchor = { ...props }
  delete anchor.prefetch
  return React.createElement('a', anchor)
} }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const builder: Record<string, unknown> = {}
      builder.select = () => builder
      builder.eq = (column: string, value: unknown) => { calls.filters.push([table, `eq:${column}`, value]); return builder }
      builder.or = (value: string) => { calls.filters.push([table, 'or', value]); return builder }
      builder.in = (column: string, value: unknown) => { calls.filters.push([table, `in:${column}`, value]); return builder }
      builder.limit = () => builder
      builder.then = (resolve: (value: unknown) => void) => resolve({ data: calls.rows, error: null })
      return builder
    },
  },
}))
vi.mock('@/app/portal/komplettera/actions', () => ({ submitPortalCompletionAction: vi.fn() }))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: company, customerIds: [customer], customers: [{ id: customer }] }),
  listPortalInfoRequests: async () => ({ requests: [] }),
  listPortalCompletions: async () => ({ completions: [] }),
  listPortalSites: async () => calls.sites.slice(0, 100),
  getPortalSelectedSite: async (_context: unknown, id?: string) => calls.sites.find(site => site.id === id) ?? null,
}))
vi.mock('@/lib/customer-portal/siteOverview', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/siteOverview')>(),
  listPortalSiteOverviewPage: async () => ({ sites: calls.sites, nextCursor: null }),
  listPortalSiteOverviewMeteringPoints: async () => [],
}))

beforeEach(() => { calls.filters.length = 0; calls.rows = []; calls.sites = [] })

it('scopes the grid owner lookup to the tenant and ignores foreign rows', async () => {
  const { listPortalGridOwnerNames } = await import('@/lib/customer-portal/siteOverview')
  calls.rows = [
    { id: ownerA, company_id: company, name: 'Nät AB' },
    { id: shared, company_id: null, name: 'Delat nät' },
    { id: ownerForeign, company_id: '00000000-0000-4000-8000-0000000000ff', name: 'Främmande Nät' },
  ]
  const names = await listPortalGridOwnerNames({ companyId: company, customerIds: [customer] } as never,
    [{ grid_owner_id: ownerA }, { grid_owner_id: ownerForeign }, { grid_owner_id: shared }, { grid_owner_id: null }] as never)
  expect(names.get(ownerA)).toBe('Nät AB')
  expect(names.get(shared)).toBe('Delat nät')
  expect(names.has(ownerForeign)).toBe(false)
  expect(calls.filters).toContainEqual(['grid_owners', 'or', `company_id.is.null,company_id.eq."${company}"`])
})

it('shows the grid owner name and a direct link to Komplettera', async () => {
  const { default: Page } = await import('@/app/portal/anlaggningar/page')
  calls.sites = [{ id: '00000000-0000-4000-8000-0000000000b1', customer_id: customer, site_name: 'Hus', grid_owner_id: ownerA, status: 'active' }]
  calls.rows = [{ id: ownerA, company_id: company, name: 'Nät AB' }]
  expect(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))).toContain('Nät AB')
  calls.sites = []
  const empty = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  expect(empty).toMatch(/<a[^>]*href="\/portal\/komplettera"[^>]*>[^<]*Komplettera/)
})

const siteRow = (n: number) => ({
  id: '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  customer_id: customer, site_name: 'Hus ' + n, status: 'active',
})

it('PROD-217: varje anläggning länkar till rätt val i Komplettera', async () => {
  const { default: Page } = await import('@/app/portal/anlaggningar/page')
  const { default: Complete } = await import('@/app/portal/komplettera/page')
  calls.sites = [siteRow(1), siteRow(2)]
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  const ids = [...html.matchAll(/href="\/portal\/komplettera\?site_id=([^"]+)"[^>]*>Komplettera uppgifter<\/a>/g)].map(m => m[1])
  expect(ids).toEqual(calls.sites.map(site => site.id))
  const form = renderToStaticMarkup(await Complete({ searchParams: Promise.resolve({ site_id: ids[1] }) }))
  expect(form).toContain(`<option value="${ids[1]}" selected="">Hus 2</option>`)
  expect(form).not.toContain('Listan visar 100 anläggningar')
})

it.each([99, 100, 101])('PROD-217: vid %i anläggningar syns rätt besked och även en länkad rad utanför listan', async count => {
  const { default: Complete } = await import('@/app/portal/komplettera/page')
  calls.sites = Array.from({ length: count }, (_, i) => siteRow(i + 1))
  const site = siteRow(count)
  const html = renderToStaticMarkup(await Complete({ searchParams: Promise.resolve({ site_id: site.id }) }))
  expect(html.includes('Listan visar 100 anläggningar')).toBe(count >= 100)
  if (count >= 100) expect(html).toMatch(/href="\/portal\/anlaggningar"[^>]*>Anläggningar<\/a>/)
  expect(html.split(`value="${site.id}"`)).toHaveLength(2)
  expect(html).toContain(`<option value="${site.id}" selected="">${site.site_name}</option>`)
})
