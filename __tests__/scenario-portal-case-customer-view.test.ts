// scenario: K21, K07
// K21: after a completion the customer sees their submission, the receipt and
// what the company does next; internal next_action/description text and
// internal events stay behind the role boundary. The fake PostgREST honours the
// requested columns and filters, so only what the page asks for can be shown.
// K07: an empty "Mina ärenden" offers a direct way to complete information.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const id = (n: number) => `5c3e0021-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), caseId = id(3), completionId = id(4), siteId = id(5)
const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), cases: [] as Record<string, unknown>[] }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('@/lib/customer-portal/db', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => ({ companyId, customerIds: [customerId], customers: [{ id: customerId }] }),
}))
vi.mock('@/lib/customer-portal/caseProjection', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/caseProjection')>(),
  customerMayReadPortalRecords: async () => true,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://portal-case.example.invalid', 'synthetic-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: io.fetch },
    }),
  }
})

import PortalCaseConversationPage from '@/app/(portal-detail)/portal/arenden/[caseId]/page'
import PortalCasesPage from '@/app/portal/arenden/page'

const caseRow = {
  id: caseId, company_id: companyId, customer_id: customerId, site_id: siteId, status: 'action_required',
  source: 'customer_portal', reason_category: 'portal_completion', completion_id: completionId,
  created_at: '2026-11-30T10:00:00Z',
  description: 'Kunden har lämnat uppgifter som behöver granskas innan masterdata uppdateras.',
  next_action: 'Granska payload och uppdatera rätt masterdatafält.',
}
const events = [
  { id: id(10), company_id: companyId, customer_id: customerId, customer_case_id: caseId, event_type: 'staff_reply',
    message: 'Intern anteckning: kontrollera payload', visibility: 'internal', kind: null, created_at: '2026-11-30T11:00:00Z' },
]
const completion = {
  id: completionId, company_id: companyId, customer_id: customerId, site_id: siteId, linked_case_id: caseId,
  completion_type: 'missing_information', completion_reference: 'completion_abc123', message: null,
  facility: '735999000000000010', meterPoint: null, phone: null, email: null,
}

function project(row: Record<string, unknown>, select: string) {
  return Object.fromEntries(select.split(',').map(part => part.split(':')[0]).map(key => [key, row[key]]))
}

beforeEach(() => {
  io.fetch.mockImplementation(async (target) => {
    const url = new URL(String(target))
    const table = url.pathname.split('/').pop()
    const select = url.searchParams.get('select') ?? '*'
    if (table === 'customer_cases' && url.searchParams.has('id')) return Response.json(project(caseRow, select))
    if (table === 'customer_cases') return Response.json(io.cases.map(row => project(row, select)))
    if (table === 'customer_case_events') {
      const visible = url.searchParams.get('payload->>visibility') === 'eq.customer'
      return Response.json(events.filter(row => !visible || row.visibility === 'customer').map(row => project(row, select)))
    }
    if (table === 'customer_portal_completions') return Response.json(project(completion, select))
    if (table === 'customer_sites') {
      return Response.json({ id: siteId, company_id: companyId, customer_id: customerId, site_name: null, street: 'Synttorget 1', facility_id: '735999000000000010' })
    }
    throw new Error(`unexpected read ${url.pathname}`)
  })
})

it('K21: shows the submission, receipt and next step without internal handling text', async () => {
  const html = renderToStaticMarkup(await PortalCaseConversationPage({ params: Promise.resolve({ caseId }) }))
  expect(html).toContain('Kompletterade uppgifter')
  expect(html).toContain('Ditt inskick')
  expect(html).toContain('Kvitto completion_abc123')
  expect(html).toContain('735999000000000010')
  expect(html).toContain('Kundservice granskar uppgifterna')
  expect(html).toContain('Anläggning Synttorget 1')
  for (const internal of ['Granska payload', 'masterdata', 'payload', 'Intern anteckning']) expect(html).not.toContain(internal)
})

it('K07: an empty case list offers a direct completion link', async () => {
  io.cases = []
  const html = renderToStaticMarkup(await PortalCasesPage())
  expect(html).toContain('Inga ärenden finns för ditt kundkonto.')
  expect(html).toMatch(/href="\/portal\/komplettera"[^>]*>Komplettera uppgifter</)
})
