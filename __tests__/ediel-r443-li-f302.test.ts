import { expect, it, vi } from 'vitest'
import { permissionAckMessage } from './fixtures/prodat-permission-ack'
import { prodatEscoPermissionData } from '@/lib/ediel/testing/tgtTestData.part-3'
import { resolveAndStoreProdatAperakErrors } from '@/lib/ediel/testing/aperakErrorRuleRegistry'
import { renderAperakEdiel } from '@/lib/ediel/aperakEngine'

const writes = vi.hoisted(() => [] as { table: string; body: Record<string, unknown> }[])
vi.mock('@/lib/supabase/service', async () => {
  const { registryDatabase } = await import('./fixtures/prodat-ack-registry-db')
  return { supabaseService: { from: registryDatabase(writes, []) } }
})

const point = '735999888000000710'
const testData = prodatEscoPermissionData('8.2.1')
function z14(date: string, id = point) {
  const message = permissionAckMessage('Z14', 'S17', 'A74', null)
  message.raw_payload = message.raw_payload!.replaceAll('735123456789012345', id)
    .replace('B72', 'B71').replace('E19', 'E17')
    .replace("DTM+90:202610010000:203'", date)
  return message
}
const invalid = "DTM+90:202602300000:203'"

it('R14 holds conflicting LI in one LIN in either order without creating a 104', async () => {
  for (const refs of ["RFF+LI:A'RFF+LI:B'", "RFF+LI:B'RFF+LI:A'"]) {
    writes.length = 0
    const message = z14("DTM+90:202610010000:203'")
    message.raw_payload = message.raw_payload!.replace("RFF+LI:CASE?:A?+B??C'", refs)
    expect(message.raw_payload).toContain(refs)
    await expect(resolveAndStoreProdatAperakErrors({ message })).rejects.toThrow(/REVIEW_REQUIRED/)
    expect(writes).toEqual([])
  }
})

it('R16 8.2.1 renders only 42 with F302 and report date text for an impossible date', async () => {
  const message = z14(invalid)
  const { errors } = await resolveAndStoreProdatAperakErrors({ message, testData })
  expect(errors).toEqual([expect.objectContaining({ ercCode: '42', fieldCode: '302', text: expect.stringMatching(/rapportstartdatum/i) })])
  const { segments } = renderAperakEdiel({
    source: { id: message.id, messageFamily: 'PRODAT', messageCode: 'Z14', rawPayload: message.raw_payload!,
      messageReceivedAt: message.message_received_at },
    refs: { documentReference: 'DOC' }, externalReference: 'ACKDOC', transactionReference: 'ACKLINE',
    outcome: 'negative', applicationErrors: errors,
  })
  expect(segments.filter(s => s.startsWith('ERC+'))).toEqual(['ERC+42::260'])
  expect(segments.find(s => s.startsWith('FTX+'))).toMatch(/^FTX\+AAO\+\+302::260\+.*rapportstartdatum/i)
})
it.each(['', "DTM+90:202610010000:203'", invalid + invalid, "DTM+90:202610010000:203+X'"])('R16 holds absent, valid or ambiguous F302 without inventing 105 or 42 (%s)', async date => {
  writes.length = 0
  await expect(resolveAndStoreProdatAperakErrors({ message: z14(date), testData })).rejects.toThrow(/REVIEW_REQUIRED/)
  expect(writes).toEqual([])
})
it('R16 preserves prior object failure for another point', async () => {
  const { errors } = await resolveAndStoreProdatAperakErrors({ message: z14(invalid, '735123456789012345'), testData })
  expect(errors.some(e => e.fieldCode === '105')).toBe(true)
  expect(errors.some(e => e.fieldCode === '302')).toBe(false)
})
