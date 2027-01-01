// ediel-defect: A-UNB-ELEMENT, V2-UNOC, A-NUM-NOLLOR, A-BLANK-CRLF, G2-UNA-SAKNAS, A-CONTRL-UNH, A-CONTRL-0026, A-UNB-DUBBLETT
// Rättningsplanen steg 8 (CONTRL på ombudsnivå med vänd UNB)
// Behaviour of the ombud-level envelope/service checks, their modes and the
// ombud CONTRL plan. New rejections that would send more negative CONTRL to a
// counterparty start in 'logg': recorded, and the receipt stays as before.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rows: [] as Array<{ id: string }>, error: null as unknown, filters: [] as Array<[string, unknown]> }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.eq = (column: string, value: unknown) => { io.filters.push([column, value]); return query }
  query.maybeSingle = async () => ({ data: null, error: null })
  query.limit = async () => (table === 'inbound_email_messages' ? { data: io.rows, error: io.error } : { data: [], error: null })
  return query
} } }))

import { applyInboundServiceCheckModes, checkInboundInterchangeService, INBOUND_SERVICE_CHECK_MODES } from '@/lib/ediel/core/inboundServiceChecks'
import { planOmbudContrl } from '@/lib/ediel/ack/ombudContrl'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { findInterchangeReferenceReuse } from '@/lib/inbound-mail/interchangeReferenceReuse'

const UNA = "UNA:+.? '"
const body = (unb: string, { unt = '4', unz = '1', type = 'PRODAT:D:96B:UN:E2SE6A', una = UNA } = {}) =>
  `${una}${unb}'UNH+1+${type}'BGM+Z04+DOC1+9'DTM+137:202612101000:203'UNT+${unt}+1'UNZ+${unz}+ICREF1'`
const UNB = 'UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+ICREF1++23-DDQ-PRODAT++++1'
const clean = body(UNB)
const ids = (raw: string) => checkInboundInterchangeService(raw).map(item => item.defectId)

describe('ombud-level service checks of a received interchange', () => {
  it('a conforming PRODAT interchange has no finding', () => {
    expect(checkInboundInterchangeService(clean)).toEqual([])
  })

  it('A-UNB-ELEMENT: S001 other than UNOC:3/UNOB:2, a party id over an..35, a qualifier over an..4 or 0020/0026 over an..14', () => {
    expect(checkInboundInterchangeService(body(UNB.replace('UNOC:3', 'UNOC:4'))).map(item => item.code)).toContain('unb_syntax_identifier_not_ediel')
    expect(checkInboundInterchangeService(body(UNB.replace('7350000000001:14', `${'7'.repeat(36)}:14`))).map(item => item.code))
      .toContain('unb_party_identifier_length')
    expect(checkInboundInterchangeService(body(UNB.replace('7365560000000:14', '7365560000000:14ABC'))).map(item => item.code))
      .toContain('unb_party_qualifier_length')
    expect(checkInboundInterchangeService(body(UNB.replace('ICREF1', 'ICREF1234567890X'))).map(item => item.code)).toContain('unb_reference_length')
    expect(checkInboundInterchangeService(body(UNB.replace('23-DDQ-PRODAT', '23-DDQ-PRODAT-TOOLONG'))).map(item => item.code)).toContain('unb_reference_length')
  })

  it('V2-UNOC: PRODAT with UNOA:3, UNOB:2 or UNOC:2 in UNB', () => {
    for (const identifier of ['UNOA:3', 'UNOB:2', 'UNOC:2']) expect(ids(body(UNB.replace('UNOC:3', identifier)))).toContain('V2-UNOC')
    // A CONTRL may use UNOB:2.
    const contrl = `UNB+UNOB:2+7350000000001:14+7365560000000:14+261210:1000+ICREF1'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+X+7365560000000:14+7350000000001:14+1'UNT+3+1'UNZ+1+ICREF1'`
    expect(ids(contrl)).toEqual([])
  })

  it('A-NUM-NOLLOR: leading zeros in UNT/0074 or UNZ/0036 are found before numeric reading', () => {
    expect(checkInboundInterchangeService(body(UNB, { unt: '0004' })).map(item => item.code)).toContain('unt_count_leading_zero')
    expect(checkInboundInterchangeService(body(UNB, { unz: '01' })).map(item => item.code)).toContain('unz_count_leading_zero')
  })

  it('A-BLANK-CRLF: CR/LF anywhere, a trailing blank or a trailing NBSP in a data element', () => {
    expect(checkInboundInterchangeService(clean.replaceAll("'", "'\r\n")).map(item => item.code)).toContain('line_break_in_interchange')
    expect(checkInboundInterchangeService(clean.replace('BGM+Z04+DOC1', 'BGM+Z04+DOC1 ')).map(item => item.code)).toContain('trailing_blank_in_data_element')
    expect(checkInboundInterchangeService(clean.replace('BGM+Z04+DOC1', 'BGM+Z04+DOC1 ')).map(item => item.code)).toContain('trailing_blank_in_data_element')
    // Segment-final element: the tokenizer trims it, the check reads the untrimmed physical text.
    expect(checkInboundInterchangeService(clean.replace("+9'DTM", "+9 'DTM")).map(item => item.code)).toContain('trailing_blank_in_data_element')
  })

  it('G2-UNA-SAKNAS: UNOC:3 without UNA', () => {
    expect(ids(body(UNB, { una: '' }))).toContain('G2-UNA-SAKNAS')
    expect(ids(clean)).not.toContain('G2-UNA-SAKNAS')
  })

  it('A-CONTRL-UNH: a received CONTRL without UNH CONTRL:2:2:UN:EDIEL2', () => {
    const contrl = (type: string) => `${UNA}UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+ICREF1'UNH+1+${type}'UCI+X+7365560000000:14+7350000000001:14+1'UNT+3+1'UNZ+1+ICREF1'`
    expect(ids(contrl('CONTRL:2:2:UN'))).toContain('A-CONTRL-UNH')
    expect(ids(contrl('CONTRL:D:3:UN:EDIEL2'))).toContain('A-CONTRL-UNH')
    expect(ids(contrl('CONTRL:2:2:UN:EDIEL2'))).toEqual([])
  })

  it('a check in logg mode is recorded and never rejecting; leading zeros reject (TR.37)', () => {
    const findings = checkInboundInterchangeService(body(UNB.replace('UNOC:3', 'UNOA:3'), { una: '', unt: '04' }).replace("BGM+Z04+DOC1", "BGM+Z04+DOC1 "))
    expect(new Set(findings.map(item => item.defectId))).toEqual(new Set(['V2-UNOC', 'A-UNB-ELEMENT', 'A-NUM-NOLLOR', 'A-BLANK-CRLF']))
    const result = applyInboundServiceCheckModes(findings)
    // r4456 TR.37: a leading zero in a numeric field gives a negative CONTRL.
    expect(result.rejecting.map(item => item.defectId)).toEqual(['A-NUM-NOLLOR'])
    expect(result.logged).toHaveLength(findings.length - 1)
    // A-UNB-DUBBLETT, F-SG5-999 (steg 8 del 2) and A-NUM-NOLLOR (TR.37) are active; the other checks stay in logg.
    expect(Object.entries(INBOUND_SERVICE_CHECK_MODES).filter(([, mode]) => mode === 'aktiv').map(([id]) => id).sort())
      .toEqual(['A-NUM-NOLLOR', 'A-UNB-DUBBLETT', 'F-SG5-999'])
  })
})

describe('A-UNB-DUBBLETT on the ombud level', () => {
  beforeEach(() => { io.rows = []; io.error = null; io.filters = [] })
  const input = { inboundEmailMessageId: 'mail-2', environment: 'production' as const, senderEdielId: '7350000000001', interchangeReference: 'ICREF1' }

  it('a reused UNB/0020 from the same sender in the same environment is a transport duplicate', async () => {
    io.rows = [{ id: 'mail-1' }, { id: 'mail-2' }]
    expect((await findInterchangeReferenceReuse(input)).map(item => item.defectId)).toEqual(['A-UNB-DUBBLETT'])
    expect(io.filters).toEqual([['environment', 'production'], ['sender_ediel_id', '7350000000001'], ['interchange_reference', 'ICREF1'], ['environment', 'production'], ['id', 'mail-2']])
  })

  it('the first reception is not a duplicate, and an unreadable store never invents one', async () => {
    io.rows = [{ id: 'mail-2' }]
    expect(await findInterchangeReferenceReuse(input)).toEqual([])
    io.error = { message: 'timeout' }; io.rows = [{ id: 'mail-1' }]
    expect(await findInterchangeReferenceReuse(input)).toEqual([])
    expect(await findInterchangeReferenceReuse({ ...input, interchangeReference: null })).toEqual([])
  })
})

describe('CONTRL on the ombud level with the UNB reversed', () => {
  const plan = (raw: string, rejecting = false) => planOmbudContrl({ rawPayload: raw,
    serviceChecks: applyInboundServiceCheckModes(checkInboundInterchangeService(raw), rejecting
      ? { ...INBOUND_SERVICE_CHECK_MODES, 'G2-UNA-SAKNAS': 'aktiv' } : INBOUND_SERVICE_CHECK_MODES),
    interchangeReference: 'GXC0000000001', messageReference: 'C1', createdAt: new Date('2026-12-10T10:00:00Z') })

  it('SIM-19: ett avslutande blanksteg i orten loggas och filen får positiv CONTRL', () => {
    const raw = clean.replace('DTM+137:', "NAD+UD+1++A+Gatan+Teststad ++12345+SE'DTM+137:").replace('UNT+4+', 'UNT+5+')
    expect(checkInboundInterchangeService(raw)).toContainEqual(expect.objectContaining({
      defectId: 'A-BLANK-CRLF', code: 'trailing_blank_in_data_element',
    }))
    expect(plan(raw)).toMatchObject({
      status: 'planned', outcome: 'positive', loggedDefectIds: ['A-BLANK-CRLF'], rejectingDefectIds: [],
    })
  })

  it('answers from the original receiver (transport id) to the original sender, with 0026 and test indicator of the original', () => {
    const result = plan(clean)
    expect(result).toMatchObject({ status: 'planned', outcome: 'positive', sender: { id: '7365560000000', qualifier: '14' },
      receiver: { id: '7350000000001', qualifier: '14' }, originalInterchangeReference: 'ICREF1', rejectingDefectIds: [] })
    if (result.status !== 'planned') throw new Error('unreachable')
    const decoded = EdifactEnvelopeCodec.decode(result.rawPayload)
    expect(decoded).toMatchObject({ sender: '7365560000000', receiver: '7350000000001', applicationReference: '23-DDQ-PRODAT', testIndicator: '1' })
    expect(result.rawPayload).toContain("UNH+C1+CONTRL:2:2:UN:EDIEL2'UCI+ICREF1+7350000000001:14+7365560000000:14+1'")
  })

  it('an active service finding makes the ombud CONTRL negative; in logg mode it is only listed', () => {
    const raw = body(UNB, { una: '' })
    expect(plan(raw)).toMatchObject({ outcome: 'positive', loggedDefectIds: ['G2-UNA-SAKNAS'], rejectingDefectIds: [] })
    expect(plan(raw, true)).toMatchObject({ outcome: 'negative', rejectingDefectIds: ['G2-UNA-SAKNAS'] })
  })

  it('A-CONTRL-0026: a CONTRL on an original without 0026 ends at 0020, without empty trailing elements', () => {
    const original = `${UNA}UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+ICREF1'UNH+1+PRODAT:D:96B:UN:E2SE6A'BGM+Z04+DOC1+9'DTM+137:202612101000:203'UNT+4+1'UNZ+1+ICREF1'`
    const result = plan(original)
    if (result.status !== 'planned') throw new Error('unreachable')
    const unb = tokenizeEdifact(result.rawPayload).segments[0].raw
    expect(unb).toMatch(/\+GXC0000000001$/)
    expect(unb).not.toMatch(/\+\+$/)
  })

  it('an original without a qualifiable envelope is held, never answered', () => {
    expect(plan("UNH+1+PRODAT:D:96B:UN:E2SE6A'UNT+2+1'")).toEqual({ status: 'held', reason: 'contrl_source_envelope_unqualified' })
  })
})
