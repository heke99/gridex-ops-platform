// Two-tenant step 2: /api/internal/contracts/[contractId]/price-addenda/**.
// requirePriceAddendumStaffScope binds every handler to the session guard's
// company: the contract is read with the caller's session client filtered on
// (id, company_id = guard company) and re-checked. An admin of company B naming
// a company A contract gets 404 and no native archive/review/activate/read RPC
// runs, even with ?company_id=<A> in the URL or company_id in the body.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  contracts: [] as Row[],
  serviceRpc: [] as Array<{ name: string; args: Row }>,
}))

const companyA = '1b000000-0000-4000-8000-00000000000a'
const companyB = '1b000000-0000-4000-8000-00000000000b'
const contractA = '1b000000-0000-4000-8000-0000000000a1'
const customerA = '1b000000-0000-4000-8000-0000000000a2'
const documentA = '1b000000-0000-4000-8000-0000000000a3'
const pdf = Buffer.from('%PDF-1.7 synthetic price addendum of company A')
const sha = 'b'.repeat(64)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  // RLS-backed session client: the actor may write only its own company.
  rpc: async (name: string, args: Row) => ({ data: name === 'gridex_can_write_company' && args.p_company_id === io.guard?.companyId, error: null }),
  from: () => {
    const filters: Row = {}
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters[key] = value; return query },
      maybeSingle: async () => ({ data: io.contracts.find(row => Object.entries(filters).every(([key, value]) => row[key] === value)) ?? null, error: null }),
    }
    return query
  },
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Row) => {
  io.serviceRpc.push({ name, args })
  return { data: null, error: { code: 'P0001', message: 'stub' } }
} } }))

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
const handlers = {} as Record<string, Handler>
beforeAll(async () => {
  handlers['POST price-addenda'] = (await import('@/app/api/internal/contracts/[contractId]/price-addenda/route')).POST as unknown as Handler
  const review = await import('@/app/api/internal/contracts/[contractId]/price-addenda/[documentId]/review/route')
  handlers['GET [documentId]/review'] = review.GET as unknown as Handler
  handlers['POST [documentId]/review'] = review.POST as unknown as Handler
  handlers['POST [documentId]/activate'] = (await import('@/app/api/internal/contracts/[contractId]/price-addenda/[documentId]/activate/route')).POST as unknown as Handler
}, 120_000)

const bodies: Record<string, Row | undefined> = {
  'POST price-addenda': { submissionKey: '1b000000-0000-4000-8000-0000000000f1', documentBase64: pdf.toString('base64') },
  'GET [documentId]/review': undefined,
  'POST [documentId]/review': { documentSha256: sha, verification: { kind: 'staff_manually_verified_signed_addendum_v1', signedOn: '2026-12-01',
    effectiveOn: '2027-01-01', supplierSignerEvidence: 'supplier', customerSignerEvidence: 'customer', priceOrePerKwh: '55.5' } },
  'POST [documentId]/activate': { reviewSha256: sha },
}
function actAsAdminOf(companyId: string) {
  io.guard = { userId: `1b000000-0000-4000-8000-00000000005${companyId.slice(-1)}`, companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['contracts.write', 'documents.write', 'pricing.write'] }
}
beforeEach(() => {
  io.serviceRpc = []
  io.contracts = [{ id: contractA, company_id: companyA, customer_id: customerA }]
})
function call(name: string) {
  const body = bodies[name]
  const request = new NextRequest(`https://ops.example.test/api/internal/contracts/${contractA}/price-addenda?company_id=${companyA}`, {
    method: name.startsWith('GET') ? 'GET' : 'POST', headers: { 'content-type': 'application/json' },
    // A hostile body company_id is rejected by the strict schemas and never selects the company.
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return handlers[name](request, { params: Promise.resolve({ contractId: contractA, documentId: documentA }) })
}

describe.each(Object.keys(bodies))('/api/internal/contracts/[contractId]/%s', name => {
  it('returns 404 to an admin of company B for a company A contract and runs no native command', async () => {
    actAsAdminOf(companyB)
    const response = await call(name)
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'price_addendum_contract_not_found' })
    expect(io.serviceRpc).toEqual([])
  })

  it('binds the native command to company A for an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    await call(name)
    expect(io.serviceRpc).toHaveLength(1)
    expect(io.serviceRpc[0].args).toMatchObject({ p_company_id: companyA, p_contract_id: contractA, p_customer_id: customerA })
  })
})
