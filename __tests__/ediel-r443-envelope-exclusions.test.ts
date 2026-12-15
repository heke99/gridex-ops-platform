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
