// Two-tenant matrix ADM-16 / ADM-17 / ADM-18: the white-label actor-testing
// evidence exports (CSV, PDF, raw JSON) are keyed by a [companyId] path
// parameter. A white-label owner/admin of platform B must not export the
// evidence of a company on platform A; the evidence builder is never reached.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  admin: { userId: '', roles: [] as string[], permissions: [] as string[], isPlatformAdmin: false as boolean },
  build: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminAccess: async () => io.admin,
}))
vi.mock('@/lib/ediel/actorTestingEngine', () => ({
  buildActorTestingEvidencePackage: io.build,
  renderActorTestingEvidenceCsv: () => 'synthetic,csv\n',
  renderActorTestingEvidencePdf: () => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
}))
vi.mock('@/lib/supabase/service', () => {
  // Minimal PostgREST-like builder over in-memory tables (eq / in filters).
  function query(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    const rows = () => (io.tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return builder },
      in: (column: string, values: unknown[]) => { filters.push(row => values.includes(row[column])); return builder },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: rows(), error: null }),
    }
    return builder
  }
  return { supabaseService: { from: query } }
})

const userA = '16000000-0000-4000-8000-0000000000a1'
const userB = '16000000-0000-4000-8000-0000000000b1'
const platformA = '16000000-0000-4000-8000-0000000000a2'
const platformB = '16000000-0000-4000-8000-0000000000b2'
const companyA = '16000000-0000-4000-8000-0000000000a3'
const companyB = '16000000-0000-4000-8000-0000000000b3'

const routes = {
  'ADM-16 csv': () => import('@/app/admin/whitelabel/actor-testing/[companyId]/evidence/csv/route'),
  'ADM-17 pdf': () => import('@/app/admin/whitelabel/actor-testing/[companyId]/evidence/pdf/route'),
  'ADM-18 raw': () => import('@/app/admin/whitelabel/actor-testing/[companyId]/evidence/raw/route'),
} as const

async function exportEvidence(kind: keyof typeof routes, companyId: string) {
  const { GET } = await routes[kind]()
  return GET(new Request(`https://ops.example.test/admin/whitelabel/actor-testing/${companyId}/evidence`), {
    params: Promise.resolve({ companyId }),
  })
}

function actAs(userId: string, isPlatformAdmin = false) {
  io.admin = { userId, roles: [], permissions: [], isPlatformAdmin }
}

beforeEach(() => {
  io.build.mockReset().mockResolvedValue({ company: { name: 'Synthetic company A' } })
  io.tables = {
    white_label_platform_memberships: [
      { user_id: userA, white_label_platform_id: platformA, status: 'active', membership_role: 'owner' },
      { user_id: userB, white_label_platform_id: platformB, status: 'active', membership_role: 'admin' },
      // Inactive or non-admin membership of platform A gives B no export right.
      { user_id: userB, white_label_platform_id: platformA, status: 'revoked', membership_role: 'owner' },
      { user_id: userB, white_label_platform_id: platformA, status: 'active', membership_role: 'member' },
    ],
    companies: [
      { id: companyA, white_label_platform_id: platformA },
      { id: companyB, white_label_platform_id: platformB },
    ],
  }
})

describe.each(Object.keys(routes) as Array<keyof typeof routes>)('white-label actor-testing evidence %s', kind => {
  it('denies a platform-B admin the evidence of a platform-A company before it is built', async () => {
    actAs(userB)
    const response = await exportEvidence(kind, companyA)
    expect(response.status).toBe(403)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(await response.text()).toBe('Forbidden')
    expect(io.build).not.toHaveBeenCalled()
  })

  it('denies a user without any active owner/admin white-label membership', async () => {
    actAs('16000000-0000-4000-8000-0000000000c1')
    expect((await exportEvidence(kind, companyB)).status).toBe(403)
    expect(io.build).not.toHaveBeenCalled()
  })

  it('exports the evidence of a company on the platform the user administers', async () => {
    actAs(userA)
    const response = await exportEvidence(kind, companyA)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="actor-testing-evidence-synthetic-company-a-/)
    expect(io.build).toHaveBeenCalledExactlyOnceWith(companyA)
  })

  it('lets a platform admin export any company', async () => {
    actAs(userB, true)
    expect((await exportEvidence(kind, companyA)).status).toBe(200)
    expect(io.build).toHaveBeenCalledExactlyOnceWith(companyA)
  })
})
