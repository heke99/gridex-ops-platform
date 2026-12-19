import { expect, it } from 'vitest'
import { buildUtiltsErrDraft } from '@/lib/ediel/ack'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalAckGuide } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { utiltsErrSourceCopyViolations } from '@/lib/ediel/utilts/errSourceCopy'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { edielDraftWire } from './helpers/edielDraftWire'

// U pp66–68. Isolated copy probes, not a claim that every source segment
// is permitted for E66. The source and response have different IDE scopes.
const application = '23-DDQ-E66-T'
const policy = resolveCanonicalEdielPolicy({
  family: 'UTILTS_ERR',
  messageCode: 'ERR',
  direction: 'outbound',
  referenceDate: '2026-10-01',
  associationAssignedCode: 'E5SE5A',
  applicationReference: application,
})
function reply(own: string[], other: string[] = [], ref = 'OWN') {
  const raw = EdifactEnvelopeCodec.encode({
    sender: '91100',
    receiver: '21660',
    interchangeReference: 'I1',
    environment: 'test',
    applicationReference: application,
    acknowledgementRequest: true,
    messages: [
      {
        messageReference: 'M1',
        messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A',
        businessSegments: [
          'BGM+E66::260+DOC+9+AB',
          'DTM+137:202609301000:203',
          'DTM+735:?+0100:406',
          'MKS+23+E02::260',
          'NAD+MS+91100:SVK:260',
          'NAD+MR+21660:SVK:260',
          'NAD+DDQ',
          'IDE+24+OTHER',
          ...other,
          'IDE+24+' + ref,
          ...own,
          'SEQ++1',
          'QTY+136:500',
          ...other,
        ],
      },
    ],
  })
  const sourceMessage = {
    id: '20000000-0000-4000-8000-000000000001',
    company_id: '10000000-0000-4000-8000-000000000001',
    environment: 'test',
    direction: 'inbound',
    message_standard: 'edifact',
    message_family: 'UTILTS',
    message_code: 'E66',
    application_reference: application,
    raw_payload: raw,
    message_received_at: '2026-09-30T10:00:00Z',
    created_at: '2026-09-30T10:00:00Z',
  } as unknown as EdielMessageRow
  const response = edielDraftWire(
    buildUtiltsErrDraft({ sourceMessage, messageText: 'E51', relatedTransactionReference: ref }),
  )
  function check(rawPayload: string) {
    const wire = tokenizeEdifact(rawPayload)
    return validateCanonicalAckGuide({
      policy,
      rawPayload,
      rawSegments: wire.segments.map((s) => s.raw),
      una: wire.una,
      sourceRawPayload: raw,
    }).map((i) => ({ code: i.code, path: i.fieldPath }))
  }
  expect(check(response)).toEqual([])
  const segments = tokenizeEdifact(response).segments.map((s) => s.raw)
  return { raw, response, check, segments, sourceMessage }
}
const copies = [
  ['066-1-19', '209', 'LOC+172+POINT::9', 'LOC+172+OTHER::9'],
  ['066-1-20', '533', 'LOC+175+GROUP::9', 'LOC+175+OTHER::9'],
  ['066-1-21', '260a', 'LOC+239+AAA:SVK:260', 'LOC+239+BBB:SVK:260'],
  ['066-1-22', '260b', 'LOC+232+AAA:SVK:260', 'LOC+232+BBB:SVK:260'],
  ['067-1-03', '260c', 'LOC+233+AAA:SVK:260', 'LOC+233+BBB:SVK:260'],
  ['067-1-04', '262', 'NAD+DDK+21111:SVK:260', 'NAD+DDK+21112:SVK:260'],
  ['067-1-05', '510', 'NAD+DDQ+21111:SVK:260', 'NAD+DDQ+21112:SVK:260'],
  ['067-1-06', '524', 'NAD+BY+21111:SVK:260', 'NAD+BY+21112:SVK:260'],
  ['067-1-07', '525', 'NAD+SE+21111:SVK:260', 'NAD+SE+21112:SVK:260'],
  ['067-1-08', '526', 'NAD+EZ+21111:SVK:260', 'NAD+EZ+21112:SVK:260'],
  ['067-1-09', '511', 'PIA+1+Z04:PC:SVK:260', 'PIA+1+Z01:PC:SVK:260'],
  ['067-1-10', '245', 'DTM+324:202609290000202609300000:719', 'DTM+324:202609280000202609290000:719'],
  ['067-1-11', '223', 'STS+7++E88::260', 'STS+7++E23::260'],
]
it.for(copies.map(([key, field, own, other]) => ({ id: 'FK-U-F-' + key + '/ERR', field, own, other })))(
  '$id',
  ({ field, own, other }, { task }) => {
    const { response, raw, check, segments } = reply([own], [other])
    expect(segments.filter((s) => s === own || s === other)).toEqual([own])
    const changed = response.replace(own, other)
    expect(utiltsErrSourceCopyViolations(raw, changed)).toEqual([field])
    const errors = check(changed)
    expect(errors).toContainEqual({ code: 'ACK_UTILTS_ERR_ORIGINAL_COPY_MISMATCH', path: 'UTILTS/' + field })
    const off = reply([], [other])
    expect(off.segments).not.toContain(other)
    const inserted = off.response.replace('RFF+TN:OWN', other + "'RFF+TN:OWN")
    expect(utiltsErrSourceCopyViolations(off.raw, inserted)).toEqual([field])
    Object.assign(task.meta, { field, own, other, errors, off: true })
  },
)
const required = [
  ['066-1-18', '505', 'IDE+24+', 'IDE+24+', 'ACK_UTILTS_ERR_OWN_TRANSACTION_INVALID'],
  ['067-1-12', '528', 'STS+E01::260+41+E51::260', 'STS+E01::260++E51::260', 'ACK_UTILTS_ERR_NATIONAL_REASON_INVALID'],
  ['067-1-13', '531', 'STS+E01::260+41+E51::260', 'STS+E01::260+41+::260', 'ACK_UTILTS_ERR_NATIONAL_REASON_INVALID'],
  ['067-1-14', '503', 'RFF+E66:DOC', 'RFF+E31:DOC', 'ACK_UTILTS_ERR_ORIGINAL_DOCUMENT_MISMATCH'],
  ['068-1-03', '504', 'RFF+E66:DOC', 'RFF+E66:OTHER', 'ACK_UTILTS_ERR_ORIGINAL_DOCUMENT_MISMATCH'],
  ['068-1-04', '529', 'RFF+TN:OWN', 'RFF+TN:', 'ACK_UTILTS_ERR_ORIGINAL_TRANSACTION_INVALID'],
]
it.for(
  required.map(([key, field, expected, replacement, error]) => ({
    id: 'FK-U-F-' + key + '/ERR',
    field,
    expected,
    replacement,
    error,
  })),
)('$id', ({ field, expected, replacement, error }, { task }) => {
  const { response, segments, check } = reply(['LOC+172+POINT::9'])
  const matches = segments.filter((s) => (field === '505' ? s.startsWith(expected) : s === expected))
  expect(matches).toHaveLength(1)
  if (field === '505') {
    expect(matches[0]).toMatch(/^IDE\+24\+.+$/)
    expect(['IDE+24+OWN', 'IDE+24+OTHER']).not.toContain(matches[0])
  }
  const errors = check(response.replace(matches[0], replacement))
  expect(errors.map((i) => i.code)).toContain(error)
  Object.assign(task.meta, { field, expected, errors })
})
it('holds a repeated original IDE instead of selecting the first copy', () => {
  expect(() => reply(['LOC+172+POINT::9'], ['LOC+172+OTHER::9'], 'OTHER')).toThrow(/tvetydig|ambiguous/)
})
