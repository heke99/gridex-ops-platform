import { expect, it } from 'vitest'
import { selectRuleProfile } from '@/lib/ediel/rulebook/ruleProfileSelector'
import { alphabets, permissionAckMessage, permissionAckObject } from './fixtures/prodat-permission-ack'

// R44.3 J10. Profile selection alone cannot establish DGI activation.
function classify(code: string, reasons: string[], reference = 'CASE', alphabet: readonly string[] = alphabets[0]) {
  const objects = reasons.flatMap((reason, i) => permissionAckObject(
    code, reason, reason === 'Z96' ? 'A76' : 'A74',
    code === 'Z15' || code === 'Z18' ? 'B79' : null, String(i + 1), i === 0 ? reference : reference + i,
  ))
  const message = permissionAckMessage(code, reasons[0], null, null, alphabet, objects)
  const rawPayload = message.raw_payload!.replace('E2SE6A', 'E2SE7A')
    .replaceAll('20260917', '20270415').replaceAll('20261001', '20270501').replace('260917', '270415')
  return selectRuleProfile({ family: 'PRODAT', messageCode: code, rawPayload })
}

it.each(['Z13', 'Z14', 'Z15', 'Z18'])('%s keeps S19 in manual review even beside ordinary permission objects', code => {
  for (const reasons of [['S19'], ['S17', 'S19'], ['S19', 'S17']]) {
    for (const alphabet of alphabets) {
      expect(classify(code, reasons, 'CASE', alphabet)).toMatchObject({
        variant: 'unknown', businessResult: 'unknown', applicationValidity: 'uncertain',
        manualReviewReason: expect.stringContaining('S19'),
      })
    }
  }
})

it.each([
  ['Z13', 'S17', 'Z13V'], ['Z13', 'S18', 'Z13VH'],
  ['Z14', 'S17', 'Z14V'], ['Z14', 'S18', 'Z14VH'], ['Z14', 'Z96', 'Z14N'],
  ['Z15', 'S17', 'Z15V'], ['Z18', 'S17', 'Z18V'],
])('%s preserves %s when S19 occurs only in a reference', (code, reason, variant) => {
  expect(classify(code, [reason], 'S19')).toMatchObject({ variant, manualReviewReason: null })
})
