// PROD-229: read existing receipts without creating or replaying a command.
import { beforeEach, expect, it, vi } from 'vitest'
import { readActiveMoveOutCases } from '@/app/portal/anlaggningar/moveOutReceipts'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'

const io = vi.hoisted(() => ({ reads: [] as URL[], allowed: true, partial: false, brokenLink: false }))
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), customer = id(2), user = id(3), site = id(4), caseId = id(5), completion = id(6)
const context = { companyId: company, customerIds: [customer], requestResponseCustomerIds: [customer] }
const sites = [{ id: site, customer_id: customer }, { id: id(7), customer_id: customer }]

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: user } }, error: null }) } }),
}))
vi.mock('@/lib/customer-portal/caseProjection', () => ({ customerMayReadPortalRecords: async () => io.allowed }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-portal-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      io.reads.push(url)
      if (init?.method !== 'GET') throw new Error('Expected only reads')
      const scope = { company_id: company, customer_id: customer, site_id: site }
      const row = url.pathname.endsWith('/customer_portal_completions')
        ? { ...scope, id: completion, linked_case_id: caseId, created_by_user_id: user, status: 'submitted', completion_type: 'move_out' }
        : { ...scope, id: caseId, completion_id: io.brokenLink ? id(8) : completion, reason_category: 'portal_move_out', source: 'customer_portal' }
      return Response.json([row], { headers: { 'Content-Range': io.partial ? '0-0/2' : '0-0/1' } })
    } },
  }) }
})

beforeEach(() => {
  io.allowed = true
  io.brokenLink = io.partial = false
  io.reads = []
})

it('recovers the exact existing case in two batched reads for all listed sites', async () => {
  const receipts = await readActiveMoveOutCases(context, sites)
  expect(receipts).toEqual(new Map([[site, caseId]]))
  expect(io.reads).toHaveLength(2)
  expect(io.reads[0].searchParams.get('created_by_user_id')).toBe('eq.' + user)
  for (const url of io.reads) {
    expect(url.searchParams.get('company_id')).toBe('eq.' + company)
    expect(url.searchParams.get('customer_id')).toContain(customer)
    expect(url.searchParams.get('site_id')).toContain(site)
  }
})

it('does not present an unverified case or mistake an incomplete read for no previous submission', async () => {
  io.brokenLink = true
  expect((await readActiveMoveOutCases(context, sites)).get(site)).toBeNull()
  io.partial = true
  await expect(readActiveMoveOutCases(context, sites)).rejects.toThrow()
})

it('retains the portal record decision and the owner requirement', async () => {
  io.allowed = false
  expect((await readActiveMoveOutCases(context, sites)).get(site)).toBeNull()
  const viewer: Pick<CustomerPortalContext, 'companyId' | 'customerIds'> = { companyId: company, customerIds: [customer] }
  expect(await readActiveMoveOutCases(viewer, sites)).toEqual(new Map())
  expect(io.reads).toHaveLength(0)
})
