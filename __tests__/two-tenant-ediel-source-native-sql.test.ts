// Two-tenant matrix EDI-14 / EDI-15 / EDI-16 / EDI-17 / EDI-18 / EDI-19 / EDI-20:
// every Ediel *-sources/[artifactId]/source download runs its real route
// handler, and its native read runs the REAL SQL function from the captured
// schema in PGlite (service_role for supabaseService, an authenticated JWT for
// the session client used by supply-rescission). The artifact is owned by
// company A. An authenticated admin of company B, with every read permission
// in B, gets 403 and no bytes: the SQL looks the artifact up by
// (id, company_id = B) and finds nothing. If the app guard were wrong and named
// company A, the SQL actor check still refuses B (no membership in A). An
// admin of company A downloads the original (positive control).
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { nativeClient, seedTwoTenants, type NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `15000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1), artifactA = id(0xc1)
const ids = { companyA, companyB, adminA, adminB }
const pdfA = Buffer.from('%PDF-synthetic source original of company A')

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  guard: null as null | { userId: string; companyId: string | null; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  calls: [] as NativeCall[],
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
  supabaseService: nativeClient(() => io.db, () => ({ role: 'service_role' }), io.calls),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    ...nativeClient(() => io.db, () => ({ role: 'authenticated', userId: String(io.guard?.userId) }), io.calls),
    auth: { getUser: async () => ({ data: { user: { id: io.guard?.userId } }, error: null }) },
  }),
}))

type Handler = (request: NextRequest, context: { params: Promise<{ artifactId: string }> }) => Promise<Response>
const routes = {
  'EDI-14 ai-purpose-sources': { rpc: 'ediel_read_ai_purpose_source_v1', load: () => import('@/app/api/ediel/ai-purpose-sources/[artifactId]/source/route') },
  'EDI-15 bilateral-prodat-sources': { rpc: 'ediel_read_bilateral_prodat_ground_v1', load: () => import('@/app/api/ediel/bilateral-prodat-sources/[artifactId]/source/route') },
  'EDI-16 network-registry-sources': { rpc: 'ediel_read_network_registry_source_v1', load: () => import('@/app/api/ediel/network-registry-sources/[artifactId]/source/route') },
  'EDI-17 regulated-supply-sources': { rpc: 'ediel_read_regulated_supply_ground_v1', load: () => import('@/app/api/ediel/regulated-supply-sources/[artifactId]/source/route') },
  'EDI-18 requested-change-sources': { rpc: 'ediel_read_requested_change_artifact_v1', load: () => import('@/app/api/ediel/requested-change-sources/[artifactId]/source/route') },
  'EDI-19 supply-rescission-sources': { rpc: 'ediel_read_supply_rescission_artifact_v1', load: () => import('@/app/api/ediel/supply-rescission-sources/[artifactId]/source/route') },
  'EDI-20 customer-source-agreements': { rpc: 'ediel_read_bilateral_customer_source_v1', load: () => import('@/app/api/ediel/customer-source-agreements/[artifactId]/source/route') },
} as const
type RouteName = keyof typeof routes
const handlers = {} as Record<RouteName, Handler>

async function seedArtifactsOfCompanyA(db: PGlite) {
  const bytes = `'\\x${pdfA.toString('hex')}'::bytea`
  const common = `'${artifactA}', '${companyA}', 'test'`
  const source = `${bytes}, encode(sha256(${bytes}), 'hex')`
  const hash = (c: string) => `'${c.repeat(64)}'`
  await db.exec(`set session_replication_role = replica;
insert into gridex_ai_purpose_sources.artifacts(id, company_id, environment, claims, claims_hash, source_bytes, source_hash, source_reference, source_version, submitted_by)
  values (${common}, '{}', ${hash('c')}, ${source}, 'ref-a', 'v1', '${adminA}');
insert into gridex_network_registry_sources.artifacts(id, company_id, environment, network_actor_id, claims, claims_hash, source_bytes, source_hash, source_reference, source_version, submitted_by)
  values (${common}, '${id(0xd1)}', '{}', ${hash('c')}, ${source}, 'ref-a', 'v1', '${adminA}');
insert into gridex_requested_changes.artifacts(id, company_id, environment, supply_period_id, contract_id, customer_id, metering_point_id,
  legal_actor_id, legal_sender_id, legal_receiver_id, point_id, identity_agency, grid_area_code, brp_ediel_id, supply_source_message_id,
  supply_state_version, protected_contract_hash, customer_snapshot_hash, kind, effective_at, source_bytes, source_hash, mime_type,
  source_reference, source_version, claims, claims_hash, submitted_by)
  values (${common}, '${id(0xd2)}', '${id(0xd3)}', '${id(0xd4)}', '${id(0xd5)}', '${id(0xd6)}', '11111', '22222', '735999999999999999', '9',
  'ABC', '33333', '${id(0xd7)}', 1, ${hash('a')}, ${hash('b')}, 'method_contract', '2026-12-01T00:00:00Z', ${source}, 'application/pdf',
  'ref-a', 'v1', '{}', ${hash('c')}, '${adminA}');
insert into gridex_bilateral_prodat.artifacts(id, company_id, environment, selector, scope, scope_hash, source_bytes, source_hash, mime_type, source_reference, source_version, receipt_hash, submitted_by)
  values (${common}, '{}', '{}', ${hash('a')}, ${source}, 'application/pdf', 'ref-a', 'v1', ${hash('d')}, '${adminA}');
insert into gridex_regulated_supply.artifacts(id, company_id, environment, selector, scope, scope_hash, source_bytes, source_hash, mime_type, source_reference, source_version, receipt_hash, submitted_by)
  values (${common}, '{}', '{}', ${hash('a')}, ${source}, 'application/pdf', 'ref-a', 'v1', ${hash('d')}, '${adminA}');
insert into gridex_supply_rescission.artifacts(id, company_id, environment, selector, scope, scope_hash, source_bytes, source_hash, mime_type, source_reference, source_version, receipt_hash, submitted_by)
  values (${common}, '{}', '{}', ${hash('a')}, ${source}, 'application/pdf', 'ref-a', 'v1', ${hash('d')}, '${adminA}');
insert into gridex_bilateral_customer_sources.artifacts(id, company_id, environment, source_message_id, agreement_id, supply_period_id, contract_id, claims, claims_hash, source_bytes, source_hash, source_reference, source_version, submitted_by)
  values (${common}, '${id(0xd7)}', '${id(0xd8)}', '${id(0xd2)}', '${id(0xd3)}', '{}', ${hash('c')}, ${source}, 'ref-a', 'v1', '${adminA}');
set session_replication_role = origin;`)
}

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await seedTwoTenants(io.db, ids)
  await seedArtifactsOfCompanyA(io.db)
  for (const name of Object.keys(routes) as RouteName[]) handlers[name] = (await routes[name].load()).GET
}, 300_000)

afterAll(async () => { await io.db?.close() })

function actAs(userId: string, companyId: string) {
  io.guard = { userId, companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['communication.read', 'customers.read', 'contracts.read', 'metering.read'] }
}

beforeEach(() => { io.calls.length = 0 })

async function download(name: RouteName) {
  // A hostile request also names company A; only the session guard selects the company.
  const response = await handlers[name](
    new NextRequest(`https://ops.example.test/api/ediel/source/${artifactA}?company=${companyA}&company_id=${companyA}`),
    { params: Promise.resolve({ artifactId: artifactA }) })
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers }
}

describe.each(Object.keys(routes) as RouteName[])('%s/[artifactId]/source (native SQL)', name => {
  it('denies an authenticated admin of company B the company A original in the real SQL read', async () => {
    actAs(adminB, companyB)
    const { status, body, headers } = await download(name)
    expect(status).toBe(403)
    expect(headers.get('content-disposition')).toBeNull()
    expect(body.includes(pdfA)).toBe(false)
    expect(io.calls).toHaveLength(1)
    expect(io.calls[0]).toMatchObject({ name: routes[name].rpc, args: { p_company_id: companyB, p_actor_user_id: adminB, p_artifact_id: artifactA } })
    // B passes its own actor check; the artifact lookup scoped to company B finds nothing.
    expect(io.calls[0].result?.data).toBeNull()
    expect(io.calls[0].result?.error?.message).toMatch(/unavailable|no rows/)
  })

  it('still refuses a company B admin in SQL when the guard wrongly names company A', async () => {
    actAs(adminB, companyA)
    const { status, body } = await download(name)
    expect(status).toBe(403)
    expect(body.includes(pdfA)).toBe(false)
    expect(io.calls[0].args).toMatchObject({ p_company_id: companyA, p_actor_user_id: adminB })
    expect(io.calls[0].result?.error).toMatchObject({ code: '42501' })
  })

  it('streams the original to an admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    const { status, body, headers } = await download(name)
    expect(status).toBe(200)
    expect(body.equals(pdfA)).toBe(true)
    expect(headers.get('etag')).toBe(`"${createHash('sha256').update(pdfA).digest('hex')}"`)
  })
})
