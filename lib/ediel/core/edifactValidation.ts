import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna, type EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { edifactMessageReferenceMaximum } from '@/lib/ediel/core/edifactReferenceConstraints'

// Separate full business-directory authority; envelope-only callers keep their
// bounded service contract and cannot silently inherit national table grammar.
export { validateUnsmGrammar, type UnsmGrammarResult } from './unsmGrammar'

export type EdifactEnvelopeIssueCode =
  | 'missing_unb' | 'missing_unh' | 'missing_unt' | 'missing_unz'
  | 'unt_count_mismatch' | 'unt_unh_reference_mismatch' | 'unz_unb_reference_mismatch'
  | 'unz_count_mismatch' | 'envelope_reference_missing' | 'envelope_order_invalid'
  | 'duplicate_envelope_segment' | 'duplicate_message_reference'
  | 'syntax_tokenization_failed' | 'multi_message_interchange' | 'message_reference_length_invalid'
  | 'unb_test_indicator_invalid' | 'unb_date_invalid' | 'unb_time_invalid' | 'unb_datetime_composite_invalid'
  | 'una_service_string_invalid' | 'unb_syntax_identifier_invalid' | 'character_repertoire_invalid'

export type EdifactValidationIssue = {
  severity: 'error' | 'warning'
  /** Also used by callers for their separate family/profile diagnostics. */
  code: string
  message: string
}

export type EdifactValidationResult = {
  ok: boolean
  syntaxOk: boolean
  issues: EdifactValidationIssue[]
  declaredUntCount: number | null
  actualMessageSegmentCount: number | null
}

function scalar(segment: EdifactTokenizedSegment | undefined, index: number, una: EdifactServiceStringAdvice): string | null {
  const parts = segmentComposite(segment, index, una)
  return parts.length === 1 && parts[0] ? parts[0] : null
}

function positiveCount(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null
  const count = Number(value)
  return Number.isSafeInteger(count) && count > 0 ? count : null
}

function isValidUnbDate(value: string): boolean {
  if (!/^\d{6}$/.test(value)) return false
  // A two-digit year supports a calendar check, without choosing a source instant.
  const year = 2000 + Number(value.slice(0, 2))
  const month = Number(value.slice(2, 4))
  const day = Number(value.slice(4, 6))
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

// ISO 9735 syntax 1-3 service characters: printable ASCII that is neither a
// letter, a digit nor space. Same predicate as the bounded closure-source wire.
const SERVICE_CHARACTER = /^[!-/:-@[-`{-~]$/

/** A present UNA must define four distinct service characters, a decimal mark
 * '.' or ',' that is not one of them, and the reserved space at the repetition
 * position (syntax versions 1-3, the only versions accepted below). */
function invalidServiceStringAdvice(rawPayload: string | null | undefined): boolean {
  const raw = String(rawPayload ?? '')
  if (!raw.toUpperCase().startsWith('UNA')) return false
  if (raw.length < 9 || !raw.startsWith('UNA')) return true
  const una = parseUna(raw)
  const active = [una.componentDataElementSeparator, una.dataElementSeparator, una.releaseCharacter, una.segmentTerminator]
  return new Set(active).size !== active.length
    || active.some(character => !SERVICE_CHARACTER.test(character))
    || !['.', ','].includes(una.decimalMark)
    || active.includes(una.decimalMark)
    || una.repetitionSeparator !== ' '
}

// Ediel uses UNOC:3 (PRODAT/UTILTS/APERAK) and UNOB:2/UNOA:2 for legacy CONTRL
// (T24-A-6 §6.1). Other identifiers and syntax version 4 are not this profile.
const SUPPORTED_SYNTAX_IDENTIFIERS = new Set(['UNOA', 'UNOB', 'UNOC'])

/** Data repertoire per S001: UNOA/UNOB are 7-bit printable; UNOC is ISO 8859-1
 * without C0, DEL and C1 (T24-A-6 §6). Level A's narrower letter set is not
 * enforced here; it stays with the family/profile layer. */
function outsideRepertoire(identifier: string, code: number): boolean {
  if (code >= 0x20 && code <= 0x7e) return false
  return !(identifier === 'UNOC' && code >= 0xa0 && code <= 0xff)
}

/** Shared service-envelope syntax authority. Application-directory grammar and
 * national/profile checks remain separate: do not infer their M/R/cardinality
 * from this bounded UNA/UNB/UNH/UNT/UNZ check. All physical messages are checked. */
export function validateEdifactEnvelope(rawPayload: string | null | undefined): EdifactValidationResult {
  const issues: EdifactValidationIssue[] = []
  const fail = (code: EdifactEnvelopeIssueCode, message: string) => issues.push({ severity: 'error', code, message })
  if (invalidServiceStringAdvice(rawPayload)) {
    fail('una_service_string_invalid', 'UNA ska ange fyra olika skiljetecken (inte bokstav, siffra eller blanksteg), decimaltecken . eller , och blanksteg på reserverad position.')
  }
  let tokenized: ReturnType<typeof tokenizeEdifact>
  try {
    tokenized = tokenizeEdifact(rawPayload)
  } catch {
    return { ok: false, syntaxOk: false, issues: [...issues, { severity: 'error', code: 'syntax_tokenization_failed',
      message: 'EDIFACT kan inte tokeniseras med angivna separatorer och frisläppningstecken.' }],
      declaredUntCount: null, actualMessageSegmentCount: null }
  }
  const { segments, una } = tokenized
  const unbs = segments.filter(segment => segment.tag === 'UNB')
  const unhs = segments.filter(segment => segment.tag === 'UNH')
  const unts = segments.filter(segment => segment.tag === 'UNT')
  const unzs = segments.filter(segment => segment.tag === 'UNZ')
  if (!unbs.length) fail('missing_unb', 'UNB saknas.')
  if (!unhs.length) fail('missing_unh', 'UNH saknas.')
  if (!unts.length) fail('missing_unt', 'UNT saknas.')
  if (!unzs.length) fail('missing_unz', 'UNZ saknas.')
  if (unbs.length > 1 || unzs.length > 1) fail('duplicate_envelope_segment', 'Interchange måste ha exakt en UNB och en UNZ.')
  if ((unbs.length && segments[0]?.tag !== 'UNB') || (unzs.length && segments.at(-1)?.tag !== 'UNZ')) {
    fail('envelope_order_invalid', 'UNB ska inleda och UNZ ska avsluta interchange.')
  }

  for (const unb of unbs) {
    const physicalUnb = { ...unb, raw: segmentUntrimmedRaw(unb) }
    // T §4.2.1: 0035 is a single literal1 for test; production omits it.
    const indicator = segmentComposite(physicalUnb, 11, una)
    if (indicator.length !== 1 || !['', '1'].includes(indicator[0])) {
      fail('unb_test_indicator_invalid', 'UNB/0035 ska vara kod1 för test eller utelämnas för produktion; kod0 är inte tillåten.')
    }
    const syntaxIdentifier = segmentComposite(physicalUnb, 1, una)
    const [identifier = '', syntaxVersion = ''] = syntaxIdentifier
    if (syntaxIdentifier.length !== 2 || !SUPPORTED_SYNTAX_IDENTIFIERS.has(identifier) || !['1', '2', '3'].includes(syntaxVersion)) {
      fail('unb_syntax_identifier_invalid', 'UNB/S001 ska vara UNOA, UNOB eller UNOC med syntaxversion 1–3.')
    }
    // Syntax versions 1–3 use the six-digit S004 date, including legacy CONTRL.
    if (!['1', '2', '3'].includes(syntaxVersion)) continue
    const clock = segmentComposite(physicalUnb, 4, una)
    const [date = '', time = ''] = clock
    if (!isValidUnbDate(date)) fail('unb_date_invalid', 'UNB/0017 ska vara ett giltigt kalenderdatum i formatet ÅÅMMDD.')
    if (!/^(?:[01]\d|2[0-3])[0-5]\d$/.test(time)) fail('unb_time_invalid', 'UNB/0019 ska vara ett giltigt klockslag i formatet TTMM.')
    if (clock.length > 2) fail('unb_datetime_composite_invalid', 'UNB/S004 får endast innehålla datum och klockslag.')
  }

  // Every data character must belong to the repertoire the interchange declares.
  // CR/LF between segments is framing and never reaches a segment here.
  const [declaredIdentifier = ''] = segmentComposite(unbs[0], 1, una)
  if (SUPPORTED_SYNTAX_IDENTIFIERS.has(declaredIdentifier)) {
    repertoire: for (const segment of segments) {
      for (const character of segment.raw) {
        const code = character.codePointAt(0) ?? 0
        if (!outsideRepertoire(declaredIdentifier, code)) continue
        // Diagnostics name the code point and segment only, never source text.
        fail('character_repertoire_invalid', `Tecknet U+${code.toString(16).toUpperCase().padStart(4, '0')} i segment ${segment.index + 1}${/^[A-Z]{3}$/.test(segment.tag) ? ` (${segment.tag})` : ''} ligger utanför teckenrepertoaren ${declaredIdentifier}.`)
        break repertoire
      }
    }
  }

  const unbReference = scalar(unbs[0], 5, una)
  const unzReference = scalar(unzs[0], 2, una)
  if (unbs.length && !unbReference) fail('envelope_reference_missing', 'UNB/0020 interchange-referens saknas eller är ogiltig.')
  if (unzs.length && !unzReference) fail('envelope_reference_missing', 'UNZ/0020 interchange-referens saknas eller är ogiltig.')
  if (unbReference && unzReference && unbReference !== unzReference) {
    fail('unz_unb_reference_mismatch', 'UNZ referens matchar inte UNB referensen.')
  }
  const declaredMessages = positiveCount(scalar(unzs[0], 1, una))
  if (unzs.length && (declaredMessages === null || declaredMessages !== unhs.length)) {
    fail('unz_count_mismatch', 'UNZ/0036 ska vara ett positivt heltal och motsvara faktiskt antal UNH–UNT-meddelanden.')
  }

  let openMessage: EdifactTokenizedSegment | undefined
  let declaredUntCount: number | null = null
  let actualMessageSegmentCount: number | null = null
  const references = new Set<string>()
  for (const segment of segments) {
    if (segment.tag === 'UNB') {
      if (segment.index !== 0 || openMessage) fail('envelope_order_invalid', 'UNB får inte förekomma inne i ett meddelande.')
      continue
    }
    if (segment.tag === 'UNH') {
      if (openMessage) fail('envelope_order_invalid', 'UNH förekommer före föregående UNT.')
      const reference = scalar(segment, 1, una)
      if (!reference) fail('envelope_reference_missing', 'UNH/0062 meddelandereferens saknas eller är ogiltig.')
      const maximum = edifactMessageReferenceMaximum(segmentComposite(segment, 2, una))
      const physicalReference = segmentComposite({ ...segment, raw: segmentUntrimmedRaw(segment) }, 1, una)
      if (maximum !== null && physicalReference.some(part => part.length > maximum)) fail('message_reference_length_invalid', `UNH/0062 överstiger an..${maximum} enligt den egna källbelagda profilen.`)
      if (reference && references.has(reference)) fail('duplicate_message_reference', 'UNH/0062 ska vara unik inom interchange.')
      if (reference) references.add(reference)
      openMessage = segment
      continue
    }
    if (segment.tag === 'UNT') {
      if (!openMessage) {
        fail('envelope_order_invalid', 'UNT förekommer utan föregående UNH.')
        continue
      }
      const count = positiveCount(scalar(segment, 1, una))
      const actual = segment.index - openMessage.index + 1
      if (openMessage === unhs[0]) { declaredUntCount = count; actualMessageSegmentCount = actual }
      if (count === null || count !== actual) fail('unt_count_mismatch', 'UNT/0074 ska vara ett positivt heltal och inkludera alla segment från UNH till UNT.')
      const reference = scalar(segment, 2, una)
      if (!reference) fail('envelope_reference_missing', 'UNT/0062 meddelandereferens saknas eller är ogiltig.')
      const maximum = edifactMessageReferenceMaximum(segmentComposite(openMessage, 2, una))
      const physicalReference = segmentComposite({ ...segment, raw: segmentUntrimmedRaw(segment) }, 2, una)
      if (maximum !== null && physicalReference.some(part => part.length > maximum)) fail('message_reference_length_invalid', `UNT/0062 överstiger an..${maximum} enligt den egna källbelagda profilen.`)
      const originalReference = scalar(openMessage, 1, una)
      if (reference && originalReference && reference !== originalReference) fail('unt_unh_reference_mismatch', 'UNT referens matchar inte UNH referensen.')
      openMessage = undefined
      continue
    }
    if (segment.tag === 'UNZ') {
      if (openMessage) fail('envelope_order_invalid', 'UNZ förekommer före meddelandets UNT.')
      continue
    }
    if (!openMessage) fail('envelope_order_invalid', 'Affärssegment förekommer utanför UNH–UNT.')
  }
  if (openMessage) fail('missing_unt', 'Ett meddelande saknar motsvarande UNT.')
  if (unhs.length > 1) issues.push({ severity: 'warning', code: 'multi_message_interchange',
    message: 'Interchange innehåller fler än ett meddelande; separat nationell profil- och konsumentkontroll krävs.' })
  const syntaxOk = !issues.some(issue => issue.severity === 'error')
  return { ok: syntaxOk, syntaxOk, issues, declaredUntCount, actualMessageSegmentCount }
}
