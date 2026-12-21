// R21 / D43.1. Independent component boundaries. The queue receives already
// prepared synthetic messages. No automatic DGI origination or activation is
// assumed. Real queue + outbox writer, finite message and persistence ports.
import { expect, it, vi } from 'vitest'
import { reviewSharingProfile, type SharingProof, type SharingTransaction } from '@/lib/ediel/energySharing/profileReview'
import { queuePreparedEdielMessage } from '@/lib/ediel/flows/shared'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

const io = vi.hoisted(() => ({ update: vi.fn(), event: vi.fn(), provider: vi.fn(), tenant: vi.fn() }))
vi.mock('@/lib/ediel/core/kernel', () => ({}))
vi.mock('@/lib/ediel/db', () => ({ updateEdielMessageStatus: io.update, createEdielMessageEvent: io.event }))
vi.mock('@/lib/cis/db', () => ({ applyEdielOutboundProviderStatus: io.provider }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: io.tenant }))

const tenant = 'company-A'
const cases = [
  ['2027-03-31T21:59:59Z', 'P26', 'Z13V', 'S17', 'MARCH', '202704010000', '202705010000'],
  ['2027-03-31T22:00:00Z', 'P27', 'Z13S', 'S19', 'APRIL', '202705010000', '202706010000'],
] as const
const requests = cases.map(([at, edition, profile, subtype, reference, requested, fixedEnd]) => {
  const scope = { tenant, principal: '11111', counterpart: '22222', point: '735123456789012345', reference, environment: 'test' as const }
  const proof: SharingProof = {
    scope, source: 'source-' + reference, direction: 'E17', at, edition, profile, original: profile, role: 'DGI',
    purpose: 'energy_sharing', quarter: true, partyAndMandateVerified: true, communicationVerified: true,
    permissionBasisVerified: true, permission: 'right-' + reference, agreement: 'agreement-' + reference,
    grid: 'AAA', schedule: { frequency: 'W', product: '8716867000030' }, customerKind: 'individual',
    customerPurpose: 'B71', requested, fixedEnd, relationStart: requested, decisionTime: requested,
  }
  const tx: SharingTransaction = { at, profile, fields: {
    207: '11111', 208: '22222', 217: 'Z04', 222: 'W', 223: subtype, 226: reference, 261: 'agreement-' + reference,
    302: requested, 321: fixedEnd, 323: 'B71', 506: '8716867000030', 513: 'E17',
  } }
  return { scope, proof, tx }
})

it('R21 checks both Stockholm editions, separate F226, parties and periods without granting transport', () => {
  for (const [index, { scope, tx, proof }] of requests.entries()) {
    const other = requests[1 - index].proof
    const review = (basis: SharingProof) => reviewSharingProfile(scope, tx, basis)
    expect(review(proof)).toMatchObject({ status: 'continue_checks', reason: 'D43.1', canSend: false, grantAccess: false })
    for (const crossed of [other, { ...proof, scope: other.scope }, { ...proof, requested: other.requested },
      { ...proof, fixedEnd: other.fixedEnd }, { ...proof, agreement: other.agreement }, { ...proof, edition: other.edition },
      { ...proof, scope: { ...scope, principal: '33333' } }, { ...proof, scope: { ...scope, tenant: 'company-B' } }]) {
      expect(review(crossed)).toMatchObject({ status: 'investigate', canSend: false, grantAccess: false })
    }
    expect(() => resolveCanonicalEdielPolicy({
      family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', referenceDate: stockholmDateForInstant(tx.at),
      requestedCapability: 'energy_sharing', subtypeOrReasonCode: tx.fields[223], applicationReference: '23-DGI-PRODAT',
    })).toThrow(/ediel_energy_sharing_activation_held/)
  }
})

it('R21 creating a second prepared Z13 at Stockholm midnight leaves the first outbox entry untouched', async () => {
  const rows: Record<string, unknown>[] = []
  io.tenant.mockImplementation((company: string) => ({
    from(table: string) {
      expect([company, table]).toEqual([tenant, 'ediel_outbox'])
      return {
        upsert(row: Record<string, unknown>, options: unknown) {
          expect(options).toEqual({ onConflict: 'lock_key', ignoreDuplicates: true })
          expect(rows.some(prior => prior.lock_key === row.lock_key)).toBe(false)
          const data = { ...row, id: 'outbox-' + rows.length }
          rows.push(data)
          return { select: () => ({ maybeSingle: async () => ({ data, error: null }) }) }
        },
      }
    },
  }))
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (const { tx, scope } of requests) {
      vi.setSystemTime(new Date(tx.at))
      const id = 'message-' + scope.reference
      io.update.mockResolvedValueOnce({ id, company_id: tenant, direction: 'outbound', environment: 'test',
        message_family: 'PRODAT', message_code: 'Z13', status: 'queued', message_intent: 'energy_sharing' })
      await queuePreparedEdielMessage({ actorUserId: 'actor', messageId: id,
        intentId: 'intent-' + scope.reference, outboundRequestId: 'request-' + scope.reference })
      if (rows.length === 1) rows[0].status = 'sent' // Simulated prior completion, no external IO.
    }
    expect(rows).toMatchObject([
      { ediel_message_id: 'message-MARCH', intent_id: 'intent-MARCH', status: 'sent',
        lock_key: 'outbound:request-MARCH:message-MARCH', queued_at: '2027-03-31T21:59:59.000Z' },
      { ediel_message_id: 'message-APRIL', intent_id: 'intent-APRIL', status: 'queued',
        lock_key: 'outbound:request-APRIL:message-APRIL', queued_at: '2027-03-31T22:00:00.000Z' },
    ])
    for (const port of [io.update, io.event]) expect(port.mock.calls.map(([item]) => item.edielMessageId))
      .toEqual(['message-MARCH', 'message-APRIL'])
    expect(io.provider.mock.calls.map(([item]) => [item.companyId, item.outboundRequestId]))
      .toEqual([[tenant, 'request-MARCH'], [tenant, 'request-APRIL']])
  } finally { vi.useRealTimers() }
})

it('R21 verifies each request against its own reporting schedule across the Stockholm edition change', () => {
  for (const { scope, tx, proof } of requests) {
    for (const frequency of ['D', 'W', 'M', 'Q', 'Y']) {
      const matching = { ...proof, schedule: { frequency, product: '8716867000030' } }
      const proposal = { ...tx, fields: { ...tx.fields, 222: frequency } }
      expect(reviewSharingProfile(scope, proposal, matching)).toMatchObject({
        status: 'continue_checks', canSend: false, grantAccess: false, externalCode: null,
      })
      expect(reviewSharingProfile(scope, proposal, { ...matching, schedule: undefined })).toMatchObject({
        status: 'investigate', reason: 'request', canSend: false, grantAccess: false, externalCode: null,
      })
    }
  }
})
