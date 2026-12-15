import { compareEnvelope, fieldDecision, intervalAccess, preflight, previousEditionWindow, resolveCondition, switchTimeline,
  type Transaction, type Evidence, type Field, type Grant } from '@/lib/ediel/rulebook/r443'
import { expect, it } from 'vitest'
import { faltkrav } from '@/lib/ediel/rulebook/faltkrav'

const field: Field = {
  id: 'FK-PF-Z03L-207', profile: 'PR-9c51c651e9e9', requirement: 'R',
  limits: [999, 4, 1], format: 'an..35', handling: 'Krävs i grupp',
}
const sample = { active: true, ordinal: [999, 4, 1], value: '0', direction: 'outbound' as const }
it('uses the existing PRODAT registry for the base requirement and checks every parent', () => {
  expect(faltkrav('PRODAT', 'Z03', '207', { at: '2026-12-13' })).toBe('R')
  expect(fieldDecision(field, sample)).toBe('present')
  for (const ordinal of [[1000,1,1],[1,5,1],[1,1,2],[0,1,1],[1]]) {
    expect(fieldDecision(field, { ...sample, ordinal })).toBe('stop')
  }
  for (const value of [null, '', ' ', 'x'.repeat(36)]) {
    expect(fieldDecision(field, { ...sample, value })).toBe('stop')
  }
})
it('distinguishes an inactive group, conditional evidence and incoming surplus', () => {
  expect(fieldDecision(field, { ...sample, active: false, value: null })).toBe('omit')
  expect(fieldDecision({ ...field, requirement: 'D' }, sample)).toBe('review')
  expect(fieldDecision({ ...field, requirement: 'X' }, { ...sample, direction: 'inbound' })).toBe('review')
  expect(fieldDecision({ ...field, requirement: 'O' }, { ...sample, value: null })).toBe('omit')
})
const at = '2026-12-13T10:00:00Z'
const tx: Transaction = {
  environment: 'test', tenant: 'alpha', principal: 'A', operator: 'G', counterpart: 'N',
  role: 'DDQ', model: 'P2', variant: 'Z03L', edition: 'P26', point: 'point',
  purpose: 'switch', actor: 'staff', reference: 'same', event: at,
  technicalReceiver: 'T', senderSubaddress: 'DDQ', route: 'r', from: 'g@example.invalid', to: 'n@example.invalid', reply: 'r@example.invalid',
  returnPath: 'b@example.invalid', subaddress: 'DDQ', certificate: 'fingerprint',
}
function proof(t: Transaction): Evidence[] {
  return ['authority','registration','route','certificate','mandate','customer','application'].map(kind => ({
    kind, scope: { ...t }, from: '2026-01-01T00:00:00Z', until: '2027-08-01T00:00:00Z', source: 'fixture',
  } as Evidence))
}
it.each(['P1','P2','P3','P4','P5'] as const)('locks F207 and F208 for %s while retaining the transport party', model => {
  const dgi = model !== 'P1' && model !== 'P2'
  const t: Transaction = { ...tx, model, principal: model === 'P2' || model === 'P5' ? 'A' : 'G',
    role: dgi ? 'DGI' : 'DDQ', variant: dgi ? 'Z13V' : 'Z03L' }
  const decision = preflight(t, proof(t), at)
  expect(decision.fields).toEqual({ F207: t.principal, F208: 'N' })
  expect(decision.disclosure).toBe(false)
  expect(preflight(t, [], at).fields).toBeNull()
  expect(preflight({ ...t, principal: 'other' }, proof(t), at).fields).toBeNull()
})
it('holds ambiguous roles and refuses stale or cross-company proofs even with identical references', () => {
  for (const model of ['P6','P7'] as const) {
    const t = { ...tx, model }
    expect(preflight(t, proof(t), at).fields).toBeNull()
  }
  for (const key of Object.keys(tx) as (keyof Transaction)[]) {
    const evidence = proof(tx)
    evidence[0].scope = { ...tx, [key]: 'other' }
    expect(preflight(tx, evidence, at).fields, key).toBeNull()
  }
  const evidence = proof(tx)
  evidence.find(e => e.kind === 'mandate')!.revoked = '2026-12-13T10:00:01Z'
  expect(preflight(tx, evidence, at).fields).not.toBeNull()
  expect(preflight(tx, evidence, '2026-12-13T10:00:01Z').fields).toBeNull()
  expect(preflight(tx, [...evidence, evidence[0]], at).fields).toBeNull()
})
it('checks Stockholm cutover again at execution without upgrading a queued request', () => {
  const before = '2027-03-31T21:59:59Z'
  const after = '2027-03-31T22:00:00Z'
  expect(preflight(tx, proof(tx), before).fields).not.toBeNull()
  expect(preflight(tx, proof(tx), after).fields).toBeNull()
  const next = { ...tx, edition: 'P27' as const, event: after }
  expect(preflight(next, proof(next), after).fields).not.toBeNull()
  expect(preflight(next, proof(tx), after).fields).toBeNull()
})


it('J11 does not extend the inbound transition beyond 14 April Stockholm time', () => {
  expect(previousEditionWindow('2027-03-31T21:59:59Z')).toBe(false)
  expect(previousEditionWindow('2027-03-31T22:00:00Z')).toBe(true)
  expect(previousEditionWindow('2027-04-14T21:59:59Z')).toBe(true)
  expect(previousEditionWindow('2027-04-14T22:00:00Z')).toBe(false)
})
it('P4 requires a separate current grant for onward disclosure of each interval', () => {
  const grant: Grant = { tenant: 'beta', holder: 'G', point: 'point', purpose: 'report',
    actor: 'user', channel: 'api', agreement: 'supply', environment: 'test', series: 's', direction: 'in', recipient: 'G', kind: 'network', source: 'confirmed',
    start: '2026-10-25T02:00:00+02:00', end: '2026-10-25T02:00:00+01:00',
    from: '2026-10-01T00:00:00Z', until: '2027-01-01T00:00:00Z' }
  const query = { ...grant, recipient: 'B' }
  const onward: Grant = { ...query, kind: 'onward' }
  expect(intervalAccess(query, [grant], at)).toBe(false)
  expect(intervalAccess(query, [grant, onward], at)).toBe(true)
  for (const change of [{ tenant: 'other' }, { holder: 'B' }, { series: 'x' }, { purpose: 'billing' },
    { end: '2026-10-25T02:00:01+01:00' }, { start: grant.end }]) {
    expect(intervalAccess({ ...query, ...change }, [grant, onward], at)).toBe(false)
  }
  expect(intervalAccess(query, [grant, { ...onward, revoked: at }], at)).toBe(false)
  expect(intervalAccess(grant, [grant, { ...onward, revoked: at }], at)).toBe(true)
})
it.each([
  ['FK-AP-PRODAT-UNH0057', 'E2SE6A', 'E2SE7A'],
  ['R433-AP-P27-UNH0057', 'E2SE7A', 'E2SE6A'],
])('binds APERAK UNH 0057 to %s', (id, value, wrong) => {
  const rule = { ...field, id, handling: 'Versionsval', format: 'an..6' }
  expect(fieldDecision(rule, { ...sample, value })).toBe('present')
  expect(fieldDecision(rule, { ...sample, value: wrong })).toBe('stop')
})


it.each(['P1','P2','P3','P4','P5'] as const)('compares technical and legal parties independently for %s', model => {
  const role = model === 'P1' || model === 'P2' ? 'DDQ' : 'DGI'
  const principal = model === 'P2' || model === 'P5' ? 'A' : 'G'
  const variant = role === 'DDQ' ? 'Z03L' : 'Z13V'
  const t: Transaction = { ...tx, model, role, principal, variant, senderSubaddress: role, subaddress: role }
  const wire = [
    `UNB+UNOC:3+G:ZZ:${role}+T:ZZ:${role}+261213:1100+same++23-${role}-PRODAT++++1`,
    'UNH+M+PRODAT:D:97A:UN:E2SE6A', 'BGM+' + variant.slice(0,3) + '+D+9',
    `NAD+FR+${principal}:160:SVK`, 'NAD+DO+N:160:SVK', 'LIN+1', 'UNT+6+M', 'UNZ+1+same',
  ].join("'") + "'"
  expect(compareEnvelope(wire, t, proof(t), at)).toBe(true)
  for (const bad of [wire + wire, wire.replace('UNT+6','UNT+4'), wire.replace('UNZ+1','UNZ+2'), wire.replace('G:ZZ','G:XY'), wire.replace('D:97A','D:99B'), wire.replace('G:ZZ','A:ZZ'), wire.replace('T:ZZ','N:ZZ'),
    wire.replace('FR+', 'FR+X'), wire.replace('DO+', 'DO+X'), wire.replace('++++1','++++0'),
    wire.replace('E2SE6A','E2SE7A'), wire.replace('NAD+DO', "NAD+FR+A:160:SVK'NAD+DO").replace('UNT+6','UNT+7'),
    wire.replace('23-' + role, '23-OTHER'), wire.replaceAll('same','other')]) {
    expect(compareEnvelope(bad, t, proof(t), at)).toBe(false)
  }
})


it('J01/J02 distinguish internal monitoring on 31 December from the T25 trigger', () => {
  const snapshot = (received: string) => switchTimeline({ received, available: received, accepted: true })
  expect(snapshot('2026-12-30T22:59:59Z').internalHours).toBeNull()
  expect(snapshot('2026-12-30T23:00:00Z')).toMatchObject({ internalHours: 24, T25: null })
  expect(snapshot('2026-12-31T22:59:59Z').T25).toBeNull()
  expect(snapshot('2026-12-31T23:00:00Z').T25).toBe('2027-01-01T23:00:00.000Z')
})
it('keeps KQ7 separate from the Z03L business outcome and counts elapsed time across DST', () => {
  const input = { available: '2027-03-27T09:00:00+01:00', received: '2027-03-27T09:03:00+01:00' }
  expect(switchTimeline({ ...input, accepted: true })).toMatchObject({
    KQ7: '2027-03-27T08:30:00.000Z', T25: '2027-03-28T08:03:00.000Z',
  })
  expect(switchTimeline({ ...input, accepted: false })).toMatchObject({
    KQ7: '2027-03-27T08:30:00.000Z', T25: null,
  })
})


it('does not confuse lack of evidence with a confirmed absence', () => {
  expect(resolveCondition('D02', { installation: true })).toBeUndefined()
  expect(resolveCondition('D02', { installation: true, postCodeKnown: false })).toBe('X')
  expect(resolveCondition('D02', { installation: true, postCodeKnown: true })).toBe('R')
  expect(resolveCondition('D05', { invoicee: false })).toBe('X')
  expect(resolveCondition('D06', { invoicee: true })).toBeUndefined()
  expect(resolveCondition('D07', { registers: 0 })).toBeUndefined()
  expect(resolveCondition('D07', { registers: 2 })).toBe('R')
  expect(resolveCondition('D17', { fixedEnd: false })).toBe('X')
  expect(resolveCondition('D17', { fixedEnd: true })).toBe('R')
  expect(resolveCondition('D27', { fixedEnd: true })).toBeUndefined()
})

it('resolves exchange areas as a pair and does not invent an original reference', () => {
  expect(resolveCondition('D27', { exchange: true }, '260a')).toBe('X')
  expect(resolveCondition('D27', { exchange: true }, '260c')).toBe('R')
  expect(resolveCondition('D27', { exchange: false }, '260b')).toBe('X')
  expect(resolveCondition('D71', { positive: true, originalCode: 'Z14N', has209: false })).toBeUndefined()
  expect(resolveCondition('D71', { positive: true, originalCode: 'Z13', has209: false })).toBe('X')
  expect(resolveCondition('D71', { positive: false, has209: true })).toBe('R')
  expect(resolveCondition('D72', { positive: true, has226: false })).toBeUndefined()
  expect(resolveCondition('D44', { reading: true })).toBeUndefined()
})

it('accepts precisely the reserved space at UNA position 5', () => {
  const reserved = { ...field, id: 'FK-ENV-UNA-5', format: '1 tecken i UNA' }
  expect(fieldDecision(reserved, { ...sample, value: ' ' })).toBe('present')
  expect(fieldDecision(reserved, { ...sample, value: '1' })).toBe('stop')
})
it('distinguishes unknown historical end from indefinite end and first register from repeats', () => {
  expect(resolveCondition('D17', {})).toBeUndefined()
  expect(resolveCondition('D11', { reading: true, register: 1 })).toBe('O')
  expect(resolveCondition('D11', { reading: true, register: 2, firstIncluded: true })).toBe('R')
  expect(resolveCondition('D11', { reading: true, register: 2 })).toBeUndefined()
})
it('does not round the start of authority down to an earlier instant', () => {
  const evidence = proof(tx)
  evidence[0].from = '2026-12-13T10:00:00.000999Z'
  expect(preflight(tx, evidence, at).fields).toBeNull()
  expect(preflight(tx, evidence, evidence[0].from).fields).not.toBeNull()
})
it('requires mandate at the triggering event as well as comparison time', () => {
  const evidence = proof(tx)
  evidence.find(e => e.kind === 'mandate')!.from = '2026-12-13T10:00:01Z'
  expect(preflight(tx, evidence, '2026-12-13T10:00:02Z').fields).toBeNull()
})

it.each([
  ['FK-PF-Z14VH-321', 'PR-f5b2e35c4026'],
  ['FK-P27-PF-Z14VH-321', 'PR-5270ba63ef14'],
])('checks 203 calendar minutes independently of historical authority for %s', (id, profile) => {
  const end: Field = { ...field, id, profile, handling: 'Villkor', requirement: 'D', sourceFormat: '203, CCYYMMDDHHmm', limits: [999, 5] }
  const input = { ...sample, ordinal: [1, 1], value: '202802292359' }
  expect(fieldDecision(end, input)).toBe('review')
  expect(fieldDecision(end, { ...input, resolved: 'R' })).toBe('present')
  for (const value of ['202702292359', '202701012400', '202701012360', '20270101000000', '20270101000']) {
    expect(fieldDecision(end, { ...input, resolved: 'R', value })).toBe('stop')
    expect(fieldDecision(end, { ...input, direction: 'inbound', resolved: 'R', value })).toBe('review')
  }
})

it.each([
  ['an..35 tekniskt; format 203', '202802292359', '202702292359'],
  ['an..35 tekniskt; format 203, CCYYMMDDHHmm', '202701012359', '202701012400'],
  ['an..35 tekniskt; format 203 (CCYYMMDDHHMM)', '202701010000', '20270101000'],
  ['102, CCYYMMDD', '20280229', '20270229'],
  ['805, timmar; exakt 1 i svensk profil', '1', '2'],
  ['an..35 tekniskt; format 719, två CCYYMMDDHHmm (24 siffror)', '202702280000202703010000', '202702280000202702290000'],
  ['an..35 tekniskt; format 406, +0100 i Sverige, avskilt plustecken skrivs ?+', '+0100', '+0200'],
  ['an..35 tekniskt; format 406 (ZHHMM)', '-0530', '-0560'],
  ['an..35 EDIFACT; högst 25 tecken i Ediel', 'A'.repeat(25), 'A'.repeat(26)],
  ['an..35 tekniskt; svensk maxlängd 25 tecken. Kodlista 3055 an..3, 9 eller 89.', 'Å'.repeat(25), 'Å'.repeat(26)],
  ['an..35 EDIFACT, treställigt nätområdes-ID', 'ABC', 'ABCD'],
  ['n..15 heltal, utan decimaler; kWh el', '100', '1.0'],
])('respects %s on each side of the interchange', (sourceFormat, good, bad) => {
  const rule = { ...field, sourceFormat }
  expect(fieldDecision(rule, { ...sample, value: good })).toBe('present')
  expect(fieldDecision(rule, { ...sample, value: bad })).toBe('stop')
  expect(fieldDecision(rule, { ...sample, direction: 'inbound', value: bad })).toBe('review')
})

it.each([
  ['202','Z03','Z04'], ['223','S17','S19'], ['312','E2SE7A','E2SE6A'],
  ['311','23-DGI-PRODAT','23-DDQ-PRODAT'],
])('binds F%s to a single resolved profile value', (_, expectedValue, other) => {
  const resolvedField = { ...field, expectedValue }
  expect(fieldDecision(resolvedField, { ...sample, value: expectedValue })).toBe('present')
  expect(fieldDecision(resolvedField, { ...sample, value: other })).toBe('stop')
})
it('checks the LIN ordinal and the DTM+354 unit separately from presence', () => {
  const lin = { ...field, sequentialLine: true }
  expect(fieldDecision(lin, { ...sample, value: '1' })).toBe('stop')
  expect(fieldDecision(lin, { ...sample, value: '999' })).toBe('present')
  const reporting = { ...field, sourceFormat: '801 år / 802 månader / 804 dagar / 806 minuter' }
  expect(fieldDecision(reporting, { ...sample, value: '15', formatCode: '806' })).toBe('present')
  expect(fieldDecision(reporting, { ...sample, value: '15', formatCode: '805' })).toBe('stop')
})

it.each([
  ['235', 'AB012', 'AB 012'], ['231', '00123', '00\u00a0123'], ['253','00123','001 23'],
  ['310','Z41','Z40'], ['323','B76','B77'],
] as const)('compares the decoded PRODAT value for F%s in the selected conditional branch', (number, good, bad) => {
  const descriptor = { ...field, requirement: 'D' as const, conditionalField: number }
  const input = { ...sample, resolved: 'R' as const }
  expect(fieldDecision(descriptor, { ...input, value: good })).toBe('present')
  expect(fieldDecision(descriptor, { ...input, value: bad })).toBe('stop')
  expect(fieldDecision(descriptor, { ...input, value: bad, direction: 'inbound' })).toBe('review')
  expect(fieldDecision(descriptor, { ...input, resolved: 'X', value: null })).toBe('omit')
  expect(fieldDecision(descriptor, { ...sample, value: good })).toBe('review')
})

it('compares F323 against the original purpose even when another code is valid', () => {
  const descriptor: Field = { ...field, conditionalField: '323', expectedValue: 'B72' }
  expect(fieldDecision(descriptor, { ...sample, value:'B71' })).toBe('stop')
  expect(fieldDecision(descriptor, { ...sample, value:'B72' })).toBe('present')
})

it('requires a positive count for F218 without imposing a fixed digit width', () => {
  const descriptor: Field = { ...field, conditionalField: '218' }
  for (const value of ['0', '00', '-2', '1.2', 'abc']) expect(fieldDecision(descriptor, { ...sample, value })).toBe('stop')
  for (const value of ['1','02','10']) expect(fieldDecision(descriptor, { ...sample, value })).toBe('present')
})

it('requires the selected list for a supplied F259 and keeps unknown evidence separate', () => {
  const descriptor: Field = { ...field, conditionalField: '259' }
  const input = { ...sample, value: '201' }
  expect(fieldDecision(descriptor, input)).toBe('review')
  const selected = { ...descriptor, registerCodes: new Set(['201','202']) }
  expect(fieldDecision(selected, input)).toBe('present')
  expect(fieldDecision(selected, { ...input, value: '999' })).toBe('stop')
  expect(fieldDecision(selected, { ...input, direction: 'inbound', value: '999' })).toBe('review')
  expect(fieldDecision({ ...descriptor, requirement:'O' }, { ...input, value:null })).toBe('omit')
})

it.each(['P1','P2','P3','P4','P5'] as const)('checks the four communication addresses for %s even with matching evidence', model => {
  const role = model === 'P1' || model === 'P2' ? 'DDQ' : 'DGI'
  const t: Transaction = { ...tx, model, role, principal: model === 'P2' || model === 'P5' ? 'A' : 'G',
    variant: role === 'DDQ' ? 'Z03L' : 'Z13V', senderSubaddress: role, subaddress: role }
  for (const key of ['from','to','reply','returnPath'] as const) {
    for (const bad of ['bad', 'a@example.invalid,b@example.invalid', 'a@example.invalid\nb@example.invalid', 'a@example.invalid ']) {
      const proposed = { ...t, [key]: bad }
      expect(preflight(proposed, proof(proposed), at).fields, key).toBeNull()
    }
    const proposed = { ...t, [key]: 'other+lane@example.invalid' }
    expect(preflight(proposed, proof(t), at).fields, key).toBeNull()
    expect(preflight(proposed, proof(proposed), at).fields, key).toEqual({ F207: t.principal, F208: t.counterpart })
  }
})
