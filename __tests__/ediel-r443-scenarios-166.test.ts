import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { GET } from '@/app/api/admin/mail-review/[id]/attachments/[part]/route'
import { parseMimeSource } from '@/lib/inbound-mail/manualMailboxPoller'
import { findInterchangeReferenceReuse } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { planOmbudContrl } from '@/lib/ediel/ack/ombudContrl'
import { applyInboundServiceCheckModes, checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { parseInterchange } from '@/lib/ediel/core/parsedInterchange'
import { recordInboundReception, requireFirstReception, InboundReceptionHeldError } from '@/lib/ediel/inbound/receptions'
import { requiresUtiltsPackagingReview } from '@/lib/ediel/operations/scenarios166'
import { reviewMetering } from '@/lib/ediel/operations/meteringDeadlines'
import { localEdifactDateTimeToUtc, parseEdifactTimezoneOffsetFromComponents } from '@/lib/ediel/utilts/timezone'
import { addCalendarDays, stockholmDateTimeInputValue } from '@/lib/time/stockholm'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), access: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: io.access, jsonError: (error: string, status: number) => Response.json({ error }, { status }),
}))

it('A05 keeps both mandates central and returns only the selected MIME part to a platform reviewer', async () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const docs = ['A', 'B'].map(company => '%PDF-1.7 Fullmakt ' + company)
  const raw = ['From: synthetic@example.invalid', 'Content-Type: multipart/mixed; boundary="m"', '',
    '--m', 'Content-Type: text/plain', '', 'Fullmakter', ...docs.flatMap(doc => [
      '--m', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="mandat.pdf"',
      'Content-Transfer-Encoding: base64', '', Buffer.from(doc).toString('base64'),
    ]), '--m--', ''].join('\r\n')
  const { attachments } = parseMimeSource(Buffer.from(raw))
  expect(attachments).toHaveLength(2)
  const get = (part: string) => GET(new Request('https://example.invalid'), { params: Promise.resolve({ id, part }) })
  io.from.mockClear()
  io.access.mockResolvedValue({ guard: { isPlatformAdmin: false } })
  expect((await get('2')).status).toBe(403)
  // IN.16: nekandet loggas, men mejlet läses inte.
  expect(io.from.mock.calls).toEqual([['audit_logs']])
  io.access.mockResolvedValue({ guard: { isPlatformAdmin: true, userId: id } })
  io.from.mockReturnValue({ insert: vi.fn().mockResolvedValue({ error: null }), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: { id, company_id: null }, error: null }) })
  for (const part of [2, 3]) io.rpc.mockResolvedValueOnce({ data: attachments.filter(file => (file as { mimePart?: number }).mimePart === part), error: null })
  expect(await (await get('2')).text()).toBe(docs[0])
  expect(await (await get('3')).text()).toBe(docs[1])
  expect(io.rpc.mock.calls).toEqual([2, 3].map(part => ['gridex_manual_mail_original_part_v1', { p_message_id: id, p_mime_part: part, p_company_id: null }]))
})

const envelope = (families = ['UTILTS']) => [
  "UNA:+.? '", "UNB+UNOC:3+91100:ZZ+21660:ZZ+260831:1811+REF1++23-DDQ-E66-S++1'",
  ...families.map((family, i) => family === 'UTILTS'
    ? "UNH+" + (i + 1) + "+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+DOC" + i + "+9+AB'DTM+137:202608311811:203'IDE+24+ITEM" + i +
      "'SEQ+Z01+1'QTY+136:1000:KWH'UNT+7+" + (i + 1) + "'"
    : "UNH+" + (i + 1) + "+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC+9'UNT+3+" + (i + 1) + "'"),
  "UNZ+" + families.length + "+REF1'",
].join('')
const sha = (raw: string) => createHash('sha256').update(raw).digest('hex')
async function receive(raw: string, classification: 'first_reception' | 'protocol_duplicate' | 'identity_conflict') {
  const first = classification === 'first_reception'
  const inboundEmailMessageId = first ? 'mail1' : 'mail2'
  const parseResultId = first ? 'parse1' : 'parse2'
  io.rpc.mockResolvedValueOnce({ data: {
    companyId: 'A', sourceMessageId: 'source', inboundEmailMessageId, parseResultId,
    receptionId: first ? 'receipt1' : 'receipt2', classification, isReplay: false,
    receivedAt: '2026-08-31T17:11:00Z', canonicalPayloadHash: sha(envelope()), receivedPayloadHash: sha(raw),
    responseRequestId: first ? null : 'review', status: first ? 'observed' : 'held',
    reason: first ? null : 'review', businessEffectAuthorized: false,
  }, error: null })
  return recordInboundReception({ companyId: 'A', messageId: 'source', inboundEmailMessageId, parseResultId, actorUserId: 'operator' })
}
function assertUci(rawPayload: string, action: '1' | '4', extra: ReturnType<typeof checkInboundInterchangeService> = []) {
  const createdAt = new Date('2026-08-31T17:12:00Z')
  const serviceChecks = applyInboundServiceCheckModes([...checkInboundInterchangeService(rawPayload, { at: createdAt }), ...extra])
  const plan = planOmbudContrl({ rawPayload, serviceChecks, createdAt, interchangeReference: 'REPLY', messageReference: 'M1' })
  if (plan.status !== 'planned') throw new Error(plan.reason)
  const response = parseInterchange(plan.rawPayload)
  expect(response.messages.map(m => m.family)).toEqual(['CONTRL'])
  expect(response.segments.filter(s => s.tag === 'UCI').map(s => s.raw)).toEqual(['UCI+REF1+91100:ZZ+21660:ZZ+' + action])
}

it('A09 records two receipts and holds same-wire business processing while retaining F02', async () => {
  const raw = envelope()
  const first = await receive(raw, 'first_reception')
  const second = await receive(raw, 'protocol_duplicate')
  expect(first.receptionId).not.toBe(second.receptionId)
  expect(first.receivedPayloadHash).toBe(second.receivedPayloadHash)
  expect(() => requireFirstReception(first)).not.toThrow()
  expect(() => requireFirstReception(second)).toThrow(InboundReceptionHeldError)
  const eq = vi.fn().mockReturnThis()
  io.from.mockReturnValue({ select: vi.fn().mockReturnThis(), eq, maybeSingle: async () => ({ data: null, error: null }), limit: async () => ({
    data: [first, second].map(r => ({ id: r.inboundEmailMessageId })), error: null,
  }) })
  const reuse = await findInterchangeReferenceReuse({ environment: 'test', inboundEmailMessageId: second.inboundEmailMessageId,
    senderEdielId: '91100', interchangeReference: 'REF1' })
  expect(eq.mock.calls).toEqual([['environment', 'test'], ['sender_ediel_id', '91100'], ['interchange_reference', 'REF1'],
    ['environment', 'test'], ['id', second.inboundEmailMessageId]])
  expect(reuse.map(r => r.defectId)).toEqual(['A-UNB-DUBBLETT'])
  assertUci(raw, '4', reuse)
})

it('A14 separates UTILTS packaging review from one technical UCI for the whole envelope', () => {
  const raw = envelope(['UTILTS', 'UTILTS'])
  expect(requiresUtiltsPackagingReview(raw)).toBe(true)
  expect(requiresUtiltsPackagingReview(envelope(['PRODAT', 'UTILTS']))).toBe(true)
  expect(requiresUtiltsPackagingReview(envelope(['UTILTS', 'PRODAT']))).toBe(true)
  expect(requiresUtiltsPackagingReview(envelope(['PRODAT', 'PRODAT']))).toBe(false)
  expect(requiresUtiltsPackagingReview(envelope())).toBe(false)
  assertUci(raw, '1')
  assertUci(raw.replace("++1'", "'"), '1')
  // Balanced service counts cannot hide a missing mandatory header DTM.
  assertUci(raw.replace("DTM+137:202608311811:203'", '').replace('UNT+7+1', 'UNT+6+1'), '4')
  assertUci(raw.replace("DTM+137:202608311811:203'IDE+24+ITEM1", 'IDE+24+ITEM1').replace('UNT+7+2', 'UNT+6+2'), '4')
  assertUci(raw.replace('UNZ+2+', 'UNZ+1+'), '4')
  for (const unknown of [
    raw.replace('UNH+2+UTILTS:D:02B', 'UNH+2+UTILTS:D:99A'),
    raw.replace('UNH+2+UTILTS', 'UNH+2+INVOIC'),
    raw.replace('UNH+1+UTILTS', 'UNH+1+INVOIC'),
  ]) {
    expect(planOmbudContrl({
      rawPayload: unknown, interchangeReference: 'REPLY', messageReference: 'M1',
      serviceChecks: applyInboundServiceCheckModes(checkInboundInterchangeService(unknown)),
    })).toEqual({ status: 'held', reason: 'ediel_unsm_directory_source_unavailable' })
  }
  expect(planOmbudContrl({
    rawPayload: raw + '?', interchangeReference: 'REPLY', messageReference: 'M1',
    serviceChecks: applyInboundServiceCheckModes([]),
  })).toMatchObject({ status: 'planned', outcome: 'negative' })
})

it('A26 holds a changed E66 quantity for the same identity and retains both hashes', async () => {
  const original = envelope()
  const changed = original.replace('QTY+136:1000', 'QTY+136:1001')
  const first = await receive(original, 'first_reception')
  const second = await receive(changed, 'identity_conflict')
  expect(second.canonicalPayloadHash).toBe(first.receivedPayloadHash)
  expect(second.receivedPayloadHash).not.toBe(first.receivedPayloadHash)
  expect(second.businessEffectAuthorized).toBe(false)
  expect(() => requireFirstReception(second)).toThrow(InboundReceptionHeldError)
  await expect(receive(changed, 'protocol_duplicate')).rejects.toThrow('ediel_reception_result_invalid')
})

it('A28 skips Christmas Eve for K05 without changing calendar days or assuming another calendar', () => {
  const scope = { company: 'A', principal: 'D', counterpart: 'N', object: 'P', series: 'S', environment: 'test', role: 'DDQ' } as const
  const on = '2026-12-23'
  const assess = (calendar: 'K05' | null) => reviewMetering(scope, { scope, applicable: true, source: 'verified',
    event: { rule: 'M04', day: '2026-12-01', availableOn: on, calendar } })
  expect(assess('K05').date).toBe('2026-12-28')
  expect(assess(null).status).toBe('investigate')
  expect(addCalendarDays(on, 1)).toBe('2026-12-24')
})

it('A29 maps standard 11 to civil 12 on July 1 without applying the offset twice', () => {
  const offset = parseEdifactTimezoneOffsetFromComponents(['735', '+0100', '406'])
  const measurement = localEdifactDateTimeToUtc('2027-07-01T11:00:00', offset)
  expect(measurement).toBe('2027-07-01T10:00:00.000Z')
  expect(localEdifactDateTimeToUtc(measurement, offset)).toBe(measurement)
  expect(stockholmDateTimeInputValue(new Date(measurement!))).toBe('2027-07-01T12:00')
})
