import { expect, it } from 'vitest'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { faltkrav } from '@/lib/ediel/rulebook/faltkrav'

const at = '2027-04-01'
const read = (variant: string, field: string) =>
  faltkrav('PRODAT', variant.slice(0, 3), field, { at, variant })

it.each(['2027-03-31', at, '2027-04-02'])('keeps Z03 presence when code validation is separate on %s', day => {
  const fields = canonicalProdat26AFieldRules('Z03', { at: day })
  for (const [fieldNumber, expected] of Object.entries({
    '217': 'required', END_USER_GROUP: 'required', INSTALLATION_GROUP: 'optional', INVOICEE_GROUP: 'dependent',
  })) expect(fields.find(f => f.fieldNumber === fieldNumber)?.requirement, fieldNumber).toBe(expected)
})

it.each([
  ['Z09F', '217', 'R'], ['Z09G', '217', 'R'], ['Z09B', '217', 'X'], ['Z09E', '217', 'X'],
  ['Z04D', '319', 'R'], ['Z04A', '319', 'X'], ['Z05LK', '310', 'D'], ['Z05L', '310', 'X'],
  ['Z06E', '217', 'O'], ['Z06F', '217', 'R'], ['Z06G', '217', 'O'],
  ['Z06F', 'END_USER_GROUP', 'X'], ['Z06E', 'Elanvändare', 'R'],
  ['Z14N', '209', 'X'], ['Z14VH', '209', 'R'], ['Z14S', '235', 'D'],
  ['Z03-Z25', '217', 'R'], ['Z13VH', '321', 'R'], ['Z13V', '321', 'D'],
])('resolves %s field %s as %s in P27', (variant, field, expected) => {
  expect(read(variant, field)).toBe(expected)
})
it('keeps mixed requirements dependent without a variant and isolates consecutive reads', () => {
  expect(read('Z09F','217')).toBe('R')
  expect(faltkrav('PRODAT','Z09','217',{ at })).toBe('D')
  expect(read('Z09B','217')).toBe('X')
  expect(faltkrav('PRODAT','Z09','217',{ at })).toBe('D')
})
it('rejects mismatched and unknown P27 variants rather than guessing', () => {
  for (const variant of ['Z04D', 'Z03?', '']) {
    expect(() => faltkrav('PRODAT','Z03','217',{ at, variant })).toThrow()
  }
})

import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'

it.each([['F', 'required'], ['G', 'required'], ['B', 'forbidden']])('selects Z09%s field 217 in the operational policy', (subtype, expected) => {
  const policy = resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z09', subtypeOrReasonCode: subtype,
    direction: 'outbound', referenceDate: at, mode: 'catalog_evidence' })
  expect(policy.fieldRules.flatMap(rule => 'fieldNumber' in rule && rule.fieldNumber === '217' ? [rule.requirement] : [])[0]).toBe(expected)
})

it('uses the admitted inbound guide during the April overlap', () => {
  const request = { family: 'PRODAT', messageCode: 'Z09', subtypeOrReasonCode: 'F',
    direction: 'inbound', referenceDate: '2027-04-07', mode: 'catalog_evidence' } as const
  const outbound = resolveCanonicalEdielPolicy({ ...request, direction: 'outbound' })
  for (const guide of outbound.acceptedInboundGuides) {
    const policy = resolveCanonicalEdielPolicy({ ...request, applicationReference: outbound.applicationReference,
      associationAssignedCode: guide.associationAssignedCode })
    const explicit = resolveCanonicalEdielPolicy({ ...request, applicationReference: outbound.applicationReference, selectedGuideRevision: guide.guideRevision })
    expect(explicit.associationAssignedCode).toBe(guide.associationAssignedCode)
    const other = outbound.acceptedInboundGuides.find(candidate => candidate.guideRevision !== guide.guideRevision)!
    expect(() => resolveCanonicalEdielPolicy({ ...request, applicationReference: outbound.applicationReference,
      associationAssignedCode: guide.associationAssignedCode, selectedGuideRevision: other.guideRevision }))
      .toThrow("canonical_ediel_association_not_allowed")
    expect(policy.guide.guideRevision).toBe(guide.guideRevision)
    expect(policy.fieldRules.flatMap(rule => 'fieldNumber' in rule && rule.fieldNumber === '217' ? [rule.requirement] : [])[0])
      .toBe(guide.guideRevision === '27-A' ? 'required' : 'dependent')
  }
  expect(outbound.acceptedInboundGuides).toHaveLength(2)
})
