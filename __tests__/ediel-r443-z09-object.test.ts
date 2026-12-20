import { describe, expect, it, vi } from 'vitest'
import { buildMeteringMethodChangeDraft } from '@/lib/ediel/intent/renderers/meteringMethodChange'
import { buildProductionContractDraft } from '@/lib/ediel/intent/renderers/productionContract'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26A' }))

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
type Variant = 'D' | 'F' | 'G'

function build(subtype: Variant, override: Record<string, unknown> = {}) {
  const basis = {
    status: 'authorized', companyId: id(1), environment: 'test', eventId: id(2), supplyPeriodId: id(3),
    supplyStateVersion: 4, supplySourceMessageId: id(4), customerId: id(5), meteringPointId: id(6),
    legalActorId: id(7), legalSenderId: '12345', legalReceiverId: '54321', siteId: id(8), subtype,
    reason: subtype === 'F' ? 'E64' : subtype === 'G' ? 'E32' : 'Z70', method: subtype === 'F' ? 'Z04' : 'Z03',
    contractId: id(9), contractRevision: 'REV1', contractReference: 'AGREEMENT', eventKind: 'signed', boundaryAt: '2027-06-11T00:00:00+02:00', pointId: '735999888000000017', identityAgency: '9',
    gridArea: 'TES', effectiveAt: '2027-06-11T00:00:00+02:00', sourceReference: 'EVENT',
    sourceVersion: 'fixture', sourceDigest: 'b'.repeat(64), brpEdielId: '11111', ...override,
  }
  const intent = { id: id(10), companyId: id(1), environment: 'test', applicationReference: '23-DDQ-PRODAT',
    interchangeReference: 'IC', messageReference: '1', transactionReference: 'CASE', routeProfileId: id(11),
    meteringPointId: '735123456789012345', gridAreaCode: 'OLD' }
  const routeContext = { companyId: id(1), environment: 'test', actor: { actor: { id: id(17) },
    tenantIdentity: { legalActorId: id(7) }, legalActorEdielId: '12345', marketRoles: ['electricity_supplier'] },
    senderEdielId: '99111', receiverEdielId: '54321', applicationReference: intent.applicationReference,
    senderSubAddress: null, receiverSubAddress: null, receiverMessageSubAddress: null, mailbox: null, receiverEmail: 'network@example.invalid',
    route: { id: id(12) }, routeRuntime: { route_profile_id: id(11) } }
  const input = { basis, intent, routeContext, actorUserId: id(20), outboundRequestId: id(21) }
  // Synthetic rows omit unrelated DB columns.
  return subtype === 'D'
    ? buildProductionContractDraft(input as unknown as Parameters<typeof buildProductionContractDraft>[0])
    : buildMeteringMethodChangeDraft(input as unknown as Parameters<typeof buildMeteringMethodChangeDraft>[0])
}

describe.each(['D', 'F', 'G'] as const)('Z09%s required point and area', subtype => {
  it('uses the selected source even with stale intent fields', async () => {
    const { draft } = await build(subtype)
    expect(draft.rawPayload).toContain("LIN+1++735999888000000017:::9'")
    expect(draft.rawPayload).toContain("RFF+Z05:TES'")
  })

  for (const field of ['pointId', 'gridArea'] as const) {
    it.each(['', '  ', null, undefined])('rejects missing ' + field + ' (%j) before rendering', async value => {
      await expect(build(subtype, { [field]: value })).rejects.toThrow('prodat_z09_object_required:' + field)
    })
  }
})
