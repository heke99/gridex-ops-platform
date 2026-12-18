import { afterEach, expect, it, vi } from 'vitest'
import { buildServicePermissionDraft } from '@/lib/ediel/intent/renderers/servicePermission'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'

const renderProdat = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/prodat/engine', () => ({ renderProdat }))
afterEach(() => {
  expect(renderProdat).not.toHaveBeenCalled()
  renderProdat.mockClear()
})
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26A' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

type Input = Parameters<typeof buildServicePermissionDraft>[0]
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
function fixture(code: 'Z13' | 'Z18', mode: 'V' | 'VH' = 'V') {
  const end = code === 'Z18'
  const basis: ServicePermissionOriginBasis = {
    status: 'authorized', companyId: id(1), assignmentId: id(2), assignmentVersion: 1, scopeBasisVersion: 1,
    permissionId: id(3), permissionStateVersion: 0, code, environment: 'test', providerActorId: id(4),
    dsoActorId: id(5), legalSenderId: '21660', legalReceiverId: '54321', customerId: id(6),
    customer: { org_number: '5560360793', company_name: 'Synthetic Customer', country: 'SE' },
    mode, requestedMethod: 'Z04', agreementReference: 'AGREEMENT', purposeCode: 'B72', frequency: 'D',
    reportingTerm: 'bounded', customerClassification: 'nonprivate', terminationReason: end ? 'B77' : null,
    evidenceId: id(7), evidenceSha256: 'a'.repeat(64), evidenceVersion: 'FIXTURE', li: end ? 'LI' : null,
    objects: [{ point: end ? '735999888000000017' : null, permissionId: end ? 'PERM' : null,
      product: '8716867000030', gridArea: 'TES', reportStart: '2026-09-01T00:00:00+01:00',
      reportEnd: '2027-01-01T00:00:00+01:00', permissionEnd: '2027-05-01T00:00:00+02:00' }],
  }
  const routeContext = { companyId: id(1), environment: 'test', actor: { tenantIdentity: { legalActorId: id(4) },
    legalActorEdielId: '21660' }, senderEdielId: '99111', receiverEdielId: '54321',
    applicationReference: '23-DGI-PRODAT', route: { id: id(10) }, routeRuntime: { route_profile_id: id(9) } }
  const intent = { id: id(8), companyId: id(1), applicationReference: routeContext.applicationReference,
    messageCode: code, interchangeReference: 'IC', messageReference: '1', transactionReference: 'LI',
    payload: { externalReference: 'DOC', authorizationReference: 'AGREEMENT' } }
  return { basis, routeContext, intent, actorUserId: id(11), outboundRequestId: id(12) } as unknown as Input
}

it.each(['V', 'VH'] as const)('Z13%s requires frequency and a product on every object', async mode => {
  const f = fixture('Z13', mode)
  f.basis.frequency = ' '
  await expect(buildServicePermissionDraft(f)).rejects.toThrow('ediel_permission_source_frequency_required')
  f.basis.frequency = 'D'
  f.basis.objects[0].product = ' '
  await expect(buildServicePermissionDraft(f)).rejects.toThrow('ediel_permission_source_product_required')
  f.basis.objects[0].product = fixture('Z13', mode).basis.objects[0].product
  f.basis.objects.push({ ...f.basis.objects[0], product: '' })
  await expect(buildServicePermissionDraft(f)).rejects.toThrow('ediel_permission_source_product_required')
})

it.each(['point', 'gridArea'] as const)('Z18V checks the last object for missing %s', async field => {
  const f = fixture('Z18')
  f.basis.objects.push({ ...f.basis.objects[0], [field]: null })
  await expect(buildServicePermissionDraft(f)).rejects.toThrow('ediel_permission_source_object_required')
})

it('Z18V requires a termination reason', async () => {
  const f = fixture('Z18')
  f.basis.terminationReason = null
  await expect(buildServicePermissionDraft(f)).rejects.toThrow('ediel_permission_source_termination_required')
})
