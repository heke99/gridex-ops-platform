import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  companyId: 'd094a8d5-8851-4014-be49-b8a63b64370b',
  customerId: 'a646face-0292-4ebe-8f59-b33dfd042e12',
  transport: vi.fn<typeof fetch>(),
}))
const row = {
  company_id: fixture.companyId,
  id: 'cfc06472-7181-488e-8e8b-daed1233ffa4',
  customer_id: fixture.customerId,
  completion_type: 'move_out',
  status: 'submitted',
  created_at: '2026-11-25T10:00:00Z',
  updated_at: '2026-11-25T10:00:00Z',
}
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://portal-readback.example.invalid', 'synthetic-fixture', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fixture.transport },
  }) }
})
vi.mock('@/lib/customer-portal/db', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => ({
    companyId: fixture.companyId, customerIds: [fixture.customerId],
    customers: [{ id: fixture.customerId, customer_number: 'P07' }],
  }),
  listPortalInfoRequests: async () => ({ requests: [], nextCursor: null, continued: false, unavailable: false }),
  listPortalSites: async () => [],
}))
vi.mock('@/app/portal/komplettera/actions', () => ({ submitPortalCompletionAction: vi.fn() }))

import PortalCompletionPage from '@/app/portal/komplettera/page'
import { encodePortalCursor } from '@/lib/customer-portal/keysetPagination'

beforeEach(() => { fixture.transport.mockReset() })

async function history(completion: Record<string, unknown>) {
  fixture.transport.mockImplementation(async (input) => {
    const url = new URL(String(input))
    expect(url.origin).toBe('https://portal-readback.example.invalid')
    expect(url.pathname).toBe('/rest/v1/customer_portal_completions')
    expect(url.searchParams.get('company_id')).toBe('eq.' + fixture.companyId)
    expect(url.searchParams.get('customer_id')).toBe('in.(' + fixture.customerId + ')')
    expect(url.searchParams.get('select')).toContain('submitted_payload')
    return Response.json([completion])
  })
  const html = renderToStaticMarkup(await PortalCompletionPage({}))
  expect(fixture.transport).toHaveBeenCalledOnce()
  return html
}

it('labels the saved submit receipt as a move-out request with its exact desired civil date', async () => {
  const html = await history({ ...row, submitted_payload: {
    requested_move_out_date: '2026-11-30',
    facility_reference: 'internal-facility-fixture',
    customer_contract_reference: 'private-contract-fixture',
    reason: 'raw private fixture reason',
  } })
  expect(html).toContain('Utflyttningsanmälan')
  expect(html).toContain('Önskat utflyttningsdatum')
  expect(html).toContain('dateTime="2026-11-30"')
  expect(html).toContain('Inskickad')
  expect(html).not.toContain('internal-facility-fixture')
  expect(html).not.toContain('private-contract-fixture')
  expect(html).not.toContain('raw private fixture reason')
})

it.each([null, {}, { requested_move_out_date: null }, { requested_move_out_date: '2026-02-30' },
  { requested_move_out_date: '2026-11-30T23:00:00Z' }])('shows legacy move-out requests with %j without inferring a date', async (submitted_payload) => {
  const html = await history({ ...row, submitted_payload })
  expect(html).toContain('Utflyttningsanmälan')
  expect(html).toContain('Inskickad')
  expect(html).not.toContain('Önskat utflyttningsdatum')
  expect(html).not.toContain('2026-02-30')
})

it('keeps a non-move-out completion unchanged even if the payload includes a move-out date', async () => {
  const html = await history({ ...row, completion_type: 'contact_update', submitted_payload: {
    requested_move_out_date: '2026-11-30',
  } })
  expect(html).toContain('Kontaktuppgift')
  expect(html).not.toContain('Utflyttningsanmälan')
  expect(html).not.toContain('Önskat utflyttningsdatum')
})


it('links to the exact older move-out even when eight newer completions occupy the first page', async () => {
  const recent = Array.from({ length: 8 }, (_, index) => ({
    ...row,
    id: `2026a707-0000-4000-8000-${String(index + 10).padStart(12, '0')}`,
    completion_type: 'contact_update',
    created_at: '2026-11-26T10:00:00Z',
  }))
  const older = {
    ...row,
    id: '2026a707-0000-4000-8000-000000000019',
    created_at: '2026-11-26T10:00:00Z',
    submitted_payload: { requested_move_out_date: '2026-11-30' },
  }
  const persisted = [...recent, older]
  const reads: URL[] = []
  fixture.transport.mockImplementation(async (input) => {
    const url = new URL(String(input))
    reads.push(url)
    const cursor = url.searchParams.get('or')
    expect(url.searchParams.get('company_id')).toBe('eq.' + fixture.companyId)
    expect(url.searchParams.get('customer_id')).toBe('in.(' + fixture.customerId + ')')
    if (!cursor) return Response.json(persisted)
    expect(url.searchParams.get('created_at')).toBe('lte.' + recent[7].created_at)
    expect(cursor).toBe(`(created_at.lt.${recent[7].created_at},and(created_at.eq.${recent[7].created_at},id.gt.${recent[7].id}))`)
    return Response.json([older])
  })

  const first = renderToStaticMarkup(await PortalCompletionPage({
    searchParams: Promise.resolve({ customer: fixture.customerId }),
  }))
  expect(first).not.toContain('Utflyttningsanmälan')
  const href = first.match(/href="([^"]+)"[^>]*>Fler tidigare kompletteringar<\/a>/)?.[1]
  expect(href).toBeDefined()
  const next = new URL(href!.replaceAll('&amp;', '&'), 'http://localhost')
  expect(next.searchParams.get('customer')).toBe(fixture.customerId)
  expect(next.searchParams.has('completion_cursor')).toBe(true)
  const second = renderToStaticMarkup(await PortalCompletionPage({
    searchParams: Promise.resolve(Object.fromEntries(next.searchParams)),
  }))
  expect(second).toContain('Utflyttningsanmälan')
  expect(second).toContain('dateTime="2026-11-30"')
  expect(second).not.toContain('Kontaktuppgift</div>')
  expect(second).toContain('Visa första sidan med tidigare kompletteringar')
  expect(second).toContain('name="customer_id" value="' + fixture.customerId + '"')
  expect(reads.map(url => url.searchParams.get('limit'))).toEqual(['9', '9'])
  expect(reads.every(url => url.searchParams.get('order') === 'created_at.desc,id.asc')).toBe(true)
})


it('resets a cursor from a different history scope and reads only the active scope', async () => {
  const otherListCursor = encodePortalCursor({
    companyId: '3e276503-0b83-49fc-9c77-cf758dee8a9f',
    customerId: fixture.customerId,
    resource: 'portal-completion-history',
    tuple: { orderValue: row.created_at, id: row.id },
  })
  fixture.transport.mockImplementation(async (input) => {
    const url = new URL(String(input))
    expect(url.searchParams.get('company_id')).toBe('eq.' + fixture.companyId)
    expect(url.searchParams.get('customer_id')).toBe('in.(' + fixture.customerId + ')')
    expect(url.searchParams.has('or')).toBe(false)
    return Response.json([row])
  })
  const html = renderToStaticMarkup(await PortalCompletionPage({
    searchParams: Promise.resolve({ completion_cursor: otherListCursor }),
  }))
  expect(html).toContain('Utflyttningsanmälan')
  expect(html).not.toContain('Visa första sidan med tidigare kompletteringar')
  expect(fixture.transport).toHaveBeenCalledOnce()
})

it('keeps unavailable history distinct from an empty history and leaves the form available', async () => {
  fixture.transport.mockResolvedValue(Response.json({ code: 'PGRST205', message: 'Internal schema fixture' }, { status: 404 }))
  const html = renderToStaticMarkup(await PortalCompletionPage({}))
  expect(html).toContain('Tidigare kompletteringar kunde inte visas just nu')
  expect(html).not.toContain('Inga kompletteringar inskickade ännu')
  expect(html).not.toContain('Internal schema fixture')
  expect(html).toContain('Ny komplettering')
})
