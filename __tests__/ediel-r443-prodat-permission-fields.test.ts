import { it, expect, vi } from 'vitest'
import { prodatIssuesToAperakErrors } from '@/lib/ediel/prodat/prodatAperak'
import { validateProdatBusinessRules } from '@/lib/ediel/prodat/prodatBusinessRules'
import { decideProdatAperak } from '@/lib/ediel/decisionEngine'
import { alphabets, permissionAckMessage, permissionAckObject } from './fixtures/prodat-permission-ack'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

it.each(['A13', 'A76'])('Z14N %s keeps F209 mandatory on other lines', status => {
  for (const alphabet of alphabets) {
    for (const reasons of [['Z96', 'S17'], ['S18', 'Z96']]) {
      const parts = reasons.flatMap((reason, i) => {
        const sequence = String(i + 1)
        const body = permissionAckObject('Z14', reason, reason === 'Z96' ? status : 'A74', null, sequence, 'LINE-' + sequence)
        body[0] = ['LIN', sequence]
        return body
      })
      const message = permissionAckMessage('Z14', reasons[0], null, null, alphabet, parts)
      const missing = validateProdatBusinessRules(message.raw_payload!).filter(issue => issue.code === 'prodat_missing_metering_point')
      expect(missing).toHaveLength(1)
    }
  }
})

it('Z14N with A74 still rejects its own F322 without inventing a missing F209', () => {
  const message = permissionAckMessage('Z14', 'Z96', 'A74', null)
  expect(validateProdatBusinessRules(message.raw_payload!)).toEqual([])
  expect(decideProdatAperak({ message, testKind: 'AGT' })).toMatchObject({
    outcome: 'negative', applicationErrors: expect.arrayContaining([expect.objectContaining({ fieldCode: '322', ercCode: '42' })]),
  })
})

it.each(['S17', 'S18', 'S19'])('Z13 %s needs the agreement on each line, never F209', reason => {
  const parts = permissionAckObject('Z13', reason, null, null)
  for (const alphabet of alphabets) {
    const original = permissionAckMessage('Z13', reason, null, null, alphabet, parts)
    expect(validateProdatBusinessRules(original.raw_payload!.replace('E2SE6A', 'E2SE7A'))).toEqual([])
    const missing = parts.filter(part => !(part[0] === 'RFF' && part[1]?.[0] === 'ANJ'))
    const bad = permissionAckMessage('Z13', reason, null, null, alphabet, missing)
    expect(validateProdatBusinessRules(bad.raw_payload!.replace('E2SE6A', 'E2SE7A')).map(issue => issue.code)).toEqual(['prodat_missing_agreement_reference'])
  }
})

it.each(['S17', 'S19'])('Z18 %s needs its own permission id and point', reason => {
  const parts = permissionAckObject('Z18', reason, null, 'B79')
  for (const alphabet of alphabets) {
    const original = permissionAckMessage('Z18', reason, null, 'B79', alphabet, parts)
    expect(validateProdatBusinessRules(original.raw_payload!.replace('E2SE6A', 'E2SE7A'))).toEqual([])
    const missing = parts.map(part => part[0] === 'RFF' && part[1]?.[0] === 'Z09'
      ? ['RFF', ['ANJ', 'WRONG']] as const : part)
    const bad = permissionAckMessage('Z18', reason, null, 'B79', alphabet, missing)
    expect(validateProdatBusinessRules(bad.raw_payload!.replace('E2SE6A', 'E2SE7A')).map(issue => issue.code)).toEqual(['prodat_z18_permission_id_missing'])
    const noPoint = permissionAckMessage('Z18', reason, null, 'B79', alphabet, [['LIN', '1'], ...parts.slice(1)])
    expect(validateProdatBusinessRules(noPoint.raw_payload!.replace('E2SE6A', 'E2SE7A')).map(issue => issue.code)).toEqual(['prodat_missing_metering_point'])
  }
})

it.each(['E2SE6A', 'E2SE7A'])('Z14N %s acknowledges the denial without granting access or bypassing the production link', version => {
  for (const alphabet of alphabets) {
    const source = permissionAckMessage('Z14', 'Z96', 'A76', null, alphabet)
    const message = { ...source, raw_payload: source.raw_payload!.replace('E2SE6A', version) }
    expect(decideProdatAperak({ message, testKind: 'AGT' })).toMatchObject({
      kind: 'ack', ackFamily: 'APERAK', outcome: 'positive', applicationErrors: [],
      classification: { variant: 'Z14N', businessResult: 'permission_rejected' },
    })
    expect(decideProdatAperak({
      message: { ...message, environment: 'production', test_flag: 0 }, testKind: 'production',
    })).toMatchObject({ kind: 'manual_review', outcome: null })
  }
})

it.each([['Z13','261','ANJ'], ['Z14','209',''], ['Z18','325','Z09']])(
  '%s missing F%s stays on the physical LIN through both APERAK consumers', (code, fieldCode, qualifier) => {
    for (const alphabet of alphabets) {
      for (const badIndex of [0, 1]) {
        const parts = [0, 1].flatMap(index => {
          const sequence = String(index + 1)
          const line = permissionAckObject(code, 'S17', 'A74', code === 'Z18' ? 'B79' : null, sequence, 'LINE-' + sequence)
          if (index !== badIndex) return line
          if (fieldCode === '209') {
            line[0] = ['LIN', sequence]
            // Isolate F209. A supplied F323 without a point is a separate hold.
            const purpose = line.findIndex(part => part[0] === 'CCI' && part[2] === 'Z24')
            expect(purpose).toBeGreaterThan(0)
            line.splice(purpose, 2)
          }
          return line.filter(part => !(part[0] === 'RFF' && part[1]?.[0] === qualifier))
        })
        const message = permissionAckMessage(code, 'S17', null, null, alphabet, parts)
        const decision = decideProdatAperak({ message, testKind: 'AGT' })
        expect(decision.outcome).toBe('negative')
        const expected = expect.objectContaining({
          ercCode: '41', fieldCode, lineItemReference: 'LINE-' + String(badIndex + 1),
          referenceNumber: code !== 'Z18' ? null : badIndex === 0 ? '735123456789012345' : '735123456789012352',
          prodatOccurrence: expect.objectContaining({ lineIndex: badIndex }),
        })
        expect(decision.applicationErrors).toEqual(expect.arrayContaining([expected]))
        expect(prodatIssuesToAperakErrors(message.raw_payload!)).toEqual(expect.arrayContaining([expected]))
      }
    }
  },
)

it('keeps the F323 hold independent of the missing point on the second LIN', () => {
  const second = permissionAckObject('Z14', 'S17', 'A74', null, '2', 'SECOND')
  second[0] = ['LIN', '2']
  const message = permissionAckMessage('Z14', 'S17', null, null, alphabets[0], [
    ...permissionAckObject('Z14', 'S17', 'A74', null, '1', 'FIRST'), ...second,
  ])
  expect(decideProdatAperak({ message, testKind: 'AGT' })).toMatchObject({
    kind: 'manual_review', outcome: null,
    applicationErrors: [expect.objectContaining({ fieldCode: '209', referenceNumber: null, lineItemReference: 'SECOND' })],
  })
  expect(() => prodatIssuesToAperakErrors(message.raw_payload!)).toThrow('PRODAT_SELECTED_ACK_REVIEW_REQUIRED')
})
