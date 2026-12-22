// r4456: PM.13, NY.62, NY.24
import { describe, expect, it } from 'vitest'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { projectProdatDiagnostics } from '@/lib/ediel/prodat/prodatDiagnosticProjection'
import { receivedZ04DConsumptionReference, type ConsumptionReferenceLookup } from '@/lib/ediel/prodat/receivedZ04DConsumptionReference'

const UNKNOWN = '735123456789019999', KNOWN = '735999100000000016'
type Item = { own: string; reference?: string | string[]; reason?: string; before?: boolean }
function check(items: Item[], results: ConsumptionReferenceLookup[], code = 'Z04') {
  const body = items.flatMap(({ own, reference = [], reason = 'Z70', before = true }, i) => {
    const refs = [reference].flat().map(value => `RFF+Z07:${value}`)
    return [`LIN+${i + 1}++${own}:::9`, 'CCI++Z13', `CAV+${reason}`, `RFF+LI:REF-${i + 1}`, ...(before ? refs : []), 'NAD+UD+CUSTOMER', ...(before ? [] : refs)]
  })
  const wire = ['UNH+1+PRODAT:D:96A:UN', `BGM+${code}+DOC+9`, ...body, 'UNT+99+1'].join("'") + "'"
  const found = receivedZ04DConsumptionReference({ rawSegments: tokenizeEdifact(wire).segments.map(token => token.raw), code }, results)
  return { ...found, errors: projectProdatDiagnostics(found.issues).applicationErrors.map(e => ({ erc: e.ercCode, field: e.fieldCode, text: e.text, object: e.referenceNumber, line: e.lineItemReference })) }
}
const OWN = '735999100000000023', OTHER = '735999100000000030'

describe('field 319 in a received Z04D that no facility at the company has', () => {
  it('is answered 42 on field 319 with the received value, for that facility', () => {
    expect(check([{ own: OWN, reference: UNKNOWN }], [{ lineIndex: 0, result: 'unknown' }])).toMatchObject({
      errors: [{ erc: '42', field: '319', text: `Felaktigt Referens till anläggning ${UNKNOWN}`, object: OWN, line: 'REF-1' }], undecided: [] })
  })
  it('rejects only the facility whose reference is unknown', () => {
    const items = [{ own: OWN, reference: KNOWN }, { own: OTHER, reference: UNKNOWN }]
    expect(check(items, [{ lineIndex: 0, result: 'known' }, { lineIndex: 1, result: 'unknown' }]).errors.map(e => [e.object, e.line])).toEqual([[OTHER, 'REF-2']])
  })
  it('gives no error for a known reference', () => {
    expect(check([{ own: OWN, reference: KNOWN }], [{ lineIndex: 0, result: 'known' }])).toEqual({ issues: [], errors: [], undecided: [] })
  })
  it('never turns a missing or double answer, or two references, into a rejection', () => {
    const one = [{ own: OWN, reference: UNKNOWN }], unknown = { lineIndex: 0, result: 'unknown' as const }
    expect(check(one, [])).toMatchObject({ issues: [], undecided: [0] })
    expect(check(one, [{ lineIndex: 0, result: 'unreadable' as 'known' }])).toMatchObject({ issues: [], undecided: [0] })
    expect(check(one, [{ lineIndex: 1, result: 'unknown' }])).toMatchObject({ issues: [], undecided: [0] })
    expect(check(one, [unknown, { lineIndex: 0, result: 'known' }])).toMatchObject({ issues: [], undecided: [0] })
    expect(check([{ own: OWN, reference: [UNKNOWN, KNOWN] }], [unknown])).toMatchObject({ issues: [], undecided: [0] })
  })
  it('leaves a missing, misplaced or too long reference to the checks that already answer it', () => {
    const unknown = [{ lineIndex: 0, result: 'unknown' as const }]
    for (const item of [{ own: OWN }, { own: OWN, reference: UNKNOWN, before: false }, { own: OWN, reference: '7'.repeat(26) }]) {
      expect(check([item], unknown)).toEqual({ issues: [], errors: [], undecided: [] })
    }
  })
  it.each([['Z04', 'Z22'], ['Z04', 'Z23'], ['Z06', 'Z70']])('never rejects %s with reason %s because of field 319', (code, reason) => {
    expect(check([{ own: OWN, reference: UNKNOWN, reason }], [{ lineIndex: 0, result: 'unknown' }], code)).toEqual({ issues: [], errors: [], undecided: [] })
  })
})
