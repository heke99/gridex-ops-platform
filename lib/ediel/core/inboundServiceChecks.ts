// Mottagna kuvert- och tjänstekontroller på ombudsnivå (steg 8, del 1).
// Kontrollerna läser bara den fysiska överföringen och kräver inget bolag. De
// avgör den tekniska kvittensen (CONTRL) som ombudet ger innan bolaget är känt.
//
// Läge per fel-ID: 'logg' registrerar vad kontrollen skulle avvisa utan att
// ändra kvittensen; 'aktiv' gör CONTRL negativ. Nya avvisningar som kan ge fler
// negativa kvittenser till motparter startar i 'logg' tills utfallet är granskat.
// Källa: T 24.A r7 (FELREGISTER granskning-main-f7d0e58).
import { segmentComposite, segmentElementCount, segmentUntrimmedRaw, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { parseInterchange, type ParsedInterchange } from '@/lib/ediel/core/parsedInterchange'
import { numericLeadingZeroFields } from '@/lib/ediel/core/unsmGrammar'
import { param } from '@/lib/ediel/rules/registry'

export type InboundServiceDefectId =
  | 'A-UNB-ELEMENT' | 'V2-UNOC' | 'A-NUM-NOLLOR' | 'A-BLANK-CRLF' | 'G2-UNA-SAKNAS' | 'A-UNB-DUBBLETT' | 'A-CONTRL-UNH'
  | 'F-SG5-999' | 'FK-ENV-UNB-S002-0007' | 'FK-ENV-UNB-S003-0007'
export type InboundServiceCheckMode = 'logg' | 'aktiv'

export const INBOUND_SERVICE_CHECK_MODES: Readonly<Record<InboundServiceDefectId, InboundServiceCheckMode>> = Object.freeze({
  'A-UNB-ELEMENT': 'logg',
  'FK-ENV-UNB-S002-0007': 'logg',
  'FK-ENV-UNB-S003-0007': 'logg',
  'V2-UNOC': 'logg',
  // TR.37: aktiv. Leading zeros in a numeric field (UNT/0074, UNZ/0036 or a
  // variable-length numeric field of the message) give a negative CONTRL.
  'A-NUM-NOLLOR': 'aktiv',
  'A-BLANK-CRLF': 'logg',
  'G2-UNA-SAKNAS': 'logg',
  // Steg 8 del 2: aktiv. A reused UNB/0020 from the same sender in the same
  // environment is an interchange-level duplicate and gets a negative CONTRL
  // (T 24.A r7 s. 13, 24), never APERAK 103 (which is BGM/1004, P 26.A r4 s. 95).
  'A-UNB-DUBBLETT': 'aktiv',
  // Not an outgoing negative, but an active check would stop the application
  // of every CONTRL with another association code until counterparty traffic is reviewed.
  'A-CONTRL-UNH': 'logg',
  // Steg 8 del 2: aktiv. SG5 (IDE) in a received UTILTS is limited to 999
  // repetitions (U 25.A-5 §3.9 s. 77); more is a syntax error answered with a
  // negative CONTRL, never a positive APERAK or a silent null projection.
  'F-SG5-999': 'aktiv',
})

/** U 25.A-5 §3.9 s. 77: "Svensk tryckt max 999" (SG5). */
export const UTILTS_SG5_MAX_REPETITIONS = 999

export type InboundServiceFinding = Readonly<{
  defectId: InboundServiceDefectId
  code: string
  message: string
  /** UCS/0085 syntax error code for the negative CONTRL. */
  syntaxErrorCode?: string
  /** Recorded only, whatever the mode of the defect. */
  recordOnly?: true
}>

export type InboundServiceCheckResult = Readonly<{
  findings: readonly InboundServiceFinding[]
  /** Findings whose mode is 'aktiv': these make the technical receipt negative. */
  rejecting: readonly InboundServiceFinding[]
  /** Findings whose mode is 'logg', or that are recordOnly: recorded only. */
  logged: readonly InboundServiceFinding[]
}>

const ACK_FAMILIES_WITH_UNOC3 = new Set(['PRODAT', 'UTILTS', 'APERAK'])
// UNH/S009 for CONTRL: the technical profile plus the association codes of the
// rule registry (CONTRL-VERSION) at the check time.
function contrlTypeTokens(at: Date): string[] {
  return (param('CONTRL-VERSION', 'versioner', at) as readonly string[]).map(version => `CONTRL:2:2:UN:${version}`)
}

function wireElements(segment: EdifactTokenizedSegment, una: ParsedInterchange['una']): string[][] {
  const physical = { ...segment, raw: segmentUntrimmedRaw(segment) }
  const out: string[][] = []
  for (let index = 1; index <= segmentElementCount(physical, una); index += 1) out.push(segmentComposite(physical, index, una))
  return out
}

function finding(defectId: InboundServiceDefectId, code: string, message: string, syntaxErrorCode: string): InboundServiceFinding {
  return Object.freeze({ defectId, code, message, syntaxErrorCode })
}

/** Pure checks of one received interchange. Never throws for malformed text. */
export function checkInboundInterchangeService(rawPayload: string | null | undefined, options: { at?: Date } = {}): InboundServiceFinding[] {
  const raw = String(rawPayload ?? '')
  const findings: InboundServiceFinding[] = []
  // A-BLANK-CRLF: the file must not contain line breaks (T 24.A r7 s. 12).
  if (/[\r\n]/.test(raw)) findings.push(finding('A-BLANK-CRLF', 'line_break_in_interchange',
    'Överföringen innehåller radbrytningar (CR/LF). Filen får inte ha radbrytningar.', '23'))
  let parsed: ParsedInterchange
  try { parsed = parseInterchange(raw) } catch { return findings }
  const { una, unb, unz } = parsed
  if (unb) {
    const checkQualifier = parsed.messages.some(m => m.family && ACK_FAMILIES_WITH_UNOC3.has(m.family))
    const syntax = segmentComposite(unb, 1, una)
    const identifier = syntax.join(':')
    // A-UNB-ELEMENT: S001 is UNOC:3 or UNOB:2 only; party ids an..35, qualifiers an..4, 0020/0026 an..14.
    if (identifier !== 'UNOC:3' && identifier !== 'UNOB:2') findings.push(finding('A-UNB-ELEMENT', 'unb_syntax_identifier_not_ediel',
      'UNB/S001 ska vara UNOC:3 eller UNOB:2.', '2'))
    for (const [index, name] of [[2, '0004'], [3, '0010']] as const) {
      const party = segmentComposite(unb, index, una)
      // R44.3 T 24.A r7, rows 6609 and 6612. Shape only, never party authorization.
      if (checkQualifier) {
        const id = party[0] ?? ''
        const expected = /^\d{5}$/.test(id) ? 'ZZ' : /^\d{13}$/.test(id) ? '14' :
          /^[A-Z0-9-]{16}$/.test(id) ? 'ZZZ' : null
        if (!party[1] || !['ZZ', '14', 'ZZZ'].includes(party[1]) || (expected && party[1] !== expected)) {
          findings.push(Object.freeze({
            defectId: index === 2 ? 'FK-ENV-UNB-S002-0007' : 'FK-ENV-UNB-S003-0007',
            code: 'unb_party_qualifier_mismatch',
            message: 'UNB/' + (index === 2 ? 'S002' : 'S003') + '/0007 saknas eller avviker från identifierartypen.',
          }))
        }
      }
      if (!party[0] || Array.from(party[0]).length > 35) findings.push(finding('A-UNB-ELEMENT', 'unb_party_identifier_length',
        `UNB/${name} ska vara an..35.`, '40'))
      if (party.length > 1 && Array.from(party[1] ?? '').length > 4) findings.push(finding('A-UNB-ELEMENT', 'unb_party_qualifier_length',
        `UNB/${index === 2 ? 'S002' : 'S003'}/0007 ska vara an..4.`, '40'))
    }
    for (const [index, name] of [[5, '0020'], [7, '0026']] as const) {
      const value = segmentComposite(unb, index, una)
      if (value.some(part => Array.from(part).length > 14)) findings.push(finding('A-UNB-ELEMENT', 'unb_reference_length',
        `UNB/${name} ska vara an..14.`, '40'))
    }
    // G2-UNA-SAKNAS: UNOC:3 is always sent with UNA (T 24.A §4.1.1 s. 23).
    if (identifier === 'UNOC:3' && !parsed.hasUna) findings.push(finding('G2-UNA-SAKNAS', 'una_missing_for_unoc3',
      'UNOC:3 kräver UNA.', '4'))
    // V2-UNOC: PRODAT, UTILTS and APERAK use UNOC:3 (T 24.A r7 s. 8, 34).
    if (identifier !== 'UNOC:3' && parsed.messages.some(message => message.family && ACK_FAMILIES_WITH_UNOC3.has(message.family))) {
      findings.push(finding('V2-UNOC', 'unb_syntax_identifier_not_unoc3', 'PRODAT, UTILTS och APERAK ska ha UNOC:3 i UNB.', '2'))
    }
  }
  // A-NUM-NOLLOR: no leading zeros in numeric fields (word form before numeric reading).
  // A CONTRL is never answered with CONTRL, so in a received CONTRL it is recorded only.
  const onlyContrl = parsed.messages.length > 0 && parsed.messages.every(message => message.family === 'CONTRL')
  const leadingZero = (code: string, message: string) => findings.push(Object.freeze({
    ...finding('A-NUM-NOLLOR', code, message, '37'), ...(onlyContrl ? { recordOnly: true as const } : {}) }))
  for (const message of parsed.messages) {
    const count = message.unt ? segmentComposite(message.unt, 1, una)[0] ?? '' : ''
    if (/^0\d/.test(count)) leadingZero('unt_count_leading_zero', 'UNT/0074 får inte ha inledande nollor.')
    // One finding per message, naming the first field only and never the received value.
    const [first] = numericLeadingZeroFields(message.segments, una)
    if (first) leadingZero('numeric_field_leading_zero', `Det numeriska fältet ${first.field} i segment ${first.segmentIndex + 1} får inte ha inledande nollor.`)
  }
  if (unz && /^0\d/.test(segmentComposite(unz, 1, una)[0] ?? '')) leadingZero('unz_count_leading_zero', 'UNZ/0036 får inte ha inledande nollor.')
  // A-BLANK-CRLF: no trailing blank or NBSP in a data element or component.
  trailing: for (const segment of parsed.segments) {
    for (const element of wireElements(segment, una)) {
      if (element.some(part => /[  ]$/.test(part))) {
        findings.push(finding('A-BLANK-CRLF', 'trailing_blank_in_data_element',
          `Dataelement i segment ${segment.index + 1} (${segment.tag}) slutar med blanktecken eller NBSP.`, '23'))
        break trailing
      }
    }
  }
  // F-SG5-999: at most 999 SG5 (IDE) per received UTILTS message (UCS/0085 35: too many repetitions).
  for (const message of parsed.messages) {
    if (message.family !== 'UTILTS') continue
    const repetitions = message.segments.filter(segment => segment.tag === 'IDE').length
    if (repetitions > UTILTS_SG5_MAX_REPETITIONS) {
      findings.push(finding('F-SG5-999', 'utilts_sg5_repetitions_exceed_999',
        `UTILTS har ${repetitions} SG5 (IDE); högst ${UTILTS_SG5_MAX_REPETITIONS} är tillåtna.`, '35'))
    }
  }
  // A-CONTRL-UNH: a received CONTRL has the UNH of CONTRL-VERSION (T 24.A r7 s. 12, 15).
  const contrlMessages = parsed.messages.filter(message => message.family === 'CONTRL')
  const accepted = contrlMessages.length ? contrlTypeTokens(options.at ?? new Date()) : []
  for (const message of contrlMessages) {
    if (!accepted.includes(message.typeToken)) {
      findings.push(finding('A-CONTRL-UNH', 'contrl_unh_version_invalid', `Mottagen CONTRL ska ha UNH ${accepted.join(' eller ')}.`, '13'))
    }
  }
  return findings
}

export function applyInboundServiceCheckModes(
  findings: readonly InboundServiceFinding[],
  modes: Readonly<Record<InboundServiceDefectId, InboundServiceCheckMode>> = INBOUND_SERVICE_CHECK_MODES,
): InboundServiceCheckResult {
  const rejects = (item: InboundServiceFinding) => modes[item.defectId] === 'aktiv' && !item.recordOnly
  return Object.freeze({
    findings: Object.freeze([...findings]),
    rejecting: Object.freeze(findings.filter(rejects)),
    logged: Object.freeze(findings.filter(item => !rejects(item))),
  })
}

/**
 * The technical-receipt view of a syntax result: active service findings make
 * it negative. In logg mode the result is returned unchanged.
 */
export function withActiveInboundServiceRejections<T extends { ok: boolean; issues: Array<{ code: string; severity: 'error' | 'warning'; title: string; description: string }> }>(
  syntax: T,
  rawPayload: string | null | undefined,
  modes: Readonly<Record<InboundServiceDefectId, InboundServiceCheckMode>> = INBOUND_SERVICE_CHECK_MODES,
  /** Findings that need stored state, e.g. A-UNB-DUBBLETT from the received-interchange register. */
  storedStateFindings: readonly InboundServiceFinding[] = [],
): T {
  const { rejecting } = applyInboundServiceCheckModes([...checkInboundInterchangeService(rawPayload), ...storedStateFindings], modes)
  if (!rejecting.length) return syntax
  return { ...syntax, ok: false, issues: [...syntax.issues, ...rejecting.map(item => ({ code: item.code, severity: 'error' as const,
    title: `Ombudets tjänstekontroll (${item.defectId})`, description: item.message }))] }
}
