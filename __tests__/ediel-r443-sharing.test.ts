import { reviewApplication } from '@/lib/ediel/rulebook/applicationReview'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { prodatDateState, renderProdatDateField } from '@/lib/ediel/prodat/prodatDateFields'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { describe, expect, it } from 'vitest'
import { reviewSharingProfile, type SharingProof, type SharingTransaction } from '@/lib/ediel/energySharing/profileReview'

const scope = { tenant: 'a', principal: '11111', counterpart: '22222', point: 'point', reference: 'ref', environment: 'test' } as const
const at = '2027-03-31T22:00:00Z'
const start = '202704010000'
const end = '202705010000'
const proof: SharingProof = {
  scope, direction: 'E17', source: 'validated record', at, profile: 'Z13S', edition: 'P27', role: 'DGI',
  purpose: 'energy_sharing', quarter: true, partyAndMandateVerified: true, communicationVerified: true,
  permissionBasisVerified: true, agreement: 'agreement', grid: 'AAA', schedule: { frequency: 'W', product: '8716867000030' }, customerKind: 'individual',
  permission: 'right', customerPurpose: 'B71',
  requested: start, fixedEnd: null, relationStart: start, decisionTime: start,
  original: 'Z13S', termination: { reason: 'B77', time: end, status: 'A75' },
}
const incoming = { 207: scope.counterpart, 208: scope.principal }
const outgoing = { 207: scope.principal, 208: scope.counterpart }
const base = { 223: 'S19', 226: 'ref' }
const request = { ...base, 222: 'W', 506: '8716867000030', ...outgoing, 513: 'E17', 217: 'Z04', 261: 'agreement', 302: start, 323: 'B71' }
const relation = { ...base, 209: 'point', 260: 'AAA', 325: 'right' }
const response = { ...relation, ...incoming, 222: 'W', 506: '8716867000030', 513: 'E17', 217: 'Z04', 302: start, 322: 'A74', 323: 'B71', 326: start, 508: '15:806' }
const closing = { ...relation, ...outgoing, 324: 'B77', 327: end }
function check(profile: SharingTransaction['profile'], fields: SharingTransaction['fields'], change: Partial<SharingProof> = {}, time = at) {
  const result = reviewSharingProfile(scope, { at: time, profile, fields }, { ...proof, profile, at: time, ...change })
  expect(result).toMatchObject({ grantAccess: false, canSend: false, externalCode: null })
  return result
}
describe('D43 DGI component review', () => {
  it.each(['D', 'W', 'M', 'Q', 'Y'])('D43.1 checks the independently requested frequency %s', frequency => {
    const schedule = { frequency, product: '8716867000030' }
    expect(check('Z13S', { ...request, 222: frequency }, { schedule }).status).toBe('continue_checks')
  })
  it.each([{ 222: undefined }, { 506: undefined }, { 222: 'D' }, { 222: 'w' }, { 506: '8716867000031' }])(
    'D43.1 blocks missing or conflicting schedule fields %j', patch => {
      expect(check('Z13S', { ...request, ...patch }).status).toBe('investigate')
    })
  it('D43.1 rejects unsupported codes even when source and proposal agree', () => {
    for (const schedule of [{ frequency: 'X', product: '8716867000030' }, { frequency: 'W', product: 'other' }]) {
      expect(check('Z13S', { ...request, 222: schedule.frequency, 506: schedule.product }, { schedule }).status).toBe('investigate')
    }
    expect(check('Z13S', request, { schedule: undefined }).status).toBe('investigate')
  })
  it('V.D18 requires a known customer category before allowing a missing purpose', () => {
    const fields: SharingTransaction['fields'] = { ...request }
    delete fields[323]
    for (const customerKind of ['individual', undefined] as const) {
      expect(check('Z13S', fields, { customerPurpose: null, customerKind }).status).toBe('investigate')
    }
    expect(check('Z13S', request, { customerKind: undefined }).status).toBe('investigate')
    expect(check('Z13S', fields, { customerPurpose: null, customerKind: 'legal_entity' }).status).toBe('continue_checks')
    expect(check('Z13S', request, { customerPurpose: null, customerKind: 'legal_entity' }).status).toBe('investigate')
  })
  it.each([222, 506])('D43.5 forbids even an empty field %s in Z18S', field => {
    for (const value of ['', request[field as 222 | 506]]) {
      expect(check('Z18S', { ...closing, [field]: value })).toMatchObject({ status: 'investigate', monitorEnd: false })
    }
  })
  // P27 R44.3 faltbeslut, independent of the runtime registry.
  it.each([
    240, 320, 315, 209, 258, 210, 211, 216, 212, 249, 508, 326, 327, 303,
    213, 214, 215, 218, 219, 306, 307, 220, 259, 254, 242, 310, 322, 324,
    224, 225, 308, 260, 319, 325, 229, 231, 232, 'Anläggning', 233, 234, 235, 236,
    237, 'Fakturamottagare', 250, 251, 252, 253, 317, 318, 262,
  ])('Z13S excludes %s even if blank', key => {
    expect(check('Z13S', { ...request, [key]: '' })).toMatchObject({ status: 'investigate', monitorEnd: false })
  })
  it.each([
    240, 320, 315, 258, 210, 211, 302, 321, 216, 212, 249, 508, 303, 213,
    214, 215, 217, 218, 219, 306, 307, 220, 222, 259, 254, 242, 506, 310,
    513, 322, 323, 224, 225, 308, 319, 261, 229, 231, 232, 'Anläggning', 233, 234,
    235, 236, 237, 'Fakturamottagare', 250, 251, 252, 253, 317, 318, 262,
  ])('Z18S excludes %s even if blank', key => {
    expect(check('Z18S', { ...closing, [key]: '' })).toMatchObject({ status: 'investigate', monitorEnd: false })
  })
  it('D43.1 Stockholm transition, separate quarter and purpose proof', () => {
    const march = '2027-03-31T21:59:59Z'
    const old = { ...request, 223: 'S17' }
    expect(check('Z13V', old, { edition: 'P26' }, march).status).toBe('continue_checks')
    expect(check('Z13V', old, { edition: 'P26' }).status).toBe('investigate')
    expect(check('Z13S', request, {}, march).status).toBe('investigate')
    expect(check('Z13S', request).status).toBe('continue_checks')
    expect(check('Z13S', request, { fixedEnd: end }).status).toBe('investigate')
    expect(check('Z13S', { ...request, 321: end }, { fixedEnd: end }).status).toBe('continue_checks')
    expect(check('Z13S', { ...request, 302: '202703310000' }, { requested: '202703310000' })).toMatchObject({ reason: 'Sak.S07', deadline: null })
  })
  it('R21 binds two fresh sharing requests to their own evidence across Stockholm midnight', () => {
    const march = { ...scope, reference: 'march31' }
    const april = { ...scope, reference: 'april1' }
    const before = '2027-03-31T21:59:59Z'
    const first: SharingTransaction = {
      at: before, profile: 'Z13V', fields: { ...request, 223: 'S17', 226: march.reference },
    }
    const second: SharingTransaction = {
      at, profile: 'Z13S', fields: { ...request, 223: 'S19', 226: april.reference },
    }
    const prior: SharingProof = {
      ...proof, scope: march, source: 'march record', at: before, profile: 'Z13V', original: 'Z13V', edition: 'P26',
    }
    const current: SharingProof = { ...proof, scope: april, source: 'april record' }
    const advisory = { canSend: false, grantAccess: false, monitorEnd: false, externalCode: null }
    const accepted = { ...advisory, status: 'continue_checks', reason: 'D43.1' }
    expect(reviewSharingProfile(march, first, prior)).toMatchObject(accepted)
    expect(reviewSharingProfile(april, second, current)).toMatchObject(accepted)

    const held = { ...advisory, status: 'investigate', reason: 'basis' }
    expect(reviewSharingProfile(april, second, prior)).toMatchObject(held)
    expect(reviewSharingProfile(april, second, { ...current, scope: march })).toMatchObject(held)
    expect(reviewSharingProfile(april, second, { ...current, at: before })).toMatchObject(held)
    expect(reviewSharingProfile(april, second, { ...current, scope: { ...april, principal: '33333' } })).toMatchObject(held)
    expect(reviewSharingProfile(april, second, { ...current, partyAndMandateVerified: false })).toMatchObject(held)
    expect(reviewSharingProfile(march, { ...first, at }, { ...prior, at, previousAllowed: true }))
      .toMatchObject({ ...held, reason: 'edition' })
  })
  it('D43.1 checks actor direction and measurement point type', () => {
    expect(check('Z13S', { ...request, ...incoming }).status).toBe('investigate')
    expect(check('Z13S', { ...request, 513: undefined }).status).toBe('investigate')
    expect(check('Z13S', request, { direction: 'E18' }).status).toBe('investigate')
  })
  it.each([209, 260, 322, 324, 325, 326, 327, 508])('D43.1 rejects outbound X %s', key => {
    expect(check('Z13S', { ...request, [key]: '' }).status).toBe('investigate')
  })
  it.each(Object.keys(scope))('binds %s', key => {
    expect(check('Z13S', request, { scope: { ...scope, [key]: 'other' } }).status).toBe('investigate')
  })
  it.each([{ quarter: false }, { role: 'DDQ' }, { permissionBasisVerified: false }, { communicationVerified: false },
    { partyAndMandateVerified: false }, { at: '2027-04-02T00:00:00Z' }, { source: '' }, { purpose: 'history' }] as const)('D43.1 requires independent basis %j', patch => {
    expect(check('Z13S', request, patch).status).toBe('investigate')
  })
  it('D43.2 matches original and observes incoming X', () => {
    expect(check('Z14S', { ...response, 327: end })).toMatchObject({ status: 'continue_checks', ignored: ['327'] })
    expect(check('Z14S', response, { original: 'Z13VH' }).status).toBe('investigate')
  })
  it.each(Object.keys(response))('D43.2 checks %s', key => {
    expect(check('Z14S', { ...response, [key]: 'bad' }).status).toBe('investigate')
  })
  it('D43.2 previous version requires dated exception and correlation', () => {
    const old = { ...response, 223: 'S17' }
    const p = { edition: 'P26', original: 'Z13V', previousAllowed: true } as const
    expect(check('Z14V', old, p, '2027-04-14T21:59:59Z').status).toBe('continue_checks')
    expect(check('Z14V', old, p, '2027-04-14T22:00:00Z').status).toBe('investigate')
    expect(check('Z14V', old, { ...p, previousAllowed: false }).status).toBe('investigate')
  })
  it('D43.3 denial stays denied independently of technical acknowledgement', () => {
    const no = { ...base, ...incoming, 223: 'Z96', 322: 'A13' }
    expect(check('Z14N', no, { denial: 'active_no' }).status).toBe('denied')
    expect(check('Z14N', no).status).toBe('investigate')
    expect(check('Z14N', { ...no, 223: 'S19' }, { denial: 'active_no' }).status).toBe('investigate')
    expect(check('Z14N', { ...no, 322: 'A76' }, { denial: 'verified_21_days_without_approval' }).status).toBe('denied')
  })
  it('D43.4–5 limits termination to verified relation and monitors own end', () => {
    expect(check('Z15S', { ...closing, ...incoming, 322: 'A75' }).status).toBe('continue_checks')
    expect(check('Z15S', { ...closing, ...incoming, 322: 'A74' }).status).toBe('investigate')
    expect(check('Z18S', closing)).toMatchObject({ status: 'continue_checks', monitorEnd: true })
    for (const reason of ['ABC', 'E37']) {
      const evidence = { termination: { reason, time: end, status: 'A75' } } as const
      expect(check('Z18S', { ...closing, 324: reason }, evidence).status).toBe('investigate')
      expect(check('Z15S', { ...closing, ...incoming, 324: reason, 322: 'A75' }, evidence).status)
        .toBe(reason === 'E37' ? 'continue_checks' : 'investigate')
    }
    for (const patch of [{ 513: 'E17' }, { 322: 'A74' }, { 217: 'Z04' }, { 508: '15:806' }, { 325: 'other' }, { 327: '202702300000' }, { 324: '' }]) {
      expect(check('Z18S', { ...closing, ...patch }).status).toBe('investigate')
    }
  })
  it('D43.6 keeps a positive VH profile separate from retroactive and prospective S19 at the same point', () => {
    const vh = { ...scope, reference: 'history-1' }
    const historical = '202701010000'
    const historyBasis: SharingProof = {
      ...proof, scope: vh, source: 'history record', permission: 'history right', purpose: 'history',
      profile: 'Z13VH', original: 'Z13VH', requested: historical, fixedEnd: start,
      history: { method: 'Z04', period: '15:806' },
    }
    const interval = { 223: 'S18', 226: vh.reference, 302: historical, 321: start }
    const noRights = { grantAccess: false, canSend: false, externalCode: null }
    for (const profile of ['Z13VH', 'Z14VH'] as const) {
      const fields = profile === 'Z13VH' ? { ...request, ...interval }
        : { ...response, ...interval, 325: 'history right' }
      expect(reviewSharingProfile(vh, { profile, at, fields }, { ...historyBasis, profile }))
        .toMatchObject({ ...noRights, status: 'continue_checks', reason: 'D43.6' })
    }
    const k02 = '2027-04-04T10:00:00+02:00'
    for (const [requested, status] of [['202612310000', 'investigate'], ['202704050000', 'continue_checks']] as const) {
      const sharing = { ...scope, reference: 'share-' + requested }
      const fields = { ...request, 226: sharing.reference, 302: requested }
      const sentAt = '2027-04-04T09:55:00+02:00'
      const tx: SharingTransaction = { profile: 'Z13S', at: sentAt, fields }
      const basis: SharingProof = { ...proof, scope: sharing, source: 'record-' + sharing.reference, at: sentAt, requested }
      expect(reviewSharingProfile(sharing, tx, historyBasis))
        .toMatchObject({ ...noRights, status: 'investigate', reason: 'basis' })
      expect(reviewSharingProfile(sharing, tx, { ...basis, purpose: 'history' }))
        .toMatchObject({ ...noRights, status: 'investigate', reason: 'purpose' })
      expect(reviewSharingProfile(sharing, tx, basis)).toMatchObject({
        ...noRights, status, reason: status === 'investigate' ? 'Sak.S07' : 'D43.1',
      })
      expect(reviewApplication(sharing, { kind: 'Z13S', k02, day: '2027-04-04', f302: fields[302],
        subtype: fields[223], edition: basis.edition, role: basis.role, quarter: basis.quarter,
        purpose: basis.purpose, verification: basis.source })).toMatchObject({
        rule: 'Sak.S07', status, f302: requested, deadline: { rule: 'KQ7', due: '2027-04-04T08:30:00.000Z' },
        route: null, externalCode: null,
      })
      expect(() => resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z13', direction: 'outbound',
        referenceDate: '2027-04-04', subtypeOrReasonCode: fields[223], applicationReference: '23-DGI-PRODAT',
      })).toThrow(/ediel_energy_sharing_activation_held/)
    }
  })
  it('D43.6 history has separate purpose, right and interval', () => {
    const history = { ...request, 223: 'S18', 302: '202701010000', 321: start }
    const p = { history: { method: 'Z04', period: '15:806' }, purpose: 'history', requested: history[302], fixedEnd: start, original: 'Z13VH' } as const
    expect(check('Z13VH', history, p).status).toBe('continue_checks')
    expect(check('Z13VH', history, { ...p, fixedEnd: null }).status).toBe('investigate')
    expect(check('Z13S', history, p).status).toBe('investigate')
    expect(check('Z14VH', { ...response, 223: 'S18', 302: history[302], 321: start }, p).status).toBe('continue_checks')
  })
})

for (const profile of ['Z13S', 'Z14S'] as const) {
  const fields = profile === 'Z13S' ? request : response
  it('FK-P27-PF-' + profile + '-321', ({ task }) => {
    const segment = renderProdatDateField('321', end)
    expect(segment).toBe('DTM+91:202705010000:203')
    expect(renderProdatDateField('321', null)).toBeNull()
    const parsed = prodatDateState('321', [segment!])
    expect(parsed).toMatchObject({ value: end, format: '203', malformed: false })
    expect(prodatDateState('321', [segment!.replace(':203', ':102')]).malformed).toBe(true)
    const bounded = { ...fields, 321: parsed.value! }
    const full = check(profile, bounded, { fixedEnd: end })
    const absent = check(profile, fields, { fixedEnd: null })
    expect(full.status).toBe('continue_checks')
    expect(absent.status).toBe('continue_checks')
    expect(check(profile, fields, { fixedEnd: end }).status).toBe('investigate')
    expect(check(profile, bounded, { fixedEnd: null }).status).toBe('investigate')
    expect(check(profile, bounded, { fixedEnd: '202706010000' }).status).toBe('investigate')
    expect(check(profile, { ...fields, 321: start }, { fixedEnd: start }).status).toBe('investigate')
    Object.assign(task.meta, { profile, field: '321', full, absent, segment })
  })
  it('FK-P27-PF-' + profile + '-323', ({ task }) => {
    const omitted: SharingTransaction['fields'] = { ...fields }
    delete omitted[323]
    const values = prodatCharacteristicValues('323', ['CCI++Z24', 'CAV+B71'])
    expect(values).toEqual(['B71'])
    const full = check(profile, { ...fields, 323: values[0] })
    const legal = { customerKind: 'legal_entity', customerPurpose: null } as const
    const absent = check(profile, omitted, legal)
    expect(full.status).toBe('continue_checks')
    expect(absent.status).toBe('continue_checks')
    expect(check(profile, fields, legal).status).toBe('investigate')
    expect(check(profile, omitted).status).toBe('investigate')
    expect(check(profile, { ...fields, 323: 'B72' }).status).toBe('investigate')
    for (const customerKind of ['individual', undefined] as const) {
      expect(check(profile, omitted, { customerPurpose: null, customerKind }).status).toBe('investigate')
    }
    Object.assign(task.meta, { profile, field: '323', full, absent, values })
  })
}

it.for(['222', '506'])('D43.2 schedule FK-P27-PF-Z14S-%s', (field, { task }) => {
  const key = field === '222' ? 222 : 506
  const segment = key === 222 ? ['CCI++Z12', 'CAV+:::W'] : ['CCI++Z14', 'CAV+::::8716867000030']
  const values = prodatCharacteristicValues(field, segment)
  expect(values).toEqual([key === 222 ? 'W' : '8716867000030'])
  const complete = { ...response, [key]: values[0] }
  const full = check('Z14S', complete)
  expect(full.status).toBe('continue_checks')
  const absent = check('Z14S', { ...complete, [key]: undefined })
  expect(absent.status).toBe('investigate')
  expect(check('Z14S', complete, { schedule: undefined }).status).toBe('investigate')
  const wrong = key === 222 ? 'D' : '8716867000031'
  expect(check('Z14S', { ...complete, [key]: wrong }).status).toBe('investigate')
  const invalid = key === 222 ? 'X' : wrong
  const schedule = key === 222 ? { frequency: invalid, product: '8716867000030' } : { frequency: 'W', product: invalid }
  expect(check('Z14S', { ...complete, [key]: invalid }, { schedule }).status).toBe('investigate')
  Object.assign(task.meta, { field, segment, full, absent })
})

describe('DGI F222/F506 and F323 across V and VH editions', () => {
  const march = '2027-03-31T21:59:59Z'
  it.each([
    ['Z13V', 'P26', march], ['Z14V', 'P26', march],
    ['Z13VH', 'P26', march], ['Z14VH', 'P26', march],
    ['Z13VH', 'P27', at], ['Z14VH', 'P27', at],
  ] as const)('V.D18/V.D19 require a legitimate omission for %s in %s', (profile, edition, time) => {
    const historical = profile.endsWith('VH')
    const incoming = profile.startsWith('Z14')
    const requested = historical ? '202701010000' : start
    const context: Partial<SharingProof> = {
      edition, requested, original: historical ? 'Z13VH' : 'Z13V',
      ...(historical ? { purpose: 'history', history: { method: 'Z04', period: '15:806' }, fixedEnd: start } : {}),
    }
    const fields: SharingTransaction['fields'] = {
      ...(incoming ? response : request), 223: historical ? 'S18' : 'S17',
      302: requested, ...(historical ? { 321: start } : {}),
    }
    delete fields[323]
    for (const customerKind of ['individual', undefined] as const) {
      expect(check(profile, fields, { ...context, customerKind, customerPurpose: null }, time).status).toBe('investigate')
    }
    const legal = { ...context, customerKind: 'legal_entity', customerPurpose: null } as const
    expect(check(profile, fields, legal, time).status).toBe('continue_checks')
    const held = { status: 'investigate', reason: 'request', grantAccess: false, canSend: false, externalCode: null }
    for (const key of [222, 506] as const) {
      const absent = { ...fields }
      delete absent[key]
      expect(check(profile, absent, legal, time)).toMatchObject(held)
    }
    expect(check(profile, fields, { ...legal, schedule: undefined }, time)).toMatchObject(held)
    expect(check(profile, { ...fields, 222: 'D' }, legal, time)).toMatchObject(held)
    expect(check(profile, { ...fields, 506: '8716867000031' }, legal, time)).toMatchObject(held)
    for (const schedule of [{ frequency: 'X', product: '8716867000030' }, { frequency: 'W', product: '8716867000031' }]) {
      expect(check(profile, { ...fields, 222: schedule.frequency, 506: schedule.product },
        { ...legal, schedule }, time)).toMatchObject(held)
    }
    expect(check(profile, { ...fields, 323: 'B71' }, legal, time).status).toBe('investigate')
    expect(check(profile, { ...fields, 323: 'B71' }, context, time).status).toBe('continue_checks')
    expect(check(profile, { ...fields, 323: 'B72' }, context, time).status).toBe('investigate')
    if (!incoming) {
      expect(check(profile, { ...fields, 323: 'B71' }, { ...context, customerKind: undefined }, time).status).toBe('investigate')
    }
  })
})
