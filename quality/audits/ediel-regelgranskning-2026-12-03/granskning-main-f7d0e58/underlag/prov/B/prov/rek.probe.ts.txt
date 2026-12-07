import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(() => { throw new Error('NO_DB') }), rpc: vi.fn(() => { throw new Error('NO_DB') }) } }))
import { resolveRecommendedAckForInboundMessage } from '@/lib/ediel/testing/ackDecisionEngine'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
const EX = JSON.parse(fs.readFileSync(__dirname + '/ex26r4.json', 'utf8'))
const out: Record<string, any> = {}
const row = (raw: string, fam: string, code: string, extra: any = {}) => ({ id: 'm1', company_id: 'c', direction: 'inbound', message_standard: 'edifact', message_family: fam, message_code: code, raw_payload: raw, parsed_payload: {}, status: 'received', environment: 'test', sender_ediel_id: '11111', receiver_ediel_id: '22222', created_at: '2026-10-18T12:00:00Z', ...extra }) as any
const k = (d: any) => ({ kind: d.kind, family: d.action?.ackFamily ?? null, outcome: d.action?.outcome ?? null, canAutoSend: d.canAutoSend, rule: d.matchedRule })
it('rek', () => {
  const ap = EX['APERAK+'] as string
  out['APERAK med 0031'] = k(resolveRecommendedAckForInboundMessage({ message: row(ap, 'APERAK', 'APERAK'), relatedAcks: [] }))
  out['APERAK utan 0031'] = k(resolveRecommendedAckForInboundMessage({ message: row(ap.replace("++1'UNH", "'UNH"), 'APERAK', 'APERAK'), relatedAcks: [] }))
  out['APERAK negativ'] = k(resolveRecommendedAckForInboundMessage({ message: row(EX['APERAK-'], 'APERAK', 'APERAK'), relatedAcks: [] }))
  const z04 = EX['Z04L'] as string
  const badUnz = z04.replace("UNZ+1+331403'", "UNZ+1+999999'")
  const contrlSent = row("UNA:+.? 'UNB+UNOC:3+22222:ZZ+11111:ZZ+261014:1708+C1++23-DDQ-PRODAT'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+331403+66666:ZZ+44444:ZZ+7'UNT+3+1'UNZ+1+C1'", 'CONTRL', 'CONTRL', { id: 'c1', direction: 'outbound', status: 'sent', ack_outcome: 'positive' })
  out['PRODAT fel UNZ + tidigare positiv CONTRL'] = k(resolveRecommendedAckForInboundMessage({ message: row(badUnz, 'PRODAT', 'Z04'), relatedAcks: [contrlSent] }))
  out['PRODAT ny korrigerad'] = k(resolveRecommendedAckForInboundMessage({ message: row(z04.replace(/331403/g, '331404'), 'PRODAT', 'Z04'), relatedAcks: [] }))
  out['Z04 markerad 1.5.1 test'] = k(resolveRecommendedAckForInboundMessage({ message: row(z04, 'PRODAT', 'Z04', { notes: 'TGT 1.5.1', external_reference: '1.5.1' }), relatedAcks: [] }))
  out['Z04 markerad 1.5.1 prod'] = k(resolveRecommendedAckForInboundMessage({ message: row(z04, 'PRODAT', 'Z04', { environment: 'production', external_reference: '1.5.1' }), relatedAcks: [] }))
  out['Z04 utan markör'] = k(resolveRecommendedAckForInboundMessage({ message: row(z04, 'PRODAT', 'Z04'), relatedAcks: [] }))
  out['Z04 bara notes 1.5.1'] = k(resolveRecommendedAckForInboundMessage({ message: row(z04, 'PRODAT', 'Z04', { notes: 'TGT 1.5.1' }), relatedAcks: [] }))
  // ACK-P-16: 27 + 100
  const conflict = ap.replace("BGM+++34'", "BGM+++27'")
  try { out['ACK-P-16'] = classifyCanonicalInboundAck(parseEdifactPayload(conflict) as any) } catch (e: any) { out['ACK-P-16'] = 'throw:' + e.message }
  fs.writeFileSync(__dirname + '/rek.out.json', JSON.stringify(out, null, 1))
})
