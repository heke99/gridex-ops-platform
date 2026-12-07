import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import PortalCasesPage from '@/app/portal/arenden/page'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), retained: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => ({ companyId, customerIds: [customerId, retiredId] }),
}))
vi.mock('@/lib/customer-portal/caseProjection', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/caseProjection')>(),
  customerMayReadPortalRecords: async (company: string, customer: string) => {
    expect(company).toBe(companyId)
    expect([customerId, retiredId]).toContain(customer)
    return io.retained.includes(customer)
  },
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://portal-cases.example.invalid', 'synthetic-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: io.fetch },
    }),
  }
})

const id = (serial: number) => `aa85a706-0000-4000-8000-${String(serial).padStart(12, '0')}`
const companyId = id(1)
const customerId = id(2)
const retiredId = id(3)
const updated = '2026-11-28T12:00:00Z'

it('navigates to the original closed case after newer requests with the same update time', async () => {
  const owned = Array.from({ length: 102 }, (_, i) => ({
    id: id(100 + i), company_id: companyId, customer_id: customerId, support_case: true,
    source: 'tenant_support_web', status: i === 0 ? 'closed' : 'open',
    title: i === 0 ? 'Äldre avslutad supportfråga' : `Syntetisk aktuell fråga ${i}`,
    description_visibility: i % 20 === 1 ? 'internal' : 'customer',
    created_at: updated, updated_at: updated,
  })).reverse()
  const otherAccount = { ...owned[0], id: id(300), customer_id: retiredId, title: 'Från ett återkallat kundkonto' }
  const reads: URL[] = []
  io.retained = [customerId]
  io.fetch.mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    expect(url.origin + url.pathname).toBe('https://portal-cases.example.invalid/rest/v1/customer_cases')
    expect(init?.method).toBe('GET')
    expect(url.searchParams.get('company_id')).toBe('eq.' + companyId)
    if (url.searchParams.has('id')) {
      expect(url.searchParams.get('metadata->>description_visibility')).toBe('eq.customer')
      const selected = url.searchParams.get('id')!.slice(4, -1).split(',')
      const entries = owned.filter(row => selected.includes(row.id) && row.description_visibility === 'customer')
        .slice(0, 69).map(row => ({
          id: row.id, company_id: companyId, customer_id: customerId,
          description: row.id === id(100) ? 'Publicerad ursprunglig beskrivning' : 'Publicerad ' + row.title,
        }))
      return Response.json(entries)
    }
    reads.push(url)
    const customers = url.searchParams.get('customer_id')?.slice(4, -1).split(',') ?? []
    expect(customers).toContain(customerId)
    expect(customers.every(id => id === customerId || id === retiredId)).toBe(true)
    const boundary = url.searchParams.get('or')
    const last = boundary?.match(/id\.lt\.([0-9a-f-]+)\)\)$/)?.[1]
    if (boundary) {
      expect(last).toBeDefined()
      expect(boundary).toBe(`(updated_at.lt.${updated},and(updated_at.eq.${updated},id.lt.${last}))`)
    }
    const all = [otherAccount, ...owned].filter(row => customers.includes(row.customer_id) && (!last || row.id < last))
    return Response.json(all.slice(0, Math.min(69, Number(url.searchParams.get('limit')))))
  })

  const first = renderToStaticMarkup(await PortalCasesPage())
  expect(first).toContain('Syntetisk aktuell fråga 101')
  expect(first).not.toContain('Äldre avslutad supportfråga')
  expect(first).not.toContain('Från ett återkallat kundkonto')
  expect(first.match(/Publicerad Syntetisk aktuell fråga/g) ?? []).toHaveLength(95)
  expect(first).not.toContain('Publicerad Syntetisk aktuell fråga 21')
  const href = first.match(/href="([^"]+)"[^>]*>Visa äldre ärenden<\/a>/)?.[1]
  expect(href).toBeDefined()
  const next = new URL(href!.replaceAll('&amp;', '&'), 'https://portal-cases.example.invalid')
  const second = renderToStaticMarkup(await PortalCasesPage({
    searchParams: Promise.resolve(Object.fromEntries(next.searchParams)),
  }))
  expect(second).toContain('Äldre avslutad supportfråga')
  expect(second).toContain('Publicerad ursprunglig beskrivning')
  expect(second).toContain(`href="/portal/arenden/${id(100)}"`)
  expect(second).not.toContain('Syntetisk aktuell fråga 101')
  expect(second).toContain('Visa senaste ärenden')
  expect(second).not.toContain('Visa äldre ärenden')
  expect(reads.map(url => url.searchParams.get('limit'))).toEqual(['101', '32', '101', '99'])
  expect(reads.every(url => url.searchParams.get('order') === 'updated_at.desc,id.desc')).toBe(true)
  expect(reads.every(url => url.searchParams.get('customer_id') === 'in.(' + customerId + ')')).toBe(true)
})


it('labels a failed case read as unavailable and keeps a fresh empty result distinct', async () => {
  io.retained = [customerId]
  io.fetch.mockResolvedValueOnce(Response.json({ code: 'PGRST205', message: 'Synthetic internal failure' }, { status: 404 }))
  const unavailable = renderToStaticMarkup(await PortalCasesPage())
  expect(unavailable).toContain('Ärendena kunde inte hämtas')
  expect(unavailable).not.toContain('Inga ärenden finns')
  expect(unavailable).not.toContain('Synthetic internal failure')
  io.fetch.mockResolvedValueOnce(Response.json([]))
  const empty = renderToStaticMarkup(await PortalCasesPage())
  expect(empty).toContain('Inga ärenden finns')
  expect(empty).not.toContain('Visa äldre ärenden')
})

it('offers a safe path back to the first page on a corrupt navigation link', async () => {
  io.retained = [customerId]
  io.fetch.mockClear()
  const html = renderToStaticMarkup(await PortalCasesPage({
    searchParams: Promise.resolve({ cursor: 'old-failed-link' }),
  }))
  expect(html).toContain('Länken till äldre ärenden är inte giltig.')
  expect(html).toContain('Visa senaste ärenden')
  expect(io.fetch).not.toHaveBeenCalled()
})
