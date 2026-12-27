// r4456: NY.30, TR.09, TR.27, TR.28, TR.29, TR.30, TR.31, TR.32, TR.33, TR.34, TR.35, TR.36, TR.37, TR.38, TR.39
// Every syntax point has its own failing and passing wire. Outcomes are read
// from the technical receipt of the three consumers: the stored message, the
// runtime decision and the ombud plan. Synthetic parties only.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, rpc: vi.fn() }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: vi.fn(async () => undefined) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: () => {
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.eq = () => query
  query.maybeSingle = async () => ({ data: null, error: null })
  query.limit = async () => ({ data: io.rows, error: null })
  return query
} } }))

import { planOmbudContrl } from '@/lib/ediel/ack/ombudContrl'
import { readExistingAckBeforeDraft } from '@/lib/ediel/core/ackDraftSource'
import {
  applyInboundServiceCheckModes, checkInboundInterchangeService, withActiveInboundServiceRejections, type InboundServiceFinding,
} from '@/lib/ediel/core/inboundServiceChecks'
import { preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { findInterchangeReferenceReuse } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'

const PRODAT = 'PRODAT:D:97A:UN:E2SE6A', UTILTS = 'UTILTS:D:02B:UN:E5SE5A'
type Wire = { type?: string; unt?: string; unz?: string; una?: string; clock?: string; unbRef?: string; unzRef?: string; untRef?: string; subaddress?: string }
const wire = (body: string[], o: Wire = {}) => (o.una ?? "UNA:+.? '") + [
  `UNB+UNOC:3+11111:ZZ+22222:ZZ${o.subaddress ? `:${o.subaddress}` : ''}+${o.clock ?? '261001:1200'}+${o.unbRef ?? 'I'}++23-DDQ-PRODAT++++1`,
  `UNH+M+${o.type ?? PRODAT}`, ...body, `UNT+${o.unt ?? body.length + 2}+${o.untRef ?? 'M'}`, `UNZ+${o.unz ?? '1'}+${o.unzRef ?? 'I'}`].join("'") + "'"
const prodat = ['BGM+Z03+DOC+9', 'DTM+137:202610011200:203', 'LIN+1++OBJ:::9']
const utilts = ['BGM+E66+DOC+9', 'DTM+137:202610011200:203', 'IDE+24+TX', 'SEQ+Z01+1', 'QTY+136:1:KWH']
const prodatWith = (...segments: string[]) => wire([...prodat, ...segments])
const utiltsWith = (...segments: string[]) => wire([...utilts.slice(0, 4), ...segments], { type: UTILTS })

const row = (raw: string) => {
  const family = /UNH.[^+;]*[+;]([A-Z]+)/.exec(raw)?.[1] ?? 'PRODAT'
  return { id: 'received', company_id: 'company-a', direction: 'inbound', environment: 'test', message_standard: 'edifact',
    message_family: family, message_code: family === 'UTILTS' ? 'E66' : family === 'PRODAT' ? 'Z03' : family, raw_payload: raw, parsed_payload: {}, status: 'received',
    syntax_check_status: 'not_checked', validation_report: {}, failure_reason: null } as unknown as EdielMessageRow
}

/** The CONTRL outcome, which must be the same for the stored message and the runtime decision. */
function contrl(raw: string, stored: readonly InboundServiceFinding[] = []): 'positive' | 'negative' {
  const receipt = withActiveInboundServiceRejections(validateEdifactSyntax(row(raw)), raw, undefined, stored)
  const planned = resolveCanonicalRuntimeDecision(row(raw)).responsePlan.filter(item => item.family === 'CONTRL')
  expect(planned).toHaveLength(1)
  if (!stored.length) expect(planned[0].outcome).toBe(receipt.ok ? 'positive' : 'negative')
  return receipt.ok ? 'positive' : 'negative'
}
const ombud = (raw: string, stored: readonly InboundServiceFinding[] = []) => planOmbudContrl({ rawPayload: raw,
  serviceChecks: applyInboundServiceCheckModes([...checkInboundInterchangeService(raw), ...stored]),
  interchangeReference: 'GXC1', messageReference: '1', createdAt: new Date('2026-10-02T10:00:00Z') })

beforeEach(() => { io.rows = []; io.rpc.mockReset() })

describe('TR.37 leading zeros in numeric fields', () => {
  it.each([
    ['UNT count', wire(prodat, { unt: '0005' })],
    ['UNZ count', wire(prodat, { unz: '01' })],
    ['PRODAT quantity', prodatWith('QTY+31:0500')],
    ['PRODAT measurement range', prodatWith('MEA+AAZ++KWH::05')],
    ['UTILTS amount', utiltsWith('MOA+9:007')],
    ['PRODAT line level', wire([...prodat.slice(0, 2), 'LIN+1++OBJ:::9++01'])],
    ['two zeros', prodatWith('QTY+31:00')],
    ['negative value', prodatWith('QTY+31:-05')],
    ['decimal value', prodatWith('QTY+31:00.5')],
    ['an amount after a correct one', utiltsWith('MOA+9:7', 'MOA+9:07')],
  ])('%s gives a negative CONTRL from every consumer', (_name, raw) => {
    expect(contrl(raw)).toBe('negative')
    expect(ombud(raw)).toMatchObject({ status: 'planned', outcome: 'negative', rejectingDefectIds: ['A-NUM-NOLLOR'] })
  })

  it.each([
    ...['0', '0.5', '-0.5', '500', '10.05', '-0'].map(value => [`PRODAT quantity ${value}`, prodatWith(`QTY+31:${value}`)]),
    ['document number', wire(['BGM+Z03+000123+9', ...prodat.slice(1)])],
    ['line number', wire([...prodat.slice(0, 2), 'LIN+01++OBJ:::9'])],
    ['object id', wire([...prodat.slice(0, 2), 'LIN+1++0735999260731:::9'])],
    ['alphanumeric UTILTS quantity', utiltsWith('QTY+220:010.00')],
    ['alphanumeric measurement value', prodatWith('MEA+AAZ++KWH:05')],
    ['fixed date and clock', wire(prodat, { clock: '010105:0905' })],
    ['message date', wire([prodat[0], 'DTM+137:010101010101:203', prodat[2]])],
    ['fixed dangerous-goods number', prodatWith('DGS+ADR+003+0012')],
  ])('%s is accepted', (_name, raw) => {
    expect(checkInboundInterchangeService(raw).filter(item => item.defectId === 'A-NUM-NOLLOR')).toEqual([])
    expect(contrl(raw)).toBe('positive')
  })

  it('reads the decimal mark and separators that the interchange declares', () => {
    const custom = (value: string) => `UNA^;,! ~UNB;UNOC^3;11111^ZZ;22222^ZZ;261001^1200;I~UNH;M;${PRODAT.replaceAll(':', '^')}~`
      + `BGM;Z03;DOC;9~DTM;137^202610011200^203~LIN;1;;OBJ^^^9~QTY;31^${value}~UNT;6;M~UNZ;1;I~`
    expect(contrl(custom('0,5'))).toBe('positive')
    expect(contrl(custom('00,5'))).toBe('negative')
  })

  it('finds the field in a later message of the interchange and never repeats the received value', () => {
    const one = wire(prodat, { unz: '2' }).replace("UNZ+2+I'", '')
    const raw = `${one}UNH+N+${PRODAT}'${[...prodat, 'QTY+31:0512345'].join("'")}'UNT+6+N'UNZ+2+I'`
    const [found, ...rest] = checkInboundInterchangeService(raw).filter(item => item.defectId === 'A-NUM-NOLLOR')
    expect(rest).toEqual([])
    expect(found).toMatchObject({ code: 'numeric_field_leading_zero', syntaxErrorCode: '37' })
    expect(found.message).toContain('QTY/C186/6060')
    expect(found.message).not.toContain('0512345')
  })

  it('a received CONTRL is never answered with CONTRL: its zeros are recorded and it stays applicable', () => {
    const raw = "UNA:+.? 'UNB+UNOC:3+11111:ZZ+22222:ZZ+261001:1200+I'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+X+22222:ZZ+11111:ZZ+1'UNT+003+1'UNZ+1+I'"
    const result = applyInboundServiceCheckModes(checkInboundInterchangeService(raw))
    expect(result.rejecting).toEqual([])
    expect(result.logged.map(item => item.code)).toEqual(['unt_count_leading_zero'])
  })

  it('an interchange that also holds a business message is answered', () => {
    const raw = wire(prodat, { unz: '2' }).replace("UNZ+2+I'", "UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+X+22222:ZZ+11111:ZZ+1'UNT+003+1'UNZ+2+I'")
    expect(applyInboundServiceCheckModes(checkInboundInterchangeService(raw)).rejecting.map(item => item.code)).toContain('unt_count_leading_zero')
  })

  it('a message that already has a positive CONTRL never gets a second, negative one', async () => {
    const source = row(prodatWith('QTY+31:0500'))
    expect(contrl(source.raw_payload!)).toBe('negative')
    const raw = (ombud(wire(prodat)) as { rawPayload: string }).rawPayload
    const sha = (value: string) => createHash('sha256').update(value).digest('hex')
    const earlier = { ...row(raw), id: 'ack', direction: 'outbound', message_family: 'CONTRL', message_code: 'CONTRL', related_message_id: source.id, status: 'sent' }
    io.rpc.mockResolvedValue({ data: { version: 2, executionActorUserId: 'actor', executionPhase: 'prepare', sourceMessageId: source.id,
      sourcePayloadHash: sha(source.raw_payload!), environment: 'test', companyId: 'company-a',
      originals: [{ status: 'qualified', message: earlier, payloadHash: sha(raw) }] }, error: null })
    const read = (outcome: 'positive' | 'negative') => readExistingAckBeforeDraft({ actorUserId: 'actor', sourceMessage: source, ackFamily: 'CONTRL', outcome, ackScope: 'interchange' })
    await expect(read('negative')).rejects.toThrow('blocked_final_ack_exists')
    await expect(read('positive')).resolves.toMatchObject({ id: 'ack' })
  })
})

/** The named reasons, so that a wire cannot start to fail for something else unnoticed. */
const reasons = (raw: string) => [...new Set(withActiveInboundServiceRejections(validateEdifactSyntax(row(raw)), raw).issues.filter(item => item.severity === 'error').map(item => item.code))].sort()
const STRUCTURE = 'UNSM_MESSAGE_STRUCTURE_INVALID'
const REASONS: Record<string, string> = {
  'TR.27 mandatory segment': STRUCTURE, 'TR.27 mandatory segment in UTILTS': STRUCTURE, 'TR.27 mandatory element': 'UNSM_MANDATORY_ELEMENT_MISSING',
  'TR.28 format': 'UNSM_ELEMENT_REPRESENTATION_INVALID', 'TR.28 length': 'UNSM_ELEMENT_LENGTH_INVALID', 'TR.29': STRUCTURE, 'TR.30': 'UNSM_ELEMENT_CARDINALITY_INVALID',
  'TR.31': 'unt_count_mismatch', 'TR.32': 'unz_count_mismatch', 'TR.34': 'unz_unb_reference_mismatch', 'TR.35': 'unh_unt_reference_mismatch', 'TR.39': STRUCTURE,
}

describe('NY.30 one failing and one passing wire per syntax point', () => {
  it.each([
    ['TR.27 mandatory segment', wire([prodat[0], prodat[2]]), wire(prodat)],
    ['TR.27 mandatory element', wire([prodat[0], 'DTM+:202610011200:203', prodat[2]]), wire(prodat)],
    ['TR.27 mandatory segment in UTILTS', wire([utilts[0], ...utilts.slice(2)], { type: UTILTS }), wire(utilts, { type: UTILTS })],
    ['TR.28 format', prodatWith('QTY+31:FIVE'), prodatWith('QTY+31:5')],
    ['TR.28 length', wire([prodat[0], 'DTM+1234:202610011200:203', prodat[2]]), wire(prodat)],
    ['TR.29 repetitions', wire([prodat[0], ...Array.from({ length: 11 }, () => prodat[1]), prodat[2]]),
      wire([prodat[0], ...Array.from({ length: 10 }, () => prodat[1]), prodat[2]])],
    ['TR.30 number of elements', wire([prodat[0], `${prodat[1]}+EXTRA`, prodat[2]]), wire(prodat)],
    ['TR.31 UNT count', wire(prodat, { unt: '6' }), wire(prodat, { unt: '5' })],
    ['TR.32 UNZ count', wire(prodat, { unz: '2' }), wire(prodat, { unz: '1' })],
    ['TR.34 UNB and UNZ reference', wire(prodat, { unzRef: 'OTHER' }), wire(prodat, { unbRef: 'SAME', unzRef: 'SAME' })],
    ['TR.35 UNH and UNT reference', wire(prodat, { untRef: 'OTHER' }), wire(prodat)],
    ['TR.39 unknown segment', wire([prodat[0], prodat[1], 'XYZ+1', prodat[2]]), wire([prodat[0], prodat[1], 'ALI+SE', prodat[2]])],
    ['TR.39 unknown segment in UTILTS', wire([utilts[0], utilts[1], 'XYZ+1', ...utilts.slice(2)], { type: UTILTS }),
      wire([utilts[0], utilts[1], 'PRC+1', ...utilts.slice(2)], { type: UTILTS })],
  ])('%s', (name, wrong, right) => {
    expect(contrl(wrong)).toBe('negative')
    expect(contrl(right)).toBe('positive')
    expect(reasons(wrong)).toEqual([REASONS[name.slice(0, 5)] ?? REASONS[name]])
  })

  it('TR.33 separators follow the received UNA', () => {
    const raw = `UNA^;.! ~UNB;UNOC^3;11111^ZZ;22222^ZZ;261001^1200;I~UNH;M;${PRODAT.replaceAll(':', '^')}~BGM;Z03;DOC!^1;9~DTM;137^202610011200^203~LIN;1;;OBJ^^^9~UNT;5;M~UNZ;1;I~`
    expect(contrl(raw)).toBe('positive')
    expect(contrl(raw.replace('BGM;Z03', 'BGM+Z03'))).toBe('negative')
  })

  it('TR.36 a reused reference is rejected across companies without naming any company', async () => {
    const raw = wire(prodat)
    const input = { inboundEmailMessageId: 'mail-b', environment: 'test' as const, senderEdielId: '11111', interchangeReference: 'I' }
    io.rows = [{ id: 'mail-b' }]
    expect(contrl(raw, await findInterchangeReferenceReuse(input))).toBe('positive')
    io.rows = [{ id: 'mail-a', company_id: 'company-a', company_name: 'Company A' }, { id: 'mail-b', company_id: 'company-b' }]
    const reuse = await findInterchangeReferenceReuse(input)
    expect(contrl(raw, reuse)).toBe('negative')
    const plan = ombud(raw, reuse)
    expect(plan).toMatchObject({ outcome: 'negative', rejectingDefectIds: ['A-UNB-DUBBLETT'] })
    expect(JSON.stringify([reuse, plan])).not.toMatch(/company|mail-a/i)
  })

  it('TR.38 three objects in one message get exactly one CONTRL', () => {
    const raw = wire([...prodat, 'LIN+2++OBJ2:::9', 'LIN+3++OBJ3:::9'])
    expect(contrl(raw)).toBe('positive')
    const plan = ombud(raw)
    expect(plan).toMatchObject({ status: 'planned', outcome: 'positive' })
    expect((plan as { rawPayload: string }).rawPayload.match(/UCI\+/g)).toHaveLength(1)
  })

  it('a missing required guide field in UTILTS keeps the positive CONTRL and gives a negative APERAK', () => {
    const complete = energyHandoffMessage('2026-11-18')
    const raw = complete.raw_payload!.replace("DTM+354:15:806'\n", '').replace(/UNT\+(\d+)/, (_all, count) => `UNT+${Number(count) - 1}`)
    expect(raw).not.toBe(complete.raw_payload)
    expect(contrl(raw)).toBe('positive')
    expect(runUtiltsRuntimeForMessage(complete).ackPlan).toMatchObject({ contrlOutcome: 'positive', aperakOutcome: 'positive' })
    expect(runUtiltsRuntimeForMessage({ ...complete, raw_payload: raw }).ackPlan).toMatchObject({ contrlOutcome: 'positive', aperakOutcome: 'negative' })
  })
})

describe('TR.09 outgoing subaddress', () => {
  const codes = (raw: string) => preflightEdielPayload({ rawPayload: raw, messageStandard: 'edifact', mode: 'send' }).issues
    .filter(item => item.severity === 'error').map(item => item.code)

  it.each(['prodat', 'Prodat', 'MÄT', 'mät', 'ÅÖ', 'Å', 'Ä', 'Ö', 'MA\u030AT', 'é'])('PRODAT to subaddress %s is stopped', subaddress => {
    expect(codes(wire(prodat, { subaddress }))).toContain('UNB_RECEIVER_SUBADDRESS_CHARACTERS_INVALID')
    const sender = wire(prodat).replace('11111:ZZ', `11111:ZZ:${subaddress}`)
    expect(codes(sender)).toContain('UNB_SENDER_SUBADDRESS_CHARACTERS_INVALID')
  })

  it.each(['PRODAT', 'DDQ', 'G-1'])('PRODAT to subaddress %s passes the check', subaddress => {
    expect(codes(wire(prodat, { subaddress })).filter(code => code.includes('SUBADDRESS'))).toEqual([])
  })

  it('UTILTS follows the same rule', () => {
    expect(codes(wire(utilts, { type: UTILTS, subaddress: 'utilts' }))).toContain('UNB_RECEIVER_SUBADDRESS_CHARACTERS_INVALID')
    expect(codes(wire(utilts, { type: UTILTS, subaddress: 'UTILTS' })).filter(code => code.includes('SUBADDRESS'))).toEqual([])
  })

  it('an APERAK reply repeats the received address and is not stopped', () => {
    const raw = wire(['BGM+++27', 'DTM+137:202610011200:203'], { type: 'APERAK:D:96A:UN:EDIEL2', subaddress: 'prodat' })
    expect(codes(raw).filter(code => code.includes('SUBADDRESS'))).toEqual([])
  })

  it('a reply repeats the address of the received original and is not stopped', () => {
    const raw = "UNA:+.? 'UNB+UNOC:3+22222:ZZ+11111:ZZ:prodat+261001:1200+I++23-DDQ-PRODAT++++1'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+X+11111:ZZ:prodat+22222:ZZ+1'UNT+3+1'UNZ+1+I'"
    expect(codes(raw).filter(code => code.includes('SUBADDRESS'))).toEqual([])
  })

  it('a received PRODAT is not stopped by the outgoing rule', () => {
    const issues = preflightEdielPayload({ rawPayload: wire(prodat, { subaddress: 'prodat' }), messageStandard: 'edifact', mode: 'parse' }).issues
    expect(issues.map(item => item.code).filter(code => code.includes('SUBADDRESS'))).toEqual([])
  })
})
