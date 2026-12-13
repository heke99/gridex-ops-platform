// Two-tenant matrix ADM-11 / ADM-12 / ADM-14 / ADM-15 / ADM-19: platform-only
// exports (Ediel supplier contacts, route readiness, and the platform
// actor-testing evidence CSV/PDF/raw keyed by a [companyId] path parameter).
// The route handlers and the REAL admin guard (requirePlatformAdminAccess ->
// requireAdminAccess -> canonical_authenticated_tenant_context) run; the
// session client executes the captured SQL function in PGlite as the
// authenticated user, and supabaseService is the real supabase-js client
// bridged to PGlite. A company admin of tenant A (not a platform admin) is
// redirected to /admin/company-settings before any export read or evidence
// build; a platform admin gets the export (positive control).
// Stubbed: cookies (no selected company), the membership list of
// listOperationalCompaniesForUser (read straight from PGlite; the bridge has no
// embeds) and the evidence builder/renderers (not under test here).
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants, type BridgeRequest, type NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `19000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1), platformAdmin = id(0xf1)
const actorA = id(0xc1), roleAdmin = id(0xd1)

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  userId: '',
  reads: [] as BridgeRequest[],
  calls: [] as NativeCall[],
  build: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/supabase/server', async () => {
  const { nativeClient } = await import('./helpers/twoTenantNativeSql')
  const native = nativeClient(() => io.db, () => ({ role: 'authenticated', userId: io.userId }), io.calls)
  return {
    createSupabaseServerClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: io.userId, email: null } }, error: null }) },
      rpc: native.rpc,
    }),
  }
})
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { postgrestBridgeFetch: bridge } = await import('./helpers/twoTenantNativeSql')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-service-key', {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch: bridge(() => io.db, io.reads, io.calls) },
    }),
  }
})
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  listOperationalCompaniesForUser: async (userId: string) => (await io.db.query<{ companyId: string; membershipRole: string; companyStatus: string }>(
    `select m.company_id::text as "companyId", m.membership_role as "membershipRole", c.status as "companyStatus"
       from public.company_memberships m join public.companies c on c.id = m.company_id
      where m.user_id = $1 and m.status = 'active'`, [userId])).rows
    .map(row => ({ ...row, companyName: 'Synthetic', companySlug: null, orgNumber: null, status: 'active' })),
}))
vi.mock('@/lib/ediel/actorTestingEngine', () => ({
  buildActorTestingEvidencePackage: io.build,
  renderActorTestingEvidenceCsv: () => 'synthetic,csv\n',
  renderActorTestingEvidencePdf: () => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
}))

type Get = () => Promise<Response>
const evidenceCall = (GET: (request: Request, context: { params: Promise<{ companyId: string }> }) => Promise<Response>) => () =>
  GET(new Request(`https://ops.example.test/admin/platform/actor-testing/${companyA}/evidence`), { params: Promise.resolve({ companyId: companyA }) })
const exports: Record<string, { load: () => Promise<{ GET: (...args: never[]) => Promise<Response> }>; call: (GET: never) => Get }> = {
  'ADM-11 supplier contacts': {
    load: () => import('@/app/api/admin/ediel/supplier-contacts/export/route'),
    call: (GET: () => Promise<Response>) => () => GET(),
  },
  'ADM-12 route readiness': {
    load: () => import('@/app/api/admin/ediel/route-readiness/export/route'),
    call: (GET: () => Promise<Response>) => () => GET(),
  },
  'ADM-14 csv actor-testing evidence': {
    load: () => import('@/app/admin/platform/actor-testing/[companyId]/evidence/csv/route'),
    call: evidenceCall,
  },
  'ADM-15 pdf actor-testing evidence': {
    load: () => import('@/app/admin/platform/actor-testing/[companyId]/evidence/pdf/route'),
    call: evidenceCall,
  },
  'ADM-19 raw actor-testing evidence': {
    load: () => import('@/app/admin/platform/actor-testing/[companyId]/evidence/raw/route'),
    call: evidenceCall,
  },
}
const handlers: Record<string, Get> = {}

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await seedTwoTenants(io.db, { companyA, companyB, adminA, adminB })
  await io.db.exec(`set session_replication_role = replica;
insert into auth.users(id, email_confirmed_at) values ('${platformAdmin}', now());
insert into public.user_profiles(id, user_status) values ('${platformAdmin}', 'active');
insert into public.admin_users(user_id, role, is_active) values ('${platformAdmin}', 'platform_admin', true);
-- A company-scoped admin role in each company (the canonical context lists a membership only with an active role there).
insert into public.roles(id, key, name, scope) values ('${roleAdmin}', 'company_admin', 'Company admin', 'company');
insert into public.role_permissions(role_id, role_key, permission_id, permission_key)
  select '${roleAdmin}', 'company_admin', p.id, p.key from public.permissions p where p.key = 'customers.read';
insert into public.user_roles(user_id, company_id, role, role_id)
  values ('${adminA}', '${companyA}', 'company_admin', '${roleAdmin}'), ('${adminB}', '${companyB}', 'company_admin', '${roleAdmin}');
insert into public.platform_market_actors(id, name, org_number) values ('${actorA}', 'Synthetic Grid Owner', '000000-0000');
insert into public.platform_actor_contacts(actor_id, contact_type, email, source) values ('${actorA}', 'general', 'ops@example.test', 'manual');
set session_replication_role = origin;`)
  for (const [name, entry] of Object.entries(exports)) handlers[name] = entry.call((await entry.load()).GET as never)
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => {
  io.reads.length = 0
  io.calls.length = 0
  io.build.mockReset().mockResolvedValue({ company: { name: 'Synthetic company A' } })
})

describe.each(Object.keys(exports))('%s', name => {
  it('redirects a company admin of tenant A (not a platform admin) before any export read', async () => {
    io.userId = adminA
    await expect(handlers[name]()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;replace;\/admin\/company-settings;/) })
    const context = io.calls.find(call => call.name === 'canonical_authenticated_tenant_context')
    expect(context?.result?.data).toMatchObject({ authorized: true, user_id: adminA, is_platform_admin: false })
    expect(io.reads.filter(read => read.table !== 'company_memberships')).toEqual([])
    expect(io.build).not.toHaveBeenCalled()
  })

  it('redirects the admin of tenant B the same way', async () => {
    io.userId = adminB
    await expect(handlers[name]()).rejects.toMatchObject({ digest: expect.stringMatching(/\/admin\/company-settings;/) })
    expect(io.build).not.toHaveBeenCalled()
  })

  it('serves the export to a platform admin (positive control)', async () => {
    io.userId = platformAdmin
    const response = await handlers[name]()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="/)
    if (name.startsWith('ADM-11')) expect(await response.text()).toContain('"Synthetic Grid Owner"')
    if (name.includes('actor-testing')) expect(io.build).toHaveBeenCalledExactlyOnceWith(companyA)
  })
})
