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
