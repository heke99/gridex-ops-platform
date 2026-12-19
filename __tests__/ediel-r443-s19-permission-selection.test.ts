import { decideProdatAperakOutcome } from '@/lib/ediel/prodat/prodatAperak'
import { expect, it, vi } from 'vitest'
import { decideProdatAperak } from '@/lib/ediel/decisionEngine'
import { resolveSystemTestAckDecision } from '@/app/admin/ediel/system-tests/actions.part-2'
import { selectRuleProfile } from '@/lib/ediel/rulebook/ruleProfileSelector'
import { alphabets, permissionAckMessage, permissionAckObject } from './fixtures/prodat-permission-ack'

// Exercise the real decision functions without storage, dispatch or portal calls.
// An empty registry result by itself gives no authority for a positive APERAK.
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/admin/guards', () => ({}))
vi.mock('@/lib/ediel/orchestrator', () => ({}))
vi.mock('@/lib/ediel/testing/aperakErrorRuleRegistry', () => ({
  resolveAndStoreProdatAperakErrors: async () => ({ errors: [], matchedRuleKeys: [] }),
}))

// R44.3 J10. Profile selection alone cannot establish DGI activation.
function source(code: string, reasons: string[], reference = 'CASE', alphabet: readonly string[] = alphabets[0]) {
  const objects = reasons.flatMap((reason, i) => permissionAckObject(
    code, reason, reason === 'Z96' ? 'A76' : 'A74',
    code === 'Z15' || code === 'Z18' ? 'B79' : null, String(i + 1), i === 0 ? reference : reference + i,
  ))
  const message = permissionAckMessage(code, reasons[0], null, null, alphabet, objects)
  const rawPayload = message.raw_payload!.replace('E2SE6A', 'E2SE7A')
    .replaceAll('20260917', '20270415').replaceAll('20261001', '20270501').replace('260917', '270415')
  const at = '2027-04-15T12:00:00Z'
  return { ...message, raw_payload: rawPayload, created_at: at, message_received_at: at }
}

function classify(code: string, reasons: string[], reference: string, alphabet?: readonly string[]) {
  return selectRuleProfile({ message: source(code, reasons, reference, alphabet) })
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

const incoming = ['Z14', 'Z15']
it.each(incoming)('%s keeps P27 S19 out of both APERAK outcomes in the backend', code => {
  for (const reasons of [['S19'], ['S17', 'S19']]) {
    const message = source(code, reasons)
    expect(decideProdatAperak({ message, testKind: 'AGT' })).toMatchObject({
      kind: 'manual_review', ackFamily: 'APERAK', outcome: null, applicationErrors: [],
    })
  }
})

it.each(incoming)('%s system test cannot turn an empty error list into S19 approval', async code => {
  const decide = (reasons: string[]) => resolveSystemTestAckDecision({
    sourceMessage: source(code, reasons), ackFamily: 'APERAK', requestedOutcome: 'positive',
    messageText: null, testCaseCode: null,
  })
  await expect(decide(['S17'])).resolves.toMatchObject({ outcome: 'positive' })
  for (const reasons of [['S19'], ['S17', 'S19']]) {
    await expect(decide(reasons)).rejects.toThrow('PRODAT_PERMISSION_ACK_REVIEW_REQUIRED')
  }
})

it.each(incoming)('%s never converts a held P27 decision into a legacy 40/105 rejection', code => {
  const message = source(code, ['S19'])
  expect(() => decideProdatAperakOutcome(message.raw_payload!, { message, testKind: 'AGT' }))
    .toThrow('PRODAT_PERMISSION_ACK_REVIEW_REQUIRED')
})

it('P26 validates the unsupported S19 transaction reason under the original edition', () => {
  const message = permissionAckMessage('Z14', 'S19', 'A74', null)
  for (const received of ['2026-09-17T12:00:00Z', '2027-04-01T00:01:00Z']) {
    const decision = decideProdatAperak({ message: { ...message, message_received_at: received }, testKind: 'AGT' })
    expect(decision.outcome).toBe('negative')
    expect(decision.applicationErrors).toContainEqual(expect.objectContaining({ fieldCode: '223', ercCode: '42' }))
  }
})

it('P26 holds an explicitly declared sharing request without holding ordinary S17', () => {
  const message = permissionAckMessage('Z14', 'S17', 'A74', null)
  expect(selectRuleProfile({ message }).requiresSharingReview).toBeUndefined()
  const sharing = { ...message, message_intent: 'energy_sharing' }
  expect(decideProdatAperak({ message: sharing, testKind: 'AGT' })).toMatchObject({kind:'manual_review',outcome:null})
})

it.each(['S18', 'Z13VH'])('Z13 ignores history markers in the line reference %s', reference => {
  for (const alphabet of alphabets) {
    expect(classify('Z13', ['S17'], reference, alphabet)).toMatchObject({
      variant: 'Z13V', applicationValidity: 'valid', manualReviewReason: null,
    })
  }
})

it.each([['S17', 'S18'], ['S18', 'S17']])('Z13 cannot assign one profile to %s followed by %s', (first, second) => {
  expect(classify('Z13', [first, second], 'CASE')).toMatchObject({
    variant: 'unknown', applicationValidity: 'uncertain', manualReviewReason: expect.any(String),
  })
  expect(classify('Z13', [first, first], 'CASE')).toMatchObject({
    variant: first === 'S18' ? 'Z13VH' : 'Z13V', applicationValidity: 'valid',
  })
})

it.each(['Z13', 'Z18'])('%s does not treat a P26 S19 reason as ordinary valid permission data', code => {
  const message = permissionAckMessage(code, 'S19', null, code === 'Z18' ? 'B79' : null)
  const result = selectRuleProfile({ message })
  expect(result.requiresSharingReview).toBeUndefined()
  expect(result.variant).toBe('unknown')
  expect(result.applicationValidity).not.toBe('valid')
})

it.each(['Z13', 'Z18'])('%s requires exactly one field 223 per object even for identical reasons', code => {
  const first = permissionAckObject(code, 'S17', null, null, '1', 'FIRST')
  const second = permissionAckObject(code, 'S17', null, null, '2', 'SECOND')
  const index = second.findIndex(part => part[0] === 'CCI' && part[2] === 'Z13')
  expect(index).toBeGreaterThan(-1)
  for (const repeats of [0, 1, 2]) {
    const objects = [...first, ...second.slice(0, index),
      ...Array.from({ length: repeats }, () => second.slice(index, index + 2)).flat(),
      ...second.slice(index + 2)]
    const message = permissionAckMessage(code, 'S17', null, null, alphabets[0], objects)
    expect(selectRuleProfile({ message }).variant).toBe(repeats === 1 ? code + 'V' : 'unknown')
  }
})
