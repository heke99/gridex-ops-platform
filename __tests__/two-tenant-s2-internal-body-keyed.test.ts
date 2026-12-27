// Two-tenant step 2: body-keyed internal admin commands. Each route takes the
// company from requireAdminOperationalCompany (session guard); a body
// company_id / companyId naming company A never reaches the domain command,
// which receives company B and the body id (the domain read then scopes the id
// to company B). generate-underlay refuses a stale expected_company_id with 409.
// z01-repair is platform-admin only: a tenant admin is refused before any work.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  calls: [] as Array<{ name: string; input: Row }>,
}))
const companyA = '20000000-0000-4000-8000-00000000000a'
const companyB = '20000000-0000-4000-8000-00000000000b'
const idA = '20000000-0000-4000-8000-0000000000a1'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
  requireAdminOperationalCompany: async (guard: { companyId: string }) => guard.companyId,
}))
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requirePlatformAdminAccess: async () => { if (!io.guard?.isPlatformAdmin) throw new Error('forbidden'); return io.guard },
}))
const record = (name: string, result: unknown = { status: 'success' }) => async (input: Row) => { io.calls.push({ name, input }); return result }
vi.mock('@/lib/pricing/engine', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/pricing/engine')>(),
  lockPricingPreview: record('lockPricingPreview'),
  calculatePricingPreviewForUnderlay: record('calculatePricingPreviewForUnderlay'),
}))
vi.mock('@/lib/pricing/lockFreshPreview', () => ({ lockFreshPricingPreview: record('lockFreshPricingPreview', { ok: true, pricingRunId: 'run' }) }))
vi.mock('@/lib/billing/qualifyMixedE66Billing', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/qualifyMixedE66Billing')>(),
  qualifyMixedE66BillingBatch: record('qualifyMixedE66BillingBatch'),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: new Proxy({}, { get: () => { io.calls.push({ name: 'supabaseService', input: {} }); return () => { throw new Error('no db in test') } } }) }))

type Post = (request: Request) => Promise<Response>
const routes: Record<string, { load: () => Promise<{ POST: unknown }>; body: Row; command: string; idKey: string }> = {
  'pricing/lock-preview': { load: () => import('@/app/api/internal/pricing/lock-preview/route'), body: { pricing_run_id: idA }, command: 'lockFreshPricingPreview', idKey: 'pricingRunId' },
  'pricing/preview': { load: () => import('@/app/api/internal/pricing/preview/route'), body: { billing_underlay_id: idA }, command: 'calculatePricingPreviewForUnderlay', idKey: 'billingUnderlayId' },
  'pricing/reprice': { load: () => import('@/app/api/internal/pricing/reprice/route'), body: { billing_underlay_id: idA }, command: 'calculatePricingPreviewForUnderlay', idKey: 'billingUnderlayId' },
  'billing/qualify-mixed-e66': { load: () => import('@/app/api/internal/billing/qualify-mixed-e66/route'), body: { rawUnderlayId: idA }, command: 'qualifyMixedE66BillingBatch', idKey: 'rawUnderlayId' },
}
const handlers: Record<string, Post> = {}
let generateUnderlay: Post
let z01Repair: Post
beforeAll(async () => {
  for (const [name, route] of Object.entries(routes)) handlers[name] = (await route.load()).POST as Post
  generateUnderlay = (await import('@/app/api/internal/billing/generate-underlay/route')).POST as unknown as Post
  z01Repair = (await import('@/app/api/internal/z01-repair/route')).POST as unknown as Post
}, 120_000)

function actAsAdminOf(companyId: string, isPlatformAdmin = false) {
  io.guard = { userId: `20000000-0000-4000-8000-00000000005${companyId.slice(-1)}`, companyId, roles: ['admin'], isPlatformAdmin,
    permissions: ['pricing.write', 'metering.write', 'billing_underlay.write', 'billing_underlay.export'] }
}
beforeEach(() => { io.calls = [] })
const post = (path: string, body: Row) => new Request(`https://ops.example.test/api/internal/${path}?company_id=${companyA}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})

describe.each(Object.keys(routes))('POST /api/internal/%s', name => {
  it('passes the session company B to the domain command, never the body/query company A', async () => {
    actAsAdminOf(companyB)
    await handlers[name](post(name, { ...routes[name].body, company_id: companyA, companyId: companyA }))
    const call = io.calls.find(entry => entry.name === routes[name].command)
    expect(call?.input).toMatchObject({ companyId: companyB, [routes[name].idKey]: idA })
  })
})

describe('POST /api/internal/billing/generate-underlay', () => {
  it('refuses an expected_company_id of company A from an admin of company B with 409 before generating', async () => {
    actAsAdminOf(companyB)
    const response = await generateUnderlay(post('billing/generate-underlay', { billing_month: '2026-11', expected_company_id: companyA, expected_actor_user_id: io.guard!.userId }))
    expect(response.status).toBe(409)
    expect(io.calls).toEqual([])
  })
})

describe('POST /api/internal/z01-repair', () => {
  it('refuses a tenant admin naming any company before any work', async () => {
    actAsAdminOf(companyB)
    const response = await z01Repair(post('z01-repair', { company_id: companyA }))
    expect(response.status).toBe(403)
    expect(io.calls).toEqual([])
  })
})
