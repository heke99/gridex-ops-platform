import { afterEach, expect, it, vi } from 'vitest'
import { buildContrlDraft } from '@/lib/ediel/ack'
import { renderContrl2Ediel2 } from '@/lib/ediel/contrlEngine'
import { validateAckPreflight } from '@/lib/ediel/core/ackPreflight'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { applyInboundServiceCheckModes, checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { validateCanonicalAckGuide } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import type { EdielMessageRow } from '@/lib/ediel/types'

// T 24.A rev 7 pp.15–18, 23–26, 29. The transport sender is distinct
// from the source NAD. UCI stays in original order while UNB reverses it.
const original = 'ORIGINAL-783'
const application = '23-DDQ-PRODAT'
const remote = '52100'
const local = '7300011000017'
const at = new Date('2026-10-10T22:05:00Z')
const policy = resolveCanonicalEdielPolicy({
  family: 'CONTRL', messageCode: 'CONTRL', direction: 'outbound',
  referenceDate: '2026-10-11', associationAssignedCode: null,
})
afterEach(() => { vi.useRealTimers() })

function reply(outcome: 'positive' | 'negative' = 'positive', options: {
  production?: boolean
  bare?: boolean
  noApplication?: boolean
  alternate?: boolean
} = {}) {
  const environment = options.production ? 'production' : 'test'
  const source = EdifactEnvelopeCodec.encode({
    sender: remote, senderQualifier: 'ZZ', senderSubAddress: options.bare ? null : 'RETURN',
    receiver: local, receiverQualifier: '14', receiverSubAddress: options.bare ? null : 'INBOX',
    applicationReference: options.noApplication ? null : application,
    environment, interchangeReference: original, acknowledgementRequest: true,
    createdAt: new Date('2026-10-10T20:01:00Z'),
    ...(options.alternate ? { una: {
      componentDataElementSeparator: '*', dataElementSeparator: ';', releaseCharacter: '!', segmentTerminator: '~',
    } } : {}),
    messages: [{ messageReference: 'SOURCE', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
      businessSegments: ['BGM+Z01+DOC+9+NA', 'NAD+FR+11111:SVK:260', 'NAD+DO+22222:SVK:260'] }],
  })
  const raw = outcome === 'positive' ? source : options.alternate
    ? source.replace('UNT;5;SOURCE', 'UNT;99;SOURCE')
    : source.replace('UNT+5+SOURCE', 'UNT+99+SOURCE')
  expect(validateEdifactEnvelope(raw).ok).toBe(outcome === 'positive')
  const sourceMessage = {
    id: '00000000-0000-4000-8000-000000000001', company_id: null, environment, direction: 'inbound',
    message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z01', raw_payload: raw,
    sender_ediel_id: remote, receiver_ediel_id: local, sender_sub_address: 'STALE', receiver_sub_address: 'OLD',
    sender_email: 'return@example.invalid', receiver_email: 'inbox@example.invalid',
    application_reference: 'STALE', interchange_reference: 'STALE', test_flag: options.production ? 1 : 0,
  } as unknown as EdielMessageRow
  const draft = buildContrlDraft({ sourceMessage, outcome })
  const text = draft.rawPayload!
  expect(validateEdifactEnvelope(text).issues).toEqual([])
  const guide = (rawPayload: string) => {
    const { segments, una } = tokenizeEdifact(rawPayload)
    return validateCanonicalAckGuide({ policy, rawPayload, una, rawSegments: segments.map(s => s.raw), sourceRawPayload: raw })
  }
  expect(guide(text)).toEqual([])
  const wire = tokenizeEdifact(text)
  const field = (tag: string, index: number) => segmentComposite(wire.segments.find(s => s.tag === tag), index, wire.una)
  return { text, field, guide, draft, sourceMessage }
}

// Mutate one component of an unescaped synthetic reply only.
function change(text: string, tag: string, index: number, component: number, value: string) {
  const changed = text.split("'").map(segment => {
    if (!segment.startsWith(tag + '+')) return segment
    const elements = segment.split('+')
    const parts = elements[index].split(':')
    parts[component] = value
    elements[index] = parts.join(':')
    return elements.join('+')
  }).join("'")
  expect(changed).not.toEqual(text)
  return changed
}

function logged(text: string, code: string) {
  const result = applyInboundServiceCheckModes(checkInboundInterchangeService(text, { at }))
  expect(result.logged.map(f => f.code)).toContain(code)
  expect(result.rejecting.map(f => f.code)).not.toContain(code)
}

it('FK-CONTRL-UNA normalizes the alternate original and checks the six service characters', () => {
  const { text } = reply('negative', { alternate: true })
  expect(text.slice(0, 9)).toBe("UNA:+.? '")
  logged(text.slice(9), 'una_missing_for_unoc3')
  expect(validateEdifactEnvelope(text.replace('UNA:+.? ', 'UNA:+.?X')).issues)
    .toContainEqual(expect.objectContaining({ code: 'una_service_string_invalid' }))
})

it.each([
  ['FK-CONTRL-UNB-S001-0001', 0, 'UNOC', 'UNOB'],
  ['FK-CONTRL-UNB-S001-0002', 1, '3', '2'],
] as const)('%s keeps the registered syntax pair together', (_, component, value, invalid) => {
  const { text, field } = reply()
  expect(field('UNB', 1)[component]).toBe(value)
  expect(checkInboundInterchangeService(text.replace('UNOC:3', 'UNOB:2'), { at }).map(f => f.code))
    .not.toContain('unb_syntax_identifier_not_ediel')
  logged(change(text, 'UNB', 1, component, invalid), 'unb_syntax_identifier_not_ediel')
})

it.each([
  ['FK-CONTRL-UNB-S002-0004', 'UNB', 2, 0, local],
  ['FK-CONTRL-UNB-S002-0007', 'UNB', 2, 1, '14'],
  ['FK-CONTRL-UNB-S002-0008', 'UNB', 2, 2, 'INBOX'],
  ['FK-CONTRL-UNB-S003-0010', 'UNB', 3, 0, remote],
  ['FK-CONTRL-UNB-S003-0007', 'UNB', 3, 1, 'ZZ'],
  ['FK-CONTRL-UNB-S003-0014', 'UNB', 3, 2, 'RETURN'],
  ['FK-CONTRL-UCI-S002-0004', 'UCI', 2, 0, remote],
  ['FK-CONTRL-UCI-S002-0007', 'UCI', 2, 1, 'ZZ'],
  ['FK-CONTRL-UCI-S002-0008', 'UCI', 2, 2, 'RETURN'],
  ['FK-CONTRL-UCI-S003-0010', 'UCI', 3, 0, local],
  ['FK-CONTRL-UCI-S003-0007', 'UCI', 3, 1, '14'],
  ['FK-CONTRL-UCI-S003-0014', 'UCI', 3, 2, 'INBOX'],
] as const)('%s uses the physical transport identity and address', (_, tag, index, component, value) => {
  for (const outcome of ['positive', 'negative'] as const) {
    const { text, field, draft, guide } = reply(outcome)
    expect(draft).toMatchObject({
      senderEdielId: local, receiverEdielId: remote, senderEmail: 'inbox@example.invalid',
      receiverEmail: 'return@example.invalid', senderSubAddress: 'INBOX', receiverSubAddress: 'RETURN',
    })
    expect(field(tag, index)[component]).toBe(value)
    const code = tag === 'UNB' ? 'ACK_ORIGINAL_TECHNICAL_ROUTE_MISMATCH' : 'ACK_CONTRL_ORIGINAL_SCOPE_MISMATCH'
    expect(guide(change(text, tag, index, component, 'OTHER'))).toContainEqual(expect.objectContaining({ code, blocking: true }))
  }
  if (component === 2) expect(reply('positive', { bare: true }).field(tag, index)).toHaveLength(2)
  if (tag === 'UCI' && component === 1) {
    const rawPayload = "UNB+UNOC:3+52100+7300011000017+261010:2201+ORIGINAL'"
    const rendered = renderContrl2Ediel2({ source: { rawPayload }, outcome: 'negative' })
    expect(rendered.segments).toEqual(['UCI+ORIGINAL+52100+7300011000017+4'])
  }
})

it.each([
  ['FK-CONTRL-UNB-S004-0017', 0, '261011', '261110', '260230', 'unb_date_invalid'],
  ['FK-CONTRL-UNB-S004-0019', 1, '0005', '2305', '2460', 'unb_time_invalid'],
] as const)('%s records creation in Stockholm with summer and winter offsets', (_, component, summer, winter, bad, code) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at)
  const { text, field } = reply()
  expect(field('UNB', 4)[component]).toBe(summer)
  expect(validateEdifactEnvelope(change(text, 'UNB', 4, component, bad)).issues)
    .toContainEqual(expect.objectContaining({ code }))
  vi.setSystemTime(new Date('2026-11-10T22:05:00Z'))
  expect(reply().field('UNB', 4)[component]).toBe(winter)
})

it('FK-CONTRL-UNB-0020 allocates a separate bounded reply reference', () => {
  const { text, field } = reply()
  const ref = field('UNB', 5)[0]
  expect(ref).toMatch(/^[A-F0-9]{14}$/)
  expect(ref).not.toBe(original)
  expect(reply('negative').field('UNB', 5)[0]).not.toBe(ref)
  expect(validateEdifactEnvelope(change(text, 'UNB', 5, 0, '')).issues)
    .toContainEqual(expect.objectContaining({ code: 'envelope_reference_missing' }))
})

it('FK-CONTRL-UNB-0026 copies the application only when it was physically present', () => {
  const { text, field, guide } = reply()
  expect(field('UNB', 7)).toEqual([application])
  expect(guide(change(text, 'UNB', 7, 0, '23-DDK-E31-T'))).toContainEqual(
    expect.objectContaining({ code: 'ACK_ORIGINAL_TECHNICAL_ROUTE_MISMATCH', blocking: true }),
  )
  const absent = reply('negative', { noApplication: true, production: true })
  expect(absent.field('UNB', 7)).toEqual([''])
  expect(absent.text).toContain('+' + absent.field('UNB', 5)[0] + "'UNH+")
})

it('FK-CONTRL-UNB-0035 uses wire test mode and omits the indicator in production', () => {
  const { text, field, guide } = reply()
  expect(field('UNB', 11)).toEqual(['1'])
  expect(guide(change(text, 'UNB', 11, 0, ''))).toContainEqual(
    expect.objectContaining({ code: 'ACK_ORIGINAL_TECHNICAL_ROUTE_MISMATCH', blocking: true }),
  )
  const liveShape = reply('negative', { production: true })
  expect(liveShape.field('UNB', 11)).toEqual([''])
  expect(liveShape.text).toContain('+' + application + "'UNH+")
})

it.each([
  ['FK-CONTRL-UNH-S009-0065', 0, 'CONTRL', 'OTHER'],
  ['FK-CONTRL-UNH-S009-0052', 1, '2', 'D'],
  ['FK-CONTRL-UNH-S009-0054', 2, '2', '3'],
  ['FK-CONTRL-UNH-S009-0051', 3, 'UN', 'XX'],
  ['FK-CONTRL-UNH-S009-0057', 4, 'EDIEL2', 'EDIEL1'],
] as const)('%s emits the exact national CONTRL token', (_, component, value, invalid) => {
  const { text, field, guide } = reply()
  expect(field('UNH', 2)[component]).toBe(value)
  expect(guide(change(text, 'UNH', 2, component, invalid)))
    .toContainEqual(expect.objectContaining({ code: 'ACK_CONTRL_PROFILE_INVALID', blocking: true }))
  if (component === 4) logged(text.replace(':EDIEL2', ''), 'contrl_unh_version_invalid')
})

it('FK-CONTRL-UCI-0020 truncates decoded original references before re-escaping', () => {
  const { field, guide, text } = reply()
  expect(field('UCI', 1)).toEqual([original])
  expect(guide(change(text, 'UCI', 1, 0, 'STALE')))
    .toContainEqual(expect.objectContaining({ code: 'ACK_CONTRL_ORIGINAL_SCOPE_MISMATCH', blocking: true }))
  const full = 'ORIG+123456789MORE'
  const rawPayload = "UNB+UNOC:3+52100:ZZ+21660:ZZ+261010:2201+ORIG?+123456789MORE'"
  const result = renderContrl2Ediel2({ source: { rawPayload }, outcome: 'negative' })
  expect(result.diagnostics.originalInterchangeReference).toBe(full)
  expect(result.segments).toEqual(['UCI+ORIG?+123456789+52100:ZZ+21660:ZZ+4'])
})

it('FK-CONTRL-UCI-0083 reflects the syntax result and rejects a reversed decision', () => {
  for (const outcome of ['positive', 'negative'] as const) {
    const { text, field, sourceMessage } = reply(outcome)
    const expected = outcome === 'positive' ? '1' : '4'
    expect(field('UCI', 4)).toEqual([expected])
    const check = (raw_payload: string) => validateAckPreflight({ sourceMessage, ackMessage: {
      ...sourceMessage, id: 'reply', direction: 'outbound', message_family: 'CONTRL', related_message_id: sourceMessage.id,
      parsed_payload: { ackOutcome: outcome }, raw_payload,
    } })
    expect(check(text).issues.map(i => i.code)).not.toContain('contrl_uci_action_code_mismatch')
    expect(check(change(text, 'UCI', 4, 0, expected === '1' ? '4' : '1')).issues)
      .toContainEqual(expect.objectContaining({ code: 'contrl_uci_action_code_mismatch', severity: 'error' }))
  }
})

it.each([
  ['FK-CONTRL-UNH-0062', 'UNH', 1, '1', '', 'envelope_reference_missing'],
  ['FK-CONTRL-UNT-0074', 'UNT', 1, '3', '4', 'unt_count_mismatch'],
  ['FK-CONTRL-UNT-0062', 'UNT', 2, '1', 'SOURCE', 'unt_unh_reference_mismatch'],
  ['FK-CONTRL-UNZ-0036', 'UNZ', 1, '1', '2', 'unz_count_mismatch'],
  ['FK-CONTRL-UNZ-0020', 'UNZ', 2, null, original, 'unz_unb_reference_mismatch'],
] as const)('%s binds counts and the reply references to their own envelope', (_, tag, index, expected, bad, code) => {
  const { text, field } = reply('negative')
  expect(field(tag, index)).toEqual([expected ?? field('UNB', 5)[0]])
  expect(validateEdifactEnvelope(change(text, tag, index, 0, bad)).issues)
    .toContainEqual(expect.objectContaining({ code, severity: 'error' }))
  if (tag === 'UNT' && index === 1) logged(change(text, tag, index, 0, '03'), 'unt_count_leading_zero')
})
