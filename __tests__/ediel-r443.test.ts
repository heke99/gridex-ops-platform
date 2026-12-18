import { compareEnvelope, preflight, previousEditionWindow, type Transaction, type Evidence, type Grant, intervalAccess, switchTimeline, fieldDecision, type Field } from '@/lib/ediel/rulebook/r443'
import { expect, it } from 'vitest'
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
  for (const bad of [wire.replace('261213:1100', '261213:2500'), wire + wire, wire.replace('UNT+6','UNT+4'), wire.replace('UNZ+1','UNZ+2'), wire.replace('G:ZZ','G:XY'), wire.replace('D:97A','D:99B'), wire.replace('G:ZZ','A:ZZ'), wire.replace('T:ZZ','N:ZZ'),
    wire.replace('FR+', 'FR+X'), wire.replace('DO+', 'DO+X'), wire.replace('++++1','++++0'),
    wire.replace('E2SE6A','E2SE7A'), wire.replace('NAD+DO', "NAD+FR+A:160:SVK'NAD+DO").replace('UNT+6','UNT+7'),
    wire.replace('23-' + role, '23-OTHER'), wire.replaceAll('same','other')]) {
    expect(compareEnvelope(bad, t, proof(t), at)).toBe(false)
  }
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

it.each(['authority','registration','route','certificate','customer','mandate','application'] as const)(
  'requires one current tenant-bound %s record for a represented DGI request', kind => {
    const t: Transaction = { ...tx, model: 'P5', variant: 'Z13V', role: 'DGI' }
    const records = proof(t)
    const record = records.find(e => e.kind === kind)!
    const others = records.filter(e => e.kind !== kind)
    expect(preflight(t, records, at)).toMatchObject({ disclosure: false, fields: { F207: t.principal, F208: t.counterpart } })
    for (const invalid of [others, [...records, record],
      [...others, { ...record, scope: { ...t, tenant: 'beta' } }],
      [...others, { ...record, revoked: at }], [...others, { ...record, until: at }]]) {
      expect(preflight(t, invalid, at)).toMatchObject({ disclosure: false, fields: null, reason: kind })
    }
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
  for (const change of [{ actor: 'other' }, { channel: 'export' }, { agreement: 'mandate' },
    { environment: 'production' }, { start: 'invalid' }, { direction: 'out' }, { point: 'other' }]) {
    expect(intervalAccess({ ...query, ...change }, [grant, onward], at)).toBe(false)
  }
  expect(intervalAccess(query, [grant, onward, onward], at)).toBe(false)
  expect(intervalAccess(query, [grant, { ...onward, source: '' }], at)).toBe(false)
  // The offset change makes the interval 00:00–01:00 UTC.
  const split = '2026-10-25T00:30:00Z'
  const first = { ...onward, end: split }
  const next = { ...onward, holder: 'other', start: split }
  expect(intervalAccess(query, [grant, first, next], at)).toBe(false)
  expect(intervalAccess(query, [grant, { ...onward, revoked: split }], at)).toBe(false)
  expect(intervalAccess(grant, [grant, { ...onward, revoked: at }], at)).toBe(true)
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

it('keeps independent KQ7 and T25 anchors precise to the source microsecond', () => {
  expect(switchTimeline({ available: '2027-01-01T10:00:00.012345Z', received: '2027-01-01T10:03:00.999901Z',
    accepted: true })).toMatchObject({ KQ7: '2027-01-01T10:30:00.012345Z', T25: '2027-01-02T10:03:00.999901Z',
    separateReview: ['T05', 'T24'] })
})

const field: Field = {
  id: 'FK-PF-Z03L-207', profile: 'PR-9c51c651e9e9', requirement: 'R',
  limits: [999, 4, 1], format: 'an..35', handling: 'Krävs i grupp',
}
const sample = { active: true, ordinal: [999, 4, 1], value: '0', direction: 'outbound' as const }

it.each([
  ['323','B76','B77'],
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
