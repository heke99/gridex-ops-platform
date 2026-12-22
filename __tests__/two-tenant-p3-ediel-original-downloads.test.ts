// two-tenant matrix: EDI-12, EDI-13
// EDI-12 GET /api/ediel/signed-brp-declarations/[artifactId]/original?kind=agreement|source
// and EDI-13 GET /api/ediel/requested-customer-change-sources/[artifactId]/source
// stream archived originals. Both go through requestedChangeHttp (403 without a
// selected company) and bind the native read to the session guard's company,
// never to a request value; readSignedBrpDeclaration additionally refuses an
// answer whose company is not the guard's. An admin of company B naming a
// company A artifact gets 403 and no bytes, even with ?company=<A> in the URL.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string | null; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  artifacts: [] as Row[],
  ignoreCompanyOnRead: false,
  rpc: [] as Array<{ client: string; name: string; args: Row }>,
}))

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
// Native reads: SELECT ... WHERE id = p_artifact_id AND company_id = p_company_id (STRICT -> no_data_found).
const nativeRead = (client: string) => async (name: string, args: Row) => {
  io.rpc.push({ client, name, args })
  const row = io.artifacts.find(artifact => artifact.rpc === name && artifact.artifactId === args.p_artifact_id &&
    (io.ignoreCompanyOnRead || artifact.companyId === args.p_company_id))
  if (!row) return { data: null, error: { code: 'P0002', message: 'query returned no rows' } }
  return { data: row.data, error: null }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: nativeRead('service') } }))
// Signed-BRP reads use the caller's session client; its user is the guard user.
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: io.guard?.userId, user_metadata: {} } }, error: null }) },
  rpc: nativeRead('session'),
}) }))

const companyA = '1b000000-0000-4000-8000-00000000000a'
const companyB = '1b000000-0000-4000-8000-00000000000b'
const artifactA = '1b000000-0000-4000-8000-0000000000a1'
const contractA = '1b000000-0000-4000-8000-0000000000a2'
const agreementA = Buffer.from('%PDF-synthetic signed BRP agreement of company A')
const sourceA = Buffer.from('synthetic signed BRP source of company A')
const customerChangeA = Buffer.from('%PDF-synthetic requested customer change of company A')
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function signedBrpOf(companyId: string): Row {
  return { rpc: 'ediel_read_signed_brp_declaration_v1', companyId, artifactId: artifactA, data: {
    artifactId: artifactA, companyId, environment: 'test', contractId: contractA,
    claims: { companyId, contractId: contractA, environment: 'test', agreementHash: sha(agreementA) }, claimsHash: 'c'.repeat(64),
    agreementHash: sha(agreementA), sourceHash: sha(sourceA), sourceReference: 'ref', sourceVersion: '1',
    agreementByteLength: agreementA.length, sourceByteLength: sourceA.length, bytesAvailable: true, issuerQualified: false,
    status: 'held', declarationId: null, missing: ['review'], authority: 'none',
    agreementBase64: agreementA.toString('base64'), sourceBase64: sourceA.toString('base64'),
  } }
}
function customerChangeOf(companyId: string): Row {
  return { rpc: 'ediel_read_requested_customer_change_v1', companyId, artifactId: artifactA, data: {
    status: 'archived', artifactId: artifactA, companyId, mimeType: 'application/pdf', byteLength: customerChangeA.length,
    sourceHash: sha(customerChangeA), bytesBase64: customerChangeA.toString('base64'),
  } }
}

let signedBrpOriginal: typeof import('@/app/api/ediel/signed-brp-declarations/[artifactId]/original/route').GET
let customerChangeSource: typeof import('@/app/api/ediel/requested-customer-change-sources/[artifactId]/source/route').GET
beforeAll(async () => {
  ({ GET: signedBrpOriginal } = await import('@/app/api/ediel/signed-brp-declarations/[artifactId]/original/route'))
  ;({ GET: customerChangeSource } = await import('@/app/api/ediel/requested-customer-change-sources/[artifactId]/source/route'))
}, 120_000)

function actAsAdminOf(companyId: string) {
  io.guard = { userId: `1b000000-0000-4000-8000-00000000005${companyId.slice(-1)}`, companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['communication.read', 'customers.read', 'contracts.read'] }
}

beforeEach(() => {
  io.rpc = []
  io.ignoreCompanyOnRead = false
  io.artifacts = [signedBrpOf(companyA), customerChangeOf(companyA)]
})

async function readSignedBrp(kind: 'agreement' | 'source') {
  const response = await signedBrpOriginal(
    new NextRequest(`https://ops.example.test/api/ediel/signed-brp-declarations/${artifactA}/original?kind=${kind}&company=${companyA}&company_id=${companyA}`),
    { params: Promise.resolve({ artifactId: artifactA }) })
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers }
}
async function readCustomerChange() {
  const response = await customerChangeSource(
    new NextRequest(`https://ops.example.test/api/ediel/requested-customer-change-sources/${artifactA}/source?company=${companyA}&company_id=${companyA}`),
    { params: Promise.resolve({ artifactId: artifactA }) })
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers }
}

describe.each([['agreement', agreementA], ['source', sourceA]] as const)('EDI-12 signed-brp original ?kind=%s', (kind, bytes) => {
  it('denies an admin of company B the company A original and binds the native read to company B', async () => {
    actAsAdminOf(companyB)
    const { status, body, headers } = await readSignedBrp(kind)
    expect(status).toBe(403)
    expect(headers.get('content-disposition')).toBeNull()
    expect(body.includes(bytes)).toBe(false)
    expect(io.rpc).toEqual([{ client: 'session', name: 'ediel_read_signed_brp_declaration_v1',
      args: { p_company_id: companyB, p_actor_user_id: io.guard!.userId, p_artifact_id: artifactA, p_include_bytes: true } }])
  })

  it('refuses the company A original even when the native read returns it to a company B session', async () => {
    io.ignoreCompanyOnRead = true
    actAsAdminOf(companyB)
    const { status, body } = await readSignedBrp(kind)
    expect(status).toBe(403)
    expect(body.includes(bytes)).toBe(false)
  })

  it('streams the original to an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    const { status, body } = await readSignedBrp(kind)
    expect(status).toBe(200)
    expect(body.equals(bytes)).toBe(true)
  })
})

describe('EDI-13 requested-customer-change-sources/[artifactId]/source', () => {
  it('denies an admin of company B the company A source and binds the native read to company B', async () => {
    actAsAdminOf(companyB)
    const { status, body, headers } = await readCustomerChange()
    expect(status).toBe(403)
    expect(headers.get('content-disposition')).toBeNull()
    expect(body.includes(customerChangeA)).toBe(false)
    expect(io.rpc).toEqual([{ client: 'service', name: 'ediel_read_requested_customer_change_v1',
      args: { p_company_id: companyB, p_actor_user_id: io.guard!.userId, p_artifact_id: artifactA, p_include_bytes: true } }])
  })

  it('streams the source to an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    const { status, body } = await readCustomerChange()
    expect(status).toBe(200)
    expect(body.equals(customerChangeA)).toBe(true)
  })
})
