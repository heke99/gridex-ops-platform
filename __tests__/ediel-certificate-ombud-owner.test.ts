// ediel-defect: C2-HARDKODAD-OMBUD
// The certificate ombud is read from the certificate owner's own canonical
// transport-agent relation: never a hard-coded 21660, never the
// administrator's selected company and never "direct" when unresolved.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { importEdielP12CertificateAction } from '@/app/admin/ediel/certificates/actions'

const io = vi.hoisted(() => ({
  candidates: vi.fn(),
  resolve: vi.fn(),
  scope: vi.fn(),
  insertError: null as unknown,
  inserts: [] as Array<{ table: string; payload: Record<string, unknown> }>,
}))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(),
  findCanonicalTenantCandidatesByLegalEdielId: io.candidates, resolveCanonicalTenantEdielIdentity: io.resolve }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'platform-admin' }) }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: io.scope }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', async importOriginal => ({ ...await importOriginal<typeof import('next/navigation')>(), redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => fakeTable(table), rpc: vi.fn() } }))

// Minimal chainable Supabase double that records inserted rows.
function fakeTable(table: string) {
  let payload: Record<string, unknown> | null = null
  const chain: Record<string, unknown> = new Proxy({}, {
    get(_target, property) {
      if (property === 'then') return (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null })
      if (property === 'insert') return (value: Record<string, unknown>) => { payload = value; io.inserts.push({ table, payload: value }); return chain }
      if (property === 'single') return async () => ({ data: { id: `${table}-1`, ...payload }, error: null })
      return () => chain
    },
  })
  return chain
}

// Synthetic ids: company A (legal 12345) is behind ombud 30001; company B
// (legal 54321) sends as itself.
const identity = (companyId: string, legal: string, ombud: string | null) => ({
  companyId, environment: 'production', legalActorId: `${companyId}-actor`, legalEdielId: legal,
  transportActorId: ombud ? 'ombud-actor' : `${companyId}-actor`, transportEdielId: ombud ?? legal,
  roleCodes: ['electricity_supplier'], representedByTransportAgent: Boolean(ombud), transportRelationId: ombud ? 'relation' : null,
})

async function register(owner: string | null, ombudEdielId?: string) {
  const form = new FormData()
  form.set('environment', 'production')
  form.set('certificateUsage', 'inbound_private')
  if (owner) form.set('ownerEdielId', owner)
  form.set('p12SecretReference', 'env:EDIEL_PRODUCTION_SMIME_P12_BASE64')
  form.set('passwordSecretReference', 'env:EDIEL_PRODUCTION_SMIME_P12_PASSWORD')
  if (ombudEdielId !== undefined) form.set('ombudEdielId', ombudEdielId)
  const outcome = await importEdielP12CertificateAction(form).then(() => 'resolved', (error: Error) => error.message)
  const metadata = io.inserts.find(write => write.table === 'ediel_certificates')?.payload.metadata as Record<string, unknown> | undefined
  return { outcome, metadata }
}

beforeEach(() => {
  vi.clearAllMocks()
  io.inserts.length = 0
  // The administrator's selected company is A, behind ombud 30001.
  io.scope.mockResolvedValue({ companyId: 'company-a' })
  io.candidates.mockImplementation(async ({ legalEdielId }: { legalEdielId: string }) =>
    legalEdielId === '12345' ? ['company-a'] : legalEdielId === '54321' ? ['company-b'] : [])
  io.resolve.mockImplementation(async ({ companyId }: { companyId: string }) =>
    companyId === 'company-a' ? identity('company-a', '12345', '30001') : identity('company-b', '54321', null))
})

describe('certificate ombud metadata', () => {
  it('reads the ombud from the owner tenant transport-agent relation', async () => {
    const { outcome, metadata } = await register('12345')
    expect(outcome).toContain('certStatus=success')
    expect(io.candidates).toHaveBeenCalledWith({ legalEdielId: '12345', environment: 'production' })
    expect(io.resolve).toHaveBeenCalledWith({ companyId: 'company-a', environment: 'production' })
    expect(metadata).toMatchObject({ ownerEdielId: '12345', ombudEdielId: '30001', actorIdentityModel: 'tenant_ediel_id_via_div3rsa_ombud' })
  })

  it('never takes the ombud of the administrator selected company for another owner', async () => {
    const { metadata } = await register('54321')
    expect(io.scope).not.toHaveBeenCalled()
    expect(io.resolve).not.toHaveBeenCalledWith(expect.objectContaining({ companyId: 'company-a' }))
    expect(metadata).toMatchObject({ ownerEdielId: '54321', ombudEdielId: null, actorIdentityModel: 'direct_actor_ediel_id' })
    expect(JSON.stringify(metadata)).not.toContain('30001')
  })

  it.each<[string, string | null, () => void]>([
    ['no owner', null, () => {}],
    ['an owner that is no tenant legal id', '99999', () => {}],
    ['several tenants with the owner id', '12345', () => { io.candidates.mockResolvedValue(['company-a', 'company-c']) }],
    ['a candidate whose identity has another legal id', '54321', () => { io.resolve.mockResolvedValue(identity('company-b', '11111', '30001')) }],
    ['an ambiguous transport agent', '12345', () => { io.resolve.mockRejectedValue(new Error('tenant_ediel_transport_agent_ambiguous:company-a:production')) }],
    ['a disabled profile', '12345', () => { io.resolve.mockRejectedValue(new Error('tenant_ediel_profile_not_enabled:company-a:production')) }],
  ])('records an unresolved representation, never a direct actor, for %s', async (_label, owner, arrange) => {
    arrange()
    const { metadata } = await register(owner)
    expect(metadata).toMatchObject({ ombudEdielId: null, actorIdentityModel: 'unresolved' })
    expect(JSON.stringify(metadata)).not.toContain('21660')
  })

  it('fails the registration on an unknown identity error instead of guessing', async () => {
    io.resolve.mockRejectedValue(Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }))
    const { outcome, metadata } = await register('12345')
    expect(outcome).toContain('certStatus=error')
    expect(metadata).toBeUndefined()
  })

  it('keeps an explicitly entered ombud', async () => {
    const { metadata } = await register('54321', '40002')
    expect(metadata).toMatchObject({ ombudEdielId: '40002', actorIdentityModel: 'tenant_ediel_id_via_div3rsa_ombud' })
    expect(io.candidates).not.toHaveBeenCalled()
  })
})
