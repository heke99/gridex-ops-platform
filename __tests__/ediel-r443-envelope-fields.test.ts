import { expect, it, vi } from 'vitest'
import { EdifactEnvelopeCodec as codec, type EdifactEnvelopeEncodeInput } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { assertEdifactUnocSyntax3 } from '@/lib/ediel/core/edifactEncoding'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { validateEdifactEnvelope, type EdifactEnvelopeIssueCode } from '@/lib/ediel/core/edifactValidation'
import { compareEnvelope, fieldDecision, previousEditionWindow, type Transaction, type Evidence } from '@/lib/ediel/rulebook/r443'
import { getUtiltsApplicationReferenceTarget } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { prodatInboundUnhAccepted, prodatInboundVersionDecision, selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'

// T 24.A r7 pp. 23–28. Fixed, synthetic registrations in an offline comparison.
// Exercise the actual codecs, version rules and UTILTS producer. No DB or SMTP.
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const now = '2026-12-12T23:07:00Z'
const day = '2026-12-13'
const tx: Transaction = {
  tenant: 'supplier', operator: '11111', principal: '33333', technicalReceiver: '22222', counterpart: '44444',
  senderSubaddress: 'RETURN', subaddress: 'NETWORK', from: 'out@example.invalid', to: 'network@example.invalid',
  reply: 'reply@example.invalid', returnPath: 'return@example.invalid', route: 'r1', certificate: 'test-certificate',
  point: 'point', actor: 'operator', purpose: 'switch', event: now, reference: '700101',
  environment: 'test', role: 'DDQ', variant: 'Z03L', model: 'P2', edition: 'P26',
}
const kinds: Evidence['kind'][] = ['registration', 'route', 'certificate', 'authority', 'mandate', 'customer', 'application']
function matches(raw: string, context = tx) {
  const sources = kinds.map(kind => ({
    kind, scope: { ...context }, source: 'fixture-' + kind, from: '2026-01-01T00:00:00Z', until: '2028-01-01T00:00:00Z',
  }))
  return compareEnvelope(raw, context, sources, now)
}

const prodat = {
  messageReference: '1',
  messageTypeToken: selectRulebookVersion({ family: 'PRODAT', referenceDate: day }).messageTypeToken,
  businessSegments: ['BGM+Z03+DOC+9+NA', 'DTM+137:202612130007:203',
    'NAD+FR+33333:160:SVK+++++++SE', 'NAD+DO+44444:160:SVK+++++++SE', 'LIN+1'],
}
function encode(changes: Partial<EdifactEnvelopeEncodeInput> = {}) {
  return codec.encode({
    sender: tx.operator, receiver: tx.technicalReceiver, senderSubAddress: tx.senderSubaddress,
    receiverSubAddress: tx.subaddress, environment: tx.environment, createdAt: new Date(now),
    interchangeReference: tx.reference, applicationReference: '23-DDQ-PRODAT',
    acknowledgementRequest: true, messages: [prodat], ...changes,
  })
}

function read(raw: string, tag: string, position: number) {
  const wire = tokenizeEdifact(raw)
  return segmentComposite(wire.segments.find(segment => segment.tag === tag), position, wire.una)
}
function rejectMutation(raw: string, from: string, to: string, code: EdifactEnvelopeIssueCode) {
  expect(validateEdifactEnvelope(raw).syntaxOk).toBe(true)
  const changed = raw.replace(from, to)
  expect(changed).not.toBe(raw)
  const result = validateEdifactEnvelope(changed)
  expect(result.syntaxOk).toBe(false)
  expect(result.issues).toContainEqual(expect.objectContaining({ code, severity: 'error' }))
}

const advice = [
  ['FK-ENV-UNA-1', 'componentDataElementSeparator', ':'],
  ['FK-ENV-UNA-2', 'dataElementSeparator', '+'],
  ['FK-ENV-UNA-3', 'decimalMark', '.'],
  ['FK-ENV-UNA-4', 'releaseCharacter', '?'],
  ['FK-ENV-UNA-5', 'repetitionSeparator', ' '],
  ['FK-ENV-UNA-6', 'segmentTerminator', "'"],
] as const
for (const [offset, [id, key, value]] of advice.entries()) {
  it(id + ' serializes ' + key + ' and rejects a letter in its physical position', () => {
    const raw = encode()
    expect(raw.slice(0, 3)).toBe('UNA')
    expect(raw[3 + offset]).toBe(value)
    expect(codec.decode(raw).una[key]).toBe(value)
    const changed = raw.slice(0, 3 + offset) + 'X' + raw.slice(4 + offset, 9)
    rejectMutation(raw, raw.slice(0, 9), changed, 'una_service_string_invalid')
  })
}

it('FK-ENV-UNB-S001-0001 sends the UNOC repertoire for PRODAT', () => {
  const raw = encode()
  expect(read(raw, 'UNB', 1)[0]).toBe('UNOC')
  expect(() => assertEdifactUnocSyntax3(raw)).not.toThrow()
  expect(() => assertEdifactUnocSyntax3(raw.replace('UNOC:3', 'UNOB:3'))).toThrow('edifact_unoc_syntax_3_required')
  expect(matches(raw.replace('UNOC:3', 'UNOB:3'))).toBe(false)
  rejectMutation(raw, 'UNOC:3', ':3', 'unb_syntax_identifier_invalid')
})
it('FK-ENV-UNB-S001-0002 requires syntax version 3 even when another version parses', () => {
  const raw = encode()
  expect(read(raw, 'UNB', 1)[1]).toBe('3')
  expect(() => assertEdifactUnocSyntax3(raw.replace('UNOC:3', 'UNOC:2'))).toThrow('edifact_unoc_syntax_3_required')
  expect(matches(raw.replace('UNOC:3', 'UNOC:2'))).toBe(false)
  rejectMutation(raw, 'UNOC:3', 'UNOC', 'unb_syntax_identifier_invalid')
})

// An agent's interchange addresses are distinct from the legal parties in NAD.
it('FK-ENV-UNB-S002-0004 binds the sender to the registered operator', () => {
  const raw = encode()
  expect(codec.decode(raw).sender).toBe('11111')
  expect(read(raw, 'NAD', 2)[0]).toBe('33333')
  expect(matches(raw)).toBe(true)
  expect(matches(encode({ sender: tx.principal }))).toBe(false)
  expect(() => encode({ sender: ' ' })).toThrow('edifact_party_identifier_required')
})
it('FK-ENV-UNB-S003-0010 binds the receiver to the technical destination', () => {
  const raw = encode()
  expect(codec.decode(raw).receiver).toBe('22222')
  expect(raw).toContain('NAD+DO+44444:160:SVK')
  expect(matches(raw)).toBe(true)
  expect(matches(encode({ receiver: tx.counterpart }))).toBe(false)
  expect(() => encode({ receiver: '' })).toThrow('edifact_party_identifier_required')
})
it('FK-ENV-UNB-S002-0007 requires ZZ for the five-digit sender', () => {
  const raw = encode()
  expect(codec.decode(raw).senderQualifier).toBe('ZZ')
  expect(matches(raw)).toBe(true)
  expect(matches(raw.replace('11111:ZZ:', '11111::'))).toBe(false)
  expect(matches(encode({ senderQualifier: '14' }))).toBe(false)
})
it('FK-ENV-UNB-S003-0007 requires ZZ for the five-digit receiver', () => {
  const raw = encode()
  expect(codec.decode(raw).receiverQualifier).toBe('ZZ')
  expect(matches(raw)).toBe(true)
  expect(matches(raw.replace('22222:ZZ:', '22222::'))).toBe(false)
  expect(matches(encode({ receiverQualifier: 'ZZZ' }))).toBe(false)
})

async function utilts() {
  const draft = await buildUtiltsOutboundDraft({
    code: 'E66', environment: 'test', senderEdielId: tx.operator, receiverEdielId: tx.technicalReceiver,
    senderSubAddress: tx.senderSubaddress, receiverSubAddress: tx.subaddress, createdAt: new Date(now),
    applicationReference: '23-DDQ-E66-S', externalReference: 'DOC', transactionReference: 'TX',
    payload: { legalSenderEdielId: tx.principal, legalReceiverEdielId: tx.counterpart,
      meterPointId: '735999100001686670', gridAreaId: 'TES', siteType: 'Consumption', quantity: 5, readingType: 'E12',
      periodStart: '2026-09-30T00:00:00+01:00', periodEnd: '2026-10-01T00:00:00+01:00',
      registrationTime: '2026-10-01T10:00:00+01:00' },
  })
  expect(draft.rawPayload).toBeTruthy()
  return draft.rawPayload!
}

// Optional at the profile level. Check the decoded component's width separately
// from whether the address is registered for this particular transaction.
function checkAddressWidth(position: 2 | 3, field: string) {
  function decision(value: string | null, direction: 'inbound' | 'outbound') {
    const raw = encode(position === 2 ? { senderSubAddress: value } : { receiverSubAddress: value })
    return fieldDecision({
      id: field, profile: 'PR-1f65e673b637', limits: [1], requirement: 'O', format: 'an..14', handling: 'Valfritt',
    }, { active: true, ordinal: [1], direction, value: read(raw, 'UNB', position)[2] ?? null })
  }
  expect(decision(null, 'outbound')).toBe('omit')
  expect(decision('A'.repeat(14), 'outbound')).toBe('present')
  expect(decision('A'.repeat(15), 'outbound')).toBe('stop')
  expect(decision('A'.repeat(15), 'inbound')).toBe('review')
}
const reverseRouting = 'FK-ENV-UNB-S002-0008'
const deliveryRouting = 'FK-ENV-UNB-S003-0014'
it(reverseRouting + ' carries the configured PRODAT return address and omits it in UTILTS', async () => {
  checkAddressWidth(2, reverseRouting)
  expect(read(encode(), 'UNB', 2)).toEqual(['11111', 'ZZ', 'RETURN'])
  expect(matches(encode({ senderSubAddress: 'OTHER' }))).toBe(false)
  expect(read(encode({ senderSubAddress: null }), 'UNB', 2)).toEqual(['11111', 'ZZ'])
  expect(read(await utilts(), 'UNB', 2)).toEqual(['11111', 'ZZ'])
})
it(deliveryRouting + ' carries the configured PRODAT delivery address and omits it in UTILTS', async () => {
  checkAddressWidth(3, deliveryRouting)
  expect(read(encode(), 'UNB', 3)).toEqual(['22222', 'ZZ', 'NETWORK'])
  expect(matches(encode({ receiverSubAddress: 'OTHER' }))).toBe(false)
  expect(read(encode({ receiverSubAddress: null }), 'UNB', 3)).toEqual(['22222', 'ZZ'])
  expect(read(await utilts(), 'UNB', 3)).toEqual(['22222', 'ZZ'])
})

it('FK-ENV-UNB-S004-0017 uses the Stockholm date across UTC midnight', () => {
  const raw = encode()
  expect(codec.decode(raw).date).toBe('261213')
  rejectMutation(raw, '261213:0007', '260229:0007', 'unb_date_invalid')
})
it('FK-ENV-UNB-S004-0019 uses local HHmm with winter and summer offsets', () => {
  const raw = encode()
  expect(codec.decode(raw).time).toBe('0007')
  expect(codec.decode(encode({ createdAt: new Date('2026-06-12T23:07:00Z') })).time).toBe('0107')
  rejectMutation(raw, '261213:0007', '261213:2400', 'unb_time_invalid')
})
it('FK-ENV-UNB-0020 binds a new interchange to its own control reference', () => {
  const raw = encode()
  expect(codec.decode(raw).interchangeReference).toBe('700101')
  expect(read(raw, 'UNZ', 2)).toEqual(['700101'])
  const next = encode({ interchangeReference: '700102' })
  expect(matches(next)).toBe(false)
  expect(matches(next, { ...tx, reference: '700102' })).toBe(true)
  expect(() => encode({ interchangeReference: ' ' })).toThrow('edifact_interchange_reference_required')
  rejectMutation(raw, '+700101++', '+++', 'envelope_reference_missing')
})

it('FK-ENV-UNB-0026 distinguishes agent roles and names the requested UTILTS message type', () => {
  expect(matches(encode())).toBe(true)
  const otherRole = encode({ applicationReference: '23-DGI-PRODAT' })
  expect(matches(otherRole)).toBe(false)
  const esco = otherRole.replace('BGM+Z03', 'BGM+Z13')
  expect(matches(esco, { ...tx, model: 'P5', variant: 'Z13V', role: 'DGI' })).toBe(true)
  const target = (raw: string) => getUtiltsApplicationReferenceTarget({
    messageCode: 'E73', applicationReference: codec.decode(raw).applicationReference,
  })
  const request = encode({ applicationReference: '23-DGI-E66-T', senderSubAddress: null, receiverSubAddress: null,
    messages: [{ messageReference: '2', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: ['BGM+E73::260+DOC+9+AB'] }] })
  expect(target(request)).toBe('E66')
  expect(() => target(request.replace('23-DGI-E66-T', '23-DGI-E73-T'))).toThrow(/target_invalid/)
})
it('FK-ENV-UNB-0031 requests a technical receipt for PRODAT and excludes a reply to CONTRL', () => {
  expect(codec.decode(encode()).acknowledgementRequest).toBe('1')
  const response = { messages: [{ messageReference: 'ACK', messageTypeToken: 'CONTRL:2:2:UN:EDIEL2',
    businessSegments: ['UCI+SOURCE+22222:ZZ+11111:ZZ+7'] }] }
  expect(codec.decode(encode({ ...response, acknowledgementRequest: false })).acknowledgementRequest).toBeNull()
  expect(() => encode({ ...response, acknowledgementRequest: true })).toThrow('UNB/0031')
})
it('FK-ENV-UNB-0035 sets test indicator 1 and omits the physical element in production', () => {
  const raw = encode()
  expect(codec.decode(raw)).toMatchObject({ environment: 'test', testIndicator: '1' })
  const ordinary = codec.decode(encode({ environment: 'production' }))
  expect(ordinary.environment).toBe('production')
  expect(ordinary.segments[0].elements[11]).toBeUndefined()
  rejectMutation(raw, "++1++1'UNH", "++1++0'UNH", 'unb_test_indicator_invalid')
})

it('FK-ENV-UNZ-0036 counts UNH messages and rejects a false total', async () => {
  const raw = await utilts()
  expect(codec.decode(raw).messageCount).toBe(1)
  rejectMutation(raw, 'UNZ+1+', 'UNZ+2+', 'unz_count_mismatch')
  const batch = encode({ messages: [prodat, { ...prodat, messageReference: '2' }] })
  expect(codec.decode(batch).messageCount).toBe(2)
  expect(validateEdifactEnvelope(batch).syntaxOk).toBe(true)
})
it('FK-ENV-UNZ-0020 repeats the exact UNB reference', () => {
  const raw = encode()
  expect(read(raw, 'UNZ', 2)).toEqual(read(raw, 'UNB', 5))
  rejectMutation(raw, 'UNZ+1+700101', 'UNZ+1+700102', 'unz_unb_reference_mismatch')
  rejectMutation(raw, 'UNZ+1+700101', 'UNZ+1+', 'envelope_reference_missing')
})

// P26/P27 and U. Select the profile from the family of the original before
// encoding the APERAK. Component mutations must fail even with unchanged counts.
const profiles = [
  ['PRODAT', undefined, 'PRODAT:D:97A:UN:E2SE6A'],
  ['UTILTS', undefined, 'UTILTS:D:02B:UN:E5SE5A'],
  ['APERAK', 'PRODAT', 'APERAK:D:96A:UN:E2SE6A'],
  ['APERAK', 'UTILTS', 'APERAK:D:04A:UN:E5SE5A'],
] as const
const components = [
  ['FK-ENV-UNH-S009-0065', 'family', 'UTILTS'],
  ['FK-ENV-UNH-S009-0052', 'version', '2'],
  ['FK-ENV-UNH-S009-0054', 'release', '02B'],
  ['FK-ENV-UNH-S009-0051', 'agency', 'ZZ'],
  ['FK-ENV-UNH-S009-0057', 'association', 'E2SE7A'],
] as const
for (const [index, [id, field, wrong]] of components.entries()) {
  it(id + ' selects the physical ' + field + ' and rejects a conflicting PRODAT header', () => {
    for (const [family, sourceMessageFamily, expected] of profiles) {
      const { messageTypeToken } = selectRulebookVersion({ family, sourceMessageFamily, referenceDate: day })
      const isUtilts = (sourceMessageFamily ?? family) === 'UTILTS'
      const raw = encode({
        applicationReference: isUtilts ? '23-DDQ-E66-S' : '23-DDQ-PRODAT',
        senderSubAddress: null, receiverSubAddress: null,
        messages: [{ messageReference: '1', messageTypeToken,
          businessSegments: [family === 'APERAK' ? 'BGM+313+ACK+9' : isUtilts ? 'BGM+E66::260+DOC+9+AB' : 'BGM+Z03+DOC+9+NA'] }],
      })
      expect(read(raw, 'UNH', 2)[index]).toBe(expected.split(':')[index])
    }
    const raw = encode()
    const original = read(raw, 'UNH', 2)
    expect(prodatInboundUnhAccepted(original, day)).toBe(true)
    for (const replacement of [wrong, '']) {
      const changed = [...original]
      changed[index] = replacement
      const mutation = raw.replace(original.join(':'), changed.join(':'))
      expect(matches(mutation)).toBe(false)
      expect(prodatInboundUnhAccepted(read(mutation, 'UNH', 2), day)).toBe(false)
    }
  })
}
it('FK-ENV-UNH-S009-0057-MOTTAG-2027-04-14 closes the old version decision at Stockholm midnight', () => {
  const version = read(encode(), 'UNH', 2)[4]
  expect(version).toBe('E2SE6A')
  expect(previousEditionWindow('2027-04-14T21:59:59Z')).toBe(true)
  expect(previousEditionWindow('2027-04-14T22:00:00Z')).toBe(false)
  expect(prodatInboundVersionDecision({ version, referenceDate: '2027-04-14' }).utfall.status).toBe('pass')
  // Registry decision only. An observation in log mode is not a live rejection.
  expect(prodatInboundVersionDecision({ version, referenceDate: '2027-04-15' }).utfall.status).toBe('fail')
  const current = selectRulebookVersion({ family: 'PRODAT', referenceDate: '2027-04-15' }).messageTypeToken
  expect(current).toBe('PRODAT:D:97A:UN:E2SE7A')
  expect(prodatInboundVersionDecision({ version: current.split(':')[4], referenceDate: '2027-04-15' }).utfall.status).toBe('pass')
})

it('FK-ENV-UNH-0062 requires a unique message reference no longer than 14 characters', () => {
  const raw = encode()
  expect(read(raw, 'UNH', 1)).toEqual(['1'])
  rejectMutation(raw, 'UNH+1+', 'UNH++', 'envelope_reference_missing')
  const bounded = (messageReference: string) => encode({ messages: [{ ...prodat, messageReference }] })
  expect(read(bounded('1'.repeat(14)), 'UNH', 1)).toEqual(['1'.repeat(14)])
  expect(() => bounded('1'.repeat(15))).toThrow('edifact_message_reference_length_invalid')
  expect(() => encode({ messages: [prodat, prodat] })).toThrow('edifact_message_reference_duplicate')
})
it('FK-ENV-UNT-0074 counts physical segments including UNH and UNT', () => {
  const raw = encode()
  expect(read(raw, 'UNT', 1)).toEqual(['7'])
  const longer = encode({ messages: [{ ...prodat, businessSegments: [...prodat.businessSegments, 'LIN+2'] }] })
  expect(read(longer, 'UNT', 1)).toEqual(['8'])
  rejectMutation(longer, 'UNT+8+', 'UNT+7+', 'unt_count_mismatch')
  rejectMutation(raw, 'UNT+7+', 'UNT++', 'unt_count_mismatch')
})
it('FK-ENV-UNT-0062 repeats the reference of the specific physical message', () => {
  const raw = encode()
  expect(read(raw, 'UNT', 2)).toEqual(read(raw, 'UNH', 1))
  rejectMutation(raw, 'UNT+7+1', 'UNT+7+2', 'unt_unh_reference_mismatch')
  rejectMutation(raw, 'UNT+7+1', 'UNT+7+', 'envelope_reference_missing')
})
