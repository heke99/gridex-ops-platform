// Two-tenant step 2 (batch 3): the remaining three Ediel [artifactId] write routes
// (signed-brp-declarations/review, requested-customer-change-sources/review and /queue).
// Same proof as two-tenant-s2-ediel-artifact-writes.test.ts.
// Ediel *-sources/[artifactId] POST review/revoke/apply/queue.
// Every helper (aiPurposeSourceHttp, bilateralSourceHttp, networkRegistrySourceHttp,
// regulatedSupplyHttp, bilateralProdatHttp, supplyRescissionHttp, signedBrpHttp,
// requestedCustomerChangeHttp) is requestedChangeHttp. A representative route per
// helper proves: the native command receives the session guard's company; a
// hostile ?company=<A> is ignored; a body company_id is refused by the strict
// schema before any command; an admin of company B never reaches a company A
// artifact (native STRICT read -> no_data_found -> 403).
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string | null; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  rpc: [] as Array<{ name: string; args: Row }>,
}))
const companyA = '1c000000-0000-4000-8000-00000000000a'
const companyB = '1c000000-0000-4000-8000-00000000000b'
const artifactA = '1c000000-0000-4000-8000-0000000000a1'
const hash = 'd'.repeat(64)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
}))
// Native model: the artifact exists only in company A.
const native = async (name: string, args: Row) => {
  io.rpc.push({ name, args })
  return { data: null, error: { code: 'P0002', message: 'query returned no rows' } }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: native, schema: () => ({ rpc: native }) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: io.guard?.userId, user_metadata: {} } }, error: null }) },
  rpc: native,
}) }))

const hash64 = hash
const routes: Record<string, { load: () => Promise<{ POST: unknown }>; body: Row }> = {
  'signed-brp-declarations/review': { load: () => import('@/app/api/ediel/signed-brp-declarations/[artifactId]/review/route'), body: { agreementHash: hash64, sourceHash: hash64, claimsHash: hash64, decision: 'hold', reason: 'granskning' } },
  'requested-customer-change-sources/review': { load: () => import('@/app/api/ediel/requested-customer-change-sources/[artifactId]/review/route'), body: { sourceHash: hash64, claimsHash: hash64, decision: 'hold', reason: 'granskning' } },
  'requested-customer-change-sources/queue': { load: () => import('@/app/api/ediel/requested-customer-change-sources/[artifactId]/queue/route'), body: {} },
}
type Handler = (request: NextRequest, context: { params: Promise<{ artifactId: string }> }) => Promise<Response>
const handlers: Record<string, Handler> = {}
beforeAll(async () => {
  for (const [name, route] of Object.entries(routes)) handlers[name] = (await route.load()).POST as Handler
}, 120_000)

function actAsAdminOf(companyId: string | null) {
  io.guard = { userId: `1c000000-0000-4000-8000-00000000005${String(companyId).slice(-1)}`, companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['communication.write', 'customers.write', 'contracts.write', 'contracts.read', 'metering.write', 'ediel.source.review',
      'ediel.ai_purpose.review', 'ediel.network_registry.review', 'ediel.regulated_supply.review', 'ediel.bilateral_profile.review',
      'ediel.supply_rescission.review'] }
}
beforeEach(() => { io.rpc = [] })

function post(name: string, body: Row) {
  return handlers[name](new NextRequest(`https://ops.example.test/api/ediel/${name}?company=${companyA}&company_id=${companyA}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ artifactId: artifactA }) })
}

describe.each(Object.keys(routes))('POST /api/ediel/%s', name => {
  it('binds the native command to company B for an admin of company B (?company=A ignored) and refuses', async () => {
    actAsAdminOf(companyB)
    const response = await post(name, routes[name].body)
    expect(response.status).toBe(403)
    expect(io.rpc.length).toBeGreaterThan(0)
    for (const call of io.rpc) {
      expect(call.args.p_company_id).toBe(companyB)
      expect(JSON.stringify(call.args)).not.toContain(companyA)
    }
  })

  it('refuses a body company_id with 400 before any native command', async () => {
    actAsAdminOf(companyB)
    const response = await post(name, { ...routes[name].body, company_id: companyA, companyId: companyA })
    expect(response.status).toBe(400)
    expect(io.rpc).toEqual([])
  })
})
