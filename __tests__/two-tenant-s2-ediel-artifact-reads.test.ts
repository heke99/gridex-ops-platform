// Two-tenant step 2: Ediel *-sources/[artifactId] metadata reads (GET without
// /source). Each route passes the session guard's company to the native read
// (WHERE id = p_artifact_id AND company_id = p_company_id, STRICT ->
// no_data_found), never a request value. An admin of company B naming a company
// A artifact is refused and gets none of its hashes or claims, even with
// ?company=<A> in the URL. The /source byte downloads are covered by
// two-tenant-ediel-source-downloads.test.ts.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string | null; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  owner: '',
  rpc: [] as Array<{ name: string; args: Row }>,
}))

const companyA = '19000000-0000-4000-8000-00000000000a'
const companyB = '19000000-0000-4000-8000-00000000000b'
const artifactA = '19000000-0000-4000-8000-0000000000a1'
const secretHash = 'c'.repeat(64)

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
}))
const nativeRead = async (name: string, args: Row) => {
  io.rpc.push({ name, args })
  if (args.p_company_id !== io.owner || args.p_artifact_id !== artifactA) {
    return { data: null, error: { code: 'P0002', message: 'query returned no rows' } }
  }
  return { data: {
    status: 'archived', artifactId: artifactA, companyId: io.owner, sourceHash: secretHash, scopeHash: secretHash, claimsHash: secretHash,
    byteLength: 10, missing: [], gdprBasis: 'contract', sourceMessageId: 'msg', networkActorId: 'actor', networkEdielId: '12345',
    mimeType: 'application/pdf',
  }, error: null }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: nativeRead, schema: () => ({ rpc: nativeRead }) } }))
// Signed-BRP and supply-rescission reads use the caller's session client; its user is the guard user.
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: io.guard?.userId, user_metadata: {} } }, error: null }) },
  rpc: nativeRead,
}) }))

const routes = {
  'ai-purpose-sources': () => import('@/app/api/ediel/ai-purpose-sources/[artifactId]/route'),
  'bilateral-prodat-sources': () => import('@/app/api/ediel/bilateral-prodat-sources/[artifactId]/route'),
  'customer-source-agreements': () => import('@/app/api/ediel/customer-source-agreements/[artifactId]/route'),
  'network-registry-sources': () => import('@/app/api/ediel/network-registry-sources/[artifactId]/route'),
  'regulated-supply-sources': () => import('@/app/api/ediel/regulated-supply-sources/[artifactId]/route'),
  'requested-change-sources': () => import('@/app/api/ediel/requested-change-sources/[artifactId]/route'),
  'requested-customer-change-sources': () => import('@/app/api/ediel/requested-customer-change-sources/[artifactId]/route'),
  'signed-brp-declarations': () => import('@/app/api/ediel/signed-brp-declarations/[artifactId]/route'),
  'supply-rescission-sources': () => import('@/app/api/ediel/supply-rescission-sources/[artifactId]/route'),
} as const
type RouteName = keyof typeof routes
const handlers = {} as Record<RouteName, (request: NextRequest, context: { params: Promise<{ artifactId: string }> }) => Promise<Response>>
beforeAll(async () => {
  for (const name of Object.keys(routes) as RouteName[]) handlers[name] = (await routes[name]()).GET as unknown as typeof handlers[RouteName]
}, 120_000)

function actAsAdminOf(companyId: string) {
  io.guard = { userId: `19000000-0000-4000-8000-00000000005${companyId.slice(-1)}`, companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['communication.read', 'customers.read', 'contracts.read', 'ediel.read', 'ediel.brp.read', 'ediel.manage', 'settings.read'] }
}
beforeEach(() => { io.rpc = []; io.owner = companyA })

async function read(name: RouteName) {
  const response = await handlers[name](
    new NextRequest(`https://ops.example.test/api/ediel/${name}/${artifactA}?company=${companyA}&company_id=${companyA}`),
    { params: Promise.resolve({ artifactId: artifactA }) })
  return { status: response.status, text: await response.text() }
}

describe.each(Object.keys(routes) as RouteName[])('GET /api/ediel/%s/[artifactId]', name => {
  it('refuses an admin of company B a company A artifact and binds the native read to company B', async () => {
    actAsAdminOf(companyB)
    const { status, text } = await read(name)
    expect([403, 404]).toContain(status)
    expect(text).not.toContain(secretHash)
    expect(io.rpc).toHaveLength(1)
    expect(io.rpc[0].args).toMatchObject({ p_company_id: companyB, p_artifact_id: artifactA })
  })

  it('reads the artifact in company A for an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    await read(name)
    expect(io.rpc).toHaveLength(1)
    expect(io.rpc[0].args).toMatchObject({ p_company_id: companyA, p_artifact_id: artifactA })
  })
})
