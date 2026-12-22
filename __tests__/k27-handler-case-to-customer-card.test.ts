// scenario: K27
// An ordinary company handler opens the customer card from a portal case. The real case page
// (app/admin/customer-cases/[caseId]/page.tsx) and the real case/site projection
// (lib/customer-portal/caseProjection.ts) run; the database is a scripted, filter-checking port.
// The handler gets a clear link to the customer card and to the exact site the portal request
// carried; on the card the handler's tabs exclude the platform-only technical transport views,
// and a work-queue deep link to such a view is routed to the card overview instead.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const COMPANY = '00000000-0000-4000-8000-0000000000c1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c2'
const CASE = '00000000-0000-4000-8000-0000000000c3'
const SITE = '00000000-0000-4000-8000-0000000000c4'
const COMPLETION = '00000000-0000-4000-8000-0000000000c5'
const io = vi.hoisted(() => ({ platform: false, reads: [] as Array<{ table: string; filters: Array<[string, unknown]> }> }))

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: 'handler', email: 'handler@example.invalid', roles: ['operator'], isAdmin: true,
    permissions: ['support.cases.read', 'cases.read', 'customers.read'], isPlatformAdmin: io.platform, companyId: COMPANY }),
  isPlatformAdminContext: (admin: { isPlatformAdmin?: boolean }) => admin.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ isPlatformAdmin: io.platform, companyId: COMPANY, companyName: 'Alfa El' }) }))
vi.mock('@/lib/admin/accessModel', async importOriginal => ({ ...await importOriginal<object>(), getAdminPageRequirement: () => ({ anyOf: ['cases.read'] }) }))
vi.mock('@/lib/customer-cases/db', () => ({
  getCustomerCaseById: async (id: string, companyId: string) => id === CASE && companyId === COMPANY ? {
    id: CASE, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, title: 'Komplettering från portalen', status: 'open',
    source: 'customer_portal', reason_category: 'portal_completion', description: null, created_at: '2026-11-20T10:00:00Z',
    metadata: { completionId: COMPLETION },
  } : null,
  listStaffSupportCaseEventPage: async () => ({ items: [], page: { next_cursor: null } }),
}))
vi.mock('@/lib/customer-service/supportAttachments', () => ({ listSupportAttachmentsPage: async () => ({ items: [], page: { next_cursor: null } }), SUPPORT_ATTACHMENT_LIST_PAGE_SIZE: 20, supportAttachmentScanState: () => 'clean' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const read = { table, filters: [] as Array<[string, unknown]> }; io.reads.push(read)
  const rows: Record<string, Record<string, unknown>> = {
    customer_portal_completions: { id: COMPLETION, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, linked_case_id: CASE, completion_type: 'facility', completion_reference: 'KOMP-1', message: 'Mätarnummer bifogat', facility: '735999999999999999', meterPoint: null, phone: null, email: null },
    customer_sites: { id: SITE, company_id: COMPANY, customer_id: CUSTOMER, site_name: 'Sommarstuga', street: 'Testvägen 1', facility_id: '735999999999999999' },
  }
  const query: Record<string, unknown> = {
    select: () => query,
    eq: (key: string, value: unknown) => { read.filters.push([key, value]); return query },
    is: (key: string, value: unknown) => { read.filters.push([key, value]); return query },
    maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
  }
  return query
} } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('header', null, title) }))
vi.mock('@/components/admin/support/SupportCaseComposer', () => ({ default: () => null }))
vi.mock('@/app/admin/customer-cases/actions', () => ({ addInternalNoteAction: vi.fn(), recordPhoneInteractionAction: vi.fn(), replyToCustomerAction: vi.fn(), uploadSupportAttachmentAction: vi.fn() }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))

import SupportCaseDetailPage from '@/app/admin/customer-cases/[caseId]/page'
import { canShowCustomerWorkspaceTab } from '@/app/admin/customers/[id]/page.part-1'
import { tenantWorkspaceGroups, platformWorkspaceGroups } from '@/app/admin/customers/[id]/workspaceGroups'
import { workQueueCustomerHref } from '@/app/admin/work-queue/customerHref'

const render = async () => renderToStaticMarkup(await SupportCaseDetailPage({ params: Promise.resolve({ caseId: CASE }) }))
beforeEach(() => { io.platform = false; io.reads = []; vi.stubGlobal('React', React) })

it('gives the handler a clear link to the customer card and to the exact site carried by the portal case', async () => {
  const html = await render()
  expect(html).toContain(`<a href="/admin/customers/${CUSTOMER}">Öppna kundkort</a>`)
  expect(html).toContain(`<a href="/admin/customers/${CUSTOMER}?tab=sites&amp;site=${SITE}#vald-anlaggning">Öppna anläggning på kundkortet</a>`)
  expect(html).toContain('Anläggning Sommarstuga · Testvägen 1 · 735999999999999999')
  // The case and site reads were bound to the handler's company, customer and the case's own link.
  const completion = io.reads.find(read => read.table === 'customer_portal_completions')!
  expect(completion.filters).toEqual(expect.arrayContaining([['company_id', COMPANY], ['customer_id', CUSTOMER], ['linked_case_id', CASE], ['site_id', SITE]]))
  const site = io.reads.find(read => read.table === 'customer_sites')!
  expect(site.filters).toEqual(expect.arrayContaining([['company_id', COMPANY], ['id', SITE], ['customer_id', CUSTOMER]]))
})

it('opens the card in the company workspace: the sites tab is available, platform technical transport views are not', () => {
  const visible = (tab: Parameters<typeof canShowCustomerWorkspaceTab>[0]) => canShowCustomerWorkspaceTab(tab, false, false)
  expect(visible('sites')).toBe(true)
  for (const tab of ['ediel-operations', 'technical-details', 'switch-operations', 'audit'] as const) expect(visible(tab)).toBe(false)
  const handlerTabs = tenantWorkspaceGroups(visible).flatMap(group => group.tabs)
  expect(handlerTabs).toContain('sites')
  expect(handlerTabs).not.toContain('technical-details')
  const platformTabs = platformWorkspaceGroups(tab => canShowCustomerWorkspaceTab(tab, true, true)).flatMap(group => group.tabs)
  expect(platformTabs).toEqual(expect.arrayContaining(['technical-details', 'ediel-operations']))
  expect(workQueueCustomerHref(`/admin/customers/${CUSTOMER}?tab=technical-details`, false, false)).toBe(`/admin/customers/${CUSTOMER}`)
  expect(workQueueCustomerHref(`/admin/customers/${CUSTOMER}?tab=sites&site=${SITE}`, false, false)).toBe(`/admin/customers/${CUSTOMER}?tab=sites&site=${SITE}`)
})

it('answers 404 instead of guessing when the portal completion is not linked to this case', async () => {
  const mocked = await import('@/lib/supabase/service') as unknown as { supabaseService: { from: (table: string) => Record<string, unknown> } }
  const original = mocked.supabaseService.from
  mocked.supabaseService.from = (table: string) => {
    const query = original(table)
    if (table === 'customer_portal_completions') query.maybeSingle = async () => ({ data: null, error: null })
    return query
  }
  try {
    // Not a tenant support case and no linked completion: the page refuses instead of guessing.
    await expect(render()).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404')
  } finally { mocked.supabaseService.from = original }
})
