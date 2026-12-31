// En nätägare får skriva "Kund-id" eller "kund-id" i sitt nej. Nejet är alltid ett nej. Våra egna svar skrivs exakt.
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn() } }))
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { validateCanonicalAckGuide } from '@/lib/ediel/rulebook/ackGuidePolicy'
import type { EdielMessageRow } from '@/lib/ediel/types'

const wire = (code: string, field: string, text: string) => [`UNB+UNOC:3+54321:ZZ+12345:ZZ+260930:1200+ACKI++23-DDQ-PRODAT`, 'UNH+1+APERAK:D:96A:UN:E2SE6A', 'BGM+++34',
  'DTM+137:202609301200:203', 'RFF+ACW:SOURCEDOC', 'NAD+FR+54321:160:SVK+++++++SE', 'NAD+DO+12345:160:SVK+++++++SE', `ERC+${code}::260`,
  `FTX+AAO++${field}::260+${text}`, 'RFF+Z07:POINT1', 'RFF+LI:LI1', 'UNT+11+1', 'UNZ+1+ACKI'].join("'") + "'"
const issues = (raw: string, direction: 'inbound' | 'outbound' = 'inbound') => {
  const policy = resolveCanonicalMessagePolicy({ id: 'a', company_id: 'b', environment: 'test', direction, message_standard: 'edifact', message_family: 'APERAK', message_code: 'APERAK', raw_payload: raw,
    message_received_at: '2026-09-30T12:00:00Z', created_at: '2026-09-30T12:00:00Z', parsed_payload: {} } as unknown as EdielMessageRow)!
  const tokens = tokenizeEdifact(raw)
  return validateCanonicalAckGuide({ policy, rawSegments: tokens.segments.map(t => t.raw), una: tokens.una }).map(issue => issue.code)
}
describe('nätägarens nej med stor eller liten bokstav', () => {
  it.each([['42', '227', 'Felaktigt kund-id 5560000009'], ['42', '227', 'Felaktigt Kund-id 5560000009'], ['42', '227', 'FELAKTIGT KUND-ID 5560000009'], ['42', '260', 'felaktigt nätområdesid BAD'],
    ['41', '260', 'nätområdesid saknas'], ['40', '105', 'anläggningen kan inte identifieras']])('%s/%s "%s" läses som ett giltigt nej', (code, field, text) => {
    const raw = wire(code, field, text)
    expect(issues(raw)).toEqual([])
    expect(classifyCanonicalInboundAck(parseEdifactPayload(raw)).outcome).toBe('negative')
  })
  it.each([['42', '227', 'Kund-id är fel', 'ACK_PRODAT_INVALID_TEXT_INVALID'], ['42', '227', 'Felaktigt Kund-id', 'ACK_PRODAT_INVALID_TEXT_INVALID'], ['42', '227', 'OK', 'ACK_PRODAT_INVALID_TEXT_INVALID'],
    ['41', '260', 'OK', 'ACK_PRODAT_MISSING_TEXT_INVALID']])('%s/%s "%s" är fortfarande felaktig text och aldrig ett godkännande', (code, field, text, issue) => {
    const raw = wire(code, field, text)
    expect(issues(raw)).toContain(issue)
    expect(classifyCanonicalInboundAck(parseEdifactPayload(raw)).outcome).not.toBe('positive')
  })
  it('våra egna svar ska skrivas exakt', () => {
    expect(issues(wire('42', '227', 'Felaktigt kund-id 5560000009'), 'outbound')).toEqual([])
    expect(issues(wire('42', '227', 'Felaktigt Kund-id 5560000009'), 'outbound')).toContain('ACK_PRODAT_INVALID_TEXT_INVALID')
  })
})
