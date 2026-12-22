import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }))
// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`) },
  notFound: () => { throw new Error('NOT_FOUND') },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: actorId } }, error: null }) },
    rpc: async () => ({
      data: { authorized: true, user_id: actorId, permissions: ['cases.read'], roles: [],
        selected_company_id: companyId, is_platform_admin: false },
      error: null,
    }),
  }),
}))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [{ companyId, companyStatus: 'active' }],
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://case-history.example.invalid', 'synthetic-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: io.fetch },
    }),
  }
})
vi.mock('@/lib/customer-service/supportAttachments', () => ({
  SUPPORT_ATTACHMENT_LIST_PAGE_SIZE: 100,
  listSupportAttachmentsPage: async () => ({ items: [], page: { next_cursor: null } }),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/customer-cases/actions', () => ({
  addInternalNoteAction: () => { throw new Error('Unexpected write') },
  recordPhoneInteractionAction: () => { throw new Error('Unexpected write') },
  replyToCustomerAction: () => { throw new Error('Unexpected write') },
  uploadSupportAttachmentAction: () => { throw new Error('Unexpected write') },
}))

import StaffCasePage from '@/app/admin/customer-cases/[caseId]/page'

const id = (serial: number) => `2026a706-0000-4000-8000-${String(serial).padStart(12, '0')}`
const companyId = id(1)
const actorId = id(2)
const customerId = id(3)
const caseId = id(4)
const sharedTimestamp = '2026-11-26T10:00:00Z'

it('keeps the original contact reachable after newer persisted events at the same time', async () => {
  const supportCase = {
    id: caseId, company_id: companyId, customer_id: customerId, title: 'Syntetisk supportkontakt',
    status: 'open', source: 'tenant_support_web', description: 'Ursprunglig beskrivning', created_at: sharedTimestamp,
  }
  const events = Array.from({ length: 46 }, (_, index) => ({
    id: id(100 + index), company_id: companyId, customer_id: customerId, customer_case_id: caseId,
    created_at: sharedTimestamp, event_type: index === 0 ? 'support_customer_message' : 'support_internal_note',
    message: index === 0 ? 'Äldre ursprunglig kontakt' : `Syntetisk notering ${index}`,
    payload: { visibility: index === 0 ? 'customer' : 'internal' },
  })).reverse()
  const foreign = { ...events[0], id: id(200), company_id: id(201), message: 'Annat syntetiskt bolag' }
  const reads: URL[] = []
  io.fetch.mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    expect(url.origin).toBe('https://case-history.example.invalid')
    expect(init?.method).toBe('GET')
    expect(url.searchParams.get('company_id')).toBe('eq.' + companyId)
    if (url.pathname === '/rest/v1/customer_cases') {
      expect(url.searchParams.get('id')).toBe('eq.' + caseId)
      return Response.json([supportCase])
    }
    expect(url.pathname).toBe('/rest/v1/customer_case_events')
    expect(url.searchParams.get('customer_case_id')).toBe('eq.' + caseId)
    reads.push(url)
    const boundary = url.searchParams.get('or')
    let matching = [foreign, ...events].filter(event => 'eq.' + event.company_id === url.searchParams.get('company_id'))
    if (boundary) {
      const last = boundary.match(/id\.lt\.([0-9a-f-]+)\)\)$/)?.[1]
      expect(last).toBeTruthy()
      expect(boundary).toBe(`(created_at.lt.${sharedTimestamp},and(created_at.eq.${sharedTimestamp},id.lt.${last}))`)
      matching = matching.filter(event => event.id < last!)
    }
    return Response.json(matching.slice(0, Math.min(15, Number(url.searchParams.get('limit') ?? 15))))
  })

  const first = renderToStaticMarkup(await StaffCasePage({
    params: Promise.resolve({ caseId }),
    searchParams: Promise.resolve({ attachmentsCursor: 'existing-attachments-page' }),
  }))
  expect(first).toContain('Ursprunglig beskrivning')
  expect(first).toContain('Syntetisk notering 45')
  expect(first).not.toContain('Annat syntetiskt bolag')
  expect(first).not.toContain('Äldre ursprunglig kontakt')
  const nextHref = first.match(/href="([^"]+)"[^>]*>Visa äldre händelser<\/a>/)?.[1]
  expect(nextHref).toBeDefined()
  const next = new URL(nextHref!.replaceAll('&amp;', '&'), 'https://case-history.example.invalid')
  expect(next.searchParams.get('attachmentsCursor')).toBe('existing-attachments-page')
  expect(next.hash).toBe('#history-heading')
  const older = renderToStaticMarkup(await StaffCasePage({
    params: Promise.resolve({ caseId }),
    searchParams: Promise.resolve(Object.fromEntries(next.searchParams)),
  }))
  expect(older).toContain('Äldre ursprunglig kontakt')
  expect(older).not.toContain('Syntetisk notering 45')
  expect(older).toContain('Visa nyaste händelser')
  expect(older).not.toContain('Visa äldre händelser')
  expect(reads.map(url => url.searchParams.get('limit'))).toEqual(['41', '26', '11', '41', '35'])
  expect(reads.every(url => url.searchParams.get('customer_id') === 'eq.' + customerId)).toBe(true)
  expect(reads.every(url => url.searchParams.get('order') === 'created_at.desc,id.desc')).toBe(true)
})
