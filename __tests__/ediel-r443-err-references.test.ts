import { validateAckPreflight } from '@/lib/ediel/core/ackPreflight'
import { fieldDecision } from '@/lib/ediel/rulebook/r443'
import { resolveUtiltsHeaderGuideIssues } from '@/lib/ediel/utilts/headerGuide'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalAckGuide } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { expect, it, vi } from 'vitest'
import { buildAperakDraft, buildContrlDraft, buildUtiltsErrDraft } from '@/lib/ediel/ack'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { edielDraftWire } from './helpers/edielDraftWire'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

// U 66–68. Derive expectations from the selected IDE, independently of the copy helper.
function inboundE66(roles: string[], statuses: string[]) {
  const role = roles[0] === 'NAD+DGI' ? 'DGI' : 'DDQ'
  const application = '23-' + role + '-E66-T'
  const raw = EdifactEnvelopeCodec.encode({
    sender: '91100', receiver: '21660', interchangeReference: 'I1', environment: 'test',
    applicationReference: application, acknowledgementRequest: true,
    messages: [{ messageReference: 'M1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: [
      'BGM+E66::260+DOC+9+AB', 'DTM+137:202609301000:203', 'DTM+735:?+0100:406', 'MKS+23+E02::260',
      'NAD+MS+91100:SVK:260', 'NAD+MR+21660:SVK:260', ...roles,
      'IDE+24+OTHER', 'STS+7++E23::260', 'IDE+24+OWN', 'LOC+172+POINT::9', 'LOC+239+AAA:SVK:260',
      'NAD+DDQ+21660:SVK:260', 'LIN+++8716867000030:::9', 'DTM+324:202609290000202609300000:719',
      ...statuses, 'MEA+AAZ++KWH', 'SEQ++1', 'QTY+136:500', 'STS+7++E23::260',
    ] }],
  })
  const sourceMessage = {
    id: '20000000-0000-4000-8000-000000000001', company_id: '10000000-0000-4000-8000-000000000001',
    environment: 'test', direction: 'inbound', message_standard: 'edifact', message_family: 'UTILTS',
    message_code: 'E66', application_reference: application, raw_payload: raw,
    message_received_at: '2026-09-30T10:00:00Z', created_at: '2026-09-30T10:00:00Z',
  } as unknown as EdielMessageRow
  return sourceMessage
}

function buildReply(roles: string[], statuses: string[], codes = 'E51') {
  const sourceMessage = inboundE66(roles, statuses)
  const draft = buildUtiltsErrDraft({ sourceMessage, messageText: codes, relatedTransactionReference: 'OWN' })
  return { raw: sourceMessage.raw_payload!, response: edielDraftWire(draft) }
}

function reply(...args: Parameters<typeof buildReply>) {
  return tokenizeEdifact(buildReply(...args).response).segments.map(segment => segment.raw)
}

const own = 'STS+7++E88::260'
it.each(['DDK', 'DDQ', 'DDX', 'DEA', 'DEC', 'DER', 'DGG', 'DGI', 'EZ', 'MDR', 'PQ'])('F509 writes exactly one original role %s before IDE', role => {
  const segments = reply(['NAD+' + role], [own])
  const first = segments.findIndex(segment => segment.startsWith('IDE+'))
  expect(first).toBeGreaterThan(0)
  expect(segments.slice(0, first).filter(s => s.startsWith('NAD+') && !/^NAD\+(MS|MR)\+/.test(s))).toEqual(['NAD+' + role])
})
it.each([[], [own]].map(statuses => ({ statuses })))('F223 only copies the selected header $statuses', ({ statuses }) => {
  const segments = reply(['NAD+DDQ'], statuses)
  expect(segments.filter(s => s.startsWith('STS+7+'))).toEqual(statuses)
  expect(segments.filter(s => s.startsWith('RFF+TN:'))).toEqual(['RFF+TN:OWN'])
})
it.each([[], ['NAD+ZZZ'], ['NAD+DDQ', 'NAD+DGI'], ['NAD+DDQ', 'NAD+DDQ'], ['NAD+DDQ+12345:SVK:260']].map(roles => ({ roles })))(
  'F509 holds ambiguous or invalid source $roles', ({ roles }) => {
    expect(() => reply(roles, [own])).toThrow(/F509/)
  })
it('F223 holds duplicate STS+7 on the selected IDE', () => {
  expect(() => reply(['NAD+DDQ'], [own, own])).toThrow(/F223/)
})
it('F223 appears once per response IDE when two errors concern one original', () => {
  const segments = reply(['NAD+DDQ'], [own], 'E51 E49')
  const indexes = segments.flatMap((s, i) => s.startsWith('IDE+') ? [i] : [])
  expect(indexes).toHaveLength(2)
  for (const [i, start] of indexes.entries()) {
    const group = segments.slice(start, indexes[i+1])
    expect(group.filter(s => s.startsWith('STS+7+'))).toEqual([own])
    expect(group.filter(s => s.startsWith('RFF+TN:'))).toEqual(['RFF+TN:OWN'])
  }
})
it('still rejects repeated copies of one rejection reason', () => {
  expect(() => reply(['NAD+DDQ'], [own], 'E51 E51')).toThrow(/ACK_UTILTS_ERR_OWN_RESPONSE_DUPLICATE/)
})

function inboundErr(multi = false, offset: 'valid' | 'missing' | 'invalid' = 'valid'): EdielMessageRow {
  const raw = EdifactEnvelopeCodec.encode({
    sender: '45678', receiver: '98765', interchangeReference: 'ERRIC', environment: 'test',
    applicationReference: '23-DDQ-E66-T', acknowledgementRequest: true,
    messages: [{ messageReference: 'ERRMSG', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: [
      'BGM+ERR::260+ERRDOC+9+AB', 'DTM+137:202609301000:203',
      ...(offset === 'missing' ? [] : [offset === 'valid' ? 'DTM+735:?+0100:406' : 'DTM+735:?+2561:406']),
      'MKS+23+E02::260',
      'NAD+MS+91100:SVK:260', 'NAD+MR+21660:SVK:260', 'NAD+DDQ',
      'IDE+24+ERRTX', 'STS+E01::260+41+E51::260', 'RFF+TN:ORIGTX', 'RFF+E66:ORIGDOC',
      ...(multi ? ['IDE+24+ERRTX2', 'STS+E01::260+41+E49::260', 'RFF+TN:ORIGTX2', 'RFF+E66:ORIGDOC'] : []),
    ] }],
  })
  return {
    id: '20000000-0000-4000-8000-000000000001', company_id: '10000000-0000-4000-8000-000000000001',
    environment: 'test', direction: 'inbound', message_standard: 'edifact', message_family: 'UTILTS_ERR',
    message_code: 'ERR', raw_payload: raw, message_received_at: '2026-09-30T10:00:00Z', created_at: '2026-09-30T10:00:00Z',
  } as unknown as EdielMessageRow
}

it.each(['CONTRL', 'APERAK'])('Q4 renders %s for the received ERR', family => {
  const sourceMessage = inboundErr()
  const draft = family === 'CONTRL' ? buildContrlDraft({sourceMessage}) : buildAperakDraft({sourceMessage})
  const segments = tokenizeEdifact(edielDraftWire(draft)).segments.map(s => s.raw)
  expect(segments.find(s => s.startsWith('UNB+'))).toMatch(/^UNB\+UNOC:3\+98765:ZZ\+45678:ZZ\+/)
  if (family === 'CONTRL') {
    expect(segments.filter(s => s.startsWith('UCI+'))).toEqual(['UCI+ERRIC+45678:ZZ+98765:ZZ+1'])
  } else {
    expect(segments.filter(s => /^(DOC|NAD|ERC)\+|^RFF\+ACW:/.test(s))).toEqual([
      'DOC+ERR::260+ERRDOC', 'NAD+MS+21660:SVK:260', 'NAD+MR+91100:SVK:260',
      'NAD+DDQ', 'ERC+100::260', 'RFF+ACW:ERRTX',
    ])
  }
})

it('Q4 selects the second ERR IDE independently of its TN', () => {
  const draft = buildAperakDraft({
    sourceMessage: inboundErr(true), ackScope: 'transaction', relatedTransactionReference: 'ERRTX2',
  })
  const segments = tokenizeEdifact(edielDraftWire(draft)).segments.map(s => s.raw)
  expect(segments.filter(s => s.startsWith('RFF+ACW:'))).toEqual(['RFF+ACW:ERRTX2'])
})

it.each(['UTILTS_ERR','UTILTS'])('Q4 prevents ERR loops with stored family %s', family => {
  const sourceMessage = inboundErr()
  if (family === 'UTILTS') Object.assign(sourceMessage, {message_family: family, message_code: 'E66'})
  expect(() => buildUtiltsErrDraft({sourceMessage, relatedTransactionReference:'ERRTX', messageText:'E51'})).toThrow(/UTILTS-ERR får endast besvaras med CONTRL och APERAK/)
})

const headerCases = [
  ['311', /(UNB[^']*?\+)23-(?:DDQ|DGI)-E66-T(?=\+)/, 'ACK_ORIGINAL_TECHNICAL_ROUTE_MISMATCH'],
  ['312', /(UNH\+[^+]+\+UTILTS:D:02B:UN:)E5SE5A/, 'ACK_UTILTS_ERR_PROFILE_INVALID'],
  ['202', /(BGM\+)ERR/, 'ACK_UTILTS_ERR_DOCUMENT_CODE_INVALID'],
  ['203', /(BGM\+ERR::260\+)[^+']+/, 'ACK_UTILTS_ERR_DOCUMENT_ID_INVALID'],
  ['204', /(BGM\+ERR::260\+[^+']+\+)9/, 'ACK_UTILTS_ERR_FUNCTION_REQUEST_INVALID'],
  ['313', /(BGM\+ERR::260\+[^+']+\+9\+)AB/, 'ACK_UTILTS_ERR_FUNCTION_REQUEST_INVALID'],
  ['205', /(DTM\+137:)\d{12}/, 'ACK_UTILTS_ERR_DOCUMENT_DATE_INVALID'],
  ['206', /(DTM\+735:)\?\+0100/, 'ACK_UTILTS_ERR_OFFSET_INVALID'],
  ['501', /(MKS\+)23/, 'ACK_UTILTS_ERR_MARKET_PHASE_INVALID'],
  ['502', /(MKS\+23\+)E02/, 'ACK_UTILTS_ERR_MARKET_PHASE_INVALID'],
  ['207', /(NAD\+MS\+)21660/, 'ACK_UTILTS_ERR_LEGAL_PARTY_INVALID'],
  ['208', /(NAD\+MR\+)91100/, 'ACK_UTILTS_ERR_LEGAL_PARTY_INVALID'],
] as const

it.each(headerCases.flatMap(([field, component, code]) =>
  ['DDQ', 'DGI'].map(role => ({ field, component, code, role })),
))('U66 ERR $role blocks an empty F$field with the original unchanged', ({ component, code, role }) => {
  const { raw, response } = buildReply(['NAD+' + role], [own])
  const policy = resolveCanonicalEdielPolicy({
    family: 'UTILTS_ERR', messageCode: 'ERR', direction: 'outbound', referenceDate: '2026-10-01',
    associationAssignedCode: 'E5SE5A', applicationReference: '23-' + role + '-E66-T',
  })
  function check(rawPayload: string) {
    const wire = tokenizeEdifact(rawPayload)
    return validateCanonicalAckGuide({
      policy, rawPayload, rawSegments: wire.segments.map(s => s.raw), una: wire.una, sourceRawPayload: raw,
    })
  }
  expect(check(response)).toEqual([])
  const mutated = response.replace(component, '$1')
  expect(mutated).not.toBe(response)
  expect(check(mutated)).toContainEqual(expect.objectContaining({ code, blocking: true }))
})

function errHeaderErrors(sourceMessage: EdielMessageRow) {
  return resolveUtiltsHeaderGuideIssues(sourceMessage, 'ERR').map(issue => {
    if (!issue.aperakErcCode || !issue.aperakText) throw new Error('Missing header diagnostics')
    return { ercCode: issue.aperakErcCode, fieldCode: issue.aperakFieldCode, text: issue.aperakText }
  })
}

it.each([
  ['missing', '41', 'MANDATORY FIELD MISSING'],
  ['invalid', '42', 'INCORRECT DATA +2561'],
] as const)('Q4 rejects the ERR header for %s F206 without attributing it to either IDE', (offset, ercCode, text) => {
  const sourceMessage = inboundErr(true, offset)
  const applicationErrors = errHeaderErrors(sourceMessage)
  expect(applicationErrors).toEqual([{ ercCode, fieldCode: '206', text }])
  const draft = buildAperakDraft({
    sourceMessage, outcome: 'negative', ackScope: 'message', utiltsHeaderRejected: true, applicationErrors,
  })
  const segments = tokenizeEdifact(edielDraftWire(draft)).segments.map(s => s.raw)
  expect(segments.find(s => s.startsWith('BGM+'))).toMatch(/^BGM\+313\+[^+]+\+9$/)
  expect(segments.filter(s => /^(DOC|NAD|ERC|FTX)\+|^RFF\+ACW:/.test(s))).toEqual([
    'DOC+ERR::260+ERRDOC', 'NAD+MS+21660:SVK:260', 'NAD+MR+91100:SVK:260', 'NAD+DDQ',
    'ERC+' + ercCode + '::260', 'FTX+AAO++206::260+' + text.replace('+', '?+'),
  ])
})

it('Q4 refuses the same F206 rejection for a complete ERR header', () => {
  expect(() => buildAperakDraft({
    sourceMessage: inboundErr(true), outcome: 'negative', ackScope: 'message',
    utiltsHeaderRejected: true,
    applicationErrors: [{ ercCode: '41', fieldCode: '206', text: 'MANDATORY FIELD MISSING' }],
  })).toThrow('utilts_header_aperak_scope_invalid')
})

it('Q4 refuses an incomplete error description for invalid F206', () => {
  expect(() => buildAperakDraft({
    sourceMessage: inboundErr(true, 'invalid'), outcome: 'negative', ackScope: 'message',
    utiltsHeaderRejected: true,
    applicationErrors: [{ ercCode: '42', fieldCode: '206', text: 'INCORRECT DATA' }],
  })).toThrow('utilts_header_aperak_scope_invalid')
})

it.each(['missing', 'invalid'] as const)('Q4 prevents positive APERAK for %s F206 on an ERR with two IDEs', offset => {
  const sourceMessage = inboundErr(true, offset)
  expect(() => buildAperakDraft({
    sourceMessage, outcome: 'positive', ackScope: 'transaction', relatedTransactionReference: 'ERRTX2',
  })).toThrow('utilts_header_aperak_scope_invalid')
  expect(() => buildAperakDraft({ sourceMessage })).toThrow('utilts_header_aperak_scope_invalid')
  expect(edielDraftWire(buildContrlDraft({ sourceMessage }))).toContain('UCI+ERRIC+45678:ZZ+98765:ZZ+1')
})

function negativeErrReply(referenceNumber: string, lineItemReference?: string) {
  const sourceMessage = inboundErr(true)
  sourceMessage.raw_payload = sourceMessage.raw_payload!.replace("RFF+TN:ORIGTX2'RFF+E66:ORIGDOC", "RFF+TN:ORIGTX2'RFF+E66:")
  return buildAperakDraft({
    sourceMessage, outcome: 'negative', ackScope: 'transaction', relatedTransactionReference: 'ERRTX2',
    applicationErrors: [{
      ercCode: '41', fieldCode: '504', text: 'MANDATORY FIELD MISSING', referenceNumber, lineItemReference,
    }],
  })
}

it('A505 negative APERAK points only to the selected ERR IDE for missing F504', () => {
  const draft = negativeErrReply('ERRTX2')
  const segments = tokenizeEdifact(edielDraftWire(draft)).segments.map(s => s.raw)
  expect(segments.filter(s => /^(ERC|FTX)\+|^RFF\+ACW:/.test(s))).toEqual([
    'ERC+41::260', 'FTX+AAO++504::260+MANDATORY FIELD MISSING', 'RFF+ACW:ERRTX2',
  ])
})

it.each([
  ['ERRTX', undefined], ['ERRTX2', 'ERRTX'], ['ORIGTX2', 'ERRTX2'],
] as const)('A505 refuses conflicting references %s and %s', (reference, line) => {
  expect(() => negativeErrReply(reference, line)).toThrow('utilts_aperak_transaction_reference_invalid')
})

it('A505 preserves separate ERR IDEs for a message with two negative groups', () => {
  const sourceMessage = inboundErr(true)
  sourceMessage.raw_payload = sourceMessage.raw_payload!.replaceAll('RFF+E66:ORIGDOC', 'RFF+E66:')
  const draft = buildAperakDraft({
    sourceMessage, outcome: 'negative', ackScope: 'message',
    applicationErrors: ['ERRTX', 'ERRTX2'].map(referenceNumber => ({
      ercCode: '41', fieldCode: '504', text: 'MANDATORY FIELD MISSING', referenceNumber, lineItemReference: referenceNumber,
    })),
  })
  const segments = tokenizeEdifact(edielDraftWire(draft)).segments.map(s => s.raw)
  expect(segments.filter(s => s.startsWith('RFF+ACW:'))).toEqual(['RFF+ACW:ERRTX', 'RFF+ACW:ERRTX2'])
  expect(new Set(segments.filter(s => s.startsWith('RFF+DM:'))).size).toBe(2)
})

it('A505 D70 omits ACW for a header rejection without an identifiable IDE', () => {
  const sourceMessage = inboundErr(false, 'missing')
  sourceMessage.raw_payload = sourceMessage.raw_payload!.replace("IDE+24+ERRTX'", "IDE+24+'")
  expect(sourceMessage.raw_payload).toContain("IDE+24+'")
  const draft = buildAperakDraft({
    sourceMessage, outcome: 'negative', ackScope: 'message', utiltsHeaderRejected: true,
    applicationErrors: [{ ercCode: '41', fieldCode: '206', text: 'MANDATORY FIELD MISSING' }],
  })
  const segments = tokenizeEdifact(edielDraftWire(draft)).segments.map(s => s.raw)
  expect(segments.filter(s => /^(ERC|FTX)\+|^RFF\+ACW/.test(s))).toEqual([
    'ERC+41::260', 'FTX+AAO++206::260+MANDATORY FIELD MISSING',
  ])
})

function checkAperak(source: EdielMessageRow, rawPayload: string) {
  const policy = resolveCanonicalEdielPolicy({
    family: 'APERAK', messageCode: 'APERAK', direction: 'outbound', referenceDate: '2026-10-01',
    associationAssignedCode: 'E5SE5A', applicationReference: '23-DDQ-E66-T', mode: 'send',
  })
  const wire = tokenizeEdifact(rawPayload)
  return validateCanonicalAckGuide({
    policy, rawPayload, rawSegments: wire.segments.map(s => s.raw), una: wire.una, sourceRawPayload: source.raw_payload,
  })
}

const aperakCases = [
  ['A311', /(UNB[^']*?\+)23-DDQ-E66-T(?=\+)/, 'ACK_ORIGINAL_TECHNICAL_ROUTE_MISMATCH'],
  ['A312', /(UNH\+[^+]+\+APERAK:D:04A:UN:)E5SE5A/, 'ACK_APERAK_PROFILE_INVALID'],
  ['A202', /(BGM\+)312/, 'ACK_UTILTS_BGM_STATUS_INVALID'],
  ['A203', /(BGM\+312\+)[^+']+/, 'ACK_UTILTS_DOCUMENT_ID_INVALID'],
  ['A204', /(BGM\+312\+[^+']+\+)9/, 'ACK_UTILTS_MESSAGE_FUNCTION_INVALID'],
  ['A205', /(DTM\+137:)\d{12}/, 'ACK_APERAK_DOCUMENT_DATE_INVALID'],
  ['A206', /(DTM\+735:)\?\+0100/, 'ACK_UTILTS_TIME_OFFSET_INVALID'],
  ['A207', /(NAD\+MS\+)21660/, 'ACK_APERAK_LEGAL_PARTY_INVALID'],
  ['A208', /(NAD\+MR\+)91100/, 'ACK_APERAK_LEGAL_PARTY_INVALID'],
  ['A902', /(ERC\+)100/, 'ACK_APERAK_ACCEPTANCE_CODE_INVALID'],
  ['A905', /(FTX\+AAO\+\+\+)OK/, 'ACK_APERAK_OWN_TEXT_INVALID'],
  ['A906', /(RFF\+DM:)[^']+/, 'ACK_UTILTS_OWN_TRANSACTION_ID_INVALID'],
] as const

it.each(aperakCases.flatMap(([field, pattern, code]) =>
  ['E66', 'ERR'].map(family => ({ field, pattern, code, family })),
))('U108 $family blocks missing $field', ({ pattern, code, family }) => {
  const sourceMessage = family === 'ERR' ? inboundErr(true) : inboundE66(['NAD+DDQ'], [own])
  const response = edielDraftWire(buildAperakDraft({ sourceMessage }))
  expect(checkAperak(sourceMessage, response)).toEqual([])
  const mutated = response.replace(pattern, '$1')
  expect(mutated).not.toBe(response)
  expect(checkAperak(sourceMessage, mutated)).toContainEqual(expect.objectContaining({ code, blocking: true }))
})

it.each(['E66', 'ERR'])('A906 %s blocks identical DM numbers across separate response groups', family => {
  const sourceMessage = family === 'ERR' ? inboundErr(true) : inboundE66(['NAD+DDQ'], [own])
  const response = edielDraftWire(buildAperakDraft({ sourceMessage }))
  const ids = response.match(/RFF\+DM:[^']+/g) ?? []
  expect(ids).toHaveLength(2)
  if (!ids[0] || !ids[1]) throw new Error('Expected two physical DM references')
  expect(ids[0]).not.toBe(ids[1])
  expect(checkAperak(sourceMessage, response)).toEqual([])
  expect(checkAperak(sourceMessage, response.replace(ids[1], ids[0]))).toContainEqual(
    expect.objectContaining({ code: 'ACK_UTILTS_OWN_TRANSACTION_ID_DUPLICATE', blocking: true }),
  )
})

it('A505 E66 prevents an error on OTHER from being reported for OWN', () => {
  const sourceMessage = inboundE66(['NAD+DDQ'], [own])
  const replyTo = (referenceNumber: string) => buildAperakDraft({
    sourceMessage, outcome: 'negative', relatedTransactionReference: 'OTHER',
    applicationErrors: [{ ercCode: '41', fieldCode: '209', text: 'MANDATORY FIELD MISSING', referenceNumber }],
  })
  expect(edielDraftWire(replyTo('OTHER'))).toContain("RFF+ACW:OTHER'")
  expect(() => replyTo('OWN')).toThrow('utilts_aperak_transaction_reference_invalid')
})

it.each([
  ['A503', 'ERR::260+ERRDOC', '::260+ERRDOC', 'DOC+::260+ERRDOC'],
  ['A504', 'ERR::260+ERRDOC', 'ERR::260+', 'DOC+ERR::260+'],
] as const)('U108 %s copies only the physically present DOC components', (_field, before, after, expected) => {
  const sourceMessage = inboundErr(false, 'missing')
  const render = () => {
    const applicationErrors = errHeaderErrors(sourceMessage)
    const draft = buildAperakDraft({
      sourceMessage, outcome: 'negative', ackScope: 'message', utiltsHeaderRejected: true, applicationErrors,
    })
    return tokenizeEdifact(edielDraftWire(draft)).segments.filter(s => s.tag === 'DOC').map(s => s.raw)
  }
  expect(render()).toEqual(['DOC+ERR::260+ERRDOC'])
  sourceMessage.raw_payload = sourceMessage.raw_payload!.replace(before, after)
  sourceMessage.external_reference = 'CACHED'
  expect(render()).toEqual([expected])
})

it('U108 A509 copies the header role only when present and ignores the supplier on the IDE', () => {
  for (const roles of [['NAD+DDQ'], []]) {
    const sourceMessage = inboundE66(roles, [own])
    const response = edielDraftWire(buildAperakDraft({ sourceMessage }))
    expect(tokenizeEdifact(response).segments.filter(s => s.raw.startsWith('NAD+DDQ')).map(s => s.raw)).toEqual(roles)
  }
})

it('U109 A904 is absent for 100 and identifies the missing field for 41', () => {
  const positive = edielDraftWire(buildAperakDraft({ sourceMessage: inboundErr() }))
  expect(positive).toContain("ERC+100::260'FTX+AAO+++OK'")
  const negative = edielDraftWire(negativeErrReply('ERRTX2'))
  expect(negative).toContain("ERC+41::260'FTX+AAO++504::260+MANDATORY FIELD MISSING'")
})

it.each([
  ['E66', 'positive'], ['E66', 'negative'], ['ERR', 'positive'], ['ERR', 'negative'],
] as const)('A505 %s refuses ambiguous IDE selection for %s APERAK', (family, outcome) => {
  const sourceMessage = family === 'ERR' ? inboundErr(true) : inboundE66(['NAD+DDQ'], [own])
  const selected = family === 'ERR' ? 'ERRTX' : 'OTHER'
  const other = family === 'ERR' ? 'ERRTX2' : 'OWN'
  sourceMessage.raw_payload = sourceMessage.raw_payload!.replace('IDE+24+' + other, 'IDE+24+' + selected)
  const scope = { sourceMessage, ackScope: 'transaction' as const, relatedTransactionReference: selected }
  expect(() => buildAperakDraft({
    ...scope, outcome,
    applicationErrors: outcome === 'negative'
      ? [{ ercCode: '42', fieldCode: '505', text: 'INCORRECT DATA ' + selected, referenceNumber: selected }]
      : null,
  })).toThrow('utilts_aperak_transaction_reference_invalid')
})

it.each(['positive', 'negative'] as const)('A505 never defaults a %s response to the only named IDE among two', outcome => {
  const sourceMessage = inboundErr(true)
  sourceMessage.raw_payload = sourceMessage.raw_payload!.replace("IDE+24+ERRTX2'", "IDE+24+'")
  expect(() => buildAperakDraft({
    sourceMessage, outcome,
    applicationErrors: outcome === 'negative' ? [{ ercCode: '41', fieldCode: '505', text: 'MANDATORY FIELD MISSING' }] : null,
  })).toThrow('utilts_aperak_transaction_reference_required')
  const scoped = buildAperakDraft({ sourceMessage, ackScope: 'transaction', relatedTransactionReference: 'ERRTX' })
  expect(edielDraftWire(scoped)).toContain("RFF+ACW:ERRTX'")
})

// U 66–67. Separate legal parties from the technical envelope and validate
// the stored physical reply a second time before any delivery attempt.
function errChecks(role: 'DDQ' | 'DGI', statuses: string[] = [own]) {
  const sourceMessage = inboundE66(['NAD+' + role], statuses)
  sourceMessage.raw_payload = sourceMessage.raw_payload!.replace('91100:ZZ+21660:ZZ', '12345:ZZ+54321:ZZ')
  const response = edielDraftWire(buildUtiltsErrDraft({ sourceMessage, messageText: 'E51', relatedTransactionReference: 'OWN' }))
  const policy = resolveCanonicalEdielPolicy({
    family: 'UTILTS_ERR', messageCode: 'ERR', direction: 'outbound', referenceDate: '2026-10-01',
    associationAssignedCode: 'E5SE5A', applicationReference: '23-' + role + '-E66-T',
  })
  const check = (rawPayload: string, sourceRawPayload = sourceMessage.raw_payload!) => {
    const wire = tokenizeEdifact(rawPayload)
    return validateCanonicalAckGuide({
      policy, rawPayload, rawSegments: wire.segments.map(s => s.raw), una: wire.una, sourceRawPayload,
    })
  }
  const preflight = (raw_payload: string) => validateAckPreflight({
    sourceMessage,
    ackMessage: { ...sourceMessage, id: 'reply', direction: 'outbound', message_family: 'UTILTS_ERR',
      message_code: 'ERR', related_message_id: sourceMessage.id, raw_payload },
  })
  return { response, check, preflight, source: sourceMessage.raw_payload }
}

function moveAfterIde(raw: string, pattern: RegExp) {
  const [segment] = raw.match(pattern)!
  return raw.replace(segment, '').replace(/'IDE\+[^']+'/, match => match + segment)
}

const alteredHeaders = [
  ['04', '311', 'UNB', (s: string) => s.replace(/23-(DDQ|DGI)-E66-T/, '23-$1-E66-S')],
  ['05', '312', 'UNH/S009', (s: string) => s.replace('E5SE5A', 'OTHER')],
  ['06', '202', 'BGM/202', (s: string) => s.replace('ERR::260', 'E66::260')],
  ['07', '203', 'BGM/203', (s: string) => s.replace(/(BGM\+ERR::260\+[^+]+)/, '$1:')],
  ['08', '204', 'BGM/204/313', (s: string) => s.replace('+9+AB', '+0+AB')],
  ['09', '313', 'BGM/204/313', (s: string) => s.replace('+9+AB', '+9+XX')],
  ['10', '205', 'DTM/205', (s: string) => moveAfterIde(s, /DTM\+137[^']+'/)],
  ['11', '206', 'DTM/206', (s: string) => moveAfterIde(s, /DTM\+735[^']+'/)],
  ['12', '501', 'MKS/501/502', (s: string) => s.replace('MKS+23', 'MKS+27')],
  ['13', '502', 'MKS/501/502', (s: string) => s.replace('E02::260', 'E02::260+X')],
  ['14', '207', 'NAD/207/208', (s: string) => s.replace('MS+21660', 'MS+54321')],
  ['15', '208', 'NAD/207/208', (s: string) => s.replace('MR+91100', 'MR+12345')],
  ['16', '509', 'NAD/509', (s: string) => s.replace(/NAD\+(DDQ|DGI)'/, "NAD+$1++OTHER'")],
] as const

for (const role of ['DDQ', 'DGI'] as const) {
  it.each(alteredHeaders)('FK-U-F-066-1-%s/ERR F%s ' + role, (_key, _field, fieldPath, change) => {
    const { response, check, preflight } = errChecks(role)
    expect(response).toContain('54321:ZZ+12345:ZZ')
    expect(response).toContain("NAD+MS+21660:SVK:260'NAD+MR+91100:SVK:260'NAD+" + role + "'")
    expect(check(response)).toEqual([])
    expect(preflight(response).issues).toEqual([])
    const altered = change(response)
    expect(altered).not.toBe(response)
    expect.soft(check(altered)).toContainEqual(expect.objectContaining({ fieldPath, blocking: true }))
    expect(preflight(altered).ok).toBe(false)
  })
}

it('FK-U-F-066-1-04/ERR matching missing applications do not establish an original', () => {
  const { response, source, check } = errChecks('DDQ')
  expect(check(response.replace('23-DDQ-E66-T', ''), source.replace('23-DDQ-E66-T', '')))
    .toContainEqual(expect.objectContaining({ fieldPath: 'UNB', blocking: true }))
})

it.each([
  ['FK-U-F-066-1-16/ERR-LUCKA', 'PR-9fcdd09306c1', 'R', 'DDQ'],
  ['FK-U-F-066-1-16/ERR-SVAR', 'PR-9fcdd09306c1', 'R', 'DGI'],
  ['FK-U-F-067-1-11/ERR-SVAR', 'PR-0a7b71b8c0f7', 'D', 'DGI'],
] as const)('%s delegates to the primary field without adding a segment', (id, profile, requirement, role) => {
  const { response, check } = errChecks(role)
  const segment = requirement === 'R' ? 'NAD+' + role : own
  expect(fieldDecision({ id, profile, requirement, handling: 'Endast hänvisning', format: 'an..3', limits: [1] },
    { active: true, ordinal: [1], value: requirement === 'R' ? role : 'E88', direction: 'outbound' })).toBe('reference')
  const parts = tokenizeEdifact(response).segments.map(s => s.raw)
  expect(parts.filter(s => s === segment)).toHaveLength(1)
  expect(check(response)).toEqual([])
  const duplicated = response.replace(segment + "'", segment + "'" + segment + "'")
  expect(check(duplicated)).toContainEqual(expect.objectContaining({
    blocking: true, fieldPath: requirement === 'R' ? 'NAD/509' : 'UTILTS/223',
  }))
  if (requirement === 'D') {
    const absent = errChecks(role, [])
    expect(absent.response).not.toContain('STS+7+')
    expect(absent.check(absent.response)).toEqual([])
  }
})

it('FK-U-F-067-1-11/ERR does not forward an unreadable reason as a transaction value', () => {
  expect(() => errChecks('DDQ', ['STS+7++::260'])).toThrow(/223/)
})

it('FK-U-F-067-1-11/ERR holds matching blank F223 and never substitutes the sibling value', () => {
  const { response, source, check } = errChecks('DDQ')
  const unreadable = 'STS+7++::260'
  expect(check(response.replace(own, unreadable), source.replace(own, unreadable)))
    .toContainEqual(expect.objectContaining({ fieldPath: 'UTILTS/223', blocking: true }))
})

it('FK-U-F-066-1-16/ERR rejects an altered role even when its first component matches', () => {
  const { response, check, preflight } = errChecks('DDQ')
  const altered = response.replace("NAD+DDQ'", "NAD+DDQ:DGI'")
  expect(check(altered)).toContainEqual(expect.objectContaining({ fieldPath: 'NAD/509', blocking: true }))
  expect(preflight(altered).ok).toBe(false)
})

it('FK-U-F-066-1-10/ERR checks actual ERR bytes even with a stale segment projection', () => {
  const { response, source } = errChecks('DDQ')
  const policy = resolveCanonicalEdielPolicy({
    family: 'UTILTS_ERR', messageCode: 'ERR', direction: 'outbound', referenceDate: '2026-10-01',
    associationAssignedCode: 'E5SE5A', applicationReference: '23-DDQ-E66-T',
  })
  const wire = tokenizeEdifact(response)
  expect(validateCanonicalAckGuide({
    policy, rawPayload: moveAfterIde(response, /DTM\+137[^']+'/),
    rawSegments: wire.segments.map(s => s.raw), una: wire.una, sourceRawPayload: source,
  })).toContainEqual(expect.objectContaining({ fieldPath: 'DTM/205', blocking: true }))
})

it.each([
  ['10', '205', /DTM\+137[^']+/],
  ['11', '206', /DTM\+735[^']+/],
  ['16', '509', /NAD\+DDQ(?=')/],
] as const)('FK-U-F-066-1-%s/ERR F%s preserves trailing physical spaces', (_key, _field, pattern) => {
  const { response, check, preflight } = errChecks('DDQ')
  const altered = response.replace(pattern, segment => segment + ' ')
  expect(altered).not.toBe(response)
  expect.soft(check(altered).some(issue => issue.blocking)).toBe(true)
  expect(preflight(altered).ok).toBe(false)
})

it.each(['STS+7++E88::999', 'STS+7+41+E88::260', 'STS+7++Z01::260', 'STS+7++E88:SVK:260',
  'STS+7++E88::260 ', 'STS+7::260++E88::260', 'STS+7++E88::260+X',
])('FK-U-F-067-1-11/ERR rejects matching invalid reason composites %s', invalid => {
  const { response, source, check } = errChecks('DGI')
  expect.soft(check(response.replace(own, invalid), source.replace(own, invalid)))
    .toContainEqual(expect.objectContaining({ fieldPath: 'UTILTS/223', blocking: true }))
  expect(() => errChecks('DGI', [invalid])).toThrow(/223/)
})

it('FK-U-F-067-1-11/ERR preserves Z01 with its own code list', () => {
  const planning = 'STS+7++Z01:SVK:260'
  const { response, check } = errChecks('DDQ', [planning])
  expect(response).toContain(planning)
  expect(check(response)).toEqual([])
})

it('FK-U-F-066-1-16/ERR checks the actual role in the physical original', () => {
  const { response, source, check } = errChecks('DDQ')
  expect(check(response, source.replace("NAD+DDQ'", "NAD+DDQ '")))
    .toContainEqual(expect.objectContaining({ fieldPath: 'NAD/509', blocking: true }))
})

it.each(['12345', '54321'])('ERR blocks a matching non-PRODAT subaddress on %s', party => {
  const { response, source, check, preflight } = errChecks('DDQ')
  const insert = (raw: string) => raw.replace(party + ':ZZ', party + ':ZZ:OTHER')
  const altered = insert(response)
  expect.soft(check(altered, insert(source))).toContainEqual(expect.objectContaining({ fieldPath: 'UNB', blocking: true }))
  expect(preflight(altered).issues.some(i => i.message.includes('subadress'))).toBe(true)
})

it('moves the offset after the physical IDE even when the BGM reference contains IDE', () => {
  const original = "BGM+ERR::260+UTIDE123+9+AB'DTM+735:?+0100:406'NAD+DDQ'IDE+24+OWN'"
  expect(moveAfterIde(original, /DTM\+735[^']+'/)).toBe(
    "BGM+ERR::260+UTIDE123+9+AB'NAD+DDQ'IDE+24+OWN'DTM+735:?+0100:406'",
  )
})
