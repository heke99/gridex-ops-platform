import { parseInterchange } from '@/lib/ediel/core/parsedInterchange'
import { buildContrlDraft } from '@/lib/ediel/ack'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { prodatInboundVersionDecision } from '@/lib/ediel/rulebook/versionSelector'
import { expect, it } from 'vitest'
import { validateAckPreflight } from '@/lib/ediel/core/ackPreflight'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { validateEdifactHeaderGuide } from '@/lib/ediel/rulebook/edifactHeaderGuide'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'

const common = [
  ['UNB/S005/0022', 6, 'A'], ['UNB/S005/0025', 6, ':A'], ['UNB/0029', 8, 'A'], ['UNB/0032', 10, 'A'],
  ['UNH/0068', 3, 'A'], ['UNH/S010/0070', 4, '1'], ['UNH/S010/0073', 4, ':1'],
] as const
const ackOnly = [
  ['UNB/0031', 9, '1'], ['UCI/0085', 5, '1'], ['UCI/0013', 6, 'UNB'],
  ['UCI/S011/0098', 7, '1'], ['UCI/S011/0104', 7, ':1'],
] as const
const contrl = 'CONTRL:2:2:UN:EDIEL2'
const uci = 'UCI+260831181101+91100:ZZ+21660:ZZ+1'
function encode(messageTypeToken: string, segment = uci, request = false) {
  return EdifactEnvelopeCodec.encode({
    sender: '21660', receiver: '91100', environment: 'test', applicationReference: '23-DDQ-E66-T',
    acknowledgementRequest: request, interchangeReference: 'ACK-I',
    messages: [{ messageReference: 'OWN', messageTypeToken, businessSegments: [segment] }],
  })
}
const profiles = [
  contrl, 'UTILTS:D:02B:UN:E5SE5A', 'APERAK:D:04A:UN:E5SE5A',
  'PRODAT:D:97A:UN:E2SE6A', 'APERAK:D:96A:UN:E2SE6A',
  'PRODAT:D:97A:UN:E2SE7A', 'APERAK:D:96A:UN:E2SE7A',
]
for (const token of profiles) {
  const ack = token === contrl
  for (const [path, index, value] of ack ? [...common, ...ackOnly] : common) {
    const id = 'FK-' + (ack ? 'CONTRL-' : 'ENV-') + path.replaceAll('/', '-')
    it(id + ' ' + token, () => {
      const original = encode(token, ack ? uci : 'BGM+X', !ack)
      const mutated = original.split("'").map(segment => {
        if (!segment.startsWith(path.slice(0, 3) + '+')) return segment
        const parts = segment.split('+')
        expect(parts[index] ?? '').toBe('')
        parts[index] = value
        return parts.join('+')
      }).join("'")
      expect(mutated).not.toBe(original)
      const guide = (rawPayload: string) => validateEdifactHeaderGuide({ direction: 'outbound', rawPayload })
      expect(guide(original)).toEqual([])
      expect(guide(mutated)).toContainEqual(expect.objectContaining({ blocking: true, fieldPath: token.endsWith(':E2SE6A') && index === 4 ? 'UNH/S010' : path }))
      if (ack) {
        const sourceMessage = energyHandoffMessage()
        const check = (raw_payload: string) => validateAckPreflight({ sourceMessage, ackMessage: {
          ...sourceMessage, id: 'ack', direction: 'outbound', message_family: 'CONTRL', related_message_id: sourceMessage.id,
          parsed_payload: { ackOutcome: 'positive' }, raw_payload,
        } })
        expect(check(original).ok).toBe(true)
        expect(check(mutated).ok).toBe(false)
        expect(validateEdifactHeaderGuide({ direction: 'inbound', rawPayload: mutated })).toEqual([])
      }
    })
  }
}
it('blocks populated excluded elements during encoding', () => {
  expect(() => encode(contrl, uci + '+++:1')).toThrow('UCI/S011/0104')
  expect(() => encode(contrl, uci, true)).toThrow('UNB/0031')
  expect(() => encode(contrl + '+A')).toThrow('UNH/0068')
})

it.each(['1', '4'])('uses physical UNA, preserves spaces and distinguishes UCS for action %s', action => {
  const raw = "UNA*;.! ~UNB;UNOC*3;A;B;261210*1000;I~UNH;1;CONTRL*2*2*UN*EDIEL2~UCI;I;A;B;" + action
  const tail = "~UCS;2;1~UNT;4;1~UNZ;1;I~"
  const guide = (extra: string) => validateEdifactHeaderGuide({ direction: 'outbound', rawPayload: raw + extra + tail })
  expect(guide(';;;*')).toEqual([])
  expect(guide(';;;* ').map(i => i.fieldPath)).toEqual(['UCI/S011/0104'])
  expect(guide(';!;;UNB;1*2').map(i => i.fieldPath)).toEqual(['UCI/0085', 'UCI/0013', 'UCI/S011/0098', 'UCI/S011/0104'])
})

it.each(profiles)(
  'a trailing S009 component does not disable X checks for %s', token => {
    const ack = token === contrl
    const original = encode(token, ack ? uci : 'BGM+X')
    const mutated = original.replace(token + "'", token + ":+A'").replace(uci, uci + '+++:1')
    const guide = validateEdifactHeaderGuide({ direction: 'outbound', rawPayload: mutated })
    expect(guide.map(i => i.fieldPath)).toContain('UNH/0068')
    if (ack) {
      expect(guide.map(i => i.fieldPath)).toContain('UCI/S011/0104')
      expect(() => encode(token + ':', uci + '+++:1')).toThrow('UCI/S011/0104')
      expect(() => encode(token + ':', uci, true)).toThrow('UNB/0031')
      const sourceMessage = energyHandoffMessage()
      const result = validateAckPreflight({ sourceMessage, ackMessage: {
        ...sourceMessage, id: 'ack', direction: 'outbound', message_family: 'CONTRL', related_message_id: sourceMessage.id,
        parsed_payload: { ackOutcome: 'positive' }, raw_payload: mutated,
      } })
      expect(result.ok).toBe(false)
      expect(result.issues.some(item => item.message.includes('UCI/S011/0104'))).toBe(true)
    }
  },
)

// Exercise the codec independently of the X checks. Keep technical identities
// distinct from the original UCI parties, and counters distinct from references.
function sample(token: string, environment: 'test' | 'production' = 'test', withOptional = false) {
  return EdifactEnvelopeCodec.encode({
    sender: '21660', receiver: '91100', environment, createdAt: new Date('2026-12-31T23:15:00Z'),
    senderSubAddress: withOptional ? 'A:1' : null, receiverSubAddress: withOptional ? 'B+2' : null,
    applicationReference: withOptional ? '23-DDQ-E66-T' : null,
    acknowledgementRequest: withOptional && token === profiles[1], interchangeReference: 'I-123',
    messages: [{ messageReference: 'M-42', messageTypeToken: token, businessSegments: [token === contrl ? uci : 'BGM+X'] }],
  })
}

for (const [i, separator] of [...":+.? '"].entries()) {
  it('FK-ENV-UNA-' + (i + 1), () => {
    for (const token of profiles.slice(1)) {
      const raw = sample(token)
      expect(raw.slice(0, 3)).toBe('UNA')
      expect(raw[3 + i]).toBe(separator)
      expect(EdifactEnvelopeCodec.decode(raw).una.raw[3 + i]).toBe(separator)
      expect(checkInboundInterchangeService(raw.slice(9)).map(f => f.code)).toContain('una_missing_for_unoc3')
    }
  })
}
it('FK-CONTRL-UNA', () => {
  const raw = sample(contrl)
  expect(raw.startsWith("UNA:+.? 'UNB+UNOC:3+")).toBe(true)
  expect(checkInboundInterchangeService(raw).map(f => f.code)).not.toContain('una_missing_for_unoc3')
  expect(checkInboundInterchangeService(raw.slice(9)).map(f => f.code)).toContain('una_missing_for_unoc3')
})

const invalidEnvelope = [
  ['UNB-S001-0001', 'UNOC:3', 'BAD:3', 'unb_syntax_identifier_invalid'],
  ['UNB-S001-0002', 'UNOC:3', 'UNOC:9', 'unb_syntax_identifier_invalid'],
  ['UNB-S004-0017', '270101:0015', '270229:0015', 'unb_date_invalid'],
  ['UNB-S004-0019', '270101:0015', '270101:2460', 'unb_time_invalid'],
  ['UNB-0020', '+I-123+', '++', 'envelope_reference_missing'],
  ['UNB-0035', "+1'UNH", "+0'UNH", 'unb_test_indicator_invalid'],
  ['UNH-0062', 'UNH+M-42+', 'UNH++', 'envelope_reference_missing'],
  ['UNT-0074', 'UNT+3+', 'UNT+2+', 'unt_count_mismatch'],
  ['UNT-0062', 'UNT+3+M-42', 'UNT+3+OTHER', 'unt_unh_reference_mismatch'],
  ['UNZ-0036', 'UNZ+1+', 'UNZ+2+', 'unz_count_mismatch'],
  ['UNZ-0020', 'UNZ+1+I-123', 'UNZ+1+OTHER', 'unz_unb_reference_mismatch'],
] as const
const invalidService = [
  ['UNB-S002-0004', '+21660:ZZ+', '+:ZZ+', 'unb_party_identifier_length'],
  ['UNB-S003-0010', '+91100:ZZ+', '+:ZZ+', 'unb_party_identifier_length'],
  ['UNB-S002-0007', '+21660:ZZ+', '+21660:ABCDE+', 'unb_party_qualifier_length'],
  ['UNB-S003-0007', '+91100:ZZ+', '+91100:ABCDE+', 'unb_party_qualifier_length'],
  ['UNB-0026', '+23-DDQ-E66-T+', '+123456789012345+', 'unb_reference_length'],
] as const

for (const token of profiles) {
  const prefix = token === contrl ? 'FK-CONTRL-' : 'FK-ENV-'
  for (const [path, original, changed, code] of invalidEnvelope) {
    it(prefix + path + ' ' + token, () => {
      const raw = sample(token)
      expect(raw).toContain(original)
      expect(validateEdifactEnvelope(raw).ok).toBe(true)
      const result = validateEdifactEnvelope(raw.replace(original, changed))
      expect(result.ok).toBe(false)
      expect(result.issues.map(i => i.code)).toContain(code)
      if (path === 'UNB-0035') {
        const production = sample(token, 'production')
        expect(production).toContain("+I-123'UNH")
        expect(EdifactEnvelopeCodec.decode(production).testIndicator).toBeNull()
      }
    })
  }
  for (const [path, original, changed, code] of invalidService) {
    it(prefix + path + ' ' + token, () => {
      const raw = sample(token, 'test', path === 'UNB-0026')
      const findings = (input: string) => checkInboundInterchangeService(input).map(f => f.code)
      expect(raw).toContain(original)
      expect(findings(raw)).not.toContain(code)
      expect(findings(raw.replace(original, changed))).toContain(code)
      if (code === 'unb_party_qualifier_length') {
        const party = path === 'UNB-S002-0007' ? 'S002' : 'S003'
        const issues = checkInboundInterchangeService(raw.replace(original, changed)).filter(f => f.code === code)
        expect(issues).toEqual([expect.objectContaining({
          message: 'UNB/' + party + '/0007 ska vara an..4.', syntaxErrorCode: '40',
        })])
      }
      if (path === 'UNB-0026') expect(EdifactEnvelopeCodec.decode(sample(token)).applicationReference).toBeNull()
    })
  }
  for (const [path, prop, value] of [
    ['UNB-S002-0008', 'senderSubAddress', 'A:1'], ['UNB-S003-0014', 'receiverSubAddress', 'B+2'],
  ] as const) {
    it(prefix + path + ' ' + token, () => {
      expect(EdifactEnvelopeCodec.decode(sample(token))[prop]).toBeNull()
      expect(EdifactEnvelopeCodec.decode(sample(token, 'test', true))[prop]).toBe(value)
    })
  }
  for (const [index, field] of ['0065', '0052', '0054', '0051', '0057'].entries()) {
    it(prefix + 'UNH-S009-' + field + ' ' + token, () => {
      const envelope = EdifactEnvelopeCodec.decode(sample(token))
      const unh = envelope.segments.filter(s => s.tag === 'UNH')
      expect(unh).toHaveLength(1)
      const type = segmentComposite(unh[0], 2, envelope.una)
      expect(type).toHaveLength(5)
      expect(type[index]).toBe(token.split(':')[index])
      const altered = token.split(':')
      altered[index] = 'BAD'
      const raw = sample(token)
      const changed = raw.replace(token, altered.join(':'))
      const message = parseInterchange(changed).messages[0]
      expect(message.typeToken.split(':')).toEqual(altered)
      expect(message.family).toBe(altered[0])
      if (token === contrl && index > 0) {
        const codes = (input: string) => checkInboundInterchangeService(input, { at: new Date('2026-12-17T00:00:00Z') }).map(f => f.code)
        expect(codes(raw)).not.toContain('contrl_unh_version_invalid')
        expect(codes(changed)).toContain('contrl_unh_version_invalid')
      }
    })
  }
}

it('requires a message type token before encoding', () => {
  expect(() => sample('')).toThrow('edifact_message_type_token_required')
})

it('FK-ENV-UNB-0031', () => {
  expect(EdifactEnvelopeCodec.decode(sample(profiles[1], 'test', true)).acknowledgementRequest).toBe('1')
  expect(EdifactEnvelopeCodec.decode(sample(profiles[1])).acknowledgementRequest).toBeNull()
  expect(() => encode(contrl, uci, true)).toThrow('UNB/0031')
})
it('FK-ENV-UNH-S009-0057-MOTTAG-2027-04-14', () => {
  const decision = (version: string, referenceDate: string) =>
    prodatInboundVersionDecision({ version, referenceDate }).utfall.status
  expect(decision('E2SE6A', '2027-04-14')).toBe('pass')
  expect(decision('E2SE6A', '2027-04-15')).toBe('fail')
  for (const date of ['2027-04-14', '2027-04-15']) expect(decision('E2SE7A', date)).toBe('pass')
})

for (const [path, element, component, value] of [
  ['0020', 1, 0, 'ORIG-01'],
  ['S002-0004', 2, 0, '91100'], ['S002-0007', 2, 1, 'ZZ'], ['S002-0008', 2, 2, 'SRC:1'],
  ['S003-0010', 3, 0, '21660'], ['S003-0007', 3, 1, 'ZZ'], ['S003-0014', 3, 2, 'DST+2'],
  ['0083', 4, 0, null],
] as const) {
  it('FK-CONTRL-UCI-' + path, () => {
    for (const outcome of ['positive', 'negative'] as const) {
      const raw_payload = EdifactEnvelopeCodec.encode({
        sender: '91100', receiver: '21660', senderSubAddress: 'SRC:1', receiverSubAddress: 'DST+2',
        interchangeReference: 'ORIG-01', environment: 'test', acknowledgementRequest: true,
        applicationReference: '23-DDQ-PRODAT', messages: [{ messageReference: 'ORIG-M',
          messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A', businessSegments: ['BGM+Z01+DOC+9'] }],
      })
      const sourceMessage = { ...energyHandoffMessage(), message_family: 'PRODAT' as const, message_code: 'Z01',
        raw_payload, application_reference: '23-DDQ-PRODAT', sender_sub_address: 'OTHER', receiver_sub_address: 'STALE' }
      const reply = EdifactEnvelopeCodec.decode(buildContrlDraft({ sourceMessage, outcome }).rawPayload)
      const acknowledgements = reply.segments.filter(s => s.tag === 'UCI')
      expect(acknowledgements).toHaveLength(1)
      expect(segmentComposite(acknowledgements[0], element, reply.una)[component])
        .toBe(value ?? (outcome === 'positive' ? '1' : '4'))
      expect([reply.sender, reply.receiver, reply.senderSubAddress, reply.receiverSubAddress])
        .toEqual(['21660', '91100', 'DST+2', 'SRC:1'])
    }
  })
}
