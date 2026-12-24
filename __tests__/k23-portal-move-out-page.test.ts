// finding: K23
// Mina anläggningar erbjuder kunden att själv anmäla utflytt för sin egen
// anläggning. Formulärets tenant och kund kommer från sessionens kontext.
import React, { type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const company = '00000000-0000-4000-8000-000000000001'
const customer = '00000000-0000-4000-8000-000000000002'
const site = '00000000-0000-4000-8000-000000000003'
const user = '00000000-0000-4000-8000-000000000004'
const otherCompany = '00000000-0000-4000-8000-000000000005'
const otherCustomer = '00000000-0000-4000-8000-000000000006'
const otherSite = '00000000-0000-4000-8000-000000000007'
type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ sites: [] as Row[], tables: {} as Record<string, Row[]> }))

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'> & { prefetch?: boolean }) => {
  const anchor = { ...props }
  delete anchor.prefetch
  return React.createElement('a', anchor)
} }))
vi.mock('@/app/portal/anlaggningar/actions', () => ({ submitPortalMoveOutAction: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: user } }, error: null }) } }),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-portal-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      const resource = url.pathname.split('/').at(-1)!
      if (url.pathname === '/rest/v1/rpc/gridex_merged_read_ids_v1') {
        expect(init?.method).toBe('POST')
        const args = JSON.parse(String(init?.body))
        const roots = io.tables.customers.filter(row => row.company_id === company).map(row => row.id)
        expect(args.p_company_id).toBe(company)
        expect([roots, [customer]]).toContainEqual(args.p_root_ids)
        return Response.json(args.p_root_ids)
      }
      if (!Object.hasOwn(io.tables, resource)) throw new Error(`Unexpected read ${resource}`)
      let rows = io.tables[resource]
      for (const [field, filter] of url.searchParams) {
        if (filter.startsWith('eq.')) rows = rows.filter(row => String(row[field]) === filter.slice(3))
        if (filter.startsWith('in.(')) rows = rows.filter(row => filter.slice(4, -1).split(',').includes(String(row[field])))
      }
      return Response.json(rows, { headers: { 'Content-Range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } })
    } },
  }) }
})
vi.mock('@/lib/customer-portal/caseProjection', () => ({ customerMayReadPortalRecords: async () => true }))
vi.mock('@/lib/customer-portal/siteOverview', () => ({
  listPortalSiteOverviewPage: async () => ({ sites: io.sites, nextCursor: null }),
  listPortalSiteOverviewMeteringPoints: async () => [],
  listPortalGridOwnerNames: async () => new Map(),
}))

import PortalSitesPage from '@/app/portal/anlaggningar/page'

beforeEach(() => {
  vi.stubGlobal('React', React)
  io.sites = [{ id: site, company_id: company, customer_id: customer, site_name: 'Hemma', status: 'active' }]
  io.tables = {
    customer_portal_accounts: [{ user_id: user, customer_id: customer, company_id: company, status: 'active', is_active: true, role: 'owner' }],
    customers: [{ id: customer, company_id: company }],
    companies: [{ id: company, name: 'Syntetisk elhandlare', support_email: 'support@example.invalid' }],
    customer_sites: io.sites,
    customer_portal_completions: [], customer_cases: [],
  }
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

it.each([
  { role: 'viewer', status: 'active' },
  { role: 'billing', status: 'active' },
  { role: 'owner', status: 'revoked' },
])('PROD-218: $role ($status) kan läsa och kontakta elhandlaren utan att få ett skrivformulär', async ({ role, status }) => {
  Object.assign(io.tables.customer_portal_accounts[0], { role, status })
  const html = await render()
  expect(html).toContain('Hemma')
  expect(html).toContain('Visa anläggningens avtal')
  expect(html).toContain('mailto:support@example.invalid')
  expect(html).toContain('Kontakta din elhandlare')
  expect(html).not.toContain('Skicka utflyttsanmälan')
  expect(html).not.toContain('name="intent_id"')
})

it('PROD-218: ägaren får formulär enbart för sin kund inom det valda bolaget', async () => {
  io.tables.customer_portal_accounts[0].company_id = null // the canonical legacy account-company fallback
  io.tables.customer_portal_accounts.push({ user_id: user, customer_id: otherCustomer, company_id: company, role: 'viewer', status: 'active', is_active: true })
  io.tables.customers.push({ id: otherCustomer, company_id: company })
  io.sites.push({ id: otherSite, company_id: company, customer_id: otherCustomer, site_name: 'Andra anläggningen', status: 'active' })
  const html = await render()
  expect(html).toContain(`name="site_id" value="${site}"`)
  expect(html).toContain('Andra anläggningen')
  expect(html).not.toContain(`name="site_id" value="${otherSite}"`)
  expect(await render({ site_id: otherSite })).not.toContain('Skicka utflyttsanmälan')
})

it('PROD-218: ett ägarkonto i annat bolag ger ingen formulärbehörighet, och kontaktuppgiften håller bolagsgränsen', async () => {
  io.tables.customer_portal_accounts[0].role = 'viewer'
  io.tables.customer_portal_accounts.push({ user_id: user, customer_id: otherCustomer, company_id: otherCompany, role: 'owner', status: 'active', is_active: true })
  io.tables.customers.push({ id: otherCustomer, company_id: otherCompany })
  io.tables.companies = [{ id: otherCompany, support_email: 'foreign@example.invalid' }]
  const html = await render()
  expect(html).toContain('Kontakta din elhandlare')
  expect(html).not.toContain('foreign@example.invalid')
  expect(html).not.toContain('Skicka utflyttsanmälan')
})

it.each(['submitted', 'in_review', 'accepted'])('PROD-229: reload after lost response opens the saved %s case without another attempt', async status => {
  const caseId = '00000000-0000-4000-8000-000000000008'
  const completionId = '00000000-0000-4000-8000-000000000009'
  const scope = { company_id: company, customer_id: customer, site_id: site }
  io.tables.customer_portal_completions.push({ ...scope, id: completionId, created_by_user_id: user,
    status, completion_type: 'move_out', linked_case_id: caseId })
  io.tables.customer_cases.push({ ...scope, id: caseId, source: 'customer_portal',
    reason_category: 'portal_move_out', completion_id: completionId })
  const views: Record<string, string>[] = [{}, { site_id: site, move_out: 'blocked', reason: 'failed' }]
  for (const params of views) {
    const html = await render(params)
    expect(html).toContain(`href="/portal/arenden/${caseId}"`)
    expect(html).not.toContain('name="intent_id"')
    expect(html).not.toContain('kunde inte skickas')
  }
})

it('hides a duplicate submission after an active conflict without linking another owner’s case', async () => {
  const html = await render({ site_id: site, move_out: 'blocked', reason: 'conflict' })
  expect(html).toContain('redan en aktiv utflyttsanmälan')
  expect(html).not.toContain('Skicka utflyttsanmälan')
  expect(html).not.toContain('/portal/arenden/')
  const retry = await render({ site_id: site, move_out: 'blocked', reason: 'attempt' })
  expect(retry).toContain('Skicka utflyttsanmälan')
  expect(retry).not.toContain('redan en aktiv utflyttsanmälan')
})
