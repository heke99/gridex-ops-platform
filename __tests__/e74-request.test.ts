// v57: MSG-U-E74, U-F-062-1-05/E74, U-F-062-1-06/E74, U-F-062-1-07/E74, U-F-062-1-08/E74, U-F-062-1-09/E74, U-F-062-1-10/E74, U-F-062-1-11/E74, U-F-062-1-12/E74, U-F-062-1-13/E74, U-F-062-1-14/E74, U-F-062-1-15/E74, U-F-062-1-16/E74, U-F-062-1-17/E74, U-F-062-1-19/E74
// v57: U-F-063-1-04/E74, U-F-063-1-05/E74, U-F-063-1-06/E74, U-F-063-1-07/E74, U-F-063-1-08/E74, U-F-064-1-04/E74, U-F-064-1-05/E74, U-F-064-1-06/E74, U-F-064-1-07/E74, U-F-064-1-08/E74, U-F-064-1-09/E74, U-F-064-1-10/E74, U-F-064-1-11/E74, U-F-064-1-12/E74, U-F-064-1-13/E74, U-F-064-1-14/E74, U-F-065-1-04/E74
// v57: R-E31-311-006, R-E31-312-006, R-E31-202-006, R-E31-203-006, R-E31-204-006, R-E31-313-006, R-E31-205-006, R-E31-206-006, R-E31-501-006, R-E31-502-006, R-E31-207-006, R-E31-208-006, R-E31-509-006, R-E31-505-006, R-E31-209-006, R-E31-533-004, R-E31-260a-006, R-E31-260b-004, R-E31-260c-004, R-E31-262-006, R-E31-510-006, R-E31-524-004, R-E31-525-004, R-E31-526-004, R-E31-506-006, R-E31-511-006, R-E31-245-006, R-E31-223-006, R-E31-503-002, R-E31-254-006, R-E31-254-006-SVAR, R-E31-513-006
// v57: V43-REQ-F06, V43-REQ-R02, V34-S-02, AGG-E74-ROLE, AGG-E74-E31, AGG-E74-S03, AGG-E74-RESPONSE, V34-WIRE-K05, V43-REQ-G03, E36, 1a5, D1, Svk1
// v57: V34-WIRE-SYN-E74-E31-UTBYTE, V34-WIRE-SYN-E74-E31-SLUT, V34-WIRE-SYN-E74-S03, V34-WIRE-SYN-E74-BLANDAD-TYP, V34-WIRE-SYN-E74-BLANDAD-UPPLOSNING, V34-WIRE-SYN-E74-S03-BARA-232-233, V34-WIRE-SYN-E74-E31-ENDAST-232, V34-WIRE-SYN-E74-S03-FEL-223, V34-WIRE-SYN-E74-S03-SAKNAD-254, V34-WIRE-SYN-E74-S03-SAKNAD-513
import { describe, expect, it } from 'vitest'
import {
  buildE74Request,
  decideInboundE74,
  e74ApplicationReference,
  matchE74DataResponse,
  parseE74,
  type E74RequestInput,
  type E74TransactionInput,
} from '@/lib/ediel/utilts/e74Request'

// 2026-11-01 00:00 +0100 and 2026-12-01 00:00 +0100.
const NOV = new Date('2026-10-31T23:00:00Z')
const DEC = new Date('2026-11-30T23:00:00Z')
const NOV2 = new Date('2026-11-01T23:00:00Z')

const s03Tx: E74TransactionInput = {
  transactionId: 'V34-REQUEST-1', product: 'L915', reason: 'Z01', gridArea: 'ZZQ',
  balanceResponsible: '88001', supplier: '88002', installationType: 'E17', periodStart: NOV, periodEnd: DEC,
}

function input(overrides: Partial<E74RequestInput> = {}): E74RequestInput {
  return {
    senderRole: 'DDQ', receiverRole: 'DEA',
    bilateralBasis: { verified: true, agreementId: 'AGR-1' },
    requestedType: 'S03', phase: 'E04',
    legalSenderEdielId: '12345', legalReceiverEdielId: '54321',
    transportSender: '12345', transportReceiver: '54321',
    interchangeReference: 'ICR1', messageReference: '1', documentId: 'V34-REQUEST',
    createdAt: new Date('2026-12-10T09:30:00Z'), now: new Date('2026-12-10T09:31:00Z'), environment: 'test',
    transactions: [s03Tx],
    ...overrides,
  }
}

function body(segments: readonly string[]): string {
  return segments.slice(7).map(s => `${s}'`).join('')
}

describe('E74 build — header (U-F-062-1-*/E74, R-E31-*-006)', () => {
  const built = buildE74Request(input())
  const parsed = parseE74(built.payload)

  it('writes the requested S03 BPI in UNB 0026 and E5SE5A in UNH', () => {
    expect(built.applicationReference).toBe('23-DDQ-S03-S')
    expect(parsed.applicationReference).toBe('23-DDQ-S03-S')
    expect(parsed.messageVersion).toBe('E5SE5A')
    expect(built.payload).toContain("UNH+1+UTILTS:D:02B:UN:E5SE5A'")
  })

  it('writes BGM E74 with empty 1131, 260, own document id, 9 and AB', () => {
    expect(built.businessSegments[0]).toBe('BGM+E74::260+V34-REQUEST+9+AB')
    expect(parsed).toMatchObject({ documentName: 'E74', documentId: 'V34-REQUEST', messageFunction: '9', ackRequest: 'AB' })
  })

  it('writes DTM 137 as +0100 CCYYMMDDHHmm and DTM 735 ?+0100:406', () => {
    expect(built.businessSegments[1]).toBe('DTM+137:202612101030:203')
    expect(built.businessSegments[2]).toBe('DTM+735:?+0100:406')
  })

  it('writes MKS 23 with the requested phase, legal MS/MR and a bare 509 role NAD', () => {
    expect(built.businessSegments.slice(3, 7)).toEqual([
      'MKS+23+E04::260', 'NAD+MS+12345:SVK:260', 'NAD+MR+54321:SVK:260', 'NAD+DDQ',
    ])
    expect(parsed.subordinateRole).toBe('DDQ')
  })
})

describe('E74 build — series segments against the synthetic recipes', () => {
  it('S03 follows V34-WIRE-SYN-E74-S03, with SG5 NAD SVK:260 per U-F-064-1-04/05 (recipe writes ::260)', () => {
    const built = buildE74Request(input())
    expect(body(built.businessSegments)).toBe(
      "IDE+24+V34-REQUEST-1'LOC+239+ZZQ:SVK:260'NAD+DDK+88001:SVK:260'NAD+DDQ+88002:SVK:260'"
      + "PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'"
      + "DTM+324:202611010000202612010000:719'STS+7++Z01:SVK:260'RFF+S03'"
      + "CCI+++E02::260'CAV+E01::260'CCI+++E12::260'CAV+E17::260'")
  })

  it('E31 final share follows V34-WIRE-SYN-E74-E31-SLUT, with SG5 NAD SVK:260 per U-F-064-1-04/05', () => {
    const built = buildE74Request(input({
      requestedType: 'E31', phase: 'E02',
      transactions: [{ ...s03Tx, product: 'L917', reason: 'E43' }],
    }))
    expect(built.applicationReference).toBe('23-DDQ-E31-S')
    expect(body(built.businessSegments)).toBe(
      "IDE+24+V34-REQUEST-1'LOC+239+ZZQ:SVK:260'NAD+DDK+88001:SVK:260'NAD+DDQ+88002:SVK:260'"
      + "PIA+1+Z04:PC:SVK:260+U85:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z04:BAP:SVK:260'"
      + "DTM+324:202611010000202612010000:719'STS+7++E43::260'RFF+E31'"
      + "CCI+++E02::260'CAV+E01::260'CCI+++E12::260'CAV+E17::260'")
  })

  it('E31 exchange equals V34-WIRE-SYN-E74-E31-UTBYTE in full, BPI 23-DEA-E31-T included', () => {
    const built = buildE74Request(input({
      requestedType: 'E31', phase: 'E02',
      transactions: [{ transactionId: 'V34-REQUEST-1', product: 'L120Q', reason: 'E44', gridAreaOut: 'ZZX', gridAreaIn: 'ZZY',
        installationType: 'E20', periodStart: NOV, periodEnd: NOV2 }],
    }))
    expect(built.applicationReference).toBe('23-DEA-E31-T')
    expect(parseE74(built.payload).applicationReference).toBe('23-DEA-E31-T')
    expect(built.businessSegments[0]).toBe('BGM+E74::260+V34-REQUEST+9+AB')
    expect(built.businessSegments[6]).toBe('NAD+DEA')
    expect(body(built.businessSegments)).toBe(
      "IDE+24+V34-REQUEST-1'LOC+232+ZZX:SVK:260'LOC+233+ZZY:SVK:260'"
      + "PIA+1+Z02:PC:SVK:260+U70:PT:SVK:260+Z07:OT:SVK:260+Z54:LOD:SVK:260+Z04:BAP:SVK:260'"
      + "DTM+324:202611010000202611020000:719'STS+7++E44::260'RFF+E31'"
      + "CCI+++E02::260'CAV+E02::260'CCI+++E12::260'CAV+E20::260'")
  })

  it('never writes the "-" fields 209, 533, 506, 524, 525, 526', () => {
    const { payload } = buildE74Request(input())
    for (const prefix of ['LOC+172', 'LOC+175', 'LIN+', 'NAD+BY', 'NAD+SE', 'NAD+EZ']) expect(payload).not.toContain(prefix)
  })

  it('repeats RFF+<F503> and gives a unique IDE per transaction', () => {
    const built = buildE74Request(input({ transactions: [s03Tx, { ...s03Tx, transactionId: 'V34-REQUEST-2', product: 'M350', balanceResponsible: null, supplier: null }] }))
    const parsed = parseE74(built.payload)
    expect(parsed.transactions.map(t => t.requestedType)).toEqual(['S03', 'S03'])
    expect(parsed.transactions.map(t => t.transactionId)).toEqual(['V34-REQUEST-1', 'V34-REQUEST-2'])
  })
})

describe('E74 build — rejections', () => {
  it('requires a verified bilateral basis (MSG-U-E74)', () => {
    expect(() => buildE74Request(input({ bilateralBasis: null }))).toThrow('utilts_e74_bilateral_basis_required')
    expect(() => buildE74Request(input({ bilateralBasis: { verified: false, agreementId: 'A' } }))).toThrow('utilts_e74_bilateral_basis_required')
    expect(() => buildE74Request(input({ bilateralBasis: { verified: true, agreementId: ' ' } }))).toThrow('utilts_e74_bilateral_basis_required')
  })

  it('is addressed only to the DEA (V43-REQ-R02, E36)', () => {
    expect(() => buildE74Request(input({ receiverRole: 'DDQ' }))).toThrow('utilts_e74_receiver_must_be_dea')
  })

  it('rejects S04 and other targets (R-E31-311-006)', () => {
    expect(() => buildE74Request(input({ requestedType: 'S04' }))).toThrow('utilts_e74_requested_type_unsupported')
  })

  it('rejects a combination the V34-KOMB table refuses, naming the row', () => {
    expect(() => buildE74Request(input({ requestedType: 'E31', phase: 'E04' }))).toThrow(/V34-KOMB-349:Måltyp och den valda produktens typ skiljer/)
    // V34-WIRE-SYN-E74-S03-FEL-223
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, reason: 'E43' }] }))).toThrow(/V34-KOMB-\d+:F223 matchar inte/)
    expect(() => buildE74Request(input({ phase: 'E02' }))).toThrow('utilts_e74_product_phase_mismatch')
  })

  it('rejects mixed resolution class in one request (BLANDAD-UPPLOSNING)', () => {
    expect(() => buildE74Request(input({ requestedType: 'E31', phase: 'E02', transactions: [
      { ...s03Tx, product: 'L917', reason: 'E43' },
      { ...s03Tx, transactionId: 'T2', product: 'L633Q', reason: 'E44' },
    ] }))).toThrow('utilts_e74_mixed_resolution_class')
  })

  it('S03 needs LOC+239 only (S03-BARA-232-233) and E17', () => {
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, gridArea: null, gridAreaOut: 'ZZX', gridAreaIn: 'ZZY' }] }))).toThrow('utilts_e74_260b_260c_not_applicable')
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, gridArea: null }] }))).toThrow('utilts_e74_260a_required')
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, installationType: 'E18' }] }))).toThrow('utilts_e74_s03_installation_type_must_be_e17')
  })

  it('exchange needs both 232 and 233 and E20 (E31-ENDAST-232)', () => {
    const tx: E74TransactionInput = { transactionId: 'T1', product: 'L120Q', reason: 'E44', gridAreaOut: 'ZZX', gridAreaIn: 'ZZY', installationType: 'E20', periodStart: NOV, periodEnd: NOV2 }
    const e31 = { requestedType: 'E31', phase: 'E02' } as const
    expect(() => buildE74Request(input({ ...e31, transactions: [{ ...tx, gridAreaIn: null }] }))).toThrow('utilts_e74_exchange_requires_260b_and_260c')
    expect(() => buildE74Request(input({ ...e31, transactions: [{ ...tx, gridArea: 'ZZQ' }] }))).toThrow('utilts_e74_exchange_forbids_260a')
    expect(() => buildE74Request(input({ ...e31, transactions: [{ ...tx, installationType: 'E17' }] }))).toThrow('utilts_e74_exchange_installation_type_mismatch')
    expect(() => buildE74Request(input({ ...e31, transactions: [{ ...s03Tx, product: 'L917', reason: 'E43', installationType: 'E20' }] }))).toThrow('utilts_e74_exchange_installation_type_mismatch')
  })

  it('requires exactly the party dimensions the OT names (262/510)', () => {
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, balanceResponsible: null }] }))).toThrow('utilts_e74_262_required')
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, supplier: null }] }))).toThrow('utilts_e74_510_required')
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, product: 'M350' }] }))).toThrow('utilts_e74_262_not_applicable')
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, product: 'L916', balanceResponsible: null, supplier: null }] }))).toThrow('utilts_e74_510_required')
  })

  it('validates the period, ids and legal parties', () => {
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, periodEnd: NOV }] }))).toThrow('utilts_e74_period_end_not_after_start')
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, transactionId: 'V34-REQUEST' }] }))).toThrow('utilts_e74_transaction_id_equals_document_id')
    expect(() => buildE74Request(input({ transactions: [s03Tx, { ...s03Tx }] }))).toThrow('utilts_e74_transaction_id_duplicate')
    expect(() => buildE74Request(input({ legalSenderEdielId: 'ABC' }))).toThrow('utilts_e74_legal_parties_required')
    expect(() => buildE74Request(input({ documentId: '' }))).toThrow('utilts_e74_document_id_required')
  })

  it('DGI has no printed E31/S03 BPI and fails closed', () => {
    expect(() => e74ApplicationReference('DGI', 'S03', 'S')).toThrow('utilts_e74_application_reference_not_printed')
    expect(() => e74ApplicationReference('DGI', 'E31', 'T')).toThrow('utilts_e74_application_reference_not_printed')
    expect(() => buildE74Request(input({ senderRole: 'DGI' }))).toThrow('utilts_e74_application_reference_not_printed')
    expect(() => buildE74Request(input({ senderRole: 'MDR' }))).toThrow('utilts_e74_sender_role_unsupported')
  })
})

describe('E74 build — ids, date and period alignment', () => {
  it.each(['DOC+9', 'DOC:1', 'DOC?', "DOC'X"])('rejects document id %s', id => {
    expect(() => buildE74Request(input({ documentId: id }))).toThrow('utilts_e74_document_id_charset')
  })
  it.each(['T+1', 'T:1', 'T?1', "T'1"])('rejects transaction id %s', id => {
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, transactionId: id }] }))).toThrow('utilts_e74_transaction_id_charset')
  })
  it('rejects a future message date and a missing clock', () => {
    expect(() => buildE74Request(input({ now: new Date('2026-12-10T09:29:00Z') }))).toThrow('utilts_e74_message_date_in_future')
    expect(() => buildE74Request(input({ now: undefined as unknown as Date }))).toThrow('utilts_e74_now_required')
  })
  it('month class must be whole months', () => {
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, periodEnd: new Date('2026-11-15T23:00:00Z') }] }))).toThrow('utilts_e74_period_not_whole_month')
    expect(() => buildE74Request(input({ transactions: [{ ...s03Tx, periodStart: new Date('2026-11-01T23:00:00Z') }] }))).toThrow('utilts_e74_period_not_whole_month')
  })
  it('quarter-hour class must lie on :00/:15/:30/:45', () => {
    const tx: E74TransactionInput = { transactionId: 'T1', product: 'L120Q', reason: 'E44', gridAreaOut: 'ZZX', gridAreaIn: 'ZZY', installationType: 'E20', periodStart: NOV, periodEnd: new Date('2026-11-01T10:10:00Z') }
    expect(() => buildE74Request(input({ requestedType: 'E31', phase: 'E02', transactions: [tx] }))).toThrow('utilts_e74_period_not_quarter_aligned')
    expect(buildE74Request(input({ requestedType: 'E31', phase: 'E02', transactions: [{ ...tx, periodEnd: new Date('2026-11-01T10:15:00Z') }] })).applicationReference).toBe('23-DEA-E31-T')
  })
  it('non-exchange E31 keeps the sender role in BPI and 509', () => {
    const built = buildE74Request(input({ requestedType: 'E31', phase: 'E02', transactions: [{ ...s03Tx, product: 'L917', reason: 'E43' }] }))
    expect(built.applicationReference).toBe('23-DDQ-E31-S')
    expect(built.businessSegments[6]).toBe('NAD+DDQ')
  })
})

describe('E74 receive side (E36, 1a5, D1, Svk1)', () => {
  it('treats any inbound E74 to DDQ/DGI as wrong receiver, without data or ERR E14', () => {
    const { payload } = buildE74Request(input())
    expect(decideInboundE74(payload)).toEqual({ outcome: 'wrong_receiver', negativeAperak: true, releaseData: false, businessEffect: false, utiltsErrE14: false })
  })

  it('refuses to classify a non-E74 document', () => {
    expect(() => decideInboundE74("UNB+UNOC:3+1:ZZ+2:ZZ+261201:1000+R'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E73::260+X+9+AB'UNT+3+1'UNZ+1+R'")).toThrow('utilts_e74_not_an_e74')
  })
})

describe('E74 response correlation (V34-S-02, AGG-E74-RESPONSE, V43-REQ-G03)', () => {
  const request = parseE74(buildE74Request(input()).payload)
  const reply = (bgm: string, id: string, ide: string) => parseE74(
    `UNB+UNOC:3+54321:ZZ+12345:ZZ+261211:1000+R2++23-DDQ-S03-S'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+${bgm}+${id}+9+AB'IDE+24+${ide}'LOC+239+ZZQ:SVK:260'NAD+DDQ+88002:SVK:260'NAD+DDK+88001:SVK:260'`
    + "PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'DTM+324:202611010000202612010000:719'UNT+8+1'UNZ+1+R2'")

  it('accepts a new S03 data message with new BGM/IDE for the requested series', () => {
    expect(matchE74DataResponse(request, reply('S03:SVK:260', 'NEW-DOC', 'NEW-IDE'))).toEqual({ satisfied: true, reason: 'ok' })
  })

  it('an APERAK or wrong type never answers the request', () => {
    expect(matchE74DataResponse(request, reply('E31::260', 'NEW-DOC', 'NEW-IDE')).satisfied).toBe(false)
    expect(matchE74DataResponse(request, { ...request, documentName: 'APERAK' }).satisfied).toBe(false)
  })

  it('requires NAD DDK/DDQ parties to match', () => {
    const r = reply('S03:SVK:260', 'NEW-DOC', 'NEW-IDE')
    // reply lists DDQ before DDK: key order must not matter
    expect(matchE74DataResponse(request, r)).toEqual({ satisfied: true, reason: 'ok' })
    expect(matchE74DataResponse(request, { ...r, transactions: [{ ...r.transactions[0], parties: { DDK: '88001', DDQ: '99999' } }] }).reason).toBe('requested_series_missing')
    expect(matchE74DataResponse(request, { ...r, transactions: [{ ...r.transactions[0], parties: { DDK: '88001' } }] }).reason).toBe('requested_series_missing')
  })

  it('one response transaction cannot satisfy two requested series', () => {
    const two = parseE74(buildE74Request(input({ transactions: [s03Tx, { ...s03Tx, transactionId: 'V34-REQUEST-2' }] })).payload)
    const r = reply('S03:SVK:260', 'NEW-DOC', 'NEW-IDE')
    const t = r.transactions[0]
    expect(matchE74DataResponse(two, { ...r, transactions: [t] }).reason).toBe('requested_series_missing')
    expect(matchE74DataResponse(two, { ...r, transactions: [t, { ...t, transactionId: 'NEW-IDE-2' }] }).satisfied).toBe(true)
  })

  it('reused request identities do not count as a data response', () => {
    expect(matchE74DataResponse(request, reply('S03:SVK:260', 'V34-REQUEST', 'NEW-IDE')).reason).toBe('response_reuses_request_document_id')
    expect(matchE74DataResponse(request, reply('S03:SVK:260', 'NEW-DOC', 'V34-REQUEST-1')).reason).toBe('response_reuses_request_transaction_id')
  })
})
