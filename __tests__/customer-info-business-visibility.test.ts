import fs from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { CUSTOMER_DETAIL_LAYOUT_READ, CUSTOMER_DETAIL_PAGE_READ } from '@/lib/admin/accessModel'
import { requireAdminPageAccess } from '@/lib/admin/guards'

const defaultPermissions = ['customers.read', 'customers.write', 'communication.send', 'communication.read', 'metering.write']
const io = vi.hoisted(() => ({ platform: false, longLists: false, permissions: [] as string[], operationalCompany: 'company', requestStatus: 'waiting_for_z02', requestRows: null as Record<string, unknown>[] | null, replies: [] as Record<string, unknown>[], replyCap: Infinity, missingTailCount: false, fetch: vi.fn<typeof fetch>() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`REDIRECT ${path}`) } }))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [{ companyId: 'company', status: 'active', companyStatus: 'active' }],
  getOperationalCompanyScope: async () => ({ companyId: io.operationalCompany, memberships: [{ companyId: 'company', status: 'active', companyStatus: 'active' }] }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
    rpc: async () => ({
      data: {
        authorized: true, user_id: 'operator', selected_company_id: 'company', roles: [],
        permissions: io.permissions, is_platform_admin: io.platform,
      },
      error: null,
    }),
  }),
}))
vi.mock('@/lib/ediel/services/manualPermissionOptions', () => ({ readManualServicePermissionOptions: async () => [] }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: io.fetch },
    }),
  }
})
vi.mock('@/lib/ediel/operations/processNextAction', () => ({ readEdielProcessNextActions: async () => new Map() }))
vi.mock('@/lib/onboarding/infoRequests', () => ({
  listCustomersForInfoRequestSelector: async () => [{ id: 'customer', label: 'Testkund', sublabel: null }],
  listCustomerInfoRequests: async () => io.requestRows ?? Array.from({ length: io.longLists ? 12 : 1 }, (_, index) => ({ id: `request-${index}`, customer_id: 'customer', request_type: 'z01_customer_masterdata', status: io.requestStatus, target_party_type: 'grid_owner' })),
  listAuthorizationScopes: async () => io.longLists ? Array.from({ length: 12 }, (_, index) => ({ id: `scope-${index}`, status: 'active', scope_type: 'customer_onboarding', covers_grid_owner_data: true, covers_current_supplier_contract: true, covers_metering_data: true })) : [],
  listMeteringPermissions: async () => Array.from({ length: io.longLists ? 12 : 1 }, (_, index) => ({ id: `permission-${index}`, customer_id: 'customer', status: 'draft' })),
  listCustomerInfoRequestResourceOptions: async () => ({ sites: [], meteringPoints: [], gridOwners: [] }),
}))
vi.mock('@/app/admin/customer-info-requests/actions', () => ({ applyZ14SnapshotAction: vi.fn(), closeCustomerInfoRequestAction: vi.fn(), createAuthorizationScopeAction: vi.fn(), createCustomerInfoRequestAction: vi.fn(), createMeteringPermissionDraftAction: vi.fn(), queueCustomerInfoRequestAction: vi.fn(), queueMeteringPermissionZ13Action: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('header', null, React.createElement('h1', null, title)) }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
import Page from '@/app/admin/customer-info-requests/page'
beforeEach(() => {
  io.platform = false
  io.longLists = false
  io.permissions = defaultPermissions
  io.operationalCompany = 'company'
  io.requestStatus = 'waiting_for_z02'
  io.requestRows = null
  io.replies = []
  io.replyCap = Infinity
  io.missingTailCount = false
  io.fetch.mockReset().mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    expect(url.origin).toBe('http://127.0.0.1:1')
    expect(url.pathname).toBe('/rest/v1/customer_portal_completions')
    expect(url.searchParams.get('company_id')).toBe('eq.company')
    expect(url.searchParams.get('customer_id')).toBe('in.(customer)')
    expect(init?.method).toBe('GET')
    const linkFilter = url.searchParams.get('linked_info_request_id')
    let replies = linkFilter === 'is.null'
      ? io.replies.filter(reply => reply.linked_info_request_id === null)
      : io.replies.filter(reply => linkFilter?.slice(4, -1).split(',').includes(String(reply.linked_info_request_id)))
    const after = url.searchParams.get('id')
    if (after) {
      expect(after.startsWith('gt.')).toBe(true)
      replies = replies.filter(reply => String(reply.id) > after.slice(3))
    }
    if (url.searchParams.get('order') === 'id.asc') {
      replies.sort((a, b) => String(a.id).localeCompare(String(b.id)))
    } else {
      expect(url.searchParams.get('order')).toBe('created_at.desc')
      replies.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    }
    const count = replies.length
    const limit = Number(url.searchParams.get('limit'))
    const data = replies.slice(0, Math.min(limit, io.replyCap))
    const headers = after && io.missingTailCount ? undefined
      : { 'content-range': data.length ? `0-${data.length - 1}/${count}` : `*/${count}` }
    return Response.json(data, { headers })
  })
  vi.stubGlobal('React', React)
})
it('renders business labels and preserves original submission values without manual technical controls', async () => {
  const html = renderToStaticMarkup(await Page())
  const visible = html.replace(/<[^>]*>/g, ' ')
  expect(visible).toContain('Väntar på nätägarens svar')
  for (const text of ['Z01','Z02','Z13','Z14','Fullmaktsmotor']) expect(visible).not.toContain(text)
  expect(html).toContain('value="z01_customer_masterdata"')
  expect(html).toContain('value="customer_onboarding"')
  expect(html).not.toContain('name="source_message_id"')
  expect(html).toContain('create-info-request')
  if (process.env.GRIDEX_UI_FIXTURE_DIR) fs.writeFileSync(`${process.env.GRIDEX_UI_FIXTURE_DIR}/info-requests-company.html`,html)
})
it('retains manual message matching for the platform operator', async () => {
  io.platform = true
  const html = renderToStaticMarkup(await Page())
  expect(html).toContain('name="source_message_id"')
  expect(html).toContain('Koppla mottaget Z14-svar')
})

it('keeps long lists bounded and keyboard-accessible', async () => {
  io.longLists = true
  const html = renderToStaticMarkup(await Page())
  expect(html.match(/tabindex="0" role="region"/g)).toHaveLength(3)
  expect(html).toContain('/admin/customers/customer')
  if (process.env.GRIDEX_UI_FIXTURE_DIR) fs.writeFileSync(`${process.env.GRIDEX_UI_FIXTURE_DIR}/info-requests-long-company.html`,html)
})

it.each([
  { role: 'customer writer', permissions: ['customers.read', 'customers.write'], platform: false, company: 'company', canPrepare: true },
  { role: 'communication sender', permissions: ['customers.read', 'communication.send'], platform: false, company: 'company', canPrepare: true },
  { role: 'platform operator in selected company', permissions: [], platform: true, company: 'company', canPrepare: true },
  { role: 'reader', permissions: ['customers.read'], platform: false, company: 'company', canPrepare: false },
  { role: 'writer with different operational company', permissions: defaultPermissions, platform: false, company: 'other-company', canPrepare: false },
])('aligns preparation with the server action for a $role', async ({ permissions, platform, company, canPrepare }) => {
  io.permissions = permissions
  io.platform = platform
  io.operationalCompany = company
  io.requestStatus = 'draft'
  const html = renderToStaticMarkup(await Page())
  expect(html).toContain('/admin/customers/customer')
  expect(html.includes('Kontrollera fullmakt och förbered begäran')).toBe(canPrepare)
})


it.each([
  { permissions: ['poa.read'], layout: false, page: false },
  { permissions: ['metering.read', 'contracts.read'], layout: true, page: false },
  { permissions: ['poa.read', 'masterdata.read'], layout: false, page: true },
  { permissions: ['metering.read', 'contracts.read', 'masterdata.read'], layout: true, page: true },
])('offers the customer target only when both real destination guards admit $permissions', async ({ permissions, layout, page }) => {
  io.permissions = permissions
  const html = renderToStaticMarkup(await Page())
  expect(html).toContain('id="info-request-request-0"')
  expect(html).toContain('Väntar på nätägarens svar')
  for (const [requirement, allowed] of [[CUSTOMER_DETAIL_LAYOUT_READ, layout], [CUSTOMER_DETAIL_PAGE_READ, page]] as const) {
    const guard = requireAdminPageAccess(requirement)
    if (allowed) await expect(guard).resolves.toMatchObject({ companyId: 'company' })
    else await expect(guard).rejects.toThrow('REDIRECT /no-access')
  }
  expect(html.includes('href="/admin/customers/customer"')).toBe(layout && page)
})

// r4456: F02. En avvisad begäran visar orsaken och vägen till en ny, men kan inte förberedas igen.
it.each([
  { status: 'negative_aperak', permissions: ['customers.read', 'customers.write'], link: true },
  { status: 'negative_aperak', permissions: ['customers.read', 'communication.send'], link: false },
  { status: 'waiting_for_z02', permissions: ['customers.read', 'customers.write'], link: false },
])('shows the refusal and the way to a new request: $status $permissions', async ({ status, permissions, link }) => {
  io.permissions = permissions
  io.requestRows = [{ id: 'request-0', customer_id: 'customer', site_id: 'site', metering_point_id: 'point', request_type: 'z01_customer_masterdata', target_party_type: 'grid_owner', status,
    blocker_reason: status === 'negative_aperak' ? 'Nätföretaget avvisade begäran (felkod 40, fält 209).' : null,
    next_required_action: status === 'negative_aperak' ? 'Kontakta kunden och rätta uppgifterna.' : null }]
  const html = renderToStaticMarkup(await Page())
  const refused = status === 'negative_aperak'
  expect(html.includes('felkod 40, fält 209')).toBe(refused)
  expect(html.includes('Nästa steg: Kontakta kunden och rätta uppgifterna.')).toBe(refused)
  expect(html.includes('href="/admin/customer-info-requests?customer_id=customer&amp;site_id=site&amp;metering_point_id=point#create-info-request"')).toBe(link)
  expect(html).not.toContain('Kontrollera fullmakt och förbered begäran')
})

it('associates legacy replies with the same installation while preserving exact links and site-less fallback', async () => {
  const request = (id: string, siteId: string, day: string) => ({
    id, site_id: siteId, customer_id: 'customer', created_at: `2026-10-${day}T00:00:00Z`,
    request_type: 'z01_customer_masterdata', status: 'draft', target_party_type: 'grid_owner',
  })
  const reply = (id: string, siteId: string | null, link: string | null, text: string) => ({
    id, site_id: siteId, customer_id: 'customer', created_at: '2026-10-10T00:00:00Z',
    completion_type: link ? 'info_request_reply' : 'missing_information', status: 'submitted',
    linked_info_request_id: link, submitted_payload: { message: text },
  })
  io.requestRows = [
    request('newest-b', 'site-b', '08'),
    request('latest-a', 'site-a', '06'),
    request('oldest-a', 'site-a', '04'),
  ]
  io.replies = [
    reply('legacy-a', 'site-a', null, 'Syntetiskt svar för anläggning A'),
    reply('legacy-missing', 'site-c', null, 'Syntetiskt svar utan motsvarande anläggning'),
    reply('legacy-site-less', null, null, 'Syntetiskt äldre svar utan anläggningskoppling'),
    reply('linked-a', 'site-a', 'oldest-a', 'Syntetiskt uttryckligen länkat svar'),
    reply('conflicting-a', 'site-a', 'newest-b', 'Syntetiskt svar med motstridig anläggningskoppling'),
  ]
  const markup = renderToStaticMarkup(await Page())
  const newerB = markup.split('id="info-request-newest-b"')[1].split('id="info-request-latest-a"')[0]
  const newerA = markup.split('id="info-request-latest-a"')[1].split('id="info-request-oldest-a"')[0]
  const olderA = markup.split('id="info-request-oldest-a"')[1]
  expect(newerA).toContain('Syntetiskt svar för anläggning A')
  expect(newerB).not.toContain('Syntetiskt svar för anläggning A')
  expect(newerB).toContain('Syntetiskt äldre svar utan anläggningskoppling')
  expect(olderA).toContain('Syntetiskt uttryckligen länkat svar')
  expect(markup).not.toContain('Syntetiskt svar utan motsvarande anläggning')
  expect(markup).not.toContain('Syntetiskt svar med motstridig anläggningskoppling')
  expect(io.fetch).toHaveBeenCalledTimes(2)
})

it('shows each promised field from ordinary general and targeted portal replies', async () => {
  io.requestRows = [{
    id: 'field-request', site_id: 'site-a', customer_id: 'customer', created_at: '2026-10-07T00:00:00Z',
    request_type: 'website_customer_onboarding', status: 'draft', target_party_type: 'customer',
  }]
  const row = {
    site_id: 'site-a', customer_id: 'customer', created_at: '2026-10-10T00:00:00Z', status: 'submitted',
  }
  io.replies = [
    // General completion writes camel-case keys and carries no explicit request link.
    { ...row, id: 'general', completion_type: 'missing_information', linked_info_request_id: null,
      submitted_payload: { message: '', facilityId: '735999000000000001', meterPointId: '735999000000000002', portal_submission_kind: 'general' } },
    // Targeted completion writes exact request-linked field names.
    { ...row, id: 'targeted', completion_type: 'info_request_reply', linked_info_request_id: 'field-request',
      submitted_payload: { facility_id: '735999000000000003', metering_point_id: '735999000000000004', 'site.address': 'Syntetisk adress 4', 'customer.email': 'test@example.invalid', requested_start_date: '2026-10-20' } },
    { ...row, id: 'historical', completion_type: 'missing_information', linked_info_request_id: null,
      submitted_payload: { facility_id: '735999000000000005', meter_point_id: '735999000000000006', grid_owner_name: 'Syntetiskt nät', annual_consumption_kwh: 0 } },
  ]

  const markup = renderToStaticMarkup(await Page())
  for (const value of ['735999000000000001', '735999000000000003', '735999000000000005']) {
    expect(markup.match(new RegExp(`Anläggningsnummer: ${value}`, 'g'))).toHaveLength(1)
  }
  for (const value of ['735999000000000002', '735999000000000004', '735999000000000006']) {
    expect(markup.match(new RegExp(`Mätpunkt: ${value}`, 'g'))).toHaveLength(1)
  }
  expect(markup).toContain('Anläggningens adress: Syntetisk adress 4')
  expect(markup).toContain('E-post: test@example.invalid')
  expect(markup).toContain('Önskat startdatum: 2026-10-20')
  expect(markup).toContain('Nätägare: Syntetiskt nät')
  expect(markup).toContain('Årsförbrukning (kWh): 0')
  expect(markup).not.toContain('portal_submission_kind')
})


const filledRequest = (id: string, siteId: string) => ({
  id, site_id: siteId, customer_id: 'customer', created_at: '2026-10-01T00:00:00Z',
  request_type: 'z01_customer_masterdata', status: 'draft', target_party_type: 'grid_owner',
})

function makeReply(serial: number, branch: 'linked' | 'historical', target: 'busy' | 'quiet') {
  return {
    id: `${branch}-${String(serial).padStart(4, '0')}`,
    site_id: `site-${target}`,
    customer_id: 'customer',
    completion_type: branch === 'linked' ? 'info_request_reply' : 'missing_information',
    status: 'submitted',
    linked_info_request_id: branch === 'linked' ? target : null,
    created_at: target === 'busy' ? '2026-10-06T00:00:00Z' : '2026-10-02T00:00:00Z',
    submitted_payload: { message: target === 'busy' ? 'Syntetiskt nyare svar' : `Syntetiskt äldre svar ${branch}` },
  }
}

it('reads both exact and historical replies beyond their previous caps despite a shorter server page', async () => {
  io.requestRows = [filledRequest('busy', 'site-busy'), filledRequest('quiet', 'site-quiet')]
  io.replyCap = 71
  io.replies = (['linked', 'historical'] as const).flatMap(branch => [
    ...Array.from({ length: 205 }, (_, index) => makeReply(index, branch, 'busy')),
    makeReply(205, branch, 'quiet'),
  ])
  const markup = renderToStaticMarkup(await Page())
  const quietCard = markup.split('id="info-request-quiet"')[1]
  expect(quietCard).toContain('Syntetiskt äldre svar linked')
  expect(quietCard).toContain('Syntetiskt äldre svar historical')
  expect(quietCard).not.toContain('Syntetiskt nyare svar')
  expect(markup).not.toContain('Svar från kundportalen kunde inte läsas.')
  expect(io.fetch).toHaveBeenCalledTimes(6)
})

it('reports an uncertified continuation as unavailable and keeps genuinely empty responses quiet', async () => {
  io.requestRows = [filledRequest('busy', 'site-busy')]
  const empty = renderToStaticMarkup(await Page())
  expect(empty).not.toContain('Svar från kundportalen kunde inte läsas.')
  expect(empty).not.toContain('Svar från kundportalen</p>')
  io.replyCap = 1
  io.missingTailCount = true
  io.replies = [makeReply(0, 'linked', 'busy'), makeReply(1, 'linked', 'busy')]
  const incomplete = renderToStaticMarkup(await Page())
  expect(incomplete).toContain('Svar från kundportalen kunde inte läsas.')
  expect(incomplete).not.toContain('Syntetiskt nyare svar')
})
