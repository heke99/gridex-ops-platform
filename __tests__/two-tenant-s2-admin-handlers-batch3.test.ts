// Two-tenant step 2 (batch 3): admin route handlers outside app/api.
// - GET /admin/gdpr/ledger (matrix ADM-10): the export company is re-authorized
//   with assertUserCanOperateCompany; an admin of company B whose selection
//   names company A is refused before the native ledger export.
// - GET /admin/platform/actor-testing/[companyId]/evidence/{csv,pdf,raw}
//   (ADM-14/15/19): platform-admin only; a tenant admin naming any company is
//   refused before the evidence package is built.
// - POST /admin/billing/invoice-files/create: an export intent signed for company
//   A cannot be redeemed by an admin of company B (scope mismatch, no file).
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  user: { userId: '', companyId: '' as string | null, isPlatformAdmin: false, permissions: [] as string[] },
  memberships: [] as Array<{ userId: string; companyId: string }>,
  effects: [] as Array<{ name: string; input: unknown }>,
}))
const companyA = '22000000-0000-4000-8000-00000000000a'
const companyB = '22000000-0000-4000-8000-00000000000b'
const adminB = '22000000-0000-4000-8000-0000000005b1'
const adminA = '22000000-0000-4000-8000-0000000005a1'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined, redirect: (to: string) => { throw new Error(`REDIRECT:${to}`) } }))
vi.mock('@/lib/env/supabaseServer', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/env/supabaseServer')>(),
  getSupabaseServiceEnv: () => ({ url: 'https://example.supabase.co', serviceRoleKey: 'synthetic-two-tenant-s2-key' }),
}))
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminActionAccess: async () => io.user,
  requireAdminPageKeyAccess: async () => io.user,
  // The real guard redirects/throws for a non-platform admin.
  requirePlatformAdminAccess: async () => { if (!io.user.isPlatformAdmin) throw new Error('REDIRECT:/admin'); return io.user },
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  // Membership model of the canonical company authorization.
  assertUserCanOperateCompany: async (userId: string, companyId: string) => {
    if (!io.memberships.some(row => row.userId === userId && row.companyId === companyId)) throw new Error('forbidden')
    return companyId
  },
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: io.user.companyId }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: io.user.userId } } }) } }) }))
vi.mock('@/lib/gdpr/erasure', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/gdpr/erasure')>(),
  callErasureCommand: async (name: string, input: Row) => { io.effects.push({ name, input }); return { company: input.p_company_id } },
}))
vi.mock('@/lib/ediel/actorTestingEngine', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/actorTestingEngine')>(),
  buildActorTestingEvidencePackage: async (companyId: string) => { io.effects.push({ name: 'buildActorTestingEvidencePackage', input: companyId }); return { company: { name: 'A' } } },
}))
vi.mock('@/lib/billing/invoiceFileExport', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/invoiceFileExport')>(),
  readFrozenInvoiceFileIntent: async (input: Row) => { io.effects.push({ name: 'readFrozenInvoiceFileIntent', input }); return null },
  createInvoiceFile: async (input: Row) => { io.effects.push({ name: 'createInvoiceFile', input }); return { fileId: '22000000-0000-4000-8000-0000000000f1' } },
}))

let ledger: () => Promise<Response>
const evidence: Record<string, (request: Request, context: { params: Promise<{ companyId: string }> }) => Promise<Response>> = {}
let createFile: (request: Request) => Promise<Response>
let signInvoiceFileIntent: typeof import('@/lib/billing/invoiceFileIntentToken').signInvoiceFileIntent
beforeAll(async () => {
  ledger = (await import('@/app/admin/gdpr/ledger/route')).GET
  evidence.csv = (await import('@/app/admin/platform/actor-testing/[companyId]/evidence/csv/route')).GET
  evidence.pdf = (await import('@/app/admin/platform/actor-testing/[companyId]/evidence/pdf/route')).GET as typeof evidence.csv
  evidence.raw = (await import('@/app/admin/platform/actor-testing/[companyId]/evidence/raw/route')).GET as typeof evidence.csv
  createFile = (await import('@/app/admin/billing/invoice-files/create/route')).POST
  ;({ signInvoiceFileIntent } = await import('@/lib/billing/invoiceFileIntentToken'))
}, 120_000)

function actAs(userId: string, companyId: string | null, isPlatformAdmin = false) {
  io.user = { userId, companyId, isPlatformAdmin, permissions: ['customers.erase', 'billing_underlay.export', 'billing_underlay.read'] }
}
beforeEach(() => {
  io.effects = []
  io.memberships = [{ userId: adminA, companyId: companyA }, { userId: adminB, companyId: companyB }]
})

describe('GET /admin/gdpr/ledger', () => {
  it('refuses an admin of company B whose selection names company A, before the ledger export', async () => {
    actAs(adminB, companyA)
    expect((await ledger()).status).toBe(403)
    expect(io.effects).toEqual([])
  })
  it('exports the own company ledger (positive control)', async () => {
    actAs(adminB, companyB)
    expect((await ledger()).status).toBe(200)
    expect(io.effects).toEqual([expect.objectContaining({ input: expect.objectContaining({ p_company_id: companyB, p_actor_user_id: adminB }) })])
  })
})

describe.each(['csv', 'pdf', 'raw'])('GET /admin/platform/actor-testing/[companyId]/evidence/%s', kind => {
  it('refuses a tenant admin naming company A before building the evidence package', async () => {
    actAs(adminB, companyB)
    await expect(evidence[kind](new Request('https://ops.example.test/'), { params: Promise.resolve({ companyId: companyA }) })).rejects.toThrow('REDIRECT')
    expect(io.effects).toEqual([])
  })
})

describe('POST /admin/billing/invoice-files/create', () => {
  function submit(token: string) {
    return createFile(new Request('https://ops.example.test/admin/billing/invoice-files/create', {
      method: 'POST', headers: { origin: 'https://ops.example.test', host: 'ops.example.test', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ billing_month: '2026-11', month: '2026-11', export_intent_v2: token }).toString(),
    }))
  }
  const intentFor = (companyId: string, actorUserId: string) => signInvoiceFileIntent({
    intentId: '22000000-0000-4000-8000-0000000000e1', companyId, actorUserId, billingMonth: '2026-11',
    scope: { provider: 'file_export', environment: 'test', selection: [] },
  } as unknown as Parameters<typeof signInvoiceFileIntent>[0])

  it('refuses an intent signed for company A when redeemed by an admin of company B (no file)', async () => {
    actAs(adminB, companyB)
    const response = await submit(intentFor(companyA, adminB))
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toContain('file_error=invoice_file_intent_scope_mismatch')
    expect(io.effects).toEqual([])
  })
  it('redeems the own company intent (positive control)', async () => {
    actAs(adminB, companyB)
    await submit(intentFor(companyB, adminB))
    expect(io.effects.map(effect => effect.name)).toContain('createInvoiceFile')
  })
})
