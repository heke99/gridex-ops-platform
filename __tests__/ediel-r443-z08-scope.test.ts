import { describe, expect, it, vi } from 'vitest'
import { buildSupplyRescissionDraft } from '@/lib/ediel/intent/renderers/supplyRescission'
import { buildBilateralClosureDraft } from '@/lib/ediel/intent/renderers/bilateralClosure'

// Isolate intent binding between route qualification and version selection.
vi.mock('@/lib/ediel/production/supplyRescissionOperation', () => ({ assertSupplyRescissionRoute: vi.fn() }))
vi.mock('@/lib/ediel/production/bilateralProdatClosureOperation', () => ({ assertBilateralClosureRoute: vi.fn() }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({
  resolveCanonicalOutboundVersion: () => { throw Error('version_lookup') },
}))

describe.each(['H', 'LK'])('Z08%s saved intent', subtype => {
  const h = subtype === 'H'
  const render = h ? buildSupplyRescissionDraft : buildBilateralClosureDraft
  const key = h ? 'supplyRescissionMandateId' : 'bilateralClosureOperationId'
  const payload = { actorRole: 'supplier', transactionSubtype: subtype, [key]: 'operation' }
  const routeContext = {
    senderEdielId: '21660', receiverEdielId: '54321', applicationReference: '23-DDQ-PRODAT',
    route: { id: 'route' }, routeRuntime: { route_profile_id: 'profile' },
    senderSubAddress: 'SEND', receiverSubAddress: 'BASE', receiverMessageSubAddress: 'MSG',
  }
  const basis = {
    owner: h ? 'immutable-national-supply-rescission-mandate-v1' : 'immutable-bilateral-prodat-closure-operation-v1',
    actorUserId: 'actor', companyId: 'company', environment: 'test', lineItemReference: 'line',
    customerId: 'customer', siteId: 'site', pointId: 'point', gridArea: 'TES',
    [h ? 'mandateId' : 'operationId']: 'operation',
  }
  const intent = {
    operationId: 'operation', companyId: 'company', environment: 'test', transactionReference: 'line',
    customerId: 'customer', customerSiteId: 'site', meteringPointId: 'point', gridAreaCode: 'TES',
    messageCode: 'Z08', messageFamily: 'PRODAT', market: 'electricity', direction: 'outbound',
    businessProcess: 'supplier_switch', senderEdielId: '21660', receiverEdielId: '54321',
    applicationReference: '23-DDQ-PRODAT', senderSubaddress: 'SEND', receiverSubaddress: 'MSG',
    communicationRouteId: 'route', routeProfileId: 'profile', payload,
  }
  const run = (changes = {}, actorUserId = 'actor', route: unknown = routeContext) =>
    render({ actorUserId, basis, routeContext: route, intent: { ...intent, ...changes } } as never)
  const mismatch = h ? 'supply_rescission_render_intent_mismatch' : 'bilateral_closure_render_intent_mismatch'
  it('uses the message-specific address when present', async () => {
    await expect(run()).rejects.toThrow('version_lookup')
    await expect(run({ receiverSubaddress: 'BASE' }, 'actor', { ...routeContext, receiverMessageSubAddress: null }))
      .rejects.toThrow('version_lookup')
  })
  it.each(Object.keys(intent))('blocks a different %s', async field => {
    await expect(run({ [field]: field === 'receiverSubaddress' ? 'BASE' : 'other' })).rejects.toThrow(mismatch)
  })
  it.each(Object.keys(payload))('binds payload.%s', async field => {
    await expect(run({ payload: { ...payload, [field]: 'other' } })).rejects.toThrow(mismatch)
  })
  it('binds the caller to the freshly qualified actor', async () => {
    await expect(run({}, 'other')).rejects.toThrow(mismatch)
  })
})
