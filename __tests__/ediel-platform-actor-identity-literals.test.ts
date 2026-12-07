// ediel-defect: C2-HARDKODAD-OMBUD
// The ombud (UNB transport agent) and a company's own test sender are read from
// the company's canonical Ediel identity, never from hard-coded 21660/92825.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import * as fileEngineConstants from '@/lib/ediel/fileEngineConstants'
import { getEdielAgtReadiness } from '@/lib/ediel/testing/agtEngine'
import { createEdielPortalTestCustomerGraph } from '@/lib/ediel/portalTestCustomer'
import { importEdielP12CertificateAction } from '@/app/admin/ediel/certificates/actions'

const io = vi.hoisted(() => ({
  resolveCanonicalTenantEdielIdentity: vi.fn(),
  resolveCanonicalActorContext: vi.fn(),
  getEdielAgtSupplierRuntime: vi.fn(),
  getOperationalCompanyScope: vi.fn(),
  inserts: [] as Array<{ table: string; payload: Record<string, unknown> }>,
  redirect: vi.fn((url: string) => { throw new Error(`redirect:${url}`) }),
}))

vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(), resolveCanonicalTenantEdielIdentity: io.resolveCanonicalTenantEdielIdentity }))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: io.resolveCanonicalActorContext }))
vi.mock('@/lib/ediel/testing/agtRuntime', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ediel/testing/agtRuntime')>(), getEdielAgtSupplierRuntime: io.getEdielAgtSupplierRuntime }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'platform-admin' }) }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: io.getOperationalCompanyScope }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', async importOriginal => ({ ...await importOriginal<typeof import('next/navigation')>(), redirect: io.redirect }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => fakeTable(table), rpc: vi.fn() } }))

// Minimal chainable Supabase double: records writes; reads find nothing.
function fakeTable(table: string) {
  let payload: Record<string, unknown> | null = null
  const result = () => ({ data: payload ? { id: `${table}-1`, ...payload } : null, error: null })
  const chain: Record<string, unknown> = new Proxy({}, {
    get(_target, property) {
      if (property === 'then') return (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null })
      if (property === 'insert' || property === 'update' || property === 'upsert') {
        return (value: Record<string, unknown>) => { payload = value; io.inserts.push({ table, payload: value }); return chain }
      }
      if (property === 'single') return async () => result()
      if (property === 'maybeSingle') return async () => (payload ? result() : { data: null, error: null })
      return () => chain
    },
  })
  return chain
}

// Synthetic ids. 30001 stands for whichever platform actor the relation names.
const OMBUD = '30001'
const SUPPLIER = '12345'
const identity = (represented: boolean, legal = SUPPLIER) => ({
  companyId: 'company-a', environment: 'test', legalActorId: 'legal-actor', legalEdielId: legal,
  transportActorId: represented ? 'ombud-actor' : 'legal-actor', transportEdielId: represented ? OMBUD : legal,
  roleCodes: ['electricity_supplier'], representedByTransportAgent: represented, transportRelationId: represented ? 'relation' : null,
})

beforeEach(() => {
  vi.clearAllMocks()
  io.inserts.length = 0
  io.resolveCanonicalTenantEdielIdentity.mockResolvedValue(identity(true))
  io.getOperationalCompanyScope.mockResolvedValue({ companyId: 'company-a' })
})

describe('TGT constants', () => {
  it('own no platform sender identity', () => {
    expect(Object.keys(fileEngineConstants)).not.toEqual(expect.arrayContaining(['GRIDEX_TGT_EDIEL_ID']))
    expect(Object.keys(fileEngineConstants)).not.toEqual(expect.arrayContaining(['GRIDEX_EDIEL_ID']))
    expect(Object.values(fileEngineConstants)).not.toContain('92825')
    expect(Object.values(fileEngineConstants)).not.toContain('21660')
  })
})

describe('AGT actor guard', () => {
  function canonicalActor(legal: string) {
    io.resolveCanonicalActorContext.mockResolvedValue({ legalActorEdielId: legal, senderEdielId: legal, senderName: 'Leverantör',
      actor: { actor_ediel_id: legal, sender_name: 'Leverantör' }, mailbox: 'agt', smtpFromEmail: null })
    io.getEdielAgtSupplierRuntime.mockResolvedValue({ actor: { actor_ediel_id: legal, sender_name: 'Leverantör', notes: null },
      prodat: { profile: { sender_sub_address: 'PRODAT', receiver_sub_address: 'PRODAT', receiver_ediel_id: '91100', application_reference: '23-DDQ-PRODAT' }, route: { target_email: '91100@ediel.se' } },
      systemTestSettings: { testPortalEdielId: '91100', testPortalEmail: '91100@ediel.se', defaultReceiverSubaddress: 'PRODAT' } })
  }
  const actorIssue = (issues: Array<{ code: string }>) => issues.find(issue => issue.code === 'agt_actor_not_tenant_legal_identity')

  it('rejects any AGT sender that is not the tenant legal identity', async () => {
    canonicalActor(SUPPLIER)
    for (const foreign of ['92825', OMBUD, '54321']) {
      const readiness = await getEdielAgtReadiness({ companyId: 'company-a', actorEdielId: foreign, balanceResponsibleEdielId: '11111' })
      expect(actorIssue(readiness.issues)).toMatchObject({ severity: 'error' })
      expect(readiness.isReadyForAgt).toBe(false)
    }
    expect(io.resolveCanonicalActorContext).toHaveBeenCalledWith('test', 'company-a')
  })

  it('accepts the tenant legal identity read from its canonical actor, whatever its value', async () => {
    for (const legal of [SUPPLIER, '92825']) {
      canonicalActor(legal)
      const readiness = await getEdielAgtReadiness({ companyId: 'company-a', balanceResponsibleEdielId: '11111' })
      expect(readiness.actor).toMatchObject({ actorEdielId: legal, tenantLegalEdielId: legal })
      expect(actorIssue(readiness.issues)).toBeUndefined()
    }
  })
})

describe('TGT route profile sender', () => {
  async function graph() {
    await createEdielPortalTestCustomerGraph({ from: (table: string) => fakeTable(table) } as unknown as SupabaseClient, {
      actorUserId: 'actor', companyId: 'company-a', testSuite: 'PRODAT', roleCode: 'supplier', testCaseCode: 'S1.1.1',
      agreementStartDateTime: '202611010000', powerOfAttorneyReference: 'POA-1', customerName: 'Test Kund',
      // Synthetic personal identity number with a valid check digit.
      customerPersonalNumber: '199001012385', customerEmail: 'kund@example.invalid', facilityId: '735999888000000017', gridAreaId: 'TES',
    }).catch(() => undefined)
    return io.inserts.find(write => write.table === 'ediel_route_profiles')?.payload
  }

  it('uses the company transport identity instead of a platform literal', async () => {
    io.resolveCanonicalTenantEdielIdentity.mockResolvedValue(identity(false))
    const profile = await graph()
    expect(io.resolveCanonicalTenantEdielIdentity).toHaveBeenCalledWith({ companyId: 'company-a', environment: 'test' })
    expect(profile).toMatchObject({ company_id: 'company-a', sender_ediel_id: SUPPLIER })
    expect(String(profile?.notes)).toContain(`${SUPPLIER}:ZZ:PRODAT`)
    expect(JSON.stringify(profile)).not.toContain('92825')
  })

  it('writes no route profile when the company identity cannot be resolved', async () => {
    io.resolveCanonicalTenantEdielIdentity.mockRejectedValue(new Error('tenant_ediel_profile_not_enabled:company-a:test'))
    expect(await graph()).toBeUndefined()
  })
})

describe('certificate ombud metadata', () => {
  async function register(ombudEdielId?: string) {
    const form = new FormData()
    form.set('environment', 'production')
    form.set('certificateUsage', 'inbound_private')
    form.set('ownerEdielId', SUPPLIER)
    form.set('p12SecretReference', 'env:EDIEL_PRODUCTION_SMIME_P12_BASE64')
    form.set('passwordSecretReference', 'env:EDIEL_PRODUCTION_SMIME_P12_PASSWORD')
    if (ombudEdielId !== undefined) form.set('ombudEdielId', ombudEdielId)
    await expect(importEdielP12CertificateAction(form)).rejects.toThrow('certStatus=success')
    return io.inserts.find(write => write.table === 'ediel_certificates')?.payload.metadata as Record<string, unknown>
  }

  it('reads the ombud from the selected company transport-agent relation', async () => {
    const metadata = await register()
    expect(io.resolveCanonicalTenantEdielIdentity).toHaveBeenCalledWith({ companyId: 'company-a', environment: 'production' })
    expect(metadata).toMatchObject({ ombudEdielId: OMBUD, actorIdentityModel: 'tenant_ediel_id_via_div3rsa_ombud' })
  })

  it.each([
    ['a company that sends as itself', () => io.resolveCanonicalTenantEdielIdentity.mockResolvedValue(identity(false))],
    ['no selected company', () => io.getOperationalCompanyScope.mockResolvedValue({ companyId: null })],
    ['an unresolvable identity', () => io.resolveCanonicalTenantEdielIdentity.mockRejectedValue(new Error('tenant_ediel_profile_not_enabled'))],
  ])('asserts no ombud for %s', async (_label, arrange) => {
    arrange()
    const metadata = await register()
    expect(metadata).toMatchObject({ ombudEdielId: null, actorIdentityModel: 'direct_actor_ediel_id' })
    expect(JSON.stringify(metadata)).not.toContain('21660')
  })

  it('keeps an explicitly entered ombud', async () => {
    const metadata = await register('40002')
    expect(metadata).toMatchObject({ ombudEdielId: '40002' })
    expect(io.resolveCanonicalTenantEdielIdentity).not.toHaveBeenCalled()
  })
})
