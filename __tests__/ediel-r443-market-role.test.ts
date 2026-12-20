import { resolveVerifiedUtiltsApplicationReference } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import {expect, it, vi} from 'vitest'
import {processActorRole} from '@/lib/ediel/core/marketRole'
import { assertOutboundActorIdentity } from '@/lib/ediel/core/outboundExecutionContext'
const supplier = 'supplier', esco = 'energy_service_company'
it('binds only listed DDQ/DGI field 311 values and keeps legacy family references', () => {
  for (const value of [
    '23-DDQ-E66-S',
    '23-DDQ-E66-T',
    '23-DDQ-E31-S',
    '23-DDQ-E31-T',
    '23-DDQ-S02-S',
    '23-DDQ-S03-S',
    '23-DDQ-S05-S',
    '23-DDQ-S07-S',
    '23-DDQ-S07-T',
    '23-DDQ-PRODAT',
    '23-DDQ-UTILTS',
  ])
    expect(processActorRole(value), value).toBe(supplier)
  for (const value of ['23-DGI-E66-T', ' 23-dgi-e66-s ', '23-DGI-PRODAT', '23-DGI-UTILTS'])
    expect(processActorRole(value), value).toBe(esco)
  for (const value of [
    '23-DGI-S02-S',
    '23-DDQ-S02-T',
    '23-DDQ-E66',
    '23-DDQ-UNKNOWN',
    '23-DDQ-E73-T',
    '23-DDQ-E66-T-extra',
    '23-DEC-E66-S',
    '23-DGI-E66-X',
    '23-DDQ-S05-OTHER',
    null,
  ])
    expect(processActorRole(value), String(value)).toBeNull()
})

const ports = vi.hoisted(() => ({ profile: vi.fn(), identity: vi.fn() }))
vi.mock('@/lib/ediel/config', () => ({ getActiveEdielActorSettings: ports.profile }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ resolveCanonicalTenantEdielIdentity: ports.identity }))

it.each([
  ['23-DDQ-E66-S', supplier, 'electricity_supplier', esco],
  ['23-DGI-E66-T', esco, esco, 'electricity_supplier'],
])('E15 requires the selected market role for %s even with a common agent', async (applicationReference, role, allowed, denied) => {
  const draft = { actorUserId: 'operator', companyId: 'company', environment: 'test', direction: 'outbound',
    messageStandard: 'edifact', messageFamily: 'UTILTS', messageCode: 'E66', applicationReference, senderEdielId: 'agent' } as const
  ports.profile.mockResolvedValue({ actor_role: role, ediel_id: 'legal' })
  const identity = { legalEdielId: 'legal', transportEdielId: 'agent', representedByTransportAgent: true }
  ports.identity.mockResolvedValue({ ...identity, roleCodes: [denied] })
  await expect(assertOutboundActorIdentity(draft)).rejects.toThrow('canonical_actor_market_role_missing:' + role)
  ports.identity.mockResolvedValue({ ...identity, roleCodes: [allowed] })
  await expect(assertOutboundActorIdentity(draft)).resolves.toMatchObject({ actorRole: role, legalActorEdielId: 'legal', senderEdielId: 'agent' })
  expect(ports.profile).toHaveBeenLastCalledWith('test', 'company', role)
  expect(ports.identity).toHaveBeenLastCalledWith({companyId: 'company', environment: 'test'})
  await expect(assertOutboundActorIdentity({...draft, senderEdielId: 'legal'})).rejects.toThrow('canonical_outbound_sender_identity_mismatch')
})

// UTILTS-MOTT-311-BPI, U 25.A-5 §3.7. A receive-only reference is not a sending profile.
it.each(['A01', 'A05', 'A06', 'A08', 'A17', 'A27', 'A40', 'A47', 'A51', 'A52', 'Z05'])(
  'E15 accepts S05 %s on receipt only from the Stockholm effective date', async suffix => {
    const applicationReference = '23-DDQ-S05-' + suffix
    const input = { messageCode: 'S05', applicationReference }
    const resolve = (mottagenVid?: string) => resolveVerifiedUtiltsApplicationReference({ ...input, mottagenVid })
    expect(() => resolve('2026-09-30T21:59:59Z')).toThrow('utilts_application_reference_not_allowed')
    expect(resolve('2026-09-30T22:00:00Z')).toBe(applicationReference)
    expect(() => resolve()).toThrow('utilts_application_reference_not_allowed')
    ports.profile.mockClear()
    ports.identity.mockClear()
    await expect(assertOutboundActorIdentity({
      ...input, actorUserId: 'operator', companyId: 'company', environment: 'test', direction: 'outbound',
      messageStandard: 'edifact', messageFamily: 'UTILTS', senderEdielId: 'agent',
    })).rejects.toThrow('canonical_outbound_process_role_unresolved:UTILTS:S05')
    expect(ports.profile).not.toHaveBeenCalled()
    expect(ports.identity).not.toHaveBeenCalled()
  },
)

it.each(['23-DDQ-S05-Z12', '23-DGI-S05-A01', '23-DDQ-S05-A01-X'])(
  'E15 rejects unlisted S05 reference %s even in the receiving period', applicationReference => {
    expect(() => resolveVerifiedUtiltsApplicationReference({
      messageCode: 'S05', applicationReference, mottagenVid: '2026-10-21T12:00:00Z',
    })).toThrow('utilts_application_reference_not_allowed')
  },
)

it('rejects non-string field 311 without converting it into a listed reference', () => {
  for (const invalid of [['23-DDQ-E66-S'], { toString: () => '23-DGI-E66-T' }]) {
    expect(processActorRole(invalid as unknown as string)).toBeNull()
  }
})
