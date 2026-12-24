// r4456: SV.10, D43.1, R21
import { expect, it, vi } from 'vitest'
import { reviewSharingProfile, type SharingProof, type SharingTransaction } from '@/lib/ediel/energySharing/profileReview'
import { prepareSModeRequest } from '@/lib/ediel/energySharing/sMode'

const midnight = '2027-03-31T22:00:00Z'

function request(start: string, networkStart: string | null, at = midnight, tenant = 'own') {
  const scope = { tenant, principal: '12345', counterpart: '54321', point: 'point', reference: 'ref', environment: 'test' } as const
  const requested = start.replaceAll('-', '') + '0000'
  const proof: SharingProof = {
    scope, direction: 'E17', source: 'verified', at, profile: 'Z13S', edition: 'P27', role: 'DGI',
    purpose: 'energy_sharing', quarter: true, partyAndMandateVerified: true, communicationVerified: true,
    permissionBasisVerified: true, agreement: 'agreement', grid: 'AAA', schedule: { frequency: 'W', product: '8716867000030' },
    permission: 'permission', customerKind: 'individual', customerPurpose: 'B71', requested, fixedEnd: null,
    relationStart: requested, decisionTime: '202704010000', original: 'Z13S', networkStart,
  }
  const tx: SharingTransaction = { profile: 'Z13S', at, fields: {
    207: scope.principal, 208: scope.counterpart, 223: 'S19', 226: scope.reference, 222: 'W',
    506: '8716867000030', 513: 'E17', 217: 'Z04', 261: 'agreement', 302: requested, 323: 'B71',
  } }
  return { scope, tx, proof, companyId: tenant, actorUserId: 'staff', caseId: 'case', environment: scope.environment }
}

it.each([
  ['2027-01-01', '2026-01-01', midnight],
  ['2027-03-15', '2027-03-15', midnight],
  ['2027-04-01', '2027-03-15', midnight],
  ['2028-04-01', '2027-02-01', '2031-03-31T22:00:00Z'],
])('SV.10 tillåter gränsdag %s med nätavtal %s vid %s', (start, network, at) => {
  const { scope, tx, proof } = request(start, network, at)
  expect(reviewSharingProfile(scope, tx, proof)).toMatchObject({
    status: 'continue_checks', reason: 'D43.1', canSend: false, grantAccess: false, externalCode: null,
  })
})

it.each([
  ['2026-12-31', '2026-01-01', midnight],
  ['2027-03-14', '2027-03-15', midnight],
  ['2028-03-31', '2027-02-01', '2031-03-31T22:00:00Z'],
  ['2027-04-01', null, midnight],
  ['2027-04-01', '2027-02-29', midnight],
])('SV.10 utreder %s med nätavtal %s vid %s före registrering', async (start, network, at) => {
  const rpc = vi.fn(async () => ({ data: {}, error: null }))
  const result = await prepareSModeRequest(rpc, request(start!, network, at!))
  expect(result).toMatchObject({ result: 'investigate', review: { status: 'investigate', canSend: false, grantAccess: false } })
  expect(rpc).not.toHaveBeenCalled()
})

it('SV.10 framtida start kan sparas för väntan men ger ingen sändningsrätt', async () => {
  const rpc = vi.fn(async () => ({ data: {}, error: null }))
  const result = await prepareSModeRequest(rpc, request('2027-04-02', '2027-01-01'))
  expect(result).toMatchObject({
    result: 'recorded', review: { status: 'continue_checks', canSend: false, sendDay: '2027-04-02' },
  })
  expect(rpc).toHaveBeenCalledExactlyOnceWith('gridex_ediel_smode_prepare_z13s_v1', expect.objectContaining({ p_company_id: 'own' }))
})

it.each(['own', 'client-1', 'client-2'])('SV.10 godtar bara eget prövat underlag i %s', tenant => {
  const { scope, tx, proof } = request('2027-03-31', '2027-02-01', midnight, tenant)
  expect(reviewSharingProfile(scope, tx, proof)).toMatchObject({ status: 'continue_checks', canSend: false })
  expect(reviewSharingProfile(scope, tx, { ...proof, permissionBasisVerified: false })).toMatchObject({ status: 'investigate' })
  expect(reviewSharingProfile(scope, tx, { ...proof, scope: { ...scope, tenant: tenant + '-foreign' } })).toMatchObject({ status: 'investigate' })
  expect(reviewSharingProfile(scope, tx, { ...proof, requested: '202704010000' })).toMatchObject({ status: 'investigate' })
})
