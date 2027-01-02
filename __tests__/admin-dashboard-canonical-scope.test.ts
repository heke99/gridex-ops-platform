import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  receiptUnavailable: false, members: vi.fn(), mail: vi.fn(), first: vi.fn(),
  platform: false,
  permissions: ['dashboard.read'],
  canonicalCompany: 'guard-A' as string | null,
  summaryAvailable: true,
  summary: vi.fn(),
  actors: vi.fn(),
  ediel: vi.fn(),
  queries: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
  rpcs: [] as Array<{ name: string; args: unknown }>,
}))

vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({
    userId: 'operator', email: 'operator@example.invalid', roles: [],
    permissions: io.permissions, isPlatformAdmin: io.platform,
    companyId: io.canonicalCompany,
  }),
  isPlatformAdminContext: () => io.platform,
}))
vi.mock('@/lib/ediel/production/firstZ03Consent', () => ({ readFirstZ03Status: io.first }))
vi.mock('@/lib/email/firstMailApproval', () => ({ ownerMailCount: io.mail }))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: io.members,
  getOperationalCompanyScope: async () => ({
    companyId: 'legacy-B', companyName: 'Legacybolag B', message: null,
  }),
}))
vi.mock('@/lib/performance/companySummaries', () => ({ getCompanyDashboardSummary: io.summary }))
vi.mock('@/lib/ediel/config', () => ({ getActiveEdielActorSettings: io.actors }))
vi.mock('@/lib/ediel/summary', async load => ({ ...await load<object>(), getEdielSummary: io.ediel }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ workspaceName }: { workspaceName?: string | null }) => React.createElement('header', null, workspaceName) }))
vi.mock('@/components/admin/ui/AdminActionsMenu', () => ({ default: () => null }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  rpc: async (name: string, args: unknown) => {
    io.rpcs.push({ name, args })
    return { data: name === 'gridex_case_overview_v1' ? { counts: { arkiv: 7 } } : 3, error: null }
  },
  from: (table: string) => {
    let overdue = false
    const filters: Array<[string, unknown]> = []
    io.queries.push({ table, filters })
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
      not: () => query, or: () => query, in: () => query, is: () => query,
      gt: () => query, gte: () => query, lt: (column: string) => { overdue = column === 'ack_due_at'; return query }, lte: () => query,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(table === 'ediel_messages' ? { count: overdue ? 4 : 8, error: io.receiptUnavailable } : { count: 0, error: null }).then(resolve),
    }
    return query
  },
}) }))

import AdminDashboardPage from '@/app/admin/page'

function dailyRefusals(companyId: string | null) {
  return {
    name: 'gridex_case_overview_v1',
    args: {
      p_company_id: companyId, p_customer_id: null, p_sources: ['automatiskt_nej'],
      p_filter: { tab: 'arkiv', part: 'arkiv', type: 'automatiskt_nej', from: '2027-01-02', to: '2027-01-02' },
      p_extra: [], p_limit: 0, p_offset: 0,
    },
  }
}

beforeEach(() => {
  // Dagen har redan bytts i Stockholm, men inte i UTC.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-01T23:30:00Z'))
  io.permissions = ['dashboard.read']
  io.receiptUnavailable = false
  io.members.mockReset().mockResolvedValue([{ companyId: 'legacy-B', status: 'active', membershipRole: 'owner' }])
  io.first.mockReset().mockResolvedValue({ bindingId: 'binding', pending: false, allowed: false, choice: { enabled: true } })
  io.mail.mockReset().mockResolvedValue({ assigned: true, waiting: 2 })
  io.platform = false
  io.canonicalCompany = 'guard-A'
  io.summaryAvailable = true
  io.queries = []
  io.rpcs = []
  io.summary.mockReset().mockImplementation(async () => io.summaryAvailable ? new Proxy({}, { get: () => 0 }) : null)
  io.actors.mockReset().mockResolvedValue(null)
  io.ediel.mockReset().mockResolvedValue({ failedMessages: 0, ackPendingMessages: 0, ackOverdueMessages: 0 })
  vi.stubGlobal('React', React)
})

afterEach(() => { vi.useRealTimers() })

it('keeps dashboard summary, technical summary and actor profile in the company authorized by the guard', async () => {
  const html = renderToStaticMarkup(await AdminDashboardPage())
  expect(io.summary).toHaveBeenCalledWith(expect.anything(), 'guard-A')
  expect(io.ediel).toHaveBeenCalledWith(expect.anything(), 'guard-A')
  expect(io.actors.mock.calls.map(call => call[1])).toEqual(['guard-A', 'guard-A'])
  expect(html).not.toContain('Legacybolag B')
})

it('applies canonical tenant scope to every fallback counter and the shared pending application RPC', async () => {
  io.summaryAvailable = false
  await AdminDashboardPage()
  expect(io.queries.length).toBeGreaterThan(0)
  expect(io.queries.every(query => query.filters.some(([column, value]) => column === 'company_id' && value === 'guard-A'))).toBe(true)
  expect(io.rpcs).toEqual([{ name: 'gridex_pending_website_application_count', args: { p_company_id: 'guard-A' } }])
})

it('fails closed when the canonical tenant guard has no company even when a legacy membership exists', async () => {
  io.canonicalCompany = null
  await expect(AdminDashboardPage()).rejects.toThrow('saknar ett aktivt bolag')
  expect(io.summary).not.toHaveBeenCalled()
  expect(io.queries).toEqual([])
  expect(io.rpcs).toEqual([])
})

it('preserves platform-wide summary and fallback counts independently of a selected company', async () => {
  io.platform = true
  io.summaryAvailable = false
  await AdminDashboardPage()
  expect(io.summary).toHaveBeenCalledWith(expect.anything(), null)
  expect(io.queries.every(query => !query.filters.some(([column]) => column === 'company_id'))).toBe(true)
  expect(io.rpcs).toEqual([
    dailyRefusals(null),
    { name: 'gridex_pending_website_application_count', args: { p_company_id: null } },
  ])
  expect(io.actors.mock.calls.map(call => call[1])).toEqual(['legacy-B', 'legacy-B'])
})

it('shows daily refusals for the authorized company and Stockholm date only', async () => {
  io.permissions.push('metering.read')
  const html = renderToStaticMarkup(await AdminDashboardPage())
  expect(io.rpcs).toEqual([dailyRefusals('guard-A')])
  expect(html).toContain('Automatiska nej i dag (7)')
  expect(html).toContain('/admin/arenden?flik=arkiv&amp;typ=automatiskt_nej&amp;fran=2027-01-02&amp;till=2027-01-02')
})

function owner() {
  io.members.mockResolvedValue([{ companyId: 'guard-A', status: 'active', membershipRole: 'owner' }])
  io.permissions.push('communication.read', 'switching.read', 'switching.write')
}

it('114 – ägaren ser bara tre avsnitt i rätt bolag utan övriga register och driftprofiler', async () => {
  owner()
  const html = renderToStaticMarkup(await AdminDashboardPage())
  expect(html.match(/<h2[^>]*>[^<]+/g)?.map(h => h.split('>')[1])).toEqual(['Det här gör systemet', 'Det här kräver dig', 'Försenat'])
  expect(html).toContain('Försenade kvittenser (4)')
  expect(html).toContain('Stoppade mejl att granska (2)')
  expect(html).toContain('/admin/operations/switches#forsta-anmalan')
  expect(html).toContain('Automatiska nej i dag (7)')
  expect(io.first).toHaveBeenCalledWith('guard-A')
  expect(io.mail).toHaveBeenCalledWith('guard-A', 'operator')
  expect(io.queries.map(q => q.table).sort()).toEqual(['customer_operation_tasks', 'ediel_messages', 'ediel_messages'])
  expect(io.queries.every(q => q.filters.some(([k,v]) => k === 'company_id' && v === 'guard-A'))).toBe(true)
  expect(io.summary).not.toHaveBeenCalled()
  expect(io.actors).not.toHaveBeenCalled()
})

it('114 – inget nytt godkännande när första anmälan väntar, och ingen annans mejlbeslut', async () => {
  owner()
  io.first.mockResolvedValue({ bindingId: null, pending: true, allowed: false })
  io.mail.mockResolvedValue({ assigned: false, waiting: null })
  const html = renderToStaticMarkup(await AdminDashboardPage())
  expect(html).toContain('Inväntar besked om den första anmälan')
  expect(html).not.toContain('#forsta-')
})

it('114 – skiljer läsfel från tom kö och respekterar sidornas egna behörigheter', async () => {
  owner()
  io.receiptUnavailable = true
  io.first.mockRejectedValue(new Error())
  io.mail.mockRejectedValue(new Error())
  const html = renderToStaticMarkup(await AdminDashboardPage())
  expect(html).toContain('Försenade kvittenser (kunde inte läsas)')
  expect(html).toContain('Stoppade mejl att granska (kunde inte läsas)')
  expect(html).toContain('Första anmälan kunde inte kontrolleras')
  io.permissions = ['dashboard.read']
  const limited = renderToStaticMarkup(await AdminDashboardPage())
  expect(limited).not.toContain('href=')
  expect(io.first).toHaveBeenCalledTimes(1)
  expect(io.mail).toHaveBeenCalledTimes(1)
  expect(io.ediel).not.toHaveBeenCalled()
})

it('114 – förra medlemskapet, annan administratör och superadmin behåller ordinarie sida', async () => {
  for (const [status, membershipRole, platform] of [['disabled', 'owner', false], ['active', 'company_admin', false], ['active', 'owner', true]]) {
    io.platform = Boolean(platform)
    io.members.mockResolvedValue([{ companyId: 'guard-A', status, membershipRole }])
    const html = renderToStaticMarkup(await AdminDashboardPage())
    expect(html).not.toContain('Det här kräver dig')
  }
  expect(io.summary).toHaveBeenCalledTimes(3)
})
