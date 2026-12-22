// Two-tenant matrix EDI-14 / EDI-16 / EDI-18: the Ediel *-sources/[artifactId]/source
// downloads share requestedChangeHttp (aiPurposeSourceHttp and
// networkRegistrySourceHttp are re-exports of it). The helper refuses a guard
// without a selected company, and each route binds the native read to the
// guard's company (never to a request value). An admin of company B gets 403
// and no bytes for an artifact of company A, even with ?company=<A> in the URL.
import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string | null; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  artifacts: [] as Row[],
  rpc: [] as Array<{ name: string; args: Row }>,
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
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Row) => {
      io.rpc.push({ name, args })
      // Native read: SELECT ... WHERE id = p_artifact_id AND company_id = p_company_id (STRICT -> no_data_found).
      const row = io.artifacts.find(artifact => artifact.rpc === name && artifact.artifactId === args.p_artifact_id &&
        artifact.companyId === args.p_company_id)
      if (!row) return { data: null, error: { code: 'P0002', message: 'query returned no rows' } }
      const data = Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'rpc' && key !== 'companyId'))
      return { data, error: null }
    },
  },
}))

const companyA = '14000000-0000-4000-8000-00000000000a'
const companyB = '14000000-0000-4000-8000-00000000000b'
const artifactA = '14000000-0000-4000-8000-0000000000a1'
const pdfA = Buffer.from('%PDF-synthetic source original of company A')

function artifactOf(rpc: string, companyId: string): Row {
  return {
    rpc, companyId, artifactId: artifactA, status: 'archived', mimeType: 'application/pdf', byteLength: pdfA.length,
    sourceHash: createHash('sha256').update(pdfA).digest('hex'), bytesBase64: pdfA.toString('base64'),
  }
}

const routes = {
  'EDI-14 ai-purpose-sources': {
    rpc: 'ediel_read_ai_purpose_source_v1',
    load: () => import('@/app/api/ediel/ai-purpose-sources/[artifactId]/source/route'),
  },
  'EDI-16 network-registry-sources': {
    rpc: 'ediel_read_network_registry_source_v1',
    load: () => import('@/app/api/ediel/network-registry-sources/[artifactId]/source/route'),
  },
  'EDI-18 requested-change-sources': {
    rpc: 'ediel_read_requested_change_artifact_v1',
    load: () => import('@/app/api/ediel/requested-change-sources/[artifactId]/source/route'),
  },
} as const
type RouteName = keyof typeof routes

const handlers = {} as Record<RouteName, (request: NextRequest, context: { params: Promise<{ artifactId: string }> }) => Promise<Response>>
let requestedChangeHttp: typeof import('@/lib/ediel/production/requestedChangeHttp').requestedChangeHttp
beforeAll(async () => {
  for (const name of Object.keys(routes) as RouteName[]) handlers[name] = (await routes[name].load()).GET
  ;({ requestedChangeHttp } = await import('@/lib/ediel/production/requestedChangeHttp'))
}, 120_000)

function actAsAdminOf(companyId: string | null) {
  io.guard = { userId: `admin-of-${String(companyId).slice(-1)}`, companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['communication.read', 'customers.read', 'contracts.read'] }
}

beforeEach(() => {
  io.rpc = []
  io.artifacts = Object.values(routes).map(route => artifactOf(route.rpc, companyA))
})

async function download(name: RouteName) {
  // A hostile request names company A; only the session guard may select the company.
  const response = await handlers[name](
    new NextRequest(`https://ops.example.test/api/ediel/source/${artifactA}?company=${companyA}&company_id=${companyA}`),
    { params: Promise.resolve({ artifactId: artifactA }) })
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers }
}

describe('requestedChangeHttp shared guard', () => {
  it('refuses a guard without a selected company and never runs the read', async () => {
    actAsAdminOf(null)
    const work = vi.fn(async () => NextResponse.json({ leaked: true }))
    const response = await requestedChangeHttp(['communication.read'], work)
    expect(response.status).toBe(403)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(work).not.toHaveBeenCalled()
  })

  it('hands the session guard, not a request value, to the read', async () => {
    actAsAdminOf(companyB)
    const work = vi.fn(async () => NextResponse.json({ ok: true }))
    expect((await requestedChangeHttp(['communication.read'], work)).status).toBe(200)
    expect(work).toHaveBeenCalledWith(expect.objectContaining({ companyId: companyB }))
  })
})

describe.each(Object.keys(routes) as RouteName[])('%s/[artifactId]/source', name => {
  it('denies an admin of company B the company A original, binding the read to company B', async () => {
    actAsAdminOf(companyB)
    const { status, body, headers } = await download(name)
    expect(status).toBe(403)
    expect(headers.get('content-disposition')).toBeNull()
    expect(body.includes(pdfA)).toBe(false)
    expect(io.rpc).toHaveLength(1)
    expect(io.rpc[0]).toMatchObject({ name: routes[name].rpc, args: { p_company_id: companyB, p_artifact_id: artifactA, p_actor_user_id: 'admin-of-b' } })
  })

  it('streams the original to an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    const { status, body } = await download(name)
    expect(status).toBe(200)
    expect(body.equals(pdfA)).toBe(true)
  })
})
