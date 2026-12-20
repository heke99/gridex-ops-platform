import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderAperakEdiel } from '@/lib/ediel/aperakEngine'
import { buildAperakDraft } from '@/lib/ediel/ack'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { mixedZ04Parts } from './helpers/mixedZ04Fixture'
import { qty, raw as prodatWire } from './fixtures/prodat-register'
import { prodatInboundVersionDecision, selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { source } from './fixtures/prodat-identity'

const point = '735123456789012345'
const arrival = '2026-07-14T22:43:00Z'
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-07-15T23:12:00Z'))
})
afterEach(() => { vi.useRealTimers() })

function original(u: boolean) {
  const app = u ? '23-DDQ-E66-T' : '23-DDQ-PRODAT'
  const raw = EdifactEnvelopeCodec.encode({
    sender: '90001', receiver: '90002', senderQualifier: 'ZZ', receiverQualifier: 'ZZ',
    senderSubAddress: u ? null : 'S:1', receiverSubAddress: u ? null : 'R:2', interchangeReference: 'SOURCEI',
    environment: 'test', acknowledgementRequest: true, applicationReference: app,
    messages: [{ messageReference: 'SOURCEM', messageTypeToken: u ? 'UTILTS:D:02B:UN:E5SE5A' : 'PRODAT:D:97A:UN:E2SE6A',
      businessSegments: u ? [
        'BGM+E66::260+DOC1+9+AB', 'DTM+137:202607141200:203', 'NAD+MS+54321:SVK:260',
        'NAD+MR+12345:SVK:260', 'NAD+DDQ', 'IDE+24+OWN', 'QTY+136:1',
      ] : [
        'BGM+Z03+DOC1+9+AB', 'DTM+137:202607141200:203', 'DTM+ZZZ:1:805',
        'NAD+FR+54321:160:SVK+++++++SE', 'NAD+DO+12345:160:SVK+++++++NO',
        'LIN+1++' + point + ':::9', 'CCI++Z13', 'CAV+Z22', 'RFF+LI:LINE1',
      ] }],
  })
  const row = source(raw, u ? 'E66' : 'Z03')
  return Object.assign(row, { company_id: '10000000-0000-4000-8000-000000000001',
    message_family: u ? 'UTILTS' : 'PRODAT', message_received_at: arrival, created_at: arrival,
    application_reference: app, sender_ediel_id: '90001', receiver_ediel_id: '90002',
    sender_sub_address: 'WRONG-S', receiver_sub_address: 'WRONG-R' })
}
function envelope(u: boolean) {
  const draft = buildAperakDraft({ sourceMessage: original(u), outcome: 'positive',
    ...(u ? { relatedTransactionReference: 'OWN' } : {}) })
  const wire = tokenizeEdifact(draft.rawPayload!)
  return (tag: string, index: number) => segmentComposite(wire.segments.find(t => t.tag === tag)!, index, wire.una)
}

// Renderer tests exercise segment placement, not authorization of the error or dispatch.
function render(u: boolean, error = '', from = '', to = '', received: string | null = arrival) {
  const row = original(u)
  const raw = from ? row.raw_payload!.replace(from, to) : row.raw_payload!
  if (from) expect(raw).not.toBe(row.raw_payload)
  const bad = error === '40'
  return renderAperakEdiel({
    source: { id: row.id, messageFamily: u ? 'UTILTS' : 'PRODAT', messageCode: u ? 'E66' : 'Z03',
      rawPayload: raw, messageReceivedAt: received },
    refs: { documentReference: 'STALE' }, externalReference: 'ACKDOC', transactionReference: 'ACKLINE',
    outcome: error ? 'negative' : 'positive',
    applicationErrors: error ? [{ ercCode: error, fieldCode: u ? '512' : bad ? '105' : '209',
      text: u ? 'MANDATORY FIELD MISSING' : bad ? 'Anläggningen kan inte identifieras' : 'Fel i anläggnings-ID',
      referenceNumber: u ? 'OWN' : point, lineItemReference: u ? 'OWN' : 'LINE1' }] : undefined,
  }).segments
}
const select = (segments: string[], prefix: string) => segments.filter(s => s.startsWith(prefix))

it('FK-U-F-108-1-02/APERAK reverses technical addresses and preserves application', () => {
  const field = envelope(true)
  expect(field('UNB', 7)).toEqual(['23-DDQ-E66-T'])
  expect(field('UNB', 2)).toEqual(['90002', 'ZZ'])
  expect(field('UNB', 3)).toEqual(['90001', 'ZZ'])
})
it('FK-U-F-108-1-03/APERAK uses the UTILTS response version', () => {
  expect(envelope(true)('UNH', 2)).toEqual(['APERAK', 'D', '04A', 'UN', 'E5SE5A'])
})
it('FK-U-F-108-1-04/APERAK distinguishes positive and negative', () => {
  expect(render(true)[0]).toBe('BGM+312+ACKDOC+9')
  expect(render(true, '41')[0]).toBe('BGM+313+ACKDOC+9')
})
it('FK-U-F-108-1-05/APERAK allocates independent document identities', () => {
  const ids = [envelope(true)('BGM', 2)[0], envelope(true)('BGM', 2)[0]]
  expect(new Set(ids).size).toBe(2)
  for (const id of ids) { expect(id).toBeTruthy(); expect(id).not.toBe('DOC1') }
})
it('FK-U-F-108-1-06/APERAK retains function 9 for both outcomes', () => {
  for (const error of ['', '41']) expect(render(true, error)[0].split('+')[3]).toBe('9')
})
it('FK-U-F-108-1-07/APERAK creates DTM 137 in fixed standard time', () => {
  expect(select(render(true), 'DTM+137')).toEqual(['DTM+137:202607160012:203'])
})
it('FK-U-F-108-1-08/APERAK escapes the positive UTC offset', () => {
  expect(select(render(true), 'DTM+735')).toEqual(['DTM+735:?+0100:406'])
  expect(select(render(false), 'DTM+735')).toEqual([])
})
it('FK-U-F-108-1-09/APERAK uses physical BGM and national agency for S01', () => {
  expect(render(true)).toContain('DOC+E66::260+DOC1')
  expect(render(true, '', 'BGM+E66::260', 'BGM+S01:SVK:260')).toContain('DOC+S01:SVK:260+DOC1')
})
it('FK-U-F-109-1-02/APERAK copies original document with escaped separator', () => {
  expect(render(true, '', 'DOC1', 'A?+B')).toContain('DOC+E66::260+A?+B')
  expect(() => render(true, '', 'DOC1', '')).toThrow('aperak_utilts_document_reference_required')
})
it('FK-U-F-109-1-03/APERAK original MR becomes legal MS', () => {
  expect(select(render(true, '', 'MR+12345', 'MR+11111'), 'NAD+MS')).toEqual(['NAD+MS+11111:SVK:260'])
})
it('FK-U-F-109-1-04/APERAK original MS becomes legal MR', () => {
  expect(select(render(true, '', 'MS+54321', 'MS+22222'), 'NAD+MR')).toEqual(['NAD+MR+22222:SVK:260'])
})
it('FK-U-F-109-1-05/APERAK copies only valid code-only header roles', () => {
  expect(render(true)).toContain('NAD+DDQ')
  expect(select(render(true, '', 'NAD+DDQ', 'NAD+ZZZ'), 'NAD+')).toEqual(['NAD+MS+12345:SVK:260', 'NAD+MR+54321:SVK:260'])
})
it('FK-U-F-109-1-06/APERAK acceptance follows transaction outcome', () => {
  expect(select(render(true), 'ERC')).toEqual(['ERC+100::260'])
  expect(select(render(true, '41'), 'ERC')).toEqual(['ERC+41::260'])
})
it('FK-U-F-109-1-07/APERAK field reference depends on rejection', () => {
  expect(render(true, '41')).toContain('FTX+AAO++512::260+MANDATORY FIELD MISSING')
  expect(select(render(true), 'FTX+AAO++512')).toEqual([])
})
it('FK-U-F-109-1-08/APERAK changes the explanation on rejection', () => {
  expect(render(true)).toContain('FTX+AAO+++OK')
  expect(select(render(true, '41'), 'FTX')[0].split('+')[4]).toBe('MANDATORY FIELD MISSING')
})
it('FK-U-F-109-1-09/APERAK gives two IDEs independent DM numbers', () => {
  expect(select(render(true, '', 'IDE+24+OWN', "IDE+24+OWN'IDE+24+SECOND"), 'RFF+DM:'))
    .toEqual(['RFF+DM:ACKLINE-1', 'RFF+DM:ACKLINE-2'])
})
it('FK-U-F-109-1-10/APERAK selects actual IDE and holds stale error reference', () => {
  expect(select(render(true, '', 'IDE+24+OWN', 'IDE+24+NEXT'), 'RFF+ACW:')).toEqual(['RFF+ACW:NEXT'])
  expect(() => render(true, '41', 'IDE+24+OWN', 'IDE+24+NEXT')).toThrow('utilts_aperak_transaction_reference_not_in_source')
})

it('FK-AP-PRODAT-A204 retains function 34 for an object-level error', () => {
  expect(render(false)[0]).toBe('BGM+++34')
  expect(render(false, '42')[0]).toBe('BGM+++34')
  expect(() => render(false, '', 'LIN+1++', 'LIN+2++')).toThrow('aperak_prodat_sequence_response_unqualified')
  // Only an actual diagnostic for the faulty global LIN sequence qualifies 27.
  vi.setSystemTime(new Date('2026-09-30T12:05:00Z'))
  const parts = mixedZ04Parts()
  parts.splice(parts.findIndex(part => part[0] === 'LIN' && part[1] === '2') + 1, 0, qty('20'))
  const bad = prodatWire(parts, 'Z04').replace('LIN+2+', 'LIN+3+').replace('LIN+3++735123456789012352', 'LIN+2++735123456789012352')
  const message = source(bad, 'Z04')
  message.company_id = '10000000-0000-4000-8000-000000000001'
  const decision = resolveCanonicalRuntimeDecision(message)
  const plan = decision.responsePlan.find(item => item.family === 'APERAK')
  expect(plan).toMatchObject({ outcome: 'negative', applicationErrors: expect.arrayContaining([
    expect.objectContaining({ ercCode: '42', fieldCode: '314' }),
  ]) })
  const reply = buildAperakDraft({ sourceMessage: message, outcome: 'negative', applicationErrors: plan?.applicationErrors })
  expect(reply.rawPayload).toContain('BGM+++27')
  expect(reply.rawPayload).toContain('FTX+AAO++314::260')
  expect(reply.rawPayload).not.toContain('ERC+100')
})
it('FK-AP-PRODAT-A205 uses creation time independently of arrival', () => {
  expect(select(render(false), 'DTM+137')).toEqual(['DTM+137:202607160012:203'])
  vi.setSystemTime(new Date('2026-07-15T23:13:00Z'))
  expect(select(render(false), 'DTM+137')).toEqual(['DTM+137:202607160013:203'])
})
it('FK-AP-PRODAT-A901 retains actual arrival only when available', () => {
  expect(select(render(false), 'DTM+178')).toEqual(['DTM+178:202607142343:203'])
  expect(select(render(false, '', '', '', null), 'DTM+178')).toEqual([])
})
it('FK-AP-PRODAT-A255 takes physical document instead of cached identity', () => {
  expect(select(render(false, '', 'DOC1', 'A?:B'), 'RFF+ACW:')).toEqual(['RFF+ACW:A?:B'])
})
it('FK-AP-PRODAT-A207 reverses legal DO including its country', () => {
  expect(select(render(false, '', 'DO+12345', 'DO+11111'), 'NAD+FR')).toEqual(['NAD+FR+11111:160:SVK+++++++NO'])
})
it('FK-AP-PRODAT-A208 reverses legal FR independently of return address', () => {
  expect(select(render(false, '', 'FR+54321', 'FR+22222'), 'NAD+DO')).toEqual(['NAD+DO+22222:160:SVK+++++++SE'])
})
it('FK-AP-PRODAT-A209 follows the physical point', () => {
  expect(select(render(false, '', point, '735123456789012346'), 'RFF+Z07:')).toEqual(['RFF+Z07:735123456789012346'])
})
it('FK-AP-PRODAT-A226 requires own LI for positive reply', () => {
  expect(select(render(false, '', 'LINE1', 'LINE2'), 'RFF+LI:')).toEqual(['RFF+LI:LINE2'])
  expect(() => render(false, '', 'LI:LINE1', 'ANJ:LINE1')).toThrow('own_line_reference_required')
})
it('FK-AP-PRODAT-A902 distinguishes acceptance from field and application errors', () => {
  expect(select(render(false), 'ERC')).toEqual(['ERC+100::260'])
  for (const code of ['40', '42']) expect(select(render(false, code), 'ERC')).toEqual(['ERC+' + code + '::260'])
})
it('FK-AP-PRODAT-A903 places application code for ERC 40', () => {
  expect(select(render(false, '40'), 'FTX')[0].split('+')[3]).toBe('105::260')
  expect(select(render(false), 'FTX')[0].split('+')[3]).toBe('')
})
it('FK-AP-PRODAT-A904 places field number for ERC 42', () => {
  expect(select(render(false, '42'), 'FTX')[0].split('+')[3]).toBe('209::260')
  expect(select(render(false, '40'), 'FTX+AAO++209')).toEqual([])
})
it('FK-AP-PRODAT-A905 sends OK or the actual explanation', () => {
  expect(render(false)).toContain('FTX+AAO+++OK')
  expect(render(false, '42')).toContain('FTX+AAO++209::260+Fel i anläggnings-ID')
})
it('FK-AP-PRODAT-UNB0026 retains original application and reverses both subaddresses', () => {
  const field = envelope(false)
  expect(field('UNB', 7)).toEqual(['23-DDQ-PRODAT'])
  expect(field('UNB', 2)).toEqual(['90002', 'ZZ', 'R:2'])
  expect(field('UNB', 3)).toEqual(['90001', 'ZZ', 'S:1'])
})
it('FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14 strict window closes while logg still admits the old version', () => {
  const old = envelope(false)('UNH', 2)[4]
  expect(old).toBe('E2SE6A')
  for (const [referenceDate, status, strict] of [
    ['2027-04-14', 'pass', ['E2SE7A', old]],
    ['2027-04-15', 'fail', ['E2SE7A']],
  ] as const) {
    const selection = selectRulebookVersion({ family: 'APERAK', sourceMessageFamily: 'PRODAT', referenceDate })
    expect(selection.inboundVersionRule).toMatchObject({ lage: 'logg', striktaVersioner: strict })
    expect(selection.acceptedVersions).toEqual(['E2SE7A', old])
    expect(prodatInboundVersionDecision({ version: old, referenceDate })).toMatchObject({
      ruleId: 'PRODAT-VERSION-MOTTAG', utfall: { status }, period: { lage: 'logg' },
    })
    expect(prodatInboundVersionDecision({ version: 'E2SE7A', referenceDate }).utfall.status).toBe('pass')
  }
})
it('R433-AP-P27-UNH0057 switches the actual outgoing envelope on April 1', () => {
  vi.setSystemTime(new Date('2027-03-31T23:59:59+02:00'))
  expect(envelope(false)('UNH', 2)).toEqual(['APERAK', 'D', '96A', 'UN', 'E2SE6A'])
  vi.setSystemTime(new Date('2027-04-01T00:00:00+02:00'))
  expect(envelope(false)('UNH', 2)).toEqual(['APERAK', 'D', '96A', 'UN', 'E2SE7A'])
})
