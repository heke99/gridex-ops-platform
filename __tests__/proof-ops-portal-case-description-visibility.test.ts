// finding: OPS-1711-61
// The built-in portal and the support API share one publication rule: only an
// explicitly customer-visible description is shown; internal text never is.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('http://127.0.0.1:1', 'synthetic', { auth: { persistSession: false }, global: { fetch: io.fetch } }) }
})
vi.mock('@/lib/customer-portal/caseProjection', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/customer-portal/caseProjection')>()),
  customerMayReadPortalRecords: async () => true,
}))

import { listPortalCases } from '@/lib/customer-portal/db'
import { publicSupportCase } from '@/lib/customer-service/supportConversation'

const company = '00000000-0000-4000-8000-000000000001'
const customer = '00000000-0000-4000-8000-000000000002'
const internalId = '00000000-0000-4000-8000-000000000011'
const publishedId = '00000000-0000-4000-8000-000000000012'
const rows = [
  { id: internalId, company_id: company, customer_id: customer, site_id: null, status: 'open', title: 'Ärende', source: 'staff_api', reason_category: null,
    support_case: true, description_visibility: 'internal', description: 'INTERN ARBETSANTECKNING', next_action: 'INTERN ÅTGÄRD', created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-02T10:00:00Z' },
  { id: publishedId, company_id: company, customer_id: customer, site_id: null, status: 'open', title: 'Fråga', source: 'customer_portal', reason_category: null,
    support_case: true, description_visibility: 'customer', description: 'Kundens egen text', next_action: 'INTERN ÅTGÄRD', created_at: '2026-11-01T09:00:00Z', updated_at: '2026-11-01T09:00:00Z' },
]

beforeEach(() => {
  io.fetch.mockReset().mockImplementation(async value => {
    const url = new URL(String(value))
    if (!url.pathname.endsWith('/customer_cases')) return Response.json([])
    // Keyset continuation after the full first page: nothing older remains.
    if (url.searchParams.get('updated_at')?.startsWith('lte.')) return Response.json([])
    const visibility = url.searchParams.get('metadata->>description_visibility')?.replace(/^eq\./, '')
    const ids = url.searchParams.get('id')?.match(/^in\.\((.*)\)$/)?.[1].split(',')
    const columns = url.searchParams.get('select')!.split(',').map(column => column.split(':')[0].replace(/^metadata->>?/, ''))
    const aliases = url.searchParams.get('select')!.split(',').map(column => column.includes(':') ? column.split(':')[0] : column)
    const selected = rows.filter(row => (!visibility || row.description_visibility === visibility) && (!ids || ids.includes(row.id)))
      .map(row => Object.fromEntries(aliases.map((alias, i) => [alias, (row as Record<string, unknown>)[columns[i]] ?? (row as Record<string, unknown>)[alias] ?? null])))
    return Response.json(selected.slice(0, Number(url.searchParams.get('limit') ?? selected.length)))
  })
})

it('portal list shows only the customer-published description and never internal text or next action', async () => {
  const page = await listPortalCases({ companyId: company, customerIds: [customer], customers: [{ id: customer }] } as never)
  const byId = new Map(page.cases.map(item => [item.id, item]))
  expect(byId.get(internalId)?.description).toBeNull()
  expect(byId.get(publishedId)?.description).toBe('Kundens egen text')
  expect(JSON.stringify(page)).not.toMatch(/INTERN/)
})

it('support API representation applies the same rule', () => {
  const base = { company_id: company, title: 't', status: 'open', created_at: 'x', updated_at: 'x', resolved_at: null }
  expect(publicSupportCase({ ...base, id: internalId, description: 'INTERN', metadata: { description_visibility: 'internal' } } as never).description).toBeNull()
  expect(publicSupportCase({ ...base, id: publishedId, description: 'Kund', metadata: { description_visibility: 'customer' } } as never).description).toBe('Kund')
})
